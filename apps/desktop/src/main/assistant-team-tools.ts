/**
 * The tools that let the assistant shape its team when the user asks ("add a
 * security check to the code flow", "let the tester use the fast model"):
 * list the playbooks and roles as they are in force, the sample team
 * included, make or change one, remove one, and set who leads and what the
 * model classes are. Each change is shown and asked about as a settings
 * change is.
 */
import { format } from "../shared/i18n.js";
import type { Mode } from "../shared/mode-config.js";
import { MODE_LABELS } from "../shared/modes.js";
import type {
	FlowNode,
	ModelClass,
	OrchestrationSettings,
	Playbook,
	StoredRole,
} from "../shared/orchestration.js";
import {
	cleanNodes,
	dependenciesOf,
	flowChain,
	givenBinding,
	MODEL_CLASSES,
	MODEL_HELP,
	MODES_FOR_ROLES,
	newTeamId,
	parseBinding,
	parseOrchestration,
	STRATEGIES,
	sampleNamesOf,
	teamOfSettings,
} from "../shared/orchestration.js";
import { pagePermission } from "../shared/settings-pages.js";
import { foldSearch } from "../shared/settings-schema.js";
import { applySettings } from "./assistant-app-tools.js";
import type { KalemTool, ToolContext } from "./assistant-tools.js";
import { registerTools } from "./assistant-tools.js";

const MAX_ITEMS = 40;
const MAX_STEPS = 20;

type Input = Record<string, unknown>;
type Team = ReturnType<typeof teamOfSettings>;

const record = (raw: unknown): Input =>
	typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Input) : {};

const text = (input: Input, key: string): string =>
	typeof input[key] === "string" ? (input[key] as string).trim() : "";

const given = (input: Input, key: string): boolean => typeof input[key] === "string";

const teamNow = (ctx: ToolContext): Team =>
	teamOfSettings(ctx.settings().assistantOrchestration, sampleNamesOf(ctx.t));

/** The one named, by id or name. */
const named = <T extends { readonly id: string; readonly name: string }>(
	items: readonly T[],
	raw: string,
): T | undefined =>
	items.find((item) => item.id === raw.trim()) ??
	items.find((item) => foldSearch(item.name.trim()) === foldSearch(raw.trim()));

const namesOf = (items: readonly { readonly name: string }[]): string =>
	items.map((item) => item.name).join(", ") || "none";

const roleName = (roles: readonly StoredRole[], id: string): string =>
	roles.find((role) => role.id === id)?.name ?? id;

const usedIn = (team: Team, role: string): readonly Playbook[] =>
	team.playbooks.filter((flow) => flow.nodes.some((node) => node.role === role));

function flowBlock(flow: Playbook, roles: readonly StoredRole[]): string {
	const missing = flow.nodes.filter((node) => !roles.some((role) => role.id === node.role));
	return [
		`- ${flow.id} ("${flow.name}"): ${flowChain(flow, roles) || "no steps"}${missing.length > 0 || flow.nodes.length === 0 ? " [not offered: a step's role is gone, or it has no steps]" : ""}`,
		`    description: ${flow.description || "none"}`,
		"    steps:",
		...flow.nodes.map(
			(node, index) =>
				`    ${index + 1}. ${node.id}, role ${node.role}: ${node.task}${node.after === undefined ? "" : ` [waits for: ${node.after.join(", ") || "nothing"}]`}${node.onChanges === undefined ? "" : ` [back_to ${node.onChanges}]`}`,
		),
		`    done_when: ${flow.doneWhen.join(" | ") || "none"}`,
		`    lead ${flow.lead ?? "the team's"}; strategy ${flow.strategy}; max_loops ${flow.maxLoops}; max_tokens ${flow.maxTokens}; approve_plan ${flow.approvePlan}`,
	].join("\n");
}

const roleBlock = (role: StoredRole): string =>
	[
		`- ${role.id} ("${role.name}"): mode ${role.mode}; model ${role.binding || "the conversation's"}${role.fallback === undefined ? "" : `; fallback ${role.fallback.join(", ")}`}`,
		`    instructions: ${role.instructions || "none"}`,
	].join("\n");

