/**
 * A task run by a team: a playbook's nodes, each by its role's model,
 * along the flow (`shared/orchestration.ts`). The lead role picks the
 * playbook when the user lets it, decides where changes go in a managed
 * playbook, and sums the work up at the end; the user approves the plan
 * and decides when a node is blocked, the loops run out or the budget is
 * spent. The board is the review's checks card: a row for each node run.
 */
import { randomUUID } from "node:crypto";
import type { CheckProgress, ClaudeEvent, TeamGraph } from "../shared/claude.js";
import type { Finding } from "../shared/findings.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type {
	AgentResult,
	AgentRole,
	ClassMap,
	FlowStep,
	ModelBinding,
	Playbook,
} from "../shared/orchestration.js";
import {
	AUTO_TEAM,
	budgetTokens,
	decisionIn,
	dependencies,
	Flow,
	leadInstructions,
	nodeQuestion,
	pickPlaybookQuestion,
	resolveBinding,
	roleInstructions,
	routeQuestion,
	summaryQuestion,
} from "../shared/orchestration.js";
import type { ProviderId } from "../shared/providers.js";
import type { ApprovalAnswer, ApprovalRequest, ToolDefinition } from "../shared/tool-protocol.js";
import type { AgentModel, AgentOutcome, RunnerDeps, Usage } from "./agent-runner.js";
import { addUsage, NO_USAGE, runAgent } from "./agent-runner.js";
import type { ToolResult } from "./assistant-tools.js";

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
	roleSystem(role: AgentRole, tools: readonly ToolDefinition[], api: boolean): string;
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
					if (stream && event.kind === "text") this.#say(event.text);
				},
			},
			this.#options.deps,
		);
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
	): Promise<number | null> {
		const answer = await this.#options.approve({
			tool: "team_decision",
			risk: "ui",
			permission: "team:decision",
			title,
			lines,
			choices,
			everyTime: true,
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
			if (result?.status === "needs_changes" && target !== undefined)
				this.#feedback.set(target, result);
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
		const why = run.result?.question ?? run.result?.summary ?? t.teamNodeFailed;
		if (step.reason === "loops") {
			const choice = await this.#askUser(
				format(t.teamLoopsTitle, role.name),
				[why, ...(run.result?.findings ?? []).map((finding) => `• ${finding.problem}`)],
				[t.teamOneMore, t.teamAccept, t.teamStop],
			);
			if (choice === 0 && run.node.onChanges !== undefined) {
				flow.allowMore();
				flow.loops += 1;
				flow.reopen(run.node.onChanges);
				if (run.result !== null) this.#feedback.set(run.node.onChanges, run.result);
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
		const tools = this.#options.roleTools(role);
		let outcome: AgentOutcome | null = null;
		for (const model of await this.#models(role)) {
			if (this.#options.stopped()) break;
			check.agent = this.#options.label(model);
			delete check.error;
			this.#publish();
			outcome = await runAgent(
				{
					model,
					system: `${this.#options.roleSystem(role, tools, isApi(model.provider))}\n\n${roleInstructions(role)}`,
					question,
					tools,
					run: (name, input) => this.#options.run(name, input),
					wantsResult: true,
					stopped: () => this.#options.stopped(),
					onEvent: (event) => {
						if (event.kind === "step") {
							check.last = { tool: event.tool, detail: event.detail };
							forward(event);
							this.#publish();
						} else if (event.kind === "usage") {
							check.usage = addUsage(check.usage ?? NO_USAGE, event);
							forward(event);
						} else if (event.kind === "edit" || event.kind === "changed") forward(event);
					},
				},
				this.#options.deps,
			);
			this.#count(role.id, outcome.usage);
			// What it did before it failed counts; another model is tried only when this one could not start.
			if (outcome.error === null || outcome.text !== "" || outcome.result !== null) break;
			check.error = outcome.error;
		}
		check.ended = this.#now();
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
