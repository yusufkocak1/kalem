/**
 * Orchestration: work split among roles (a manager, an analyst, a developer,
 * a tester, a reviewer…), each answered by a model of its own, along a
 * playbook whose nodes hand their results on and may send work back (a
 * tester's "needs changes" goes back to the developer). Pure: the main
 * process runs it (`main/task-run.ts`).
 */
import type { Finding } from "./findings.js";
import { parseFinding } from "./findings.js";
import type { Strings } from "./i18n.js";
import type { Mode } from "./mode-config.js";
import type { ProviderId } from "./providers.js";
import { isProvider } from "./providers.js";

export const MODEL_CLASSES = ["strong", "fast", "code", "local"] as const;
export type ModelClass = (typeof MODEL_CLASSES)[number];

export const isModelClass = (value: unknown): value is ModelClass =>
	MODEL_CLASSES.includes(value as ModelClass);

/**
 * Who answers: the conversation's own model (`inherit`), a class the user
 * maps to a model in Settings, or a service and model named outright.
 */
export type ModelBinding =
	| { readonly kind: "inherit" }
	| { readonly kind: "class"; readonly modelClass: ModelClass }
	| { readonly kind: "provider"; readonly provider: ProviderId; readonly model: string };

const INHERIT: ModelBinding = { kind: "inherit" };

/** A binding as the settings keep it: "", "class:fast" or "anthropic/claude-haiku-5-5". */
export function parseBinding(raw: unknown): ModelBinding {
	if (typeof raw !== "string") return INHERIT;
	const text = raw.trim();
	if (text === "" || text === "inherit") return INHERIT;
	if (text.startsWith("class:")) {
		const modelClass = text.slice(6);
		return isModelClass(modelClass) ? { kind: "class", modelClass } : INHERIT;
	}
	const slash = text.indexOf("/");
	const provider = slash === -1 ? text : text.slice(0, slash);
	const model = slash === -1 ? "" : text.slice(slash + 1).trim();
	if (!isProvider(provider) || model.length > 200) return INHERIT;
	return { kind: "provider", provider, model };
}

export function formatBinding(binding: ModelBinding): string {
	if (binding.kind === "inherit") return "";
	if (binding.kind === "class") return `class:${binding.modelClass}`;
	return binding.model === "" ? binding.provider : `${binding.provider}/${binding.model}`;
}

/** What a model given by name may be, for the assistant's tools. */
export const MODEL_HELP =
	"'' for the conversation's model, class:strong, class:fast, class:code or class:local, or a service and model such as anthropic/claude-haiku-5-5";

/** A binding someone gave, as the settings keep it; `null` when it names no model. */
export function givenBinding(raw: string): string | null {
	const given = raw.trim();
	const kept = formatBinding(parseBinding(given));
	return kept === "" && given !== "" && given !== "inherit" ? null : kept;
}

/** What the classes are, as the user mapped them; a class left unmapped is the conversation's model. */
export type ClassMap = Readonly<Partial<Record<ModelClass, string>>>;

/** A binding down to a service and model, or `null` for the conversation's own. */
export function resolveBinding(
	binding: ModelBinding,
	classes: ClassMap,
	seen: ReadonlySet<ModelClass> = new Set(),
): { readonly provider: ProviderId; readonly model: string } | null {
	if (binding.kind === "inherit") return null;
	if (binding.kind === "provider") return { provider: binding.provider, model: binding.model };
	if (seen.has(binding.modelClass)) return null;
	const mapped = parseBinding(classes[binding.modelClass]);
	return resolveBinding(mapped, classes, new Set([...seen, binding.modelClass]));
}

// --- Roles ---------------------------------------------------------------------------

export const RESULT_STATUSES = ["done", "needs_changes", "blocked"] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

/** A role as it works: the user's, with its model read. */
export interface AgentRole {
	readonly id: string;
	readonly name: string;
	readonly instructions: string;
	/** The mode whose tools it works with. */
	readonly mode: Mode;
	readonly binding: ModelBinding;
	/** Tried in order when its own service cannot be reached. */
	readonly fallback: readonly ModelBinding[];
}

const RESULT_RULE =
	"End your work by calling submit_result once: status done when your task is finished, needs_changes when the work you checked must be changed (list what in findings), blocked when you cannot go on without the user (say why in question). Put a short summary of what you did or found in summary: the next role reads only that and what you name in artifacts.";

