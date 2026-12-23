/**
 * A task run by a team: a playbook's nodes, each by its role's model,
 * along the flow (`shared/orchestration.ts`). The lead role picks the
 * playbook when the user lets it, decides where changes go in a managed
 * playbook, and sums the work up at the end; the user approves the plan
 * and decides when a node is blocked, the loops run out or the budget is
 * spent. The board is the review's checks card: a row for each node run.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type {
	CheckProgress,
	ClaudeEvent,
	ProposedEdit,
	TeamGraph,
	TeamMessage,
	TeamMessageKind,
} from "../shared/claude.js";
import { lineDiff, toolSteps } from "../shared/claude.js";
import type { Finding } from "../shared/findings.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { McpServer } from "../shared/mcp-servers.js";
import type {
	AgentResult,
	AgentRole,
	ClassMap,
	FlowStep,
	ModelBinding,
	Playbook,
} from "../shared/orchestration.js";
import {
	ASK_TEAMMATE,
	AUTO_TEAM,
	budgetTokens,
	decisionIn,
	dependencies,
	Flow,
	leadInstructions,
	MAX_NODE_QUESTIONS,
	MAX_TEAM_QUESTIONS,
	nodeQuestion,
	pickPlaybookQuestion,
	resolveBinding,
	roleInstructions,
	routeQuestion,
	summaryQuestion,
	teammateQuestion,
	teammatesNote,
} from "../shared/orchestration.js";
import type { ProviderId } from "../shared/providers.js";
import type { TeamActivity } from "../shared/team-activity.js";
import { activityOf, editActivity, LEAD_ROW } from "../shared/team-activity.js";
import type { ApprovalAnswer, ApprovalRequest, ToolDefinition } from "../shared/tool-protocol.js";
import type { AgentModel, AgentOutcome, AgentWay, RunnerDeps, Usage } from "./agent-runner.js";
import { addUsage, NO_USAGE, runAgent } from "./agent-runner.js";
import type { ToolResult } from "./assistant-tools.js";

/** The agent whose tool runs now: a question it leads to says who asks, a change whose it is. */
export const teamAgent = new AsyncLocalStorage<{
	readonly role: string;
	readonly node: string;
	edited(edit: ProposedEdit): void;
}>();

/** How often what an agent writes is sent on, in ms: a stream of words, not of letters. */
const TEXT_EVERY = 120;

export interface TaskRunOptions {
	readonly goal: string;
	/** The sources and the document, as every agent's question starts. */
	readonly context: string;
	readonly playbookId: string;
	readonly playbooks: readonly Playbook[];
	readonly roles: readonly AgentRole[];
	readonly classes: ClassMap;
	/** The role that leads when the playbook names none; `null` when no role leads. */
	readonly lead: string | null;
	/** The conversation's own model: what a role bound to nothing uses, and the last fallback. */
	readonly conversation: AgentModel;
	connect(provider: ProviderId, model: string): Promise<AgentModel>;
	label(model: AgentModel): string;
	readonly t: Strings;
	/** The interface's language, for numbers. */
	readonly lang: string;
	/** The tools a role may use, by its mode. */
	roleTools(role: AgentRole): readonly ToolDefinition[];
	/** What a role is told besides its role: Kalem's instructions for its mode. */
	roleSystem(role: AgentRole, tools: readonly ToolDefinition[], way: AgentWay): string;
	/** The MCP servers of the user's a role uses, by its mode (Serena, say). */
	roleServers?(role: AgentRole): Promise<readonly McpServer[]>;
	/** The changes proposed so far in this task: the roles after are shown them. */
	edits?(): readonly ProposedEdit[];
	/** What the plan's card warns of (no code folder for the developer, say). */
	readonly warnings?: readonly string[];
	run(name: string, input: unknown): Promise<ToolResult>;
	approve(request: Omit<ApprovalRequest, "id" | "chatId" | "scopes">): Promise<ApprovalAnswer>;
	readonly deps: RunnerDeps;
	forward(event: ClaudeEvent): void;
	stopped(): boolean;
	now?(): number;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const isApi = (provider: ProviderId): boolean =>
	provider !== "claude-code" && provider !== "copilot";

export class TaskRun {
	readonly id = randomUUID();
	readonly #options: TaskRunOptions;
	readonly #now: () => number;
	readonly #checks: Mutable<CheckProgress>[] = [];
	readonly #usage = new Map<string, Usage>();
	/** What sent the work back to a node: it is told in its next round. */
	readonly #feedback = new Map<string, AgentResult>();
	/** Every result, in the order they came, for the summary. */
	readonly #history: { role: string; round: number; result: AgentResult }[] = [];
	#budget = 0;

