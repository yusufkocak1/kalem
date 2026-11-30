/**
 * Work profiles in the window: the status bar's switcher, the offer to
 * switch when the document is another profile's, and the dialog they are
 * made and shaped in.
 */
import type { KalemBridge, Settings } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { McpServer } from "../shared/mcp-servers.js";
import { fileName } from "../shared/paths.js";
import type { ProfileSummary, ProfilesState, ProfileValues } from "../shared/profiles.js";
import { CONTEXT_KEYS, PROFILE_COLORS } from "../shared/profiles.js";
import { el } from "./dom.js";
import { icon } from "./icons.js";

export interface ProfilesOptions {
	readonly t: Strings;
	readonly bridge: KalemBridge;
	servers(): readonly McpServer[];
	/** The profile whose shown folder holds the path; `undefined` when none does. */
	folderProfile(path: string): string | null | undefined;
	/** What is in force now, for a new profile that starts from it. */
	current(): { readonly values: ProfileValues; readonly folders: readonly string[] };
	/** Opens Settings, where the active workspace's other settings are made its own. */
	openSettings?(): void;
	/** A setting's name, as Settings shows it. */
	settingName?(key: keyof Settings): string;
}

export interface ProfilesUi {
	readonly chip: HTMLElement;
	readonly hint: HTMLElement;
	state(): ProfilesState;
	activeName(): string | null;
	onChange(listener: (state: ProfilesState) => void): void;
	documentChanged(path: string | null): void;
	next(): void;
	manage(id?: string): void;
}

const dot = (color: string): HTMLElement => {
	const mark = el("span", { class: "profile-dot", attrs: { "aria-hidden": "true" } });
	mark.style.background = color;
	return mark;
};