export const roleInstructions = (role: AgentRole): string =>
	`## Your role: ${role.name}\n${role.instructions}\n\n${RESULT_RULE}`;

/** What the role that leads a task is told: it plans, routes and sums up, and does none of the work. */
export const leadInstructions = (role: AgentRole): string =>
	`## Your role: ${role.name}\n${role.instructions}\n\nYou lead the team for this task: you choose how it is done, decide where work goes when a role asks for changes, and sum the work up for the user. You do not do the work yourself.`;

// --- Playbooks -----------------------------------------------------------------------

export interface FlowNode {
	readonly id: string;
	readonly role: string;
	readonly task: string;
	/** The nodes it waits for; left out, the node before it. */
	readonly after?: readonly string[];
	/** Where a result other than done sends the work: a node before it. */
	readonly onChanges?: string;
}

export const STRATEGIES = ["fixed", "managed"] as const;
export type Strategy = (typeof STRATEGIES)[number];

export interface Playbook {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly nodes: readonly FlowNode[];
	/** What must hold for the work to be done, as the lead checks at the end. */
	readonly doneWhen: readonly string[];
	readonly maxLoops: number;
	/** The most tokens the whole task may use; 0 for no limit. */
	readonly maxTokens: number;
	/** The user approves the plan before work starts. */
	readonly approvePlan: boolean;
	readonly strategy: Strategy;
	/** The role that leads it, in place of the team's lead; none: the team's. */
	readonly lead?: string;
}

/** The choice in the mode picker that runs a playbook; `team:auto` lets the lead pick one. */
export const TEAM_PREFIX = "team:";
export const AUTO_TEAM = "auto";

export const isTeamChoice = (value: unknown): value is string =>
	typeof value === "string" && value.startsWith(TEAM_PREFIX);

export const teamOf = (choice: string): string => choice.slice(TEAM_PREFIX.length);

// --- Settings ------------------------------------------------------------------------

/** A role as the settings keep it: all of it the user's, its model as a binding. */
export interface StoredRole {
	readonly id: string;
	readonly name: string;
	readonly instructions: string;
	readonly mode: Mode;
	readonly binding: string;
	readonly fallback?: readonly string[];
}

/**
 * The teams as the user made them. Roles and playbooks left out are the
 * sample team, until the user changes something: then the lists are theirs.
 */
export interface OrchestrationSettings {
	readonly classes: ClassMap;
	readonly roles?: readonly StoredRole[];
	readonly playbooks?: readonly Playbook[];
	/** The role that leads a task when its playbook names none; none: no role leads. */
	readonly lead?: string | null;
}

export const DEFAULT_ORCHESTRATION: OrchestrationSettings = { classes: {} };

export const MODES_FOR_ROLES: readonly Mode[] = ["ask", "write", "review", "prompt", "code", "app"];

const text = (value: unknown, max: number): string =>
	typeof value === "string" ? value.trim().slice(0, max) : "";

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

export const isTeamId = (value: unknown): value is string =>
	typeof value === "string" && ID.test(value);

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const count = (value: unknown, min: number, max: number): number | undefined =>
	typeof value === "number" && Number.isFinite(value)
		? Math.max(min, Math.min(max, Math.round(value)))
		: undefined;

function parseNodes(raw: unknown): FlowNode[] {
	if (!Array.isArray(raw)) return [];
	const nodes: FlowNode[] = [];
	const seen = new Set<string>();
	for (const item of raw.slice(0, 20)) {
		const node = record(item);
		const id = text(node.id, 60);
		const role = text(node.role, 60);
		const task = text(node.task, 4000);
		if (!ID.test(id) || seen.has(id) || !ID.test(role) || task === "") continue;
		const after = Array.isArray(node.after)
			? node.after.filter((each): each is string => typeof each === "string" && seen.has(each))
			: undefined;
		const onChanges = text(node.onChanges, 60);
		seen.add(id);
		nodes.push({
			id,
			role,
			task,
			...(after === undefined ? {} : { after }),
			...(onChanges !== "" && seen.has(onChanges) && onChanges !== id ? { onChanges } : {}),
		});
	}
	return nodes;
}