	constructor(options: TaskRunOptions) {
		this.#options = options;
		this.#now = options.now ?? Date.now;
	}

	get usage(): ReadonlyMap<string, Usage> {
		return this.#usage;
	}

	#publish(): void {
		this.#options.forward({
			kind: "checks",
			review: this.id,
			checks: this.#checks.map((check) => ({ ...check })),
			rules: false,
			steps: true,
			team: true,
			...(this.#graph === null ? {} : { graph: this.#graph }),
		});
	}

	/** The playbook's shape, for the live view: its steps, where work goes, who leads. */
	#graph: TeamGraph | null = null;

	#say(text: string): void {
		this.#options.forward({ kind: "text", text });
	}

	/** What the agents wrote since it was last sent, by their row. */
	readonly #written = new Map<number, { text: string; timer: ReturnType<typeof setTimeout> }>();

	#activity(index: number, activity: TeamActivity): void {
		if (activity.kind === "text") {
			const waiting = this.#written.get(index);
			if (waiting !== undefined) waiting.text += activity.text;
			else
				this.#written.set(index, {
					text: activity.text,
					timer: setTimeout(() => this.#sendWritten(index), TEXT_EVERY),
				});
			return;
		}
		this.#sendWritten(index);
		this.#sendActivity(index, activity);
	}

	#sendWritten(index: number): void {
		const waiting = this.#written.get(index);
		if (waiting === undefined) return;
		clearTimeout(waiting.timer);
		this.#written.delete(index);
		this.#sendActivity(index, { kind: "text", text: waiting.text });
	}

	#sendActivity(index: number, activity: TeamActivity): void {
		this.#options.forward({
			kind: "team-activity",
			review: this.id,
			index,
			at: this.#now(),
			activity,
		});
	}

	/** Who sent the work back to a node, for the message that says so. */
	readonly #feedbackFrom = new Map<string, { role: string; node: string }>();
	/** The questions asked between the agents so far. */
	#questions = 0;
	#messageCount = 0;

	#message(
		kind: TeamMessageKind,
		from: string,
		to: string,
		text: string,
		nodes: { from?: string; to?: string } = {},
	): void {
		const message: TeamMessage = {
			id: `${this.id}-${++this.#messageCount}`,
			at: this.#now(),
			kind,
			from,
			to,
			...(nodes.from === undefined ? {} : { fromNode: nodes.from }),
			...(nodes.to === undefined ? {} : { toNode: nodes.to }),
			text: text.slice(0, 6000),
		};
		this.#options.forward({ kind: "team-message", review: this.id, message });
	}

	/** One agent asks another: the other answers from what it knows, with its own model. */
	async #ask(
		asker: AgentRole,
		askerNode: string,
		input: unknown,
		asked: { count: number },
	): Promise<ToolResult> {
		const given =
			typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
		const wanted = typeof given.role === "string" ? given.role.trim() : "";
		const question = typeof given.question === "string" ? given.question.trim().slice(0, 4000) : "";
		const fold = (text: string): string => text.toLocaleLowerCase(this.#options.lang);
		const target = this.#options.roles.find(
			(role) => role.id !== asker.id && (fold(role.name) === fold(wanted) || role.id === wanted),
		);
		if (target === undefined || question === "") {
			const names = this.#options.roles
				.filter((role) => role.id !== asker.id)
				.map((role) => role.name);
			return { text: `Ask one of: ${names.join(", ")}, with a question.`, isError: true };
		}
		if (this.#questions >= MAX_TEAM_QUESTIONS || asked.count >= MAX_NODE_QUESTIONS) {
			return {
				text: "No more questions in this task: go on with what you know, and say what you assumed.",
				isError: false,
			};
		}
		this.#questions += 1;
		asked.count += 1;
		const targetNode = this.#graph?.nodes.find((node) => node.role === target.name)?.id;
		const nodes = { from: askerNode, ...(targetNode === undefined ? {} : { to: targetNode }) };
		this.#message("question", asker.name, target.name, question, nodes);
		let answer: string | null = null;
		for (const model of await this.#models(target)) {
			if (this.#options.stopped()) break;
			const outcome = await runAgent(
				{
					model,
					system: `## Your role: ${target.name}\n${target.instructions}`,
					question: teammateQuestion({
						goal: this.#options.goal,
						from: asker.name,
						question,
						handedIn: this.#history
							.filter((each) => each.role === target.name)
							.map((each) => each.result),
					}),
					tools: [],
					run: () => Promise.resolve({ text: "", isError: true }),
					wantsResult: false,
					stopped: () => this.#options.stopped(),
					onEvent: () => {},
				},
				this.#options.deps,
			);
			this.#count(target.id, outcome.usage);
			if (outcome.error === null || outcome.text.trim() !== "") {
				answer = outcome.text.trim();
				break;
			}
		}
		if (answer === null || answer === "") {
			return { text: `${target.name} could not answer: go on with what you know.`, isError: false };
		}
		this.#message("answer", target.name, asker.name, answer, {
			...(targetNode === undefined ? {} : { from: targetNode }),
			to: askerNode,
		});
		return { text: `${target.name} answers:\n${answer}`, isError: false };
	}

	#role(id: string): AgentRole {
		const role = this.#options.roles.find((each) => each.id === id);
		if (role === undefined) throw new Error(`No role ${id}`);
		return role;
	}

	/** The models a role is tried with, in order: its own, its fallbacks, the conversation's. */
	async #models(role: AgentRole): Promise<AgentModel[]> {
		const models: AgentModel[] = [];
		for (const binding of [role.binding, ...role.fallback] as ModelBinding[]) {
			const target = resolveBinding(binding, this.#options.classes);
			const model =
				target === null
					? this.#options.conversation
					: await this.#options.connect(target.provider, target.model);
			if (!models.some((each) => this.#options.label(each) === this.#options.label(model)))
				models.push(model);
		}
		const own = this.#options.conversation;
		if (!models.some((each) => this.#options.label(each) === this.#options.label(own)))
			models.push(own);
		return models;
	}

	#spent(): number {
		let total = 0;
		for (const usage of this.#usage.values()) total += budgetTokens(usage);
		return total;
	}

	/** The role leading now: the playbook's own, else the team's. */
	#lead: string | null = null;

	#leadRole(): AgentRole | null {
		return this.#options.roles.find((role) => role.id === this.#lead) ?? null;
	}

	/** Asks the lead something that needs no tools; its reply, or `null` when it failed or none leads. */
	async #askManager(question: string, stream: boolean): Promise<string | null> {
		const manager = this.#leadRole();
		if (manager === null) return null;
		const [model] = await this.#models(manager);
		if (model === undefined) return null;
		const outcome = await runAgent(
			{
				model,
				system: leadInstructions(manager),
				question,
				tools: [],
				run: () => Promise.resolve({ text: "", isError: true }),
				wantsResult: false,
				stopped: () => this.#options.stopped(),
				onEvent: (event) => {
					if (event.kind !== "text") return;
					if (stream) this.#say(event.text);
					this.#activity(LEAD_ROW, event);
				},
			},
			this.#options.deps,
		);
		this.#sendWritten(LEAD_ROW);
		this.#count(manager.id, outcome.usage);
		return outcome.error === null ? outcome.text : null;
	}

	#count(role: string, usage: Usage): void {
		this.#usage.set(role, addUsage(this.#usage.get(role) ?? NO_USAGE, usage));
	}

	async #pick(): Promise<Playbook | null> {
		const { playbooks, playbookId, t } = this.#options;
		if (playbookId !== AUTO_TEAM) return playbooks.find((each) => each.id === playbookId) ?? null;
		if (playbooks.length === 0) return null;
		const reply = await this.#askManager(
			pickPlaybookQuestion(this.#options.goal, playbooks),
			false,
		);
		const decision = reply === null ? null : decisionIn(reply);
		const picked = playbooks.find((each) => each.id === decision?.playbook) ?? playbooks[0] ?? null;
		if (picked !== null)
			this.#say(
				`${format(t.teamPicked, picked.name)}${decision?.note ? ` ${decision.note}` : ""}\n\n`,
			);
		return picked;
	}

	async #approvePlan(playbook: Playbook): Promise<boolean> {
		const { t } = this.#options;
		const lines: string[] = [];
		for (const [index, node] of playbook.nodes.entries()) {
			const role = this.#role(node.role);
			const [model] = await this.#models(role);
			const target = playbook.nodes.find((each) => each.id === node.onChanges);
			const back =
				target === undefined
					? ""
					: ` ↺ ${this.#options.roles.find((each) => each.id === target.role)?.name ?? target.role}`;
			lines.push(
				`${index + 1}. ${role.name} (${model === undefined ? "?" : this.#options.label(model)}): ${node.task}${back}`,
			);
		}
		if (playbook.maxLoops > 0) lines.push(format(t.teamPlanLoops, playbook.maxLoops));
		for (const warning of this.#options.warnings ?? []) lines.push(`⚠ ${warning}`);
		const answer = await this.#options.approve({
			tool: "team_plan",
			risk: "ui",
			permission: "team:plan",
			title: format(t.teamPlanTitle, playbook.name),
			lines,
			everyTime: true,
		});
		return answer.approved;
	}

	/** Asks the user how to go on; the index of their choice, or `null` to stop. */
	async #askUser(
		title: string,
		lines: readonly string[],
		choices: readonly string[],
		asker?: { readonly role: string; readonly node: string },
	): Promise<number | null> {
		const answer = await this.#options.approve({
			tool: "team_decision",
			risk: "ui",
			permission: "team:decision",
			title,
			lines,
			choices,
			everyTime: true,
			...(asker === undefined ? {} : { asker }),
		});
		if (!answer.approved || answer.choice === undefined) return null;
		return answer.choice;
	}

	/** Runs the task; resolves once it is done, stopped or given up. */
	async run(): Promise<void> {
		const { t, stopped } = this.#options;
		this.#lead = this.#options.lead;
		const playbook = await this.#pick();
		if (playbook === null) {
			this.#say(t.teamNoPlaybook);
			return;
		}
		if (stopped()) return;
		if (
			playbook.lead !== undefined &&
			this.#options.roles.some((role) => role.id === playbook.lead)
		)
			this.#lead = playbook.lead;
		if (playbook.approvePlan && !(await this.#approvePlan(playbook))) {
			this.#say(t.teamPlanDenied);
			return;
		}
		this.#budget = playbook.maxTokens;
		const lead = this.#leadRole();
		this.#graph = {
			playbook: playbook.name,
			goal: this.#options.goal.slice(0, 300),
			...(lead === null ? {} : { lead: lead.name }),
			nodes: playbook.nodes.map((node) => ({
				id: node.id,
				role: this.#role(node.role).name,
				task: node.task,
				after: [...dependencies(playbook, node)],
				...(node.onChanges === undefined ? {} : { back: node.onChanges }),
			})),
		};
		const flow = new Flow(playbook);
		const active = new Map<string, Promise<{ id: string; result: AgentResult | null }>>();
		let stoppedByUser = false;
		this.#publish();
		while (!stopped() && !stoppedByUser) {
			for (const id of flow.ready()) {
				if (active.has(id)) continue;
				flow.start(id);
				active.set(
					id,
					this.#node(flow, id).then((result) => ({ id, result })),
				);
			}
			if (active.size === 0) break;
			const { id, result } = await Promise.race(active.values());
			active.delete(id);
			if (stopped()) break;
			const node = flow.runs.get(id)?.node;
			let sendBack: string | null | undefined;
			if (result?.status === "needs_changes" && playbook.strategy === "managed" && node) {
				sendBack = await this.#route(flow, id, result);
			}
			const target = sendBack === undefined ? node?.onChanges : (sendBack ?? undefined);
			if (result?.status === "needs_changes" && target !== undefined) {
				this.#feedback.set(target, result);
				if (node !== undefined)
					this.#feedbackFrom.set(target, { role: this.#role(node.role).name, node: node.id });
			}
			const next: FlowStep = flow.finish(id, result, sendBack);
			if (next.kind === "ask-user") stoppedByUser = !(await this.#resolve(flow, next));
			if (!stoppedByUser && this.#budget > 0 && this.#spent() > this.#budget) {
				const choice = await this.#askUser(
					t.teamBudgetTitle,
					[
						format(
							t.teamBudgetLines,
							this.#spent().toLocaleString(this.#options.lang),
							this.#budget.toLocaleString(this.#options.lang),
						),
					],
					[t.teamBudgetMore, t.teamStop],
				);
				if (choice === 0) this.#budget *= 2;
				else stoppedByUser = true;
			}
		}
		await Promise.all(active.values());
		if (stopped()) return;
		await this.#summary(playbook, stoppedByUser);
	}

	/** A node blocked, or the loops ran out: the user decides. Whether the task goes on. */
	async #resolve(flow: Flow, step: Extract<FlowStep, { kind: "ask-user" }>): Promise<boolean> {
		const { t } = this.#options;
		const run = flow.runs.get(step.node);
		if (run === undefined) return false;
		const role = this.#role(run.node.role);
		const asker = { role: role.name, node: step.node };
		const why = run.result?.question ?? run.result?.summary ?? t.teamNodeFailed;
		if (step.reason === "loops") {
			const choice = await this.#askUser(
				format(t.teamLoopsTitle, role.name),
				[why, ...(run.result?.findings ?? []).map((finding) => `• ${finding.problem}`)],
				[t.teamOneMore, t.teamAccept, t.teamStop],
				asker,
			);
			if (choice === 0 && run.node.onChanges !== undefined) {
				flow.allowMore();
				flow.loops += 1;
				flow.reopen(run.node.onChanges);
				if (run.result !== null) {
					this.#feedback.set(run.node.onChanges, run.result);
					this.#feedbackFrom.set(run.node.onChanges, { role: role.name, node: run.node.id });
				}
				return true;
			}
			if (choice === 1) {
				run.status = "done";
				return true;
			}
			return false;
		}
		const choice = await this.#askUser(
			format(t.teamBlockedTitle, role.name),
			[why],
			[t.teamRetry, t.teamSkip, t.teamStop],
			asker,
		);
		if (choice === 0) {
			run.status = "waiting";
			return true;
		}
		if (choice === 1) {
			run.status = "skipped";
			return true;
		}
		return false;
	}

	/** In a managed playbook, the manager decides where changes go: a node's id, or `null` to accept. */
	async #route(flow: Flow, id: string, result: AgentResult): Promise<string | null | undefined> {
		const run = flow.runs.get(id);
		if (run === undefined) return undefined;
		const targets = flow.targets(id).map((target) => {
			const node = flow.runs.get(target)?.node;
			return {
				id: target,
				role: node === undefined ? target : this.#role(node.role).name,
				task: node?.task ?? "",
			};
		});
		if (targets.length === 0) return undefined;
		const reply = await this.#askManager(
			routeQuestion({
				goal: this.#options.goal,
				node: run.node,
				role: this.#role(run.node.role).name,
				result,
				targets,
				loops: flow.loops,
				maxLoops: flow.playbook.maxLoops,
			}),
			false,
		);
		const decision = reply === null ? null : decisionIn(reply);
		if (decision === null || decision.sendBack === undefined) return undefined;
		if (decision.sendBack !== null && !targets.some((target) => target.id === decision.sendBack))
			return undefined;
		const to =
			decision.sendBack === null
				? format(this.#options.t.teamManagerAccepts, this.#leadRole()?.name ?? "")
				: format(
						this.#options.t.teamManagerSendsBack,
						this.#leadRole()?.name ?? "",
						targets.find((target) => target.id === decision.sendBack)?.role ?? "",
					);
		this.#say(`${to}${decision.note ? ` ${decision.note}` : ""}\n\n`);
		const routedTo = targets.find((target) => target.id === decision.sendBack);
		this.#message(
			"lead",
			this.#leadRole()?.name ?? "",
			routedTo?.role ?? this.#role(run.node.role).name,
			decision.note || to.replace(/\*\*/g, ""),
			{ to: routedTo?.id ?? id },
		);
		return decision.sendBack;
	}

	/** Runs one node by its role; its result, or `null` when no model could do it. */
	async #node(flow: Flow, id: string): Promise<AgentResult | null> {
		const { t, forward } = this.#options;
		const run = flow.runs.get(id);
		if (run === undefined) return null;
		const role = this.#role(run.node.role);
		const earlier = flow.playbook.nodes
			.filter((node) => node.id !== id)
			.flatMap((node) => {
				const result = flow.runs.get(node.id)?.result;
				return result === null || result === undefined
					? []
					: [{ role: this.#role(node.role).name, result }];
			});
		const question = [
			this.#options.context,
			nodeQuestion({
				goal: this.#options.goal,
				node: run.node,
				round: run.round,
				earlier,
				feedback: this.#feedback.get(id) ?? null,
			}),
		]
			.filter((part) => part !== "")
			.join("\n\n");
		const sentBack = run.round > 1 ? this.#feedback.get(id) : undefined;
		const backFrom = this.#feedbackFrom.get(id);
		if (sentBack !== undefined && backFrom !== undefined) {
			this.#message(
				"sendback",
				backFrom.role,
				role.name,
				[sentBack.summary, ...sentBack.findings.map((finding) => `• ${finding.problem}`)].join(
					"\n",
				),
				{ from: backFrom.node, to: id },
			);
		} else {
			const handing = dependencies(flow.playbook, run.node).flatMap((each) => {
				const before = flow.runs.get(each);
				return before?.result === null || before?.result === undefined ? [] : [before];
			});
			if (handing.length === 0) this.#message("task", "", role.name, run.node.task, { to: id });
			for (const before of handing)
				this.#message(
					"handoff",
					this.#role(before.node.role).name,
					role.name,
					before.result?.summary ?? "",
					{ from: before.node.id, to: id },
				);
		}
		const check: Mutable<CheckProgress> = {
			title: run.round > 1 ? `${role.name} ↺${run.round}` : role.name,
			status: "running",
			started: this.#now(),
			findings: 0,
			noRetry: true,
			task: run.node.task,
			node: id,
			round: run.round,
		};
		this.#checks.push(check);
		const index = this.#checks.length - 1;
		this.#options.forward({
			kind: "team-transcript",
			review: this.id,
			index,
			prompt: question.slice(0, 60_000),
			reply: "",
		});
		const teammates = this.#options.roles.filter((each) => each.id !== role.id);
		const askTool: ToolDefinition = {
			name: ASK_TEAMMATE,
			description:
				"Ask a teammate a short question when you need what only they know; their answer comes back here.",
			parameters: {
				type: "object",
				properties: {
					role: { type: "string", enum: teammates.map((each) => each.name) },
					question: { type: "string" },
				},
				required: ["role", "question"],
			},
		};
		const tools =
			teammates.length === 0
				? this.#options.roleTools(role)
				: [...this.#options.roleTools(role), askTool];
		const asked = { count: 0 };
		const roleServers = (await this.#options.roleServers?.(role).catch(() => [])) ?? [];
		/** The question with the changes proposed before this run: on disk, or waiting for the user. */
		const withEdits = (asked: string): string => {
			const edits = this.#options.edits?.() ?? [];
			return edits.length === 0 ? asked : `${asked}\n\n${editsNote(edits)}`;
		};
		const agent = {
			role: role.name,
			node: id,
			edited: (edit: ProposedEdit) => this.#activity(index, editActivity(edit)),
		};
		const stepped = (event: Extract<ClaudeEvent, { kind: "step" }>): void => {
			check.last = { tool: event.tool, detail: event.detail };
			this.#activity(index, event);
			this.#publish();
		};
		let outcome: AgentOutcome | null = null;
		for (const model of await this.#models(role)) {
			if (this.#options.stopped()) break;
			check.agent = this.#options.label(model);
			delete check.error;
			this.#publish();
			outcome = await runAgent(
				{
					model,
					system: (way) =>
						[
							this.#options.roleSystem(role, tools, isApi(model.provider) ? "tools" : way),
							roleInstructions(role),
							...(teammates.length === 0 ? [] : [teammatesNote(teammates)]),
						].join("\n\n"),
					servers: roleServers,
					question: withEdits(question),
					tools,
					run: (name, input) => {
						// Copilot's output does not say which tools it calls: their calls do.
						if (model.provider === "copilot")
							for (const step of toolSteps({ content: [{ type: "tool_use", name, input }] }))
								if (step.kind === "step") stepped(step);
						return name === ASK_TEAMMATE
							? this.#ask(role, id, input, asked)
							: teamAgent.run(agent, () => this.#options.run(name, input));
					},
					wantsResult: true,
					stopped: () => this.#options.stopped(),
					onEvent: (event) => {
						if (event.kind === "step") {
							stepped(event);
							forward(event);
						} else if (event.kind === "usage") {
							check.usage = addUsage(check.usage ?? NO_USAGE, event);
							forward(event);
						} else {
							if (event.kind === "edit" || event.kind === "changed") forward(event);
							const activity = activityOf(event);
							if (activity !== null) this.#activity(index, activity);
						}
					},
				},
				this.#options.deps,
			);
			this.#count(role.id, outcome.usage);
			// What it did before it failed counts; another model is tried only when this one could not start.
			if (outcome.error === null || outcome.text !== "" || outcome.result !== null) break;
			check.error = outcome.error;
		}
		this.#sendWritten(index);
		check.ended = this.#now();
		this.#options.forward({
			kind: "team-transcript",
			review: this.id,
			index,
			prompt: question.slice(0, 60_000),
			reply: (outcome?.text ?? "").slice(0, 60_000),
		});
		if (outcome === null || this.#options.stopped()) {
			check.status = "failed";
			check.error = check.error ?? t.checksStopped;
			this.#publish();
			return null;
		}
		const result =
			outcome.result ??
			(outcome.error === null
				? {
						status: "done" as const,
						summary: outcome.text.trim().slice(0, 4000) || t.teamNoSummary,
						artifacts: [],
						findings: [],
					}
				: null);
		if (result === null) {
			check.status = "failed";
			check.error = (outcome.error ?? "").replace(/\s+/g, " ").slice(0, 300);
			this.#publish();
			return null;
		}
		check.status = "done";
		check.verdict = result.status;
		check.summary = result.summary.slice(0, 600);
		check.findings = result.findings.length;
		this.#publish();
		if (result.findings.length > 0) {
			const findings: Finding[] = result.findings.map((finding, index) => ({
				...finding,
				id: `${id}-${run.round}-${index + 1}`,
			}));
			forward({ kind: "findings", findings, review: this.id });
		}
		this.#history.push({ role: role.name, round: run.round, result });
		return result;
	}

	async #summary(playbook: Playbook, stoppedByUser: boolean): Promise<void> {
		const { t } = this.#options;
		if (stoppedByUser) this.#say(`${t.teamStopped}\n\n`);
		const reply = await this.#askManager(
			summaryQuestion({ goal: this.#options.goal, playbook, results: this.#history }),
			true,
		);
		const lead = this.#leadRole();
		if (reply !== null && lead !== null) this.#message("lead", lead.name, "", reply.trim());
		if (reply === null) {
			this.#say(
				this.#history
					.map(
						({ role, round, result }) =>
							`**${role}${round > 1 ? ` ↺${round}` : ""}** (${result.status}): ${result.summary}`,
					)
					.join("\n\n"),
			);
		}
		const rows = [...this.#usage.entries()].map(([role, usage]) => {
			const name = this.#options.roles.find((each) => each.id === role)?.name ?? role;
			return `| ${name} | ${(usage.input + usage.cached).toLocaleString(this.#options.lang)} | ${usage.output.toLocaleString(this.#options.lang)} |`;
		});
		if (rows.length > 0)
			this.#say(
				`\n\n| ${t.teamUsageRole} | ${t.teamUsageInput} | ${t.teamUsageOutput} |\n|---|--:|--:|\n${rows.join("\n")}\n`,
			);
	}
}

/** At most this much of each change's diff goes to the roles after it. */
const MAX_EDIT_NOTE = 4000;

/** The changes proposed in the task so far, as the roles after see them. */
export function editsNote(edits: readonly ProposedEdit[]): string {
	return [
		"## Changes proposed so far in this task",
		"A change waiting for the user is not on disk yet: judge it from its diff below, and do not report it missing. One applied is on disk.",
		...edits.map((edit) => {
			const state =
				edit.applied === true
					? "applied"
					: edit.failed !== undefined
						? `failed: ${edit.failed}`
						: "waiting for the user";
			const diff = lineDiff(edit.oldText, edit.newText)
				.filter((line) => line.kind !== " ")
				.map((line) => `${line.kind}${line.text}`)
				.join("\n");
			return `### ${edit.path} (${state})\n${edit.summary}\n\`\`\`diff\n${diff.length > MAX_EDIT_NOTE ? `${diff.slice(0, MAX_EDIT_NOTE)}\n…` : diff}\n\`\`\``;
		}),
	].join("\n\n");
}
