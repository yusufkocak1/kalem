/**
 * The teams in Settings → Modes: which model each class means, the roles
 * (all of them the user's: added, renamed, changed, deleted), the role that
 * leads, and the playbooks with their steps. Until the user changes
 * something it is the sample team; from then on the lists are theirs.
 * Every change is saved at once.
 */
import type { Settings } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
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
	formatBinding,
	MODEL_CLASSES,
	MODES_FOR_ROLES,
	newTeamId,
	parseOrchestration,
	STRATEGIES,
	sampleNamesOf,
	sampleTeam,
	teamOfSettings,
} from "../shared/orchestration.js";
import type { AssistantConfig, ProviderId } from "../shared/providers.js";
import {
	isCli,
	PROVIDER_INFO,
	PROVIDERS,
	providerLabel,
	SUGGESTED_MODELS,
} from "../shared/providers.js";
import { el } from "./dom.js";

export interface BindingChoice {
	readonly value: string;
	readonly label: string;
}

const CLASS_LABELS: Readonly<Record<ModelClass, keyof Strings>> = {
	strong: "teamClassStrong",
	fast: "teamClassFast",
	code: "teamClassCode",
	local: "teamClassLocal",
};

/** The services that can answer now, each with its model (Claude Code's aliases each). */
export function providerChoices(t: Strings, config: AssistantConfig | null): BindingChoice[] {
	if (config === null) return [];
	return PROVIDERS.flatMap((id: ProviderId): BindingChoice[] => {
		const info = PROVIDER_INFO[id];
		const connection = config.connections[id];
		const ready = isCli(info) || !info.needsKey || connection.hasKey;
		if (!ready || (!isCli(info) && connection.model === "")) return [];
		const name = providerLabel(t, id);
		const models = [...new Set([connection.model, ...(SUGGESTED_MODELS[id] ?? [])])].filter(
			(model) => model !== "" || isCli(info),
		);
		return (models.length === 0 ? [""] : models).map((model) => ({
			value: formatBinding({ kind: "provider", provider: id, model }),
			label: model === "" ? name : `${name} · ${model}`,
		}));
	});
}

/** Every choice for a step or role: the conversation's model, a class, or a service and model. */
export function bindingChoices(t: Strings, config: AssistantConfig | null): BindingChoice[] {
	return [
		{ value: "", label: t.teamModelInherit },
		...MODEL_CLASSES.map((each) => ({
			value: `class:${each}`,
			label: format(t.teamModelClass, t[CLASS_LABELS[each]]),
		})),
		...providerChoices(t, config),
	];
}

function select(
	choices: readonly BindingChoice[],
	value: string,
	label: string,
	onChange: (value: string) => void,
): HTMLSelectElement {
	const element = el("select", {
		class: "publish-input team-select",
		attrs: { "aria-label": label },
		children: choices.map((choice) =>
			el("option", { text: choice.label, attrs: { value: choice.value } }),
		),
	});
	element.value = value;
	element.addEventListener("change", () => onChange(element.value));
	return element;
}

/** A select of choices, with the one kept added when it is not among them (a service now gone). */
export function bindingSelect(
	choices: readonly BindingChoice[],
	value: string,
	label: string,
	onChange: (value: string) => void,
): HTMLSelectElement {
	const all = choices.some((choice) => choice.value === value)
		? choices
		: [...choices, { value, label: value }];
	return select(all, value, label, onChange);
}

export interface TeamEditorOptions {
	readonly t: Strings;
	settings(): Settings;
	update(patch: Partial<Settings>): void;
	config(): Promise<AssistantConfig>;
}

interface Team {
	readonly roles: readonly StoredRole[];
	readonly playbooks: readonly Playbook[];
	readonly lead: string | null;
}

/** The nodes a node waits for, as the flow reads them: those it names, or the one before it. */
function dependenciesOf(playbook: Playbook, node: FlowNode): readonly string[] {
	if (node.after !== undefined) return node.after;
	const index = playbook.nodes.findIndex((each) => each.id === node.id);
	const before = playbook.nodes[index - 1];
	return before === undefined ? [] : [before.id];
}

/** Nodes after a move or a removal: what each waits for and sends back to is still before it. */
function cleanNodes(nodes: readonly FlowNode[]): FlowNode[] {
	return nodes.map((node, index) => {
		const before = new Set(nodes.slice(0, index).map((each) => each.id));
		const { after, onChanges, ...rest } = node;
		const kept = after?.filter((id) => before.has(id));
		return {
			...rest,
			...(index > 0 && kept !== undefined ? { after: kept } : {}),
			...(onChanges !== undefined && before.has(onChanges) ? { onChanges } : {}),
		};
	});
}