function parseRole(raw: unknown): StoredRole | null {
	const role = record(raw);
	const id = text(role.id, 60);
	const name = text(role.name, 80);
	if (!ID.test(id) || name === "") return null;
	const fallback = Array.isArray(role.fallback)
		? role.fallback
				.map(parseBinding)
				.filter((binding) => binding.kind !== "inherit")
				.map(formatBinding)
				.slice(0, 3)
		: [];
	return {
		id,
		name,
		instructions: text(role.instructions, 8000),
		mode: MODES_FOR_ROLES.find((each) => each === role.mode) ?? "ask",
		binding: formatBinding(parseBinding(role.binding)),
		...(fallback.length === 0 ? {} : { fallback }),
	};
}

function parsePlaybook(raw: unknown): Playbook | null {
	const playbook = record(raw);
	const id = text(playbook.id, 60);
	const name = text(playbook.name, 80);
	const nodes = parseNodes(playbook.nodes);
	if (!ID.test(id) || id === AUTO_TEAM || name === "") return null;
	const lead = text(playbook.lead, 60);
	return {
		id,
		name,
		description: text(playbook.description, 400),
		nodes,
		doneWhen: Array.isArray(playbook.doneWhen)
			? playbook.doneWhen
					.map((each) => text(each, 400))
					.filter((each) => each !== "")
					.slice(0, 20)
			: [],
		maxLoops: count(playbook.maxLoops, 0, 5) ?? 2,
		maxTokens: count(playbook.maxTokens, 0, 10_000_000) ?? 0,
		approvePlan: playbook.approvePlan !== false,
		strategy: STRATEGIES.find((each) => each === playbook.strategy) ?? "fixed",
		...(ID.test(lead) ? { lead } : {}),
	};
}

function unique<T extends { readonly id: string }>(items: readonly (T | null)[]): T[] {
	const seen = new Set<string>();
	return items.filter((item): item is T => {
		if (item === null || seen.has(item.id)) return false;
		seen.add(item.id);
		return true;
	});
}

/** The orchestration settings as the file holds them, validated. */
export function parseOrchestration(raw: unknown): OrchestrationSettings {
	const given = record(raw);
	const classes: Partial<Record<ModelClass, string>> = {};
	for (const [name, value] of Object.entries(record(given.classes))) {
		if (!isModelClass(name)) continue;
		const binding = parseBinding(value);
		if (binding.kind === "provider") classes[name] = formatBinding(binding);
	}
	const lead = given.lead === null ? null : text(given.lead, 60);
	return {
		classes,
		...(Array.isArray(given.roles)
			? { roles: unique(given.roles.slice(0, 40).map(parseRole)) }
			: {}),
		...(Array.isArray(given.playbooks)
			? { playbooks: unique(given.playbooks.slice(0, 40).map(parsePlaybook)) }
			: {}),
		...(lead === null ? { lead: null } : ID.test(lead) ? { lead } : {}),
	};
}

/** A sample team to start from, in the interface's language: the user's to change or delete. */
export interface SampleTeam {
	readonly roles: readonly StoredRole[];
	readonly playbooks: readonly Playbook[];
	readonly lead: string;
}

/** The names the sample team is shown with; what the models are told stays in English. */
export interface SampleNames {
	readonly lead: string;
	readonly analyst: string;
	readonly reviewer: string;
	readonly developer: string;
	readonly tester: string;
	readonly analysis: readonly [name: string, description: string];
	readonly analysisToCode: readonly [name: string, description: string];
	readonly code: readonly [name: string, description: string];
	readonly reviewBoard: readonly [name: string, description: string];
}

export const ENGLISH_SAMPLE_NAMES: SampleNames = {
	lead: "Manager",
	analyst: "Analyst",
	reviewer: "Reviewer",
	developer: "Developer",
	tester: "Tester",
	analysis: [
		"Analysis team",
		"The analyst writes, the reviewer checks, until the review is clean.",
	],
	analysisToCode: [
		"Analysis to code",
		"Analysis and review, then the developer implements it and the tester checks it.",
	],
	code: ["Code team", "The developer implements what you ask, the tester checks it."],
	reviewBoard: ["Review board", "A reviewer and a tester look at the document side by side."],
};

/** The sample team's names in the interface's language. */
export function sampleNamesOf(t: Strings): SampleNames {
	return {
		lead: t.teamSampleLead,
		analyst: t.teamSampleAnalyst,
		reviewer: t.teamSampleReviewer,
		developer: t.teamSampleDeveloper,
		tester: t.teamSampleTester,
		analysis: [t.teamSampleAnalysis, t.teamSampleAnalysisHint],
		analysisToCode: [t.teamSampleAnalysisToCode, t.teamSampleAnalysisToCodeHint],
		code: [t.teamSampleCode, t.teamSampleCodeHint],
		reviewBoard: [t.teamSampleReviewBoard, t.teamSampleReviewBoardHint],
	};
}