/** The steps as given, those with a known id changed only where something is given. */
function stepsFrom(
	raw: readonly unknown[],
	before: readonly FlowNode[],
	roles: readonly StoredRole[],
	problems: string[],
): FlowNode[] {
	const nodes: FlowNode[] = [];
	for (const [index, item] of raw.entries()) {
		const step = record(item);
		const at = `step ${index + 1}`;
		const old = before.find((node) => node.id === text(step, "id"));
		const wantedRole = text(step, "role");
		const role = wantedRole === "" ? old?.role : named(roles, wantedRole)?.id;
		if (role === undefined) {
			problems.push(
				`${at}: ${wantedRole === "" ? "give its role" : `no role "${wantedRole}"`} (roles: ${roles.map((each) => each.id).join(", ")})`,
			);
			continue;
		}
		const task = text(step, "task") || (old?.task ?? "");
		if (task === "") {
			problems.push(`${at}: give its task`);
			continue;
		}
		const taken = [...nodes, ...before].map((node) => node.id);
		const id =
			old !== undefined && !nodes.some((node) => node.id === old.id)
				? old.id
				: newTeamId(text(step, "id") || `step-${index + 1}`, taken);
		let onChanges = old?.onChanges;
		if (step.back_to === null || step.back_to === "") onChanges = undefined;
		else if (typeof step.back_to === "string" || typeof step.back_to === "number") {
			const wanted = String(step.back_to).trim();
			onChanges = (nodes.find((node) => node.id === wanted) ?? nodes[Number(wanted) - 1])?.id;
			if (onChanges === undefined)
				problems.push(`${at}: back_to "${wanted}" is not a step before it (its id or number)`);
		}
		let after = old?.after;
		if (step.parallel === false) after = undefined;
		else if (step.parallel === true) {
			const earlier = nodes.at(-1);
			if (earlier !== undefined) after = dependenciesOf({ nodes } as unknown as Playbook, earlier);
		}
		nodes.push({
			id,
			role,
			task,
			...(after === undefined ? {} : { after }),
			...(onChanges === undefined ? {} : { onChanges }),
		});
	}
	return cleanNodes(nodes);
}

/** What the card shows of a playbook, by field, in the interface's language. */
function flowFields(ctx: ToolContext, flow: Playbook, roles: readonly StoredRole[]) {
	const t = ctx.t;
	return new Map<string, string>([
		[t.teamPlaybookName, flow.name],
		[t.teamPlaybookDescription, flow.description],
		[t.teamDoneWhen, flow.doneWhen.join("; ")],
		[
			t.teamPlaybookLead,
			flow.lead === undefined ? t.teamPlaybookLeadTeam : roleName(roles, flow.lead),
		],
		[t.teamStrategy, flow.strategy === "fixed" ? t.teamStrategyFixed : t.teamStrategyManaged],
		[t.teamMaxLoops, String(flow.maxLoops)],
		[t.teamMaxTokens, String(flow.maxTokens)],
		[t.teamApprovePlan, flow.approvePlan ? t.modeStateOn : t.modeStateOff],
	]);
}

/** A playbook's steps as the card shows them: the chain, before and after, and what is new, changed or gone. */
function stepLines(
	ctx: ToolContext,
	before: Playbook | null,
	after: Playbook,
	roles: readonly StoredRole[],
): string[] {
	const line = (node: FlowNode): string =>
		`${roleName(roles, node.role)}: ${node.task}${node.after === undefined || node === after.nodes[0] ? "" : ` (${ctx.t.teamNodeParallel})`}`;
	const old = new Map((before?.nodes ?? []).map((node) => [node.id, line(node)]));
	const chains = [...(before === null ? [] : [before]), after].map((flow) =>
		flowChain(flow, roles),
	);
	const now = chains.at(-1) ?? "";
	return [
		...(before === null
			? [`${ctx.t.teamNodes}: ${now}`]
			: chains[0] === now
				? []
				: [`− ${chains[0]}`, `+ ${now}`]),
		...after.nodes.flatMap((node) => {
			const was = old.get(node.id);
			if (was === line(node)) return [];
			return was === undefined ? [`+ ${line(node)}`] : [`− ${was}`, `+ ${line(node)}`];
		}),
		...[...old]
			.filter(([id]) => !after.nodes.some((node) => node.id === id))
			.map(([, was]) => `− ${was}`),
	];
}

