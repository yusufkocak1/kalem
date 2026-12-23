/**
 * Environments in Settings → Assistant: the environment in force, each
 * environment's variables and secrets. A secret's value is typed here and
 * goes straight to the keychain; it is never shown again, only whether it
 * has one. Values that look like secrets left in an MCP server's settings
 * are offered to be moved into the environment.
 */
import type { Settings } from "../shared/bridge.js";
import type { Environment, PlainSecret } from "../shared/environments.js";
import { isVariableName, moveToSecret, plainSecrets } from "../shared/environments.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { addButton } from "./controls.js";
import { el } from "./dom.js";
import { icon } from "./icons.js";

export interface EnvironmentEditorOptions {
	readonly t: Strings;
	settings(): Settings;
	update(patch: Partial<Settings>): void;
	secrets(environment: string): Promise<{ names: string[]; encrypted: boolean }>;
	setSecret(environment: string, name: string, value: string | null): Promise<void>;
	forget(environment: string): Promise<void>;
}

const newId = (): string => `env-${Math.random().toString(36).slice(2, 10)}`;

export function createEnvironmentEditor(options: EnvironmentEditorOptions): {
	readonly element: HTMLElement;
	refresh(): void;
} {
	const { t } = options;
	const element = el("div", { class: "settings-block environment-editor" });
	/** The secrets with a value, by environment, as the keychain says. */
	const saved = new Map<string, Set<string>>();
	let encrypted = true;
	let drawn = 0;

	const environments = (): readonly Environment[] => options.settings().assistantEnvironments;
	const save = (next: readonly Environment[], active?: string): void => {
		options.update({
			assistantEnvironments: next,
			...(active === undefined ? {} : { assistantEnvironment: active }),
		});
		draw();
	};
	const change = (id: string, next: Partial<Environment>): void =>
		save(environments().map((each) => (each.id === id ? { ...each, ...next } : each)));

	function button(
		content: string | Element,
		run: () => void,
		kind = "assistant-link",
		label?: string,
	): HTMLButtonElement {
		const element = el("button", {
			class: kind,
			children: [content],
			attrs: {
				type: "button",
				...(label === undefined ? {} : { "aria-label": label, title: label }),
			},
		});
		element.addEventListener("click", run);
		return element;
	}

	function input(
		value: string,
		label: string,
		onChange: (value: string) => void,
		type = "text",
	): HTMLInputElement {
		const box = el("input", {
			class: "field publish-input",
			attrs: { type, "aria-label": label, spellcheck: "false", autocomplete: "off" },
		});
		box.value = value;
		box.addEventListener("change", () => onChange(box.value.trim()));
		return box;
	}

	function variablesBlock(environment: Environment): HTMLElement {
		const entries = Object.entries(environment.variables);
		const set = (next: Record<string, string>): void => change(environment.id, { variables: next });
		return el("div", {
			class: "environment-block",
			children: [
				el("h5", { class: "team-subtitle", text: t.envVariables }),
				el("p", { class: "mode-section-hint", text: t.envVariablesHint }),
				el("ul", {
					class: "environment-rows",
					children: entries.map(([key, value]) =>
						el("li", {
							class: "environment-row",
							children: [
								input(key, t.envName, (name) => {
									if (!isVariableName(name) || name === key) return;
									set(
										Object.fromEntries(
											entries.map(([each, kept]) => (each === key ? [name, kept] : [each, kept])),
										),
									);
								}),
								input(value, format(t.envValueOf, key), (next) =>
									set({ ...environment.variables, [key]: next }),
								),
								button(
									icon("close"),
									() => {
										const { [key]: _gone, ...rest } = environment.variables;
										set(rest);
									},
									"icon-button team-remove",
									format(t.envRemove, key),
								),
							],
						}),
					),
				}),
				addButton(t.envAddVariable, () => {
					let name = "BASE_URL";
					for (let n = 2; name in environment.variables; n++) name = `VAR_${n}`;
					set({ ...environment.variables, [name]: "" });
				}),
			],
		});
	}

	function secretsBlock(environment: Environment): HTMLElement {
		const servers = options.settings().assistantMcpServers.map((server) => server.name);
		const known = saved.get(environment.id) ?? new Set<string>();
		const setSecrets = (next: Environment["secrets"]): void =>
			change(environment.id, { secrets: next });
		return el("div", {
			class: "environment-block",
			children: [
				el("h5", { class: "team-subtitle", text: t.envSecrets }),
				el("p", { class: "mode-section-hint", text: t.envSecretsHint }),
				el("ul", {
					class: "environment-rows",
					children: environment.secrets.map((secret) => {
						const hasValue = known.has(secret.name);
						const value = input("", format(t.envSecretValueOf, secret.name), () => {}, "password");
						value.placeholder = hasValue ? t.envSecretReplace : t.envSecretMissing;
						const store = button(t.envSecretSave, async () => {
							if (value.value === "") return;
							await options.setSecret(environment.id, secret.name, value.value);
							value.value = "";
							await load(environment.id);
							draw();
						});
						value.addEventListener("keydown", (event) => {
							if (event.key === "Enter") store.click();
						});
						return el("li", {
							class: "environment-secret",
							attrs: { "data-secret": secret.name },
							children: [
								el("div", {
									class: "environment-row",
									children: [
										input(secret.name, t.envName, async (name) => {
											if (!isVariableName(name) || name === secret.name) return;
											setSecrets(
												environment.secrets.map((each) =>
													each.name === secret.name ? { ...each, name } : each,
												),
											);
										}),
										value,
										store,
										el("span", {
											class: `environment-state${hasValue ? " kept" : ""}`,
											text: hasValue ? t.envSecretKept : t.envSecretMissing,
										}),
										button(
											icon("close"),
											async () => {
												await options.setSecret(environment.id, secret.name, null);
												setSecrets(environment.secrets.filter((each) => each.name !== secret.name));
												await load(environment.id);
												draw();
											},
											"icon-button team-remove",
											format(t.envRemove, secret.name),
										),
									],
								}),
								el("div", {
									class: "environment-allowed",
									children: [
										el("span", { class: "mode-label", text: t.envAllowedFor }),
										...(servers.length === 0
											? [el("span", { class: "mode-section-hint", text: t.envNoServers })]
											: servers.map((server) => {
													const box = el("input", { attrs: { type: "checkbox" } });
													box.checked = secret.allowedFor.includes(server);
													box.addEventListener("change", () =>
														setSecrets(
															environment.secrets.map((each) =>
																each.name !== secret.name
																	? each
																	: {
																			...each,
																			allowedFor: box.checked
																				? [...each.allowedFor, server]
																				: each.allowedFor.filter((name) => name !== server),
																		},
															),
														),
													);
													return el("label", { class: "settings-check", children: [box, server] });
												})),
									],
								}),
							],
						});
					}),
				}),
				addButton(t.envAddSecret, () => {
					let name = "PASSWORD";
					for (let n = 2; environment.secrets.some((each) => each.name === name); n++)
						name = `SECRET_${n}`;
					setSecrets([...environment.secrets, { name, allowedFor: [] }]);
				}),
			],
		});
	}

	function plainBlock(): HTMLElement | null {
		const found = plainSecrets(options.settings().assistantMcpServers);
		if (found.length === 0) return null;
		const move = async (each: PlainSecret): Promise<void> => {
			const settings = options.settings();
			let target =
				settings.assistantEnvironments.find((env) => env.id === settings.assistantEnvironment) ??
				settings.assistantEnvironments[0];
			let list = settings.assistantEnvironments;
			if (target === undefined) {
				target = { id: newId(), name: t.envDefaultName, variables: {}, secrets: [] };
				list = [target];
			}
			const moved = moveToSecret(settings.assistantMcpServers, target, each);
			if (moved === null) return;
			await options.setSecret(target.id, moved.name, moved.value);
			options.update({
				assistantMcpServers: moved.servers,
				assistantEnvironments: list
					.map((env) => (env.id === target.id ? moved.environment : env))
					.concat(list.some((env) => env.id === target.id) ? [] : [moved.environment]),
				assistantEnvironment: target.id,
			});
			await load(target.id);
			draw();
		};
		return el("div", {
			class: "environment-plain",
			attrs: { role: "alert" },
			children: [
				el("strong", { text: t.envPlainTitle }),
				el("p", { class: "mode-section-hint", text: t.envPlainHint }),
				el("ul", {
					class: "environment-rows",
					children: found.map((each) =>
						el("li", {
							class: "environment-row",
							children: [
								el("span", { text: format(t.envPlainLine, each.server, each.key) }),
								button(t.envPlainMove, () => void move(each)),
							],
						}),
					),
				}),
			],
		});
	}

	function environmentCard(environment: Environment): HTMLElement {
		return el("li", {
			class: "team-row environment-card",
			attrs: { "data-environment": environment.id },
			children: [
				el("div", {
					class: "team-row-head",
					children: [
						el("span", { class: "environment-dot" }),
						input(environment.name, t.envEnvironmentName, (name) => {
							if (name !== "") change(environment.id, { name });
						}),
						button(
							icon("close"),
							async () => {
								await options.forget(environment.id);
								const rest = environments().filter((each) => each.id !== environment.id);
								save(
									rest,
									options.settings().assistantEnvironment === environment.id ? "" : undefined,
								);
							},
							"icon-button team-remove",
							format(t.envRemove, environment.name),
						),
					],
				}),
				variablesBlock(environment),
				secretsBlock(environment),
			],
		});
	}

	async function load(id: string): Promise<void> {
		const answer = await options.secrets(id);
		saved.set(id, new Set(answer.names));
		encrypted = answer.encrypted;
	}

	function draw(): void {
		const list = environments();
		const active = options.settings().assistantEnvironment;
		const picker = el("select", {
			class: "field publish-input team-select",
			attrs: { "aria-label": t.envActive },
			children: [
				el("option", { text: t.envNone, attrs: { value: "" } }),
				...list.map((each) => el("option", { text: each.name, attrs: { value: each.id } })),
			],
		});
		picker.value = list.some((each) => each.id === active) ? active : "";
		picker.addEventListener("change", () => options.update({ assistantEnvironment: picker.value }));
		const plain = plainBlock();
		element.replaceChildren(
			el("div", {
				class: "mode-panel-head",
				children: [
					el("div", {
						children: [
							el("h3", { class: "mode-panel-title", text: t.envTitle }),
							el("p", { class: "mode-panel-hint", text: t.envHint }),
						],
					}),
				],
			}),
			...(encrypted ? [] : [el("p", { class: "assistant-error", text: t.envNotEncrypted })]),
			...(plain === null ? [] : [plain]),
			el("label", {
				class: "mode-field",
				children: [el("span", { class: "mode-label", text: t.envActive }), picker],
			}),
			el("ul", { class: "team-list", children: list.map(environmentCard) }),
			addButton(t.envAdd, () => {
				const id = newId();
				const name =
					list.length === 0
						? "local"
						: list.length === 1
							? "test"
							: `${t.envNewName} ${list.length + 1}`;
				save(
					[...list, { id, name, variables: {}, secrets: [] }],
					list.length === 0 ? id : undefined,
				);
			}),
		);
	}

	function refresh(): void {
		const run = ++drawn;
		draw();
		void Promise.all(environments().map((each) => load(each.id)))
			.then(() => {
				if (run === drawn) draw();
			})
			.catch(() => {});
	}

	refresh();
	return { element, refresh };
}