export function sampleTeam(names: SampleNames = ENGLISH_SAMPLE_NAMES): SampleTeam {
	const playbook = (
		id: string,
		[name, description]: readonly [string, string],
		nodes: readonly FlowNode[],
		doneWhen: readonly string[],
		maxLoops = 2,
		approvePlan = true,
	): Playbook => ({
		id,
		name,
		description,
		nodes,
		doneWhen,
		maxLoops,
		maxTokens: 0,
		approvePlan,
		strategy: "fixed",
	});
	const write = { id: "write", role: "analyst", task: "Write the analysis the user asked for." };
	const review = {
		id: "review",
		role: "reviewer",
		task: "Review the analysis that was written.",
		onChanges: "write",
	};
	return {
		lead: "lead",
		roles: [
			{
				id: "lead",
				name: names.lead,
				mode: "ask",
				binding: "class:strong",
				instructions:
					"You lead a team of AI agents inside Kalem. You read only the summaries the others hand in.",
			},
			{
				id: "analyst",
				name: names.analyst,
				mode: "write",
				binding: "class:strong",
				instructions:
					"You read the sources (the issue, the pages, the document) and write or fix the software analysis document by the user's template. When findings come back from a review, fix exactly those.",
			},
			{
				id: "reviewer",
				name: names.reviewer,
				mode: "review",
				binding: "class:fast",
				instructions:
					"You check the analysis document for gaps, contradictions, untestable acceptance criteria and missing error cases. Report each problem as a finding; do not rewrite the document yourself. If it has no real problem, say so with status done.",
			},
			{
				id: "developer",
				name: names.developer,
				mode: "code",
				binding: "class:code",
				instructions:
					"You implement what the analysis' acceptance criteria ask for in the user's code folder, proposing each change with propose_edit. When findings come back, fix exactly those.",
			},
			{
				id: "tester",
				name: names.tester,
				mode: "review",
				binding: "class:fast",
				instructions:
					"You check the proposed changes against every acceptance criterion and the error cases, by reading the code and the changes; you do not run commands. Report each criterion that is not met as a finding with status needs_changes; with none, status done.",
			},
		],
		playbooks: [
			playbook(
				"analysis",
				names.analysis,
				[write, review],
				["The review found no problem of medium or high severity."],
			),
			playbook(
				"analysis-to-code",
				names.analysisToCode,
				[
					write,
					review,
					{
						id: "develop",
						role: "developer",
						task: "Implement the analysis' acceptance criteria in the user's code folder.",
					},
					{
						id: "test",
						role: "tester",
						task: "Check the changes against every acceptance criterion.",
						onChanges: "develop",
					},
				],
				[
					"The review found no problem of medium or high severity.",
					"Every acceptance criterion is met by the proposed changes.",
				],
			),
			playbook(
				"code",
				names.code,
				[
					{ id: "develop", role: "developer", task: "Implement what the user asked for." },
					{
						id: "test",
						role: "tester",
						task: "Check the changes against what the user asked for.",
						onChanges: "develop",
					},
				],
				["Everything the user asked for is met by the proposed changes."],
			),
			playbook(
				"review-board",
				names.reviewBoard,
				[
					{
						id: "review",
						role: "reviewer",
						task: "Review the document for analysis problems.",
						after: [],
					},
					{
						id: "testability",
						role: "tester",
						task: "Check that every requirement in the document can be tested, and list the test cases it needs.",
						after: [],
					},
				],
				["Both reviews are in."],
				0,
				false,
			),
		],
	};
}

/** The team in force: the user's lists, or the sample team where they have none yet. */
export function teamOfSettings(
	settings: OrchestrationSettings,
	names: SampleNames = ENGLISH_SAMPLE_NAMES,
): { roles: readonly StoredRole[]; playbooks: readonly Playbook[]; lead: string | null } {
	const sample = sampleTeam(names);
	const roles = settings.roles ?? sample.roles;
	const playbooks = settings.playbooks ?? sample.playbooks;
	const lead =
		settings.lead === null
			? null
			: (settings.lead ?? (settings.roles === undefined ? sample.lead : null));
	return {
		roles,
		playbooks,
		lead: lead !== null && roles.some((role) => role.id === lead) ? lead : null,
	};
}