function roleFields(ctx: ToolContext, role: StoredRole) {
	const t = ctx.t;
	return new Map<string, string>([
		[t.teamRoleName, role.name],
		[t.teamRoleMode, t[MODE_LABELS[role.mode]]],
		[t.teamRoleModelLabel, role.binding || t.teamModelInherit],
		[t.teamRoleInstructions, role.instructions],
	]);
}

/** The lines that differ, "before → after"; a new item's own lines without one before. */
function changedLines(
	before: ReadonlyMap<string, string> | null,
	after: ReadonlyMap<string, string>,
): string[] {
	return [...after].flatMap(([label, value]) => {
		const was = before?.get(label);
		if (was === value || (before === null && value === "")) return [];
		return [
			was === undefined || was === "" ? `${label}: ${value}` : `${label}: ${was} → ${value || "–"}`,
		];
	});
}

/** Asks about the change and keeps the team; what the model is told. */
async function keep(
	ctx: ToolContext,
	tool: string,
	title: string,
	lines: readonly string[],
	change: Partial<Team> & { readonly classes?: OrchestrationSettings["classes"] },
	reason: string,
): Promise<string> {
	const answer = await ctx.approve({
		tool,
		risk: "ui",
		permission: pagePermission("teams"),
		title,
		lines: [...lines],
		...(reason === "" ? {} : { reason: reason.slice(0, 300) }),
	});
	if (!answer.approved)
		return "The user did not allow it: nothing changed. Do not try again unless they ask.";
	const now = teamNow(ctx);
	applySettings(
		ctx,
		{
			assistantOrchestration: parseOrchestration({
				classes: ctx.settings().assistantOrchestration.classes,
				...now,
				...change,
			}),
		},
		title,
	);
	ctx.step({ tool, detail: title });
	return `Done: ${title}. It is used from the next question.`;
}

const REASON = { type: "string", description: "Why, in a few words, in the user's language." };

