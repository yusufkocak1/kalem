import type { KalemBridge, Settings } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { foldSearch, matchesQuery } from "../shared/settings-schema.js";
import type { ShortcutInfo } from "../shared/shortcuts.js";
import {
	pressedShortcut,
	shortcutProblem,
	shownShortcut,
	withShortcut,
} from "../shared/shortcuts.js";
import { el } from "./dom.js";

export interface ShortcutSettingsOptions {
	readonly t: Strings;
	readonly bridge: KalemBridge;
	settings(): Settings;
	update(patch: Partial<Settings>): void;
	readonly mac: boolean;
}

export interface ShortcutSettings {
	readonly element: HTMLElement;
	refresh(): Promise<void>;
}

/** The menu's commands with their shortcuts, each changed by pressing the new keys. */
export function createShortcutSettings(options: ShortcutSettingsOptions): ShortcutSettings {
	const { t, bridge, mac } = options;
	let all: readonly ShortcutInfo[] = [];
	/** The command whose new keys are waited for, and what was pressed when they are another's. */
	let recording: string | null = null;
	let taken: { readonly keys: string; readonly by: ShortcutInfo } | null = null;
	let problem = "";
	/** Rows being drawn anew lose the focus by that, not by the user. */
	let drawing = false;

	const search = el("input", {
		class: "field shortcut-search",
		attrs: { type: "search", placeholder: t.shortcutSearch, "aria-label": t.shortcutSearch },
	});
	const resetAll = el("button", {
		class: "button",
		text: t.shortcutResetAll,
		attrs: { type: "button" },
	});
	const list = el("div", { class: "shortcut-list" });
	const element = el("div", {
		class: "settings-block shortcut-settings",
		attrs: { "data-block": "shortcuts" },
		children: [
			el("p", { class: "confluence-hint", text: t.shortcutHint }),
			el("div", { class: "shortcut-bar", children: [search, resetAll] }),
			list,
		],
	});

	const shown = (keys: string): string => shownShortcut(keys, mac);

	function record(id: string | null): void {
		if ((recording === null) !== (id === null)) bridge.recordShortcut(id !== null);
		recording = id;
		taken = null;
		problem = "";
		draw();
		const selector = id === null ? null : `[data-shortcut="${CSS.escape(id)}"] .shortcut-keys`;
		if (selector !== null) list.querySelector<HTMLElement>(selector)?.focus();
	}

	async function change(id: string, keys: string): Promise<void> {
		options.update({ shortcuts: withShortcut(options.settings().shortcuts, all, id, keys) });
		record(null);
		await refresh();
		list.querySelector<HTMLElement>(`[data-shortcut="${CSS.escape(id)}"] .shortcut-keys`)?.focus();
	}

	function press(event: KeyboardEvent, info: ShortcutInfo): void {
		if (recording !== info.id) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.key === "Escape") {
			record(null);
			return;
		}
		if (event.key === "Backspace" || event.key === "Delete") {
			void change(info.id, "");
			return;
		}
		if (["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(event.key)) return;
		const keys = pressedShortcut(
			{
				key: event.key,
				code: event.code,
				ctrl: event.ctrlKey,
				alt: event.altKey,
				shift: event.shiftKey,
				meta: event.metaKey,
			},
			mac,
		);
		const wrong = keys === null ? "bare" : shortcutProblem(keys);
		const by = all.find((each) => each.keys === keys && each.id !== info.id);
		taken = null;
		problem = "";
		if (keys === null || wrong === "bare") problem = t.shortcutBare;
		else if (wrong === "typing") problem = format(t.shortcutTyping, shown(keys));
		else if (by?.fixed === true) problem = format(t.shortcutFixed, shown(keys), by.label);
		else if (by !== undefined) taken = { keys, by };
		else {
			void change(info.id, keys);
			return;
		}
		draw();
		const next = taken === null ? ".shortcut-keys" : ".shortcut-take";
		list.querySelector<HTMLElement>(`[data-shortcut="${CSS.escape(info.id)}"] ${next}`)?.focus();
	}

	function rowOf(info: ShortcutInfo): HTMLElement {
		const active = recording === info.id;
		const keys = el("button", {
			class: "button shortcut-keys",
			text: active ? t.shortcutPress : info.keys === "" ? t.shortcutNone : shown(info.keys),
			attrs: {
				type: "button",
				"aria-label": format(t.shortcutOf, info.label, shown(info.keys) || t.shortcutNone),
				...(active ? { "data-recording": "" } : {}),
				...(info.keys === "" ? { "data-none": "" } : {}),
				...(info.fixed ? { disabled: "", title: t.shortcutIsFixed } : {}),
			},
		});
		keys.addEventListener("click", () => record(active ? null : info.id));
		keys.addEventListener("keydown", (event) => press(event, info));
		const reset = el("button", {
			class: "button link shortcut-reset",
			text: t.shortcutReset,
			attrs: {
				type: "button",
				title: info.initial === "" ? t.shortcutNone : shown(info.initial),
				...(info.keys === info.initial ? { hidden: "" } : {}),
			},
		});
		reset.addEventListener("click", () => void change(info.id, info.initial));
		const line = el("div", {
			class: "shortcut-line",
			children: [el("span", { class: "shortcut-name", text: info.label }), reset, keys],
		});
		const children: HTMLElement[] = [line];
		if (active && problem !== "")
			children.push(el("p", { class: "shortcut-note", text: problem, attrs: { role: "alert" } }));
		if (active && taken !== null) {
			const { keys: wanted, by } = taken;
			const take = el("button", {
				class: "button primary shortcut-take",
				text: t.shortcutTake,
				attrs: { type: "button" },
			});
			take.addEventListener("click", () => void change(info.id, wanted));
			const cancel = el("button", {
				class: "button",
				text: t.cancel,
				attrs: { type: "button" },
			});
			cancel.addEventListener("click", () => record(null));
			children.push(
				el("div", {
					class: "shortcut-note",
					attrs: { role: "alert" },
					children: [
						el("span", { text: format(t.shortcutTaken, shown(wanted), by.label) }),
						take,
						cancel,
					],
				}),
			);
		}
		return el("div", { class: "shortcut-row", attrs: { "data-shortcut": info.id }, children });
	}

	function draw(): void {
		const query = search.value.trim();
		const found = all.filter((info) =>
			matchesQuery(foldSearch(`${info.label} ${info.group} ${shown(info.keys)}`), query),
		);
		resetAll.disabled = Object.keys(options.settings().shortcuts).length === 0;
		const groups = new Map<string, ShortcutInfo[]>();
		for (const info of found) groups.set(info.group, [...(groups.get(info.group) ?? []), info]);
		drawing = true;
		list.replaceChildren(
			...[...groups].map(([group, infos]) =>
				el("section", {
					class: "shortcut-group",
					children: [el("h5", { text: group }), ...infos.map(rowOf)],
				}),
			),
			...(found.length === 0
				? [el("p", { class: "settings-empty", text: t.shortcutNotFound })]
				: []),
		);
		drawing = false;
	}

	search.addEventListener("input", draw);
	resetAll.addEventListener("click", () => {
		options.update({ shortcuts: {} });
		void refresh();
	});
	// Another window, another page or a click elsewhere ends the wait for keys.
	list.addEventListener("focusout", (event) => {
		const row = (event.target as Element).closest("[data-shortcut]");
		if (drawing || recording === null || row === null) return;
		if (row.contains(event.relatedTarget as Node | null)) return;
		if ((row as HTMLElement).dataset.shortcut === recording) record(null);
	});

	async function refresh(): Promise<void> {
		const next = await bridge.shortcuts();
		if (recording !== null) return;
		all = next;
		draw();
	}

	return { element, refresh };
}