export function toAgentRole(role: StoredRole): AgentRole {
	return {
		id: role.id,
		name: role.name,
		instructions: role.instructions,
		mode: role.mode,
		binding: parseBinding(role.binding),
		fallback: (role.fallback ?? []).map(parseBinding),
	};
}

export function resolveRoles(
	settings: OrchestrationSettings,
	names: SampleNames = ENGLISH_SAMPLE_NAMES,
): AgentRole[] {
	return teamOfSettings(settings, names).roles.map(toAgentRole);
}

/** The playbooks that can run: with a node at least, and every role they name. */
export function resolvePlaybooks(
	settings: OrchestrationSettings,
	names: SampleNames = ENGLISH_SAMPLE_NAMES,
): Playbook[] {
	const team = teamOfSettings(settings, names);
	const known = new Set(team.roles.map((role) => role.id));
	return team.playbooks.filter(
		(playbook) => playbook.nodes.length > 0 && playbook.nodes.every((node) => known.has(node.role)),
	);
}

/** The role that leads a playbook: its own, else the team's; `null` when none does. */
export function leadOf(
	settings: OrchestrationSettings,
	playbook: Playbook | null,
	names: SampleNames = ENGLISH_SAMPLE_NAMES,
): string | null {
	const team = teamOfSettings(settings, names);
	const own = playbook?.lead;
	if (own !== undefined && team.roles.some((role) => role.id === own)) return own;
	return team.lead;
}

