/**
 * Orchestration: work split among roles (a manager, an analyst, a developer,
 * a tester, a reviewer…), each answered by a model of its own, along a
 * playbook whose nodes hand their results on and may send work back (a
 * tester's "needs changes" goes back to the developer). Pure: the main
 * process runs it (`main/task-run.ts`).
 */
import type { Finding } from "./findings.js";
import { parseFinding } from "./findings.js";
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

export interface AgentRole {
	readonly id: string;
	readonly name: string;
	readonly instructions: string;
	/** The mode whose tools it works with. */
	readonly mode: Mode;
	readonly binding: ModelBinding;
	/** Tried in order when its own service cannot be reached. */
	readonly fallback: readonly ModelBinding[];
	readonly builtin: boolean;
}

const RESULT_RULE =
	"End your work by calling submit_result once: status done when your task is finished, needs_changes when the work you checked must be changed (list what in findings), blocked when you cannot go on without the user (say why in question). Put a short summary of what you did or found in summary: the next role reads only that and what you name in artifacts.";

export const BUILTIN_ROLES: readonly AgentRole[] = [
	{
		id: "manager",
		name: "Manager",
		mode: "ask",
		binding: { kind: "class", modelClass: "strong" },
		fallback: [],
		builtin: true,
		instructions:
			"You lead a team of AI agents inside Kalem. You plan the work, decide who does what, read only the summaries the others hand in, and sum the work up for the user at the end. You do not write the document or code yourself.",
	},
	{
		id: "analyst",
		name: "Analyst",
		mode: "write",
		binding: { kind: "class", modelClass: "strong" },
		fallback: [],
		builtin: true,
		instructions:
			"You are the team's analyst. You read the sources (the issue, the pages, the document) and write or fix the software analysis document by the user's template. When findings come back from a review, fix exactly those.",
	},
	{
		id: "reviewer",
		name: "Reviewer",
		mode: "review",
		binding: { kind: "class", modelClass: "fast" },
		fallback: [],
		builtin: true,
		instructions:
			"You are the team's reviewer. You check the analysis document for gaps, contradictions, untestable acceptance criteria and missing error cases. Report each problem as a finding; do not rewrite the document yourself. If it has no real problem, say so with status done.",
	},
	{
		id: "developer",
		name: "Developer",
		mode: "code",
		binding: { kind: "class", modelClass: "code" },
		fallback: [],
		builtin: true,
		instructions:
			"You are the team's developer. You implement what the analysis' acceptance criteria ask for in the user's code folder, proposing each change with propose_edit. When the tester sends findings back, fix exactly those.",
	},
	{
		id: "tester",
		name: "Tester",
		mode: "review",
		binding: { kind: "class", modelClass: "fast" },
		fallback: [],
		builtin: true,
		instructions:
			"You are the team's tester. You check the proposed changes against every acceptance criterion and the error cases, by reading the code and the changes; you do not run commands. Report each criterion that is not met as a finding with status needs_changes; with none, status done.",
	},
];

export const roleInstructions = (role: AgentRole): string =>
	`## Your role: ${role.name}\n${role.instructions}\n\n${RESULT_RULE}`;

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
	/** What must hold for the work to be done, as the manager checks at the end. */
	readonly doneWhen: readonly string[];
	readonly maxLoops: number;
	/** The most tokens the whole task may use; 0 for no limit. */
	readonly maxTokens: number;
	/** The user approves the plan before work starts. */
	readonly approvePlan: boolean;
	readonly strategy: Strategy;
	readonly builtin: boolean;
}