export function createProfiles(options: ProfilesOptions): ProfilesUi {
	const { t, bridge } = options;
	let state: ProfilesState = { active: null, profiles: [] };
	let documentPath: string | null = null;
	const listeners: ((state: ProfilesState) => void)[] = [];

	const active = (): ProfileSummary | undefined =>
		state.profiles.find((profile) => profile.id === state.active);

	const chipText = el("span", { class: "status-chip-text" });
	const chipDot = dot("transparent");
	const chip = el("button", {
		class: "status-chip status-profile",
		attrs: { type: "button", title: t.profileSwitch, "aria-haspopup": "menu" },
		children: [chipDot, chipText],
	});
	const hint = el("button", {
		class: "status-chip status-profile-hint",
		attrs: { type: "button" },
	});
	hint.hidden = true;

	const menu = el("div", {
		class: "status-popover profile-menu",
		attrs: { role: "menu", hidden: "" },
	});
	document.body.append(menu);

	function menuItem(
		label: string,
		run: () => void,
		checked?: boolean,
		color?: string,
	): HTMLElement {
		const item = el("button", {
			class: "profile-menu-item",
			attrs: {
				type: "button",
				role: checked === undefined ? "menuitem" : "menuitemradio",
				...(checked === undefined ? {} : { "aria-checked": String(checked) }),
			},
			children: [
				color === undefined ? el("span", { class: "profile-dot" }) : dot(color),
				el("span", { text: label }),
			],
		});
		item.addEventListener("click", () => {
			menu.hidden = true;
			run();
		});
		return item;
	}

	function openMenu(): void {
		menu.replaceChildren(
			...state.profiles.map((profile) =>
				menuItem(
					profile.name,
					() => bridge.switchProfile(profile.id),
					profile.id === state.active,
					profile.color,
				),
			),
			menuItem(t.profileShared, () => bridge.switchProfile(null), state.active === null),
			el("hr", { class: "profile-menu-rule" }),
			menuItem(t.profileNew, () => manage("")),
			menuItem(t.profileManage, () => manage(state.active ?? undefined)),
		);
		menu.hidden = false;
		const box = chip.getBoundingClientRect();
		menu.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8))}px`;
		menu.style.top = `${box.top - menu.offsetHeight - 6}px`;
		menu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
	}

	chip.addEventListener("click", () => {
		if (menu.hidden) openMenu();
		else menu.hidden = true;
	});
	document.addEventListener(
		"mousedown",
		(event) => {
			const target = event.target as Node;
			if (!menu.hidden && !menu.contains(target) && !chip.contains(target)) menu.hidden = true;
		},
		true,
	);
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape") menu.hidden = true;
		if (event.ctrlKey && event.altKey && event.code === "KeyW") {
			event.preventDefault();
			next();
		}
	});

	function render(): void {
		const current = active();
		chipText.textContent = current?.name ?? t.profileNone;
		chipDot.style.background = current?.color ?? "transparent";
		chip.classList.toggle("is-none", current === undefined);
		renderHint();
	}

	function renderHint(): void {
		const owner = documentPath === null ? undefined : options.folderProfile(documentPath);
		const profile = state.profiles.find((each) => each.id === owner);
		hint.hidden = profile === undefined || profile.id === state.active;
		if (profile === undefined) return;
		hint.replaceChildren(
			dot(profile.color),
			el("span", { text: format(t.profileSwitchTo, profile.name) }),
		);
		hint.title = format(t.profileDocumentOf, profile.name);
		hint.onclick = () => bridge.switchProfile(profile.id);
	}

	function apply(next: ProfilesState): void {
		state = next;
		render();
		dialog.refresh();
		for (const listener of listeners) listener(state);
	}

	function next(): void {
		if (state.profiles.length === 0) return;
		const at = state.profiles.findIndex((profile) => profile.id === state.active);
		bridge.switchProfile(state.profiles[(at + 1) % state.profiles.length]?.id ?? null);
	}

	const dialog = createProfilesDialog(options, () => state);
	const manage = (id?: string): void => dialog.show(id);

	bridge.onProfiles(apply);
	void bridge.getProfiles().then(apply);
	render();

	return {
		chip,
		hint,
		state: () => state,
		activeName: () => active()?.name ?? null,
		onChange: (listener) => listeners.push(listener),
		documentChanged: (path) => {
			documentPath = path;
			renderHint();
		},
		next,
		manage,
	};
}

const EMPTY_VALUES: ProfileValues = {
	jiraProject: "",
	confluenceSpace: "",
	assistantContext: "",
	assistantMcpOff: [],
};

function createProfilesDialog(
	options: ProfilesOptions,
	state: () => ProfilesState,
): { show(id?: string): void; refresh(): void } {
	const { t, bridge } = options;
	let editing: string | null = null;
	let folders: string[] = [];
	let color: string = PROFILE_COLORS[0];

	const list = el("div", {
		class: "profiles-list",
		attrs: { role: "listbox", "aria-label": t.profilesTitle },
	});
	const addButton = el("button", {
		class: "dialog-button profiles-add",
		attrs: { type: "button" },
		children: [icon("plus"), t.profileNew],
	});

	const nameBox = el("input", { attrs: { id: "profile-name", type: "text", maxlength: "60" } });
	const swatches = el("div", {
		class: "profile-swatches",
		attrs: { role: "radiogroup", "aria-label": t.profileColor },
	});
	const folderList = el("ul", { class: "profile-folders" });
	const addFolder = el("button", {
		class: "dialog-button",
		attrs: { type: "button" },
		children: [icon("open"), t.profileAddFolder],
	});
	const jiraBox = el("input", {
		attrs: {
			id: "profile-jira",
			type: "text",
			maxlength: "50",
			placeholder: "QR",
			spellcheck: "false",
		},
	});
	const spaceBox = el("input", {
		attrs: {
			id: "profile-space",
			type: "text",
			maxlength: "255",
			placeholder: "QUICKRES",
			spellcheck: "false",
		},
	});
	const contextBox = el("textarea", {
		attrs: { id: "profile-context", rows: "5", maxlength: "8000" },
	});
	const serverList = el("div", { class: "profile-servers" });
	const ownList = el("p", { class: "profile-hint profile-own" });
	const openSettings = el("button", {
		class: "dialog-button",
		attrs: { type: "button" },
		children: [icon("settings"), t.workspaceSettingsAll],
	});
	const fromCurrent = el("input", { attrs: { type: "checkbox", id: "profile-from-current" } });
	const fromCurrentRow = el("label", {
		class: "settings-check profile-from-current",
		children: [fromCurrent, t.profileFromCurrent],
	});
	const problem = el("p", { class: "changes-status", attrs: { role: "status" } });

	const remove = el("button", {
		class: "dialog-button danger",
		text: t.profileDelete,
		attrs: { type: "button" },
	});
	const activate = el("button", {
		class: "dialog-button",
		text: t.profileActivate,
		attrs: { type: "button" },
	});
	const cancel = el("button", {
		class: "dialog-button",
		text: t.cancel,
		attrs: { type: "button" },
	});
	const save = el("button", {
		class: "dialog-button primary",
		text: t.profileSave,
		attrs: { type: "button" },
	});
	const close = el("button", {
		class: "icon-button",
		attrs: { type: "button", "aria-label": t.close, title: t.close },
		children: [icon("close")],
	});

	const labelled = (
		id: string,
		label: string,
		control: HTMLElement,
		hintText?: string,
	): HTMLElement =>
		el("div", {
			class: "profile-field",
			children: [
				el("label", { text: label, attrs: { for: id } }),
				control,
				...(hintText === undefined ? [] : [el("p", { class: "profile-hint", text: hintText })]),
			],
		});

	const form = el("div", {
		class: "profiles-form",
		children: [
			labelled("profile-name", t.profileName, nameBox),
			fromCurrentRow,
			el("div", {
				class: "profile-field",
				children: [el("span", { class: "profile-label", text: t.profileColor }), swatches],
			}),
			el("div", {
				class: "profile-field",
				children: [
					el("span", { class: "profile-label", text: t.profileFolders }),
					folderList,
					addFolder,
				],
			}),
			labelled("profile-jira", t.profileJiraProject, jiraBox, t.profileJiraHint),
			labelled("profile-space", t.profileSpace, spaceBox, t.profileSpaceHint),
			labelled("profile-context", t.profileContext, contextBox, t.profileContextHint),
			el("div", {
				class: "profile-field",
				children: [el("span", { class: "profile-label", text: t.profileServers }), serverList],
			}),
			el("div", {
				class: "profile-field",
				children: [
					el("span", { class: "profile-label", text: t.profileOwnSettings }),
					ownList,
					openSettings,
				],
			}),
		],
	});

	const dialog = el("dialog", {
		class: "profiles-dialog",
		attrs: { "aria-labelledby": "profiles-title" },
		children: [
			el("div", {
				class: "changes-head",
				children: [
					el("div", {
						class: "changes-heading",
						children: [
							el("h2", {
								class: "changes-title",
								text: t.profilesTitle,
								attrs: { id: "profiles-title" },
							}),
							el("p", { class: "changes-summary", text: t.profilesLede }),
						],
					}),
					close,
				],
			}),
			el("div", {
				class: "profiles-body",
				children: [el("div", { class: "profiles-side", children: [list, addButton] }), form],
			}),
			el("div", { class: "changes-actions", children: [remove, problem, activate, cancel, save] }),
		],
	});
	document.body.append(dialog);

	const shut = (): void => dialog.close();
	close.addEventListener("click", shut);
	cancel.addEventListener("click", shut);
	addButton.addEventListener("click", () => select(""));
	addFolder.addEventListener("click", () => {
		void bridge.pickProfileFolders().then((picked) => {
			folders = [...new Set([...folders, ...picked])];
			drawFolders();
		});
	});
	remove.addEventListener("click", () => {
		const profile = profileOf(editing);
		if (profile === undefined || !window.confirm(format(t.profileDeleteConfirm, profile.name)))
			return;
		bridge.deleteProfile(profile.id);
		editing = null;
	});
	activate.addEventListener("click", () => {
		if (editing !== null && editing !== "") bridge.switchProfile(editing);
	});
	save.addEventListener("click", () => void commit());
	openSettings.addEventListener("click", () => {
		shut();
		options.openSettings?.();
	});

	/** The settings it keeps of its own beyond those on this form, and the way to the rest. */
	function drawOwn(profile: ProfileSummary | undefined): void {
		const context: readonly (keyof Settings)[] = CONTEXT_KEYS;
		const own = (profile?.own ?? []).filter((key) => !context.includes(key));
		const names = [...new Set(own.map((key) => options.settingName?.(key) ?? key))];
		const isActive = profile !== undefined && profile.id === state().active;
		ownList.textContent = [
			names.length === 0 ? t.profileOwnNone : names.join(", "),
			profile === undefined
				? ""
				: isActive
					? t.profileOwnHow
					: format(t.profileOwnSwitch, profile.name),
		]
			.filter(Boolean)
			.join(" ");
		openSettings.hidden = !isActive;
	}

	const profileOf = (id: string | null): ProfileSummary | undefined =>
		state().profiles.find((profile) => profile.id === id);

	function drawList(): void {
		const { profiles, active } = state();
		list.replaceChildren(
			...profiles.map((profile) => {
				const item = el("button", {
					class: "profiles-item",
					attrs: {
						type: "button",
						role: "option",
						"aria-selected": String(profile.id === editing),
					},
					children: [
						dot(profile.color),
						el("span", { class: "profiles-item-name", text: profile.name }),
						...(profile.id === active
							? [el("span", { class: "profiles-item-active", text: t.profileActive })]
							: []),
					],
				});
				item.addEventListener("click", () => select(profile.id));
				return item;
			}),
		);
	}

	function drawSwatches(): void {
		swatches.replaceChildren(
			...PROFILE_COLORS.map((each) => {
				const swatch = el("button", {
					class: "profile-swatch",
					attrs: {
						type: "button",
						role: "radio",
						"aria-checked": String(each === color),
						"aria-label": each,
					},
				});
				swatch.style.background = each;
				swatch.addEventListener("click", () => {
					color = each;
					drawSwatches();
				});
				return swatch;
			}),
		);
	}

	function drawFolders(): void {
		folderList.replaceChildren(
			...(folders.length === 0
				? [el("li", { class: "profile-hint", text: t.profileNoFolders })]
				: folders.map((folder) => {
						const drop = el("button", {
							class: "icon-button",
							attrs: {
								type: "button",
								"aria-label": format(t.closeThisFolder, fileName(folder)),
								title: t.close,
							},
							children: [icon("close")],
						});
						drop.addEventListener("click", () => {
							folders = folders.filter((each) => each !== folder);
							drawFolders();
						});
						return el("li", {
							children: [
								el("span", {
									class: "profile-folder-path",
									text: folder,
									attrs: { title: folder },
								}),
								drop,
							],
						});
					})),
		);
	}

	function drawServers(off: readonly string[]): void {
		const servers = options.servers();
		serverList.replaceChildren(
			...(servers.length === 0
				? [el("p", { class: "profile-hint", text: t.profileNoServers })]
				: servers.map((server) => {
						const box = el("input", {
							attrs: { type: "checkbox", "data-server": server.name },
						});
						box.checked = !off.includes(server.name);
						return el("label", {
							class: "settings-check",
							children: [box, server.enabled ? server.name : `${server.name} (${t.mcpServerOff})`],
						});
					})),
		);
	}

	function fill(from: {
		readonly values: ProfileValues;
		readonly folders: readonly string[];
	}): void {
		folders = [...from.folders];
		jiraBox.value = from.values.jiraProject;
		spaceBox.value = from.values.confluenceSpace;
		contextBox.value = from.values.assistantContext;
		drawFolders();
		drawServers(from.values.assistantMcpOff);
	}

	fromCurrent.addEventListener("change", () => {
		fill(fromCurrent.checked ? options.current() : { values: EMPTY_VALUES, folders: [] });
	});

	function select(id: string): void {
		editing = id;
		const profile = profileOf(id);
		const values = profile?.values ?? EMPTY_VALUES;
		nameBox.value = profile?.name ?? "";
		nameBox.placeholder = t.profileUntitled;
		color =
			profile?.color ??
			PROFILE_COLORS[state().profiles.length % PROFILE_COLORS.length] ??
			PROFILE_COLORS[0];
		fromCurrent.checked = state().profiles.length === 0;
		fromCurrentRow.hidden = profile !== undefined;
		fill(
			profile === undefined && fromCurrent.checked
				? options.current()
				: {
						values,
						folders: profile?.folders ?? [],
					},
		);
		remove.hidden = profile === undefined;
		activate.hidden = profile === undefined || state().active === profile.id;
		drawOwn(profile);
		problem.textContent = "";
		drawList();
		drawSwatches();
		nameBox.focus();
	}

	async function commit(): Promise<void> {
		const name = nameBox.value.trim();
		if (name === "") {
			problem.textContent = t.profileNeedsName;
			nameBox.focus();
			return;
		}
		const isNew = profileOf(editing) === undefined;
		const off = [...serverList.querySelectorAll<HTMLInputElement>("input[data-server]")]
			.filter((box) => !box.checked)
			.map((box) => box.dataset.server ?? "");
		try {
			const id = await bridge.saveProfile({
				...(isNew ? {} : { id: editing ?? "" }),
				name,
				color,
				fromCurrent: isNew && fromCurrent.checked,
				folders,
				overrides: {
					jiraProject: jiraBox.value.trim(),
					confluenceSpace: spaceBox.value.trim(),
					assistantContext: contextBox.value,
					assistantMcpOff: off,
				},
			});
			if (isNew) bridge.switchProfile(id);
			shut();
		} catch (error) {
			problem.textContent = error instanceof Error ? error.message : String(error);
		}
	}

	return {
		show(id) {
			const { profiles, active } = state();
			const first = id ?? active ?? profiles[0]?.id ?? "";
			select(profileOf(first) === undefined ? "" : first);
			if (!dialog.open) dialog.showModal();
		},
		refresh() {
			if (!dialog.open) return;
			if (editing !== "" && profileOf(editing) === undefined)
				select(state().active ?? state().profiles[0]?.id ?? "");
			else {
				drawList();
				activate.hidden = editing === "" || state().active === editing;
				drawOwn(profileOf(editing));
			}
		},
	};
}