/** An id not taken yet, made from a name. */
export function newTeamId(name: string, taken: readonly string[]): string {
	const base =
		name
			.normalize("NFKD")
			.replace(/[\u0300-\u036f]/g, "")
			.replace(/ı/g, "i")
			.replace(/[^A-Za-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40)
			.toLowerCase() || "item"; // kalem-locale-ok: ASCII only by now
	let id = /^[a-z0-9]/.test(base) ? base : `x-${base}`;
	for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
	return id;
}

/** The nodes a node waits for, as the flow reads them: those it names, or the one before it. */
export function dependenciesOf(playbook: Playbook, node: FlowNode): readonly string[] {
	if (node.after !== undefined) return node.after;
	const index = playbook.nodes.findIndex((each) => each.id === node.id);
	const before = playbook.nodes[index - 1];
	return before === undefined ? [] : [before.id];
}

/** Nodes after a move or a removal: what each waits for and sends back to is still before it. */
export function cleanNodes(nodes: readonly FlowNode[]): FlowNode[] {
	return nodes.map((node, index) => {
		const before = new Set(nodes.slice(0, index).map((each) => each.id));
		const { after, onChanges, ...rest } = node;
		const left = after?.filter((id) => before.has(id));
		// All it waited for is gone: it waits for the node before it, rather than for nothing.
		const kept = after !== undefined && after.length > 0 && left?.length === 0 ? undefined : left;
		return {
			...rest,
			...(index > 0 && kept !== undefined ? { after: kept } : {}),
			...(onChanges !== undefined && before.has(onChanges) ? { onChanges } : {}),
		};
	});
}

/** A playbook in a line: "Analyst → Reviewer ↺ Analyst". */
export function flowChain(playbook: Playbook, roles: readonly StoredRole[]): string {
	const roleName = (id: string): string => roles.find((role) => role.id === id)?.name ?? id;
	return playbook.nodes
		.map((node) => {
			const back = playbook.nodes.find((each) => each.id === node.onChanges);
			return `${roleName(node.role)}${back === undefined ? "" : ` ↺ ${roleName(back.role)}`}`;
		})
		.join(" → ");
}

// --- Results -------------------------------------------------------------------------

export interface AgentResult {
	readonly status: ResultStatus;
	readonly summary: string;
	readonly artifacts: readonly string[];
	readonly findings: readonly Finding[];
	readonly question?: string;
}

export const SUBMIT_RESULT = "submit_result";

export const RESULT_FENCE = "kalem-result";

/** A result as a model gave it (the tool's input, or a fenced block); `null` when it is not one. */
export function parseResult(raw: unknown): AgentResult | null {
	const given = record(raw);
	const status = RESULT_STATUSES.find((each) => each === given.status);
	const summary = text(given.summary, 4000);
	if (status === undefined || summary === "") return null;
	const artifacts = Array.isArray(given.artifacts)
		? given.artifacts
				.map((each) => (typeof each === "string" ? text(each, 300) : text(record(each).title, 300)))
				.filter((each) => each !== "")
				.slice(0, 30)
		: [];
	const findings = Array.isArray(given.findings)
		? given.findings.flatMap((item, index): Finding[] => {
				const finding = record(item);
				const problem = finding.problem ?? finding.message ?? finding.text;
				const parsed = parseFinding({ ...finding, problem }, index);
				return parsed === null ? [] : [parsed];
			})
		: [];
	const question = text(given.question, 1000);
	return {
		status,
		summary,
		artifacts,
		findings: findings.slice(0, 50),
		...(question === "" ? {} : { question }),
	};
}

/** The result a reply wrote in a ```kalem-result block, for a model that could not call the tool. */
export function resultInText(reply: string): AgentResult | null {
	const pattern = new RegExp(`\`\`\`${RESULT_FENCE}\\s*\\n([\\s\\S]*?)\\n\`\`\``, "g");
	let last: AgentResult | null = null;
	for (const match of reply.matchAll(pattern)) {
		try {
			last = parseResult(JSON.parse(match[1] ?? "")) ?? last;
		} catch {}
	}
	return last;
}

/** A reply without a result: done, with its text as the summary. */
export function resultOf(reply: string): AgentResult {
	const found = resultInText(reply);
	if (found !== null) return found;
	const plain = reply.trim();
	return {
		status: "done",
		summary: plain === "" ? "(no answer)" : plain.slice(0, 4000),
		artifacts: [],
		findings: [],
	};
}

/** The tool an agent asks a teammate with; the answer comes back as its result. */
export const ASK_TEAMMATE = "ask_teammate";

/** Questions one task may ask between its agents, and one agent in one run. */
export const MAX_TEAM_QUESTIONS = 8;
export const MAX_NODE_QUESTIONS = 3;

/** What an agent is told about its teammates, when it has any to ask. */
export function teammatesNote(
	roles: readonly { readonly name: string; readonly instructions: string }[],
): string {
	return [
		"## Your teammates",
		`You can ask one of them with ${ASK_TEAMMATE} when you need what only they know (what the analyst meant by a criterion, how the developer built something). Ask only when it saves real work or a wrong guess; a few questions at most. Each answers from what it handed in and knows; it does not do your work.`,
		...roles.map(
			(role) => `- ${role.name}: ${role.instructions.split("\n")[0]?.slice(0, 160) ?? ""}`,
		),
	].join("\n");
}

/** What a teammate is asked: the task, what it handed in, and the question. */
export function teammateQuestion(options: {
	readonly goal: string;
	readonly from: string;
	readonly question: string;
	readonly handedIn: readonly AgentResult[];
}): string {
	return [
		`## The user's request\n${options.goal}`,
		options.handedIn.length === 0
			? "You have not worked on this task yet."
			: `## What you handed in\n${options.handedIn.map((result) => result.summary).join("\n\n")}`,
		`## ${options.from} asks you\n${options.question}`,
		"Answer it directly and briefly, from what you know. Do not call any tool, and do not do their work.",
	].join("\n\n");
}

export const BLOCK_RESULT_RULE = `You cannot call submit_result here: end your reply with a block instead, exactly like this:\n\`\`\`${RESULT_FENCE}\n{"status": "done", "summary": "…", "findings": [{"severity": "high", "section": "…", "problem": "…", "suggestion": "…"}]}\n\`\`\``;

// --- Flow ----------------------------------------------------------------------------

export type NodeStatus = "waiting" | "running" | ResultStatus | "failed" | "skipped";

export interface NodeRun {
	readonly node: FlowNode;
	status: NodeStatus;
	/** How many times it ran. */
	round: number;
	result: AgentResult | null;
}

/** Where a task stands after a node's result. */
export type FlowStep =
	| { readonly kind: "run"; readonly nodes: readonly string[] }
	| { readonly kind: "done" }
	| { readonly kind: "ask-user"; readonly reason: "blocked" | "loops"; readonly node: string };

/** The nodes a node waits for: those it names, or the one before it. */
export function dependencies(playbook: Playbook, node: FlowNode): readonly string[] {
	if (node.after !== undefined) return node.after;
	const index = playbook.nodes.findIndex((each) => each.id === node.id);
	const before = playbook.nodes[index - 1];
	return before === undefined ? [] : [before.id];
}

/** The nodes that come after one, directly or through others. */
export function downstream(playbook: Playbook, id: string): Set<string> {
	const found = new Set<string>();
	let grew = true;
	while (grew) {
		grew = false;
		for (const node of playbook.nodes) {
			if (found.has(node.id) || node.id === id) continue;
			if (dependencies(playbook, node).some((each) => each === id || found.has(each))) {
				found.add(node.id);
				grew = true;
			}
		}
	}
	return found;
}

/** A playbook's run: which nodes are ready, and where a result sends the work. */
export class Flow {
	readonly playbook: Playbook;
	readonly runs: Map<string, NodeRun>;
	loops = 0;

	constructor(playbook: Playbook) {
		this.playbook = playbook;
		this.runs = new Map(
			playbook.nodes.map((node) => [node.id, { node, status: "waiting", round: 0, result: null }]),
		);
	}

	/** The nodes whose turn it is: waiting, with all they wait for done. */
	ready(): string[] {
		return this.playbook.nodes
			.filter((node) => this.runs.get(node.id)?.status === "waiting")
			.filter((node) =>
				dependencies(this.playbook, node).every((each) => {
					const status = this.runs.get(each)?.status;
					return status === "done" || status === "skipped";
				}),
			)
			.map((node) => node.id);
	}

	start(id: string): void {
		const run = this.#run(id);
		run.status = "running";
		run.round += 1;
		run.result = null;
	}

	/**
	 * A node's result: what runs next. `sendBack`, when the manager chose,
	 * overrides where needs_changes goes (`null` accepts the work as it is).
	 */
	finish(id: string, result: AgentResult | null, sendBack?: string | null): FlowStep {
		const run = this.#run(id);
		run.result = result;
		if (result === null) {
			run.status = "failed";
			return { kind: "ask-user", reason: "blocked", node: id };
		}
		run.status = result.status;
		if (result.status === "blocked") return { kind: "ask-user", reason: "blocked", node: id };
		if (result.status === "needs_changes") {
			const target = sendBack === undefined ? run.node.onChanges : (sendBack ?? undefined);
			if (target === undefined || !this.runs.has(target)) {
				run.status = "done";
			} else if (this.loops >= this.playbook.maxLoops) {
				return { kind: "ask-user", reason: "loops", node: id };
			} else {
				this.loops += 1;
				this.reopen(target);
			}
		}
		return this.next();
	}

	/** The work goes back to a node: it and everything after it run again. */
	reopen(target: string): void {
		for (const each of [target, ...downstream(this.playbook, target)]) {
			const again = this.runs.get(each);
			if (again !== undefined && again.status !== "running") again.status = "waiting";
		}
	}

	/** One more round, after the user allowed it: the loop limit counts again from here. */
	allowMore(): void {
		this.loops = 0;
	}

	next(): FlowStep {
		const ready = this.ready();
		if (ready.length > 0) return { kind: "run", nodes: ready };
		const busy = [...this.runs.values()].some((run) => run.status === "running");
		return busy ? { kind: "run", nodes: [] } : { kind: "done" };
	}

	/** The nodes a needs_changes result of this node may send the work back to: those before it. */
	targets(id: string): string[] {
		const index = this.playbook.nodes.findIndex((node) => node.id === id);
		return this.playbook.nodes.slice(0, Math.max(0, index)).map((node) => node.id);
	}

	#run(id: string): NodeRun {
		const run = this.runs.get(id);
		if (run === undefined) throw new Error(`No node ${id}`);
		return run;
	}
}

