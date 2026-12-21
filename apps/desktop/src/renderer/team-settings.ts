/**
 * The teams in Settings → Modes: which model each class means, each
 * role's model, each playbook's way of working, and the whole as JSON for
 * roles and playbooks of the user's own. Every change is saved at once.
 */
import type { Settings } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { MODE_LABELS } from "../shared/modes.js";
import type {
	ModelClass,
	OrchestrationSettings,
	StoredPlaybook,
	StoredRole,
} from "../shared/orchestration.js";
import {
	BUILTIN_PLAYBOOKS,
	BUILTIN_ROLES,
	formatBinding,
	MODEL_CLASSES,
	parseOrchestration,
	resolvePlaybooks,
	resolveRoles,
	STRATEGIES,
	withPlaybook,
	withRole,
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
	const select = el("select", {
		class: "publish-input team-select",
		attrs: { "aria-label": label },
		children: all.map((choice) =>
			el("option", { text: choice.label, attrs: { value: choice.value } }),
		),
	});
	select.value = value;
	select.addEventListener("change", () => onChange(select.value));
	return select;
}

export interface TeamEditorOptions {
	readonly t: Strings;
	settings(): Settings;
	update(patch: Partial<Settings>): void;
	config(): Promise<AssistantConfig>;
}

export function createTeamEditor(options: TeamEditorOptions): {
	readonly element: HTMLElement;
	refresh(): void;
} {
	const { t } = options;
	let config: AssistantConfig | null = null;
	const element = el("div", { class: "settings-block mode-editor team-editor" });

	const current = (): OrchestrationSettings => options.settings().assistantOrchestration;
	const save = (next: OrchestrationSettings): void => {
		options.update({ assistantOrchestration: next });
		draw();
	};

	function field(label: string, control: HTMLElement): HTMLElement {
		return el("label", {
			class: "mode-field",
			children: [el("span", { class: "mode-label", text: label }), control],
		});
	}

	function classesSection(): HTMLElement {
		const providers = providerChoices(t, config);
		return el("div", {
			class: "mode-section",
			children: [
				el("h4", { text: t.teamClassesTitle }),
				el("p", { class: "mode-section-hint", text: t.teamClassesHint }),
				...MODEL_CLASSES.map((each) =>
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
								save({ ...current(), classes });
							},
						),
					),
				),
			],
		});
	}

	function roleChange(
		id: string,
		change: { readonly [K in keyof StoredRole]?: StoredRole[K] | undefined },
	): void {
		const kept = current().roles.find((role) => role.id === id) ?? { id };
		const next: Record<string, unknown> = { ...kept, ...change };
		for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key];
		save(withRole(current(), next as unknown as StoredRole));
	}

	function rolesSection(): HTMLElement {
		const choices = bindingChoices(t, config);
		const active = new Set(resolveRoles(current()).map((role) => role.id));
		const all = [...BUILTIN_ROLES, ...resolveRoles(current()).filter((role) => !role.builtin)];
		return el("div", {
			class: "mode-section",
			children: [
				el("h4", { text: t.teamRolesTitle }),
				el("p", { class: "mode-section-hint", text: t.teamRolesHint }),
				el("ul", {
					class: "team-list",
					children: all.map((base) => {
						const role = resolveRoles(current()).find((each) => each.id === base.id) ?? base;
						const on = active.has(base.id);
						const box = el("input", {
							attrs: { type: "checkbox", "aria-label": format(t.teamRoleOn, role.name) },
						});
						box.checked = on;
						box.disabled = base.id === "manager";
						box.addEventListener("change", () =>
							roleChange(base.id, { enabled: box.checked ? undefined : false }),
						);
						return el("li", {
							class: "team-row",
							attrs: { "data-role": base.id, ...(on ? {} : { "data-off": "" }) },
							children: [
								el("label", {
									class: "settings-check team-row-name",
									children: [
										box,
										el("strong", { text: role.name }),
										el("span", { class: "mode-badge", text: t[MODE_LABELS[role.mode]] }),
									],
								}),
								el("p", { class: "mode-section-hint", text: role.instructions }),
								bindingSelect(
									choices,
									formatBinding(role.binding),
									format(t.teamRoleModel, role.name),
									(value) => roleChange(base.id, { binding: value }),
								),
							],
						});
					}),
				}),
			],
		});
	}

	function playbookChange(
		id: string,
		change: { readonly [K in keyof StoredPlaybook]?: StoredPlaybook[K] | undefined },
	): void {
		const kept = current().playbooks.find((each) => each.id === id) ?? { id };
		const next: Record<string, unknown> = { ...kept, ...change };
		for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key];
		save(withPlaybook(current(), next as unknown as StoredPlaybook));
	}

	function playbooksSection(): HTMLElement {
		const roles = resolveRoles(current());
		const resolved = resolvePlaybooks(current(), roles);
		const all = [
			...BUILTIN_PLAYBOOKS.map(
				(base) => resolved.find((each) => each.id === base.id) ?? { ...base, off: true },
			),
			...resolved.filter((each) => !each.builtin),
		];
		const roleName = (id: string): string => roles.find((role) => role.id === id)?.name ?? id;
		return el("div", {
			class: "mode-section",
			children: [
				el("h4", { text: t.teamPlaybooksTitle }),
				el("p", { class: "mode-section-hint", text: t.teamPlaybooksHint }),
				el("ul", {
					class: "team-list",
					children: all.map((playbook) => {
						const off = "off" in playbook;
						const enabled = el("input", {
							attrs: { type: "checkbox", "aria-label": format(t.teamPlaybookOn, playbook.name) },
						});
						enabled.checked = !off;
						enabled.addEventListener("change", () =>
							playbookChange(playbook.id, { enabled: enabled.checked ? undefined : false }),
						);
						const chain = playbook.nodes
							.map(
								(node) =>
									`${roleName(node.role)}${node.onChanges === undefined ? "" : ` ↺ ${roleName(playbook.nodes.find((each) => each.id === node.onChanges)?.role ?? "")}`}`,
							)
							.join(" → ");
						const strategy = el("select", {
							class: "publish-input team-select",
							attrs: { "aria-label": t.teamStrategy },
							children: STRATEGIES.map((each) =>
								el("option", {
									text: each === "fixed" ? t.teamStrategyFixed : t.teamStrategyManaged,
									attrs: { value: each },
								}),
							),
						});
						strategy.value = playbook.strategy;
						strategy.addEventListener("change", () =>
							playbookChange(playbook.id, {
								strategy: strategy.value === "managed" ? "managed" : "fixed",
							}),
						);
						const loops = el("input", {
							class: "publish-input mode-number",
							attrs: { type: "number", min: "0", max: "5", "aria-label": t.teamMaxLoops },
						});
						loops.value = String(playbook.maxLoops);
						loops.addEventListener("change", () =>
							playbookChange(playbook.id, {
								maxLoops: Math.max(0, Math.min(5, Number(loops.value) || 0)),
							}),
						);
						const budget = el("input", {
							class: "publish-input mode-number",
							attrs: { type: "number", min: "0", step: "10000", "aria-label": t.teamMaxTokens },
						});
						budget.value = String(playbook.maxTokens);
						budget.addEventListener("change", () =>
							playbookChange(playbook.id, { maxTokens: Math.max(0, Number(budget.value) || 0) }),
						);
						const approve = el("input", { attrs: { type: "checkbox" } });
						approve.checked = playbook.approvePlan;
						approve.addEventListener("change", () =>
							playbookChange(playbook.id, { approvePlan: approve.checked }),
						);
						return el("li", {
							class: "team-row",
							attrs: { "data-playbook": playbook.id, ...(off ? { "data-off": "" } : {}) },
							children: [
								el("label", {
									class: "settings-check team-row-name",
									children: [enabled, el("strong", { text: playbook.name })],
								}),
								el("p", { class: "mode-section-hint", text: playbook.description }),
								el("p", { class: "team-chain", text: chain }),
								...(off
									? []
									: [
											el("div", {
												class: "team-options",
												children: [
													field(t.teamStrategy, strategy),
													field(t.teamMaxLoops, loops),
													field(t.teamMaxTokens, budget),
													el("label", {
														class: "settings-check",
														children: [approve, t.teamApprovePlan],
													}),
												],
											}),
										]),
							],
						});
					}),
				}),
			],
		});
	}

	function jsonSection(): HTMLElement {
		const text = el("textarea", {
			class: "publish-input mode-step-text team-json",
			attrs: { rows: "10", spellcheck: "false", "aria-label": t.teamJsonTitle },
		});
		text.value = JSON.stringify(current(), null, 2);
		const status = el("p", { class: "mode-section-hint", attrs: { role: "status" } });
		const apply = el("button", {
			class: "assistant-link",
			text: t.teamJsonApply,
			attrs: { type: "button" },
		});
		apply.addEventListener("click", () => {
			try {
				const parsed = parseOrchestration(JSON.parse(text.value));
				save(parsed);
			} catch (error) {
				status.textContent = format(
					t.teamJsonError,
					error instanceof Error ? error.message : String(error),
				);
			}
		});
		return el("details", {
			class: "mode-section team-advanced",
			children: [
				el("summary", { text: t.teamJsonTitle }),
				el("p", { class: "mode-section-hint", text: t.teamJsonHint }),
				text,
				apply,
				status,
			],
		});
	}

	function draw(): void {
		element.replaceChildren(
			el("div", {
				class: "mode-panel-head",
				children: [
					el("div", {
						children: [
							el("h3", { class: "mode-panel-title", text: t.teamSettingsTitle }),
							el("p", { class: "mode-panel-hint", text: t.teamSettingsHint }),
						],
					}),
				],
			}),
			classesSection(),
			rolesSection(),
			playbooksSection(),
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