export function createTeamEditor(options: TeamEditorOptions): {
	readonly element: HTMLElement;
	refresh(): void;
} {
	const { t } = options;
	const names = sampleNamesOf(t);
	let config: AssistantConfig | null = null;
	/** The playbooks and the roles open for editing, by id. */
	const open = new Set<string>();
	const openRoles = new Set<string>();
	const element = el("div", { class: "settings-block team-editor" });

	const current = (): OrchestrationSettings => options.settings().assistantOrchestration;
	const team = (): Team => teamOfSettings(current(), names);
	const isSample = (): boolean =>
		current().roles === undefined && current().playbooks === undefined;
	const save = (next: Partial<Team> & { classes?: OrchestrationSettings["classes"] }): void => {
		const now = team();
		options.update({
			assistantOrchestration: {
				classes: next.classes ?? current().classes,
				roles: next.roles ?? now.roles,
				playbooks: next.playbooks ?? now.playbooks,
				lead: next.lead === undefined ? now.lead : next.lead,
			},
		});
		draw();
	};

	function field(label: string, control: HTMLElement, wide = false): HTMLElement {
		return el("label", {
			class: `mode-field${wide ? " team-wide" : ""}`,
			children: [el("span", { class: "mode-label", text: label }), control],
		});
	}

	/** A text box saved when the user leaves it, so typing does not redraw the page. */
	function textBox(
		value: string,
		label: string,
		onChange: (value: string) => void,
		rows = 0,
	): HTMLInputElement | HTMLTextAreaElement {
		const box =
			rows === 0
				? el("input", { class: "publish-input", attrs: { type: "text", "aria-label": label } })
				: el("textarea", {
						class: "publish-input mode-step-text",
						attrs: { rows: String(rows), "aria-label": label },
					});
		box.value = value;
		box.addEventListener("change", () => onChange(box.value.trim()));
		return box;
	}

	function numberBox(
		value: number,
		min: number,
		max: number,
		label: string,
		onChange: (value: number) => void,
	): HTMLInputElement {
		const box = el("input", {
			class: "publish-input mode-number",
			attrs: { type: "number", min: String(min), max: String(max), "aria-label": label },
		});
		box.value = String(value);
		box.addEventListener("change", () =>
			onChange(Math.max(min, Math.min(max, Math.round(Number(box.value) || 0)))),
		);
		return box;
	}

	function button(
		text: string,
		run: () => void,
		kind = "assistant-link",
		label?: string,
	): HTMLButtonElement {
		const element = el("button", {
			class: kind,
			text,
			attrs: {
				type: "button",
				...(label === undefined ? {} : { "aria-label": label, title: label }),
			},
		});
		element.addEventListener("click", run);
		return element;
	}

	function check(checked: boolean, label: string, onChange: (on: boolean) => void): HTMLElement {
		const box = el("input", { attrs: { type: "checkbox" } });
		box.checked = checked;
		box.addEventListener("change", () => onChange(box.checked));
		return el("label", { class: "settings-check", children: [box, label] });
	}

	function classesSection(): HTMLElement {
		const providers = providerChoices(t, config);
		return el("div", {
			class: "mode-section",
			children: [
				el("h4", { text: t.teamClassesTitle }),
				el("p", { class: "mode-section-hint", text: t.teamClassesHint }),
				el("div", {
					class: "team-options",
					children: MODEL_CLASSES.map((each) =>
						field(
							t[CLASS_LABELS[each]],
							bindingSelect(
								[{ value: "", label: t.teamModelInherit }, ...providers],
								current().classes[each] ?? "",
								t[CLASS_LABELS[each]],
								(value) => {
									const classes = { ...current().classes };
									if (value === "") delete classes[each];
									else classes[each] = value;
									save({ classes });
								},
							),
						),
					),
				}),
			],
		});
	}

	function changeRole(id: string, change: Partial<StoredRole>): void {
		save({ roles: team().roles.map((role) => (role.id === id ? { ...role, ...change } : role)) });
	}

	function roleRow(role: StoredRole, team: Team, choices: readonly BindingChoice[]): HTMLElement {
		const usedIn = team.playbooks
			.filter((playbook) => playbook.nodes.some((node) => node.role === role.id))
			.map((playbook) => playbook.name);
		const leads = role.id === team.lead;
		const model = choices.find((choice) => choice.value === role.binding)?.label ?? role.binding;
		const details = el("details", {
			class: "team-row",
			attrs: { "data-role": role.id, ...(leads ? { "data-lead": "" } : {}) },
			children: [
				el("summary", {
					children: [
						el("strong", { text: role.name }),
						...(leads ? [el("span", { class: "mode-badge", text: t.teamLeadLabel })] : []),
						el("span", {
							class: "team-chain",
							text: `${t[MODE_LABELS[role.mode]]} · ${model}`,
						}),
					],
				}),
				el("div", {
					class: "team-options",
					children: [
						field(
							t.teamRoleName,
							textBox(role.name, t.teamRoleName, (value) => {
								if (value !== "") changeRole(role.id, { name: value });
							}),
						),
						field(
							t.teamRoleMode,
							select(
								MODES_FOR_ROLES.map((mode) => ({ value: mode, label: t[MODE_LABELS[mode]] })),
								role.mode,
								t.teamRoleMode,
								(value) => changeRole(role.id, { mode: value as Mode }),
							),
						),
						field(
							t.teamRoleModelLabel,
							bindingSelect(choices, role.binding, format(t.teamRoleModel, role.name), (value) =>
								changeRole(role.id, { binding: value }),
							),
						),
					],
				}),
				field(
					t.teamRoleInstructions,
					textBox(
						role.instructions,
						t.teamRoleInstructions,
						(value) => changeRole(role.id, { instructions: value }),
						3,
					),
					true,
				),
				...(usedIn.length === 0
					? []
					: [
							el("p", {
								class: "mode-section-hint",
								text: format(t.teamRoleInUse, usedIn.join(", ")),
							}),
						]),
				button(format(t.teamRoleRemove, role.name), () => {
					openRoles.delete(role.id);
					save({
						roles: team.roles.filter((each) => each.id !== role.id),
						...(leads ? { lead: null } : {}),
					});
				}),
			],
		});
		details.open = openRoles.has(role.id);
		details.addEventListener("toggle", () => {
			if (details.open) openRoles.add(role.id);
			else openRoles.delete(role.id);
		});
		return details;
	}

	function rolesSection(): HTMLElement {
		const now = team();
		const choices = bindingChoices(t, config);
		return el("div", {
			class: "mode-section",
			children: [
				el("h4", { text: t.teamRolesTitle }),
				el("p", { class: "mode-section-hint", text: t.teamRolesHint }),
				field(
					t.teamLeadLabel,
					select(
						[
							{ value: "", label: t.teamLeadNone },
							...now.roles.map((role) => ({ value: role.id, label: role.name })),
						],
						now.lead ?? "",
						t.teamLeadLabel,
						(value) => save({ lead: value === "" ? null : value }),
					),
				),
				el("p", { class: "mode-section-hint", text: t.teamLeadHint }),
				el("div", {
					class: "team-list",
					children: now.roles.map((role) => roleRow(role, now, choices)),
				}),
				button(`+ ${t.teamRoleAdd}`, () => {
					const name = t.teamRoleNew;
					const id = newTeamId(
						name,
						team().roles.map((role) => role.id),
					);
					openRoles.add(id);
					save({
						roles: [...team().roles, { id, name, instructions: "", mode: "ask", binding: "" }],
					});
				}),
			],
		});
	}

	function changePlaybook(id: string, change: Partial<Playbook>): void {
		save({
			playbooks: team().playbooks.map((playbook) =>
				playbook.id === id ? { ...playbook, ...change } : playbook,
			),
		});
	}

	/** A playbook with one of its fields left out (its lead, a node's `onChanges`). */
	function withoutLead(playbook: Playbook): Playbook {
		const { lead: _lead, ...rest } = playbook;
		return rest;
	}

	function nodeRow(
		playbook: Playbook,
		node: FlowNode,
		index: number,
		roles: readonly StoredRole[],
	): HTMLElement {
		const setNodes = (nodes: readonly FlowNode[]): void => changePlaybook(playbook.id, { nodes });
		const before = playbook.nodes.slice(0, index);
		const roleName = (id: string): string => roles.find((role) => role.id === id)?.name ?? id;
		const replace = (next: FlowNode): void =>
			setNodes(playbook.nodes.map((each) => (each.id === node.id ? next : each)));
		const { after: _after, onChanges: _onChanges, ...plain } = node;
		const earlier = playbook.nodes[index - 1];
		return el("li", {
			class: "team-node",
			attrs: { "data-node": node.id },
			children: [
				el("span", { class: "mode-step-number", text: String(index + 1) }),
				el("div", {
					class: "team-options",
					children: [
						field(
							t.teamNodeRole,
							bindingSelect(
								roles.map((role) => ({ value: role.id, label: role.name })),
								node.role,
								t.teamNodeRole,
								(value) => replace({ ...node, role: value }),
							),
						),
						field(
							t.teamNodeTask,
							textBox(node.task, t.teamNodeTask, (value) => {
								if (value !== "") replace({ ...node, task: value });
							}),
							true,
						),
						field(
							t.teamNodeBack,
							select(
								[
									{ value: "", label: t.teamNodeBackNone },
									...before.map((each, at) => ({
										value: each.id,
										label: `${at + 1}. ${roleName(each.role)}`,
									})),
								],
								node.onChanges ?? "",
								t.teamNodeBack,
								(value) =>
									replace({
										...plain,
										...(node.after === undefined ? {} : { after: node.after }),
										...(value === "" ? {} : { onChanges: value }),
									}),
							),
						),
						...(earlier === undefined
							? []
							: [
									check(node.after !== undefined, t.teamNodeParallel, (on) =>
										replace({
											...plain,
											...(node.onChanges === undefined ? {} : { onChanges: node.onChanges }),
											...(on ? { after: [...dependenciesOf(playbook, earlier)] } : {}),
										}),
									),
								]),
					],
				}),
				el("span", {
					class: "mode-step-actions",
					children: [
						...(index === 0
							? []
							: [
									button(
										"↑",
										() => {
											const nodes = [...playbook.nodes];
											const [moved] = nodes.splice(index, 1);
											if (moved !== undefined) nodes.splice(index - 1, 0, moved);
											setNodes(cleanNodes(nodes));
										},
										"mode-icon-button",
										t.teamNodeUp,
									),
								]),
						button(
							"×",
							() => setNodes(cleanNodes(playbook.nodes.filter((each) => each.id !== node.id))),
							"mode-icon-button team-remove",
							t.teamNodeRemove,
						),
					],
				}),
			],
		});
	}

	function playbookRow(playbook: Playbook, now: Team): HTMLElement {
		const known = new Set(now.roles.map((role) => role.id));
		const roleName = (id: string): string => now.roles.find((role) => role.id === id)?.name ?? id;
		const broken =
			playbook.nodes.length === 0 || playbook.nodes.some((node) => !known.has(node.role));
		const chain = playbook.nodes
			.map((node) => {
				const back = playbook.nodes.find((each) => each.id === node.onChanges);
				return `${roleName(node.role)}${back === undefined ? "" : ` ↺ ${roleName(back.role)}`}`;
			})
			.join(" → ");
		const first = now.roles[0];
		const details = el("details", {
			class: "team-row",
			attrs: { "data-playbook": playbook.id, ...(broken ? { "data-off": "" } : {}) },
			children: [
				el("summary", {
					children: [
						el("strong", { text: playbook.name }),
						el("span", { class: "team-chain", text: chain }),
					],
				}),
				...(broken ? [el("p", { class: "assistant-error", text: t.teamPlaybookBroken })] : []),
				el("div", {
					class: "team-options",
					children: [
						field(
							t.teamPlaybookName,
							textBox(playbook.name, t.teamPlaybookName, (value) => {
								if (value !== "") changePlaybook(playbook.id, { name: value });
							}),
						),
						field(
							t.teamPlaybookLead,
							select(
								[
									{ value: "", label: t.teamPlaybookLeadTeam },
									...now.roles.map((role) => ({ value: role.id, label: role.name })),
								],
								playbook.lead ?? "",
								t.teamPlaybookLead,
								(value) =>
									save({
										playbooks: team().playbooks.map((each) =>
											each.id !== playbook.id
												? each
												: value === ""
													? withoutLead(each)
													: { ...each, lead: value },
										),
									}),
							),
						),
					],
				}),
				field(
					t.teamPlaybookDescription,
					textBox(playbook.description, t.teamPlaybookDescription, (value) =>
						changePlaybook(playbook.id, { description: value }),
					),
					true,
				),
				el("h5", { class: "team-subtitle", text: t.teamNodes }),
				el("ol", {
					class: "team-list",
					children: playbook.nodes.map((node, index) => nodeRow(playbook, node, index, now.roles)),
				}),
				first === undefined
					? el("p", { class: "mode-section-hint", text: t.teamNodeNeedsRoles })
					: button(`+ ${t.teamNodeAdd}`, () =>
							changePlaybook(playbook.id, {
								nodes: [
									...playbook.nodes,
									{
										id: newTeamId(
											`step-${playbook.nodes.length + 1}`,
											playbook.nodes.map((node) => node.id),
										),
										role: first.id,
										task: t.teamNodeTask,
									},
								],
							}),
						),
				field(
					t.teamDoneWhen,
					textBox(
						playbook.doneWhen.join("\n"),
						t.teamDoneWhen,
						(value) =>
							changePlaybook(playbook.id, {
								doneWhen: value
									.split("\n")
									.map((line) => line.trim())
									.filter((line) => line !== ""),
							}),
						2,
					),
					true,
				),
				el("div", {
					class: "team-options",
					children: [
						field(
							t.teamStrategy,
							select(
								STRATEGIES.map((each) => ({
									value: each,
									label: each === "fixed" ? t.teamStrategyFixed : t.teamStrategyManaged,
								})),
								playbook.strategy,
								t.teamStrategy,
								(value) =>
									changePlaybook(playbook.id, {
										strategy: value === "managed" ? "managed" : "fixed",
									}),
							),
						),
						field(
							t.teamMaxLoops,
							numberBox(playbook.maxLoops, 0, 5, t.teamMaxLoops, (value) =>
								changePlaybook(playbook.id, { maxLoops: value }),
							),
						),
						field(
							t.teamMaxTokens,
							numberBox(playbook.maxTokens, 0, 10_000_000, t.teamMaxTokens, (value) =>
								changePlaybook(playbook.id, { maxTokens: value }),
							),
						),
						check(playbook.approvePlan, t.teamApprovePlan, (on) =>
							changePlaybook(playbook.id, { approvePlan: on }),
						),
					],
				}),
				button(format(t.teamPlaybookRemove, playbook.name), () => {
					open.delete(playbook.id);
					save({ playbooks: team().playbooks.filter((each) => each.id !== playbook.id) });
				}),
			],
		});
		details.open = open.has(playbook.id);
		details.addEventListener("toggle", () => {
			if (details.open) open.add(playbook.id);
			else open.delete(playbook.id);
		});
		return details;
	}

	function playbooksSection(): HTMLElement {
		const now = team();
		return el("div", {
			class: "mode-section",
			children: [
				el("h4", { text: t.teamPlaybooksTitle }),
				el("p", { class: "mode-section-hint", text: t.teamPlaybooksHint }),
				el("div", {
					class: "team-list",
					children: now.playbooks.map((playbook) => playbookRow(playbook, now)),
				}),
				button(`+ ${t.teamPlaybookAdd}`, () => {
					const name = t.teamPlaybookNew;
					const id = newTeamId(
						name,
						team().playbooks.map((each) => each.id),
					);
					const first = team().roles[0];
					open.add(id);
					save({
						playbooks: [
							...team().playbooks,
							{
								id,
								name,
								description: "",
								nodes:
									first === undefined
										? []
										: [{ id: "step-1", role: first.id, task: t.teamNodeTask }],
								doneWhen: [],
								maxLoops: 2,
								maxTokens: 0,
								approvePlan: true,
								strategy: "fixed",
							},
						],
					});
				}),
			],
		});
	}

	function jsonSection(): HTMLElement {
		const now = team();
		const text = el("textarea", {
			class: "publish-input mode-step-text team-json",
			attrs: { rows: "10", spellcheck: "false", "aria-label": t.teamJsonTitle },
		});
		text.value = JSON.stringify(
			{ classes: current().classes, lead: now.lead, roles: now.roles, playbooks: now.playbooks },
			null,
			2,
		);
		const status = el("p", { class: "mode-section-hint", attrs: { role: "status" } });
		return el("details", {
			class: "mode-section team-advanced",
			children: [
				el("summary", { text: t.teamJsonTitle }),
				el("p", { class: "mode-section-hint", text: t.teamJsonHint }),
				text,
				button(t.teamJsonApply, () => {
					try {
						options.update({
							assistantOrchestration: parseOrchestration(JSON.parse(text.value)),
						});
						draw();
					} catch (error) {
						status.textContent = format(
							t.teamJsonError,
							error instanceof Error ? error.message : String(error),
						);
					}
				}),
				status,
			],
		});
	}

	function draw(): void {
		element.replaceChildren(
			el("p", { class: "confluence-hint", text: t.teamSettingsHint }),
			isSample()
				? el("p", { class: "confluence-hint team-sample-note", text: t.teamSampleNote })
				: button(t.teamRestoreSample, () => {
						const sample = sampleTeam(names);
						save({ roles: sample.roles, playbooks: sample.playbooks, lead: sample.lead });
					}),
			playbooksSection(),
			rolesSection(),
			classesSection(),
			jsonSection(),
		);
	}

	function refresh(): void {
		draw();
		void options
			.config()
			.then((loaded) => {
				config = loaded;
				draw();
			})
			.catch(() => {});
	}

	refresh();
	return { element, refresh };
}