/** What a node is given: the goal, its task, and what the nodes before it handed in. */
export function nodeQuestion(options: {
	readonly goal: string;
	readonly node: FlowNode;
	readonly round: number;
	readonly earlier: readonly { readonly role: string; readonly result: AgentResult }[];
	readonly feedback: AgentResult | null;
}): string {
	const parts = [`## The user's request\n${options.goal}`, `## Your task\n${options.node.task}`];
	if (options.earlier.length > 0) {
		parts.push(
			[
				"## What the team handed in before you",
				...options.earlier.map(
					({ role, result }) =>
						`### ${role} (${result.status})\n${result.summary}${
							result.artifacts.length === 0 ? "" : `\nArtifacts: ${result.artifacts.join(", ")}`
						}`,
				),
			].join("\n\n"),
		);
	}
	if (options.feedback !== null && options.round > 1) {
		parts.push(
			[
				`## Round ${options.round}: fix what came back`,
				options.feedback.summary,
				...options.feedback.findings.map((finding) => `- [${finding.severity}] ${finding.problem}`),
			].join("\n"),
		);
	}
	return parts.join("\n\n");
}

/** The tokens a usage counts against a budget: cached input is cheap and counts a tenth. */
export const budgetTokens = (usage: {
	readonly input: number;
	readonly output: number;
	readonly cached: number;
}): number => usage.input + usage.output + Math.round(usage.cached / 10);