const TEAM_TOOLS: readonly KalemTool[] = [
	{
		definition: {
			name: "team_list",
			description:
				"Lists the assistant's team in full: its playbooks (the flows: steps, each done by a role, and where work goes back to), its roles (instructions, mode, model), who leads and the model classes. Call it before changing any of them.",
			parameters: { type: "object", properties: {}, required: [] },
		},
		risk: "read",
		available: () => true,
		async run(_input, ctx) {
			const settings = ctx.settings().assistantOrchestration;
			const team = teamNow(ctx);
			ctx.step({ tool: "team_list", detail: "" });
			return [
				...(settings.roles === undefined && settings.playbooks === undefined
					? ["This is the sample team Kalem comes with; the user has not changed it."]
					: []),
				"Playbooks (make or change with team_flow_save, remove with team_delete):",
				...(team.playbooks.length === 0
					? ["  none"]
					: team.playbooks.map((flow) => flowBlock(flow, team.roles))),
				"",
				"Roles (make or change with team_role_save, remove with team_delete):",
				...(team.roles.length === 0 ? ["  none"] : team.roles.map(roleBlock)),
				"",
				`Team lead: ${team.lead ?? "none"}. Model classes: ${MODEL_CLASSES.map((each) => `${each} = ${settings.classes[each] ?? "the conversation's model"}`).join(", ")} (change with team_configure).`,
				`A model is ${MODEL_HELP}.`,
			].join("\n");
		},
	},
	{
		definition: {
			name: "team_flow_save",
			description:
				"Makes a playbook (flow) of the assistant's team, or changes one: give `flow` (id or name) to change it, or leave it out to make one with `name` and `steps`. Only the fields given change; `steps` is the whole new list in order. The user is asked first.",
			parameters: {
				type: "object",
				properties: {
					flow: { type: "string", description: "To change one: its id or name." },
					name: { type: "string" },
					description: { type: "string", description: "What it is for, in a line." },
					steps: {
						type: "array",
						description:
							"Every step in order: { id, role, task, back_to, parallel }. A step already there is named by its id and keeps what is left out. role: a role's id or name; back_to: the earlier step (id or number) that gets the work when this one asks for changes, '' for none; parallel: runs at the same time as the step before.",
						items: { type: "object" },
					},
					done_when: {
						type: "array",
						items: { type: "string" },
						description: "What must hold for the work to be done.",
					},
					lead: { type: "string", description: "The role that leads it; '' for the team's lead." },
					strategy: {
						type: "string",
						enum: [...STRATEGIES],
						description:
							"Who decides where changes go: the playbook (fixed) or the lead (managed).",
					},
					max_loops: { type: "integer", description: "Rounds before asking the user, 0 to 5." },
					max_tokens: { type: "integer", description: "0 for no limit." },
					approve_plan: { type: "boolean", description: "Show the plan before it starts." },
					reason: REASON,
				},
				required: [],
			},
		},
		risk: "ui",
		available: () => true,
		async run(input, ctx) {
			const team = teamNow(ctx);
			const wanted = text(input, "flow");
			const current = wanted === "" ? null : (named(team.playbooks, wanted) ?? null);
			if (wanted !== "" && current === null)
				return `There is no playbook "${wanted}". Playbooks: ${namesOf(team.playbooks)}.`;
			const name = text(input, "name").slice(0, 80);
			const same = name === "" ? undefined : named(team.playbooks, name);
			if (same !== undefined && same.id !== current?.id)
				return `There is a playbook "${same.name}" already: change it with flow "${same.id}", or give another name.`;
			if (current === null) {
				if (name === "") return "Give the new playbook a name.";
				if (team.playbooks.length >= MAX_ITEMS)
					return `The team has ${MAX_ITEMS} playbooks already: remove one first.`;
			}
			const base: Playbook = current ?? {
				id: newTeamId(name, ["auto", ...team.playbooks.map((flow) => flow.id)]),
				name,
				description: "",
				nodes: [],
				doneWhen: [],
				maxLoops: 2,
				maxTokens: 0,
				approvePlan: true,
				strategy: "fixed",
			};
			const problems: string[] = [];
			const steps = Array.isArray(input.steps) ? input.steps : null;
			if (steps !== null && steps.length > MAX_STEPS)
				problems.push(`a playbook has at most ${MAX_STEPS} steps`);
			const nodes =
				steps === null ? base.nodes : stepsFrom(steps, base.nodes, team.roles, problems);
			if (nodes.length === 0 && problems.length === 0) problems.push("give at least one step");
			let lead = base.lead;
			if (given(input, "lead")) {
				lead = text(input, "lead") === "" ? undefined : named(team.roles, text(input, "lead"))?.id;
				if (lead === undefined && text(input, "lead") !== "")
					problems.push(`no role "${text(input, "lead")}" to lead it`);
			}
			const strategy = STRATEGIES.find((each) => each === input.strategy);
			if (given(input, "strategy") && strategy === undefined)
				problems.push(`strategy is one of ${STRATEGIES.join(", ")}`);
			if (problems.length > 0) return `Not changed: ${problems.join("; ")}.`;
			const { lead: _lead, ...rest } = base;
			const [next] =
				parseOrchestration({
					playbooks: [
						{
							...rest,
							...(name === "" ? {} : { name }),
							...(given(input, "description") ? { description: text(input, "description") } : {}),
							nodes,
							...(Array.isArray(input.done_when) ? { doneWhen: input.done_when } : {}),
							...(typeof input.max_loops === "number" ? { maxLoops: input.max_loops } : {}),
							...(typeof input.max_tokens === "number" ? { maxTokens: input.max_tokens } : {}),
							...(typeof input.approve_plan === "boolean"
								? { approvePlan: input.approve_plan }
								: {}),
							...(strategy === undefined ? {} : { strategy }),
							...(lead === undefined ? {} : { lead }),
						},
					],
				}).playbooks ?? [];
			if (next === undefined) return "That playbook cannot be kept: give it a name.";
			if (JSON.stringify(next) === JSON.stringify(current))
				return "Nothing to change: the playbook is already so.";
			const lines = [
				...stepLines(ctx, current, next, team.roles),
				...changedLines(
					current === null ? null : flowFields(ctx, current, team.roles),
					flowFields(ctx, next, team.roles),
				),
			];
			const result = await keep(
				ctx,
				"team_flow_save",
				format(current === null ? ctx.t.approvalFlowAdd : ctx.t.approvalFlowChange, next.name),
				lines,
				{
					playbooks:
						current === null
							? [...team.playbooks, next]
							: team.playbooks.map((flow) => (flow.id === next.id ? next : flow)),
				},
				text(input, "reason"),
			);
			return result.startsWith("Done")
				? `${result} Its id is ${next.id}; the user picks it in the mode menu.`
				: result;
		},
	},
	{
		definition: {
			name: "team_role_save",
			description:
				"Makes a role of the assistant's team, or changes one: give `role` (id or name) to change it, or leave it out to make one with `name` and `instructions`. Only the fields given change. The user is asked first.",
			parameters: {
				type: "object",
				properties: {
					role: { type: "string", description: "To change one: its id or name." },
					name: { type: "string" },
					instructions: { type: "string", description: "What it does; the model is told this." },
					mode: {
						type: "string",
						enum: [...MODES_FOR_ROLES],
						description: "The mode whose tools it works with.",
					},
					model: { type: "string", description: `Who answers: ${MODEL_HELP}.` },
					reason: REASON,
				},
				required: [],
			},
		},
		risk: "ui",
		available: () => true,
		async run(input, ctx) {
			const team = teamNow(ctx);
			const wanted = text(input, "role");
			const current = wanted === "" ? null : (named(team.roles, wanted) ?? null);
			if (wanted !== "" && current === null)
				return `There is no role "${wanted}". Roles: ${namesOf(team.roles)}.`;
			const name = text(input, "name").slice(0, 80);
			const same = name === "" ? undefined : named(team.roles, name);
			if (same !== undefined && same.id !== current?.id)
				return `There is a role "${same.name}" already: change it with role "${same.id}", or give another name.`;
			if (current === null) {
				if (name === "") return "Give the new role a name.";
				if (team.roles.length >= MAX_ITEMS)
					return `The team has ${MAX_ITEMS} roles already: remove one first.`;
			}
			const mode = MODES_FOR_ROLES.find((each) => each === input.mode);
			if (given(input, "mode") && mode === undefined)
				return `Not changed: mode is one of ${MODES_FOR_ROLES.join(", ")}.`;
			const binding = given(input, "model") ? givenBinding(text(input, "model")) : undefined;
			if (binding === null)
				return `Not changed: "${text(input, "model")}" is not a model; give ${MODEL_HELP}.`;
			const base: StoredRole = current ?? {
				id: newTeamId(
					name,
					team.roles.map((role) => role.id),
				),
				name,
				instructions: "",
				mode: "ask" as Mode,
				binding: "",
			};
			const [next] =
				parseOrchestration({
					roles: [
						{
							...base,
							...(name === "" ? {} : { name }),
							...(given(input, "instructions")
								? { instructions: text(input, "instructions") }
								: {}),
							...(mode === undefined ? {} : { mode }),
							...(binding === undefined ? {} : { binding }),
						},
					],
				}).roles ?? [];
			if (next === undefined) return "That role cannot be kept: give it a name.";
			if (JSON.stringify(next) === JSON.stringify(current))
				return "Nothing to change: the role is already so.";
			const result = await keep(
				ctx,
				"team_role_save",
				format(current === null ? ctx.t.approvalRoleAdd : ctx.t.approvalRoleChange, next.name),
				changedLines(current === null ? null : roleFields(ctx, current), roleFields(ctx, next)),
				{
					roles:
						current === null
							? [...team.roles, next]
							: team.roles.map((role) => (role.id === next.id ? next : role)),
				},
				text(input, "reason"),
			);
			return result.startsWith("Done") ? `${result} Its id is ${next.id}.` : result;
		},
	},
	{
		definition: {
			name: "team_delete",
			description:
				"Removes a playbook or a role of the assistant's team, by id or name; the user is asked first. A playbook whose role is removed is not offered until its steps name another.",
			parameters: {
				type: "object",
				properties: {
					kind: { type: "string", enum: ["flow", "role"] },
					name: { type: "string", description: "Its id or name." },
					reason: REASON,
				},
				required: ["kind", "name"],
			},
		},
		risk: "ui",
		available: () => true,
		async run(input, ctx) {
			const team = teamNow(ctx);
			const wanted = text(input, "name");
			if (input.kind === "flow") {
				const flow = named(team.playbooks, wanted);
				if (flow === undefined)
					return `There is no playbook "${wanted}". Playbooks: ${namesOf(team.playbooks)}.`;
				return keep(
					ctx,
					"team_delete",
					format(ctx.t.teamPlaybookRemove, flow.name),
					[flow.description, flowChain(flow, team.roles)].filter((line) => line !== ""),
					{ playbooks: team.playbooks.filter((each) => each.id !== flow.id) },
					text(input, "reason"),
				);
			}
			if (input.kind !== "role") return "kind is flow or role.";
			const role = named(team.roles, wanted);
			if (role === undefined) return `There is no role "${wanted}". Roles: ${namesOf(team.roles)}.`;
			const flows = namesOf(usedIn(team, role.id));
			const used = usedIn(team, role.id).length > 0;
			const result = await keep(
				ctx,
				"team_delete",
				format(ctx.t.teamRoleRemove, role.name),
				used ? [format(ctx.t.teamRoleInUse, flows)] : [],
				{
					roles: team.roles.filter((each) => each.id !== role.id),
					...(team.lead === role.id ? { lead: null } : {}),
				},
				text(input, "reason"),
			);
			return used && result.startsWith("Done")
				? `${result} These playbooks are not offered until their steps name another role: ${flows}.`
				: result;
		},
	},
	{
		definition: {
			name: "team_configure",
			description:
				"Sets which role leads the assistant's team and which model each class (strong, fast, code, local) is; the user is asked first.",
			parameters: {
				type: "object",
				properties: {
					lead: { type: "string", description: "A role's id or name; '' for no lead." },
					classes: {
						type: "object",
						description:
							"By class (strong, fast, code, local): a service and model such as anthropic/claude-haiku-5-5; '' for the conversation's model.",
					},
					reason: REASON,
				},
				required: [],
			},
		},
		risk: "ui",
		available: () => true,
		async run(input, ctx) {
			const t = ctx.t;
			const team = teamNow(ctx);
			const before = ctx.settings().assistantOrchestration.classes;
			const problems: string[] = [];
			const lines: string[] = [];
			let lead = team.lead;
			if (given(input, "lead")) {
				const wanted = text(input, "lead");
				const role = wanted === "" ? undefined : named(team.roles, wanted);
				if (wanted !== "" && role === undefined)
					problems.push(`no role "${wanted}" (roles: ${namesOf(team.roles)})`);
				lead = role?.id ?? null;
			}
			const shownLead = (id: string | null): string =>
				id === null ? t.teamLeadNone : roleName(team.roles, id);
			if (lead !== team.lead)
				lines.push(`${t.teamLeadLabel}: ${shownLead(team.lead)} → ${shownLead(lead)}`);
			const labels: Readonly<Record<ModelClass, string>> = {
				strong: t.teamClassStrong,
				fast: t.teamClassFast,
				code: t.teamClassCode,
				local: t.teamClassLocal,
			};
			const classes: Partial<Record<ModelClass, string>> = { ...before };
			for (const [key, raw] of Object.entries(record(input.classes))) {
				const each = MODEL_CLASSES.find((known) => known === key);
				if (each === undefined || typeof raw !== "string") {
					problems.push(`classes are ${MODEL_CLASSES.join(", ")}, each with a model's name`);
					continue;
				}
				const binding = givenBinding(raw);
				if (binding === null || parseBinding(binding).kind === "class") {
					problems.push(`${each}: "${raw}" is not a service and model`);
					continue;
				}
				if (binding === (before[each] ?? "")) continue;
				if (binding === "") delete classes[each];
				else classes[each] = binding;
				lines.push(
					`${t.teamClassesTitle}, ${labels[each]}: ${before[each] ?? t.teamModelInherit} → ${binding || t.teamModelInherit}`,
				);
			}
			if (problems.length > 0) return `Not changed: ${problems.join("; ")}.`;
			if (lines.length === 0) return "Nothing to change: the team is already so.";
			return keep(
				ctx,
				"team_configure",
				t.approvalTeamChange,
				lines,
				{ lead, classes },
				text(input, "reason"),
			);
		},
	},
];

registerTools(TEAM_TOOLS);