export const BUILTIN_PLAYBOOKS: readonly Playbook[] = [
	{
		id: "analysis",
		name: "Analysis team",
		description: "Analyst writes, reviewer checks, analyst fixes until the review is clean.",
		nodes: [
			{ id: "write", role: "analyst", task: "Write the analysis the user asked for." },
			{
				id: "review",
				role: "reviewer",
				task: "Review the analysis the analyst wrote.",
				onChanges: "write",
			},
		],
		doneWhen: ["The review found no problem of medium or high severity."],
		maxLoops: 2,
		maxTokens: 0,
		approvePlan: true,
		strategy: "fixed",
		builtin: true,
	},
	{
		id: "analysis-to-code",
		name: "Analysis to code",
		description:
			"Analysis and review, then the developer implements it and the tester checks it against the acceptance criteria.",
		nodes: [
			{ id: "write", role: "analyst", task: "Write the analysis the user asked for." },
			{
				id: "review",
				role: "reviewer",
				task: "Review the analysis the analyst wrote.",
				onChanges: "write",
			},
			{
				id: "develop",
				role: "developer",
				task: "Implement the analysis' acceptance criteria in the user's code folder.",
			},
			{
				id: "test",
				role: "tester",
				task: "Check the developer's changes against every acceptance criterion.",
				onChanges: "develop",
			},
		],
		doneWhen: [
			"The review found no problem of medium or high severity.",
			"Every acceptance criterion is met by the proposed changes.",
		],
		maxLoops: 2,
		maxTokens: 0,
		approvePlan: true,
		strategy: "fixed",
		builtin: true,
	},
	{
		id: "code",
		name: "Code team",
		description: "The developer implements what the user asks, the tester checks it.",
		nodes: [
			{ id: "develop", role: "developer", task: "Implement what the user asked for." },
			{
				id: "test",
				role: "tester",
				task: "Check the developer's changes against what the user asked for.",
				onChanges: "develop",
			},
		],
		doneWhen: ["Everything the user asked for is met by the proposed changes."],
		maxLoops: 2,
		maxTokens: 0,
		approvePlan: true,
		strategy: "fixed",
		builtin: true,
	},
	{
		id: "review-board",
		name: "Review board",
		description: "A reviewer and a tester look at the document side by side; the manager sums up.",
		nodes: [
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
		doneWhen: ["Both reviews are in."],
		maxLoops: 0,
		maxTokens: 0,
		approvePlan: false,
		strategy: "fixed",
		builtin: true,
	},
];

/** The choice in the mode picker that runs a playbook; `team:auto` lets the manager pick one. */
export const TEAM_PREFIX = "team:";
export const AUTO_TEAM = "auto";

export const isTeamChoice = (value: unknown): value is string =>
	typeof value === "string" && value.startsWith(TEAM_PREFIX);

export const teamOf = (choice: string): string => choice.slice(TEAM_PREFIX.length);

// --- Settings ------------------------------------------------------------------------

/** What the user changed of a role: its model, and of their own roles everything. */
export interface StoredRole {
	readonly id: string;
	readonly name?: string;
	readonly instructions?: string;
	readonly mode?: Mode;
	readonly binding?: string;
	readonly fallback?: readonly string[];
	readonly enabled?: boolean;
}

export interface StoredPlaybook {
	readonly id: string;
	readonly name?: string;
	readonly description?: string;
	readonly nodes?: readonly FlowNode[];
	readonly doneWhen?: readonly string[];
	readonly maxLoops?: number;
	readonly maxTokens?: number;
	readonly approvePlan?: boolean;
	readonly strategy?: Strategy;
	readonly enabled?: boolean;
}

export interface OrchestrationSettings {
	readonly classes: ClassMap;
	readonly roles: readonly StoredRole[];
	readonly playbooks: readonly StoredPlaybook[];
}

export const DEFAULT_ORCHESTRATION: OrchestrationSettings = {
	classes: {},
	roles: [],
	playbooks: [],
};

const MODES_FOR_ROLES: readonly Mode[] = ["ask", "write", "review", "prompt", "code", "app"];

const text = (value: unknown, max: number): string =>
	typeof value === "string" ? value.trim().slice(0, max) : "";

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const count = (value: unknown, min: number, max: number): number | undefined =>
	typeof value === "number" && Number.isFinite(value)
		? Math.max(min, Math.min(max, Math.round(value)))
		: undefined;

function parseNodes(raw: unknown): FlowNode[] | undefined {
	if (!Array.isArray(raw)) return undefined;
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

/** The orchestration settings as the file holds them, validated. */
export function parseOrchestration(raw: unknown): OrchestrationSettings {
	const given = record(raw);
	const classes: Partial<Record<ModelClass, string>> = {};
	for (const [name, value] of Object.entries(record(given.classes))) {
		if (!isModelClass(name)) continue;
		const binding = parseBinding(value);
		if (binding.kind === "provider") classes[name] = formatBinding(binding);
	}
	const roleIds = new Set<string>();
	const roles = (Array.isArray(given.roles) ? given.roles : [])
		.slice(0, 40)
		.flatMap((item): StoredRole[] => {
			const role = record(item);
			const id = text(role.id, 60);
			if (!ID.test(id) || roleIds.has(id)) return [];
			roleIds.add(id);
			const name = text(role.name, 80);
			const instructions = text(role.instructions, 8000);
			const mode = MODES_FOR_ROLES.find((each) => each === role.mode);
			const fallback = Array.isArray(role.fallback)
				? role.fallback
						.map(parseBinding)
						.filter((binding) => binding.kind !== "inherit")
						.map(formatBinding)
						.slice(0, 3)
				: undefined;
			return [
				{
					id,
					...(name === "" ? {} : { name }),
					...(instructions === "" ? {} : { instructions }),
					...(mode === undefined ? {} : { mode }),
					...(typeof role.binding === "string"
						? { binding: formatBinding(parseBinding(role.binding)) }
						: {}),
					...(fallback === undefined ? {} : { fallback }),
					...(typeof role.enabled === "boolean" ? { enabled: role.enabled } : {}),
				},
			];
		});
	const playbookIds = new Set<string>();
	const playbooks = (Array.isArray(given.playbooks) ? given.playbooks : [])
		.slice(0, 40)
		.flatMap((item): StoredPlaybook[] => {
			const playbook = record(item);
			const id = text(playbook.id, 60);
			if (!ID.test(id) || id === AUTO_TEAM || playbookIds.has(id)) return [];
			playbookIds.add(id);
			const name = text(playbook.name, 80);
			const description = text(playbook.description, 400);
			const nodes = parseNodes(playbook.nodes);
			const doneWhen = Array.isArray(playbook.doneWhen)
				? playbook.doneWhen.map((each) => text(each, 400)).filter((each) => each !== "")
				: undefined;
			const maxLoops = count(playbook.maxLoops, 0, 5);
			const maxTokens = count(playbook.maxTokens, 0, 10_000_000);
			const strategy = STRATEGIES.find((each) => each === playbook.strategy);
			return [
				{
					id,
					...(name === "" ? {} : { name }),
					...(description === "" ? {} : { description }),
					...(nodes === undefined || nodes.length === 0 ? {} : { nodes }),
					...(doneWhen === undefined ? {} : { doneWhen }),
					...(maxLoops === undefined ? {} : { maxLoops }),
					...(maxTokens === undefined ? {} : { maxTokens }),
					...(typeof playbook.approvePlan === "boolean"
						? { approvePlan: playbook.approvePlan }
						: {}),
					...(strategy === undefined ? {} : { strategy }),
					...(typeof playbook.enabled === "boolean" ? { enabled: playbook.enabled } : {}),
				},
			];
		});
	return { classes, roles, playbooks };
}

/** Kalem's roles with the user's changes, then the user's own; those turned off are left out. */
export function resolveRoles(settings: OrchestrationSettings): AgentRole[] {
	const stored = new Map(settings.roles.map((role) => [role.id, role]));
	const apply = (base: AgentRole, change: StoredRole | undefined): AgentRole | null => {
		if (change?.enabled === false) return null;
		if (change === undefined) return base;
		return {
			...base,
			...(change.name === undefined ? {} : { name: change.name }),
			...(change.instructions === undefined ? {} : { instructions: change.instructions }),
			...(change.mode === undefined ? {} : { mode: change.mode }),
			...(change.binding === undefined ? {} : { binding: parseBinding(change.binding) }),
			...(change.fallback === undefined ? {} : { fallback: change.fallback.map(parseBinding) }),
		};
	};
	const builtin = BUILTIN_ROLES.map((role) => apply(role, stored.get(role.id)));
	const own = settings.roles
		.filter((role) => !BUILTIN_ROLES.some((each) => each.id === role.id))
		.filter((role) => role.name !== undefined && role.instructions !== undefined)
		.map((role) =>
			apply(
				{
					id: role.id,
					name: role.name ?? role.id,
					instructions: role.instructions ?? "",
					mode: role.mode ?? "ask",
					binding: { kind: "inherit" },
					fallback: [],
					builtin: false,
				},
				role,
			),
		);
	return [...builtin, ...own].filter((role): role is AgentRole => role !== null);
}

/** Kalem's playbooks with the user's changes, then the user's own; only those whose roles all exist. */
export function resolvePlaybooks(
	settings: OrchestrationSettings,
	roles: readonly AgentRole[] = resolveRoles(settings),
): Playbook[] {
	const stored = new Map(settings.playbooks.map((playbook) => [playbook.id, playbook]));
	const apply = (base: Playbook, change: StoredPlaybook | undefined): Playbook | null => {
		if (change?.enabled === false) return null;
		if (change === undefined) return base;
		const { enabled: _enabled, ...rest } = change;
		return { ...base, ...rest };
	};
	const own = settings.playbooks
		.filter((playbook) => !BUILTIN_PLAYBOOKS.some((each) => each.id === playbook.id))
		.filter((playbook) => playbook.nodes !== undefined)
		.map((playbook) =>
			apply(
				{
					id: playbook.id,
					name: playbook.name ?? playbook.id,
					description: playbook.description ?? "",
					nodes: playbook.nodes ?? [],
					doneWhen: [],
					maxLoops: 2,
					maxTokens: 0,
					approvePlan: true,
					strategy: "fixed",
					builtin: false,
				},
				playbook,
			),
		);
	const known = new Set(roles.map((role) => role.id));
	return [...BUILTIN_PLAYBOOKS.map((playbook) => apply(playbook, stored.get(playbook.id))), ...own]
		.filter((playbook): playbook is Playbook => playbook !== null)
		.filter((playbook) => playbook.nodes.every((node) => known.has(node.role)));
}

/** Settings with one role's change in place of the one kept; a change equal to nothing is dropped. */
export function withRole(
	settings: OrchestrationSettings,
	change: StoredRole,
): OrchestrationSettings {
	const others = settings.roles.filter((role) => role.id !== change.id);
	const kept = Object.keys(change).length > 1;
	return { ...settings, roles: kept ? [...others, change] : others };
}

export function withPlaybook(
	settings: OrchestrationSettings,
	change: StoredPlaybook,
): OrchestrationSettings {
	const others = settings.playbooks.filter((playbook) => playbook.id !== change.id);
	const kept = Object.keys(change).length > 1;
	return { ...settings, playbooks: kept ? [...others, change] : others };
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