// --- Manager -------------------------------------------------------------------------

export const DECISION_FENCE = "kalem-decision";

/** What the manager decided, read from its reply's block. */
export interface ManagerDecision {
	readonly playbook?: string;
	readonly sendBack?: string | null;
	readonly note: string;
}

export function decisionIn(reply: string): ManagerDecision | null {
	const pattern = new RegExp(`\`\`\`${DECISION_FENCE}\\s*\\n([\\s\\S]*?)\\n\`\`\``);
	const match = pattern.exec(reply);
	if (match === null) return null;
	try {
		const given = record(JSON.parse(match[1] ?? ""));
		const note = text(given.note, 1000);
		return {
			...(typeof given.playbook === "string" ? { playbook: text(given.playbook, 60) } : {}),
			...(given.sendBack === null
				? { sendBack: null }
				: typeof given.sendBack === "string"
					? { sendBack: text(given.sendBack, 60) }
					: {}),
			note,
		};
	} catch {
		return null;
	}
}

/** The manager's question: which playbook fits the request. */
export function pickPlaybookQuestion(goal: string, playbooks: readonly Playbook[]): string {
	return [
		`## The user's request\n${goal}`,
		"## The playbooks your team can run",
		...playbooks.map((playbook) => `- ${playbook.id}: ${playbook.name}. ${playbook.description}`),
		`Pick the one that fits the request best. Answer with one line saying why, then a block:\n\`\`\`${DECISION_FENCE}\n{"playbook": "<id>", "note": "<why, in the user's language>"}\n\`\`\``,
	].join("\n\n");
}

/** The manager's question after a node asked for changes: send the work back, or accept it. */
export function routeQuestion(options: {
	readonly goal: string;
	readonly node: FlowNode;
	readonly role: string;
	readonly result: AgentResult;
	readonly targets: readonly {
		readonly id: string;
		readonly role: string;
		readonly task: string;
	}[];
	readonly loops: number;
	readonly maxLoops: number;
}): string {
	return [
		`## The user's request\n${options.goal}`,
		`## ${options.role} asks for changes (${options.loops}/${options.maxLoops} rounds used)`,
		options.result.summary,
		...options.result.findings.map((finding) => `- [${finding.severity}] ${finding.problem}`),
		"## Who can fix it",
		...options.targets.map((target) => `- ${target.id} (${target.role}): ${target.task}`),
		`Decide: send the work back to one of them, or accept it as it is when the findings are minor. Answer with one line, then a block:\n\`\`\`${DECISION_FENCE}\n{"sendBack": "<id or null>", "note": "<why, in the user's language>"}\n\`\`\``,
	].join("\n\n");
}

/** The manager's question at the end: sum the work up for the user. */
export function summaryQuestion(options: {
	readonly goal: string;
	readonly playbook: Playbook;
	readonly results: readonly {
		readonly role: string;
		readonly round: number;
		readonly result: AgentResult;
	}[];
}): string {
	return [
		`## The user's request\n${options.goal}`,
		"## What the team did",
		...options.results.map(
			({ role, round, result }) =>
				`### ${role}${round > 1 ? ` (round ${round})` : ""}: ${result.status}\n${result.summary}${
					result.findings.length === 0
						? ""
						: `\n${result.findings.map((finding) => `- [${finding.severity}] ${finding.problem}`).join("\n")}`
				}`,
		),
		options.playbook.doneWhen.length === 0
			? ""
			: `## Done when\n${options.playbook.doneWhen.map((each) => `- ${each}`).join("\n")}`,
		"Sum the work up for the user in their language: what was done, what is open, and for each done-when line whether it holds. Be short. Do not call any tool.",
	]
		.filter((part) => part !== "")
		.join("\n\n");
}
