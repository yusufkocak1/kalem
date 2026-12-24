/**
 * The keyboard shortcuts the user chose for the menu's commands. A shortcut
 * is kept as Electron writes one ("CmdOrCtrl+Shift+K"), always in the same
 * order, so that two of them can be compared. Pure.
 */

/** The user's own shortcuts by command (`command:bold`, `item:new`); an empty one takes the command's away. */
export type Shortcuts = Readonly<Record<string, string>>;

/** A command of the menu, with its shortcut, as the Settings window lists it. */
export interface ShortcutInfo {
	readonly id: string;
	readonly label: string;
	/** The menus it is under. */
	readonly group: string;
	/** The shortcut in force; empty for none. */
	readonly keys: string;
	/** The one Kalem gives it. */
	readonly initial: string;
	/** Its keys belong to the system or to typing, and stay. */
	readonly fixed: boolean;
}

/** A key press, as the page and the main process both can tell it. */
export interface KeyPress {
	readonly key: string;
	readonly code: string;
	readonly ctrl: boolean;
	readonly alt: boolean;
	readonly shift: boolean;
	readonly meta: boolean;
}

const MODIFIERS: Readonly<Record<string, string>> = {
	cmdorctrl: "CmdOrCtrl",
	commandorcontrol: "CmdOrCtrl",
	cmd: "Cmd",
	command: "Cmd",
	ctrl: "Ctrl",
	control: "Ctrl",
	alt: "Alt",
	option: "Alt",
	shift: "Shift",
};
const ORDER = ["CmdOrCtrl", "Ctrl", "Alt", "Shift"];

const FUNCTION_KEY = /^F([1-9]|1\d|2[0-4])$/;
/** Keys with a name that may be part of a shortcut; the others are for typing and moving about. */
const NAMED = ["Tab", "PageUp", "PageDown", "Insert"];
const SIGNS: Readonly<Record<string, string>> = {
	Comma: ",",
	Period: ".",
	Slash: "/",
	Backslash: "\\",
	Semicolon: ";",
	Quote: "'",
	BracketLeft: "[",
	BracketRight: "]",
	Minus: "-",
	Equal: "=",
	Backquote: "`",
};
const isKey = (key: string): boolean =>
	/^[A-Z0-9]$/.test(key) ||
	FUNCTION_KEY.test(key) ||
	NAMED.includes(key) ||
	Object.values(SIGNS).includes(key);

/** Every system uses these for the text itself; no command may take them. */
const TYPING = ["C", "X", "V", "A", "Z"].map((key) => `CmdOrCtrl+${key}`);

/** The shortcut written the one way they are compared in; `null` for what is not one. */
export function normalShortcut(text: string, mac: boolean): string | null {
	const parts = text.split("+");
	const last = parts.pop() ?? "";
	const key = last.length === 1 ? last.toUpperCase() : last; // kalem-locale-ok: a key's Latin letter
	if (!isKey(key)) return null;
	const modifiers = new Set<string>();
	for (const part of parts) {
		const name = MODIFIERS[part.toLowerCase()]; // kalem-locale-ok: modifier names are English
		if (name === undefined) return null;
		if (name === "Cmd") {
			if (!mac) return null;
			modifiers.add("CmdOrCtrl");
		} else modifiers.add(name === "Ctrl" && !mac ? "CmdOrCtrl" : name);
	}
	return [...ORDER.filter((name) => modifiers.has(name)), key].join("+");
}

/** Why a shortcut cannot be a command's; `null` when it can. */
export function shortcutProblem(shortcut: string): "bare" | "typing" | null {
	if (TYPING.includes(shortcut)) return "typing";
	const parts = shortcut.split("+");
	const key = parts.pop() as string;
	const has = (name: string): boolean => parts.includes(name);
	if (has("CmdOrCtrl") || has("Ctrl")) return null;
	if (FUNCTION_KEY.test(key)) return null;
	// Alt alone opens the menus and writes signs; with Shift it is free.
	return has("Alt") && has("Shift") && key !== "Tab" ? null : "bare";
}

/** The shortcut a key press is; `null` for one that types a character, or a modifier alone. */
export function pressedShortcut(press: KeyPress, mac: boolean): string | null {
	const { code } = press;
	const written = press.key === "ı" ? "i" : press.key;
	// kalem-locale-ok: a key's Latin letter
	const letter = /^[a-z]$/i.test(written) ? written.toUpperCase() : null;
	const digit = /^Digit(\d)$/.exec(code)?.[1];
	let key: string | undefined;
	if (FUNCTION_KEY.test(press.key) || NAMED.includes(press.key)) key = press.key;
	else if (letter !== null) key = letter;
	else if (mac && press.alt) key = /^Key([A-Z])$/.exec(code)?.[1] ?? digit ?? SIGNS[code];
	// AltGr reads as Ctrl+Alt: what it writes (@, €, #) is typed, not a shortcut.
	else if (press.ctrl && press.alt && press.key !== digit && press.key.length === 1 && !press.shift)
		return null;
	else if (digit !== undefined) key = digit;
	else if (Object.values(SIGNS).includes(press.key)) key = press.key;
	else key = SIGNS[code];
	if (key === undefined) return null;
	const modifiers = [
		...((mac ? press.meta : press.ctrl) ? ["CmdOrCtrl"] : []),
		...(mac && press.ctrl ? ["Ctrl"] : []),
		...(press.alt ? ["Alt"] : []),
		...(press.shift ? ["Shift"] : []),
	];
	if (!mac && press.meta) return null;
	return [...modifiers, key].join("+");
}

/** The shortcut as the menus write it on this system: "Ctrl+Shift+S", "Cmd+Shift+S". */
export function shownShortcut(shortcut: string, mac: boolean): string {
	return shortcut
		.replace(/CommandOrControl|CmdOrCtrl/g, mac ? "Cmd" : "Ctrl")
		.replace(/\bCommand\b/g, "Cmd")
		.replace(/\bControl\b/g, "Ctrl")
		.replace(/\bPlus\b/g, "+");
}

const MAX_SHORTCUTS = 500;

/** The stored shortcuts made valid; what is not a shortcut is left out. */
export function parseShortcuts(raw: unknown): Shortcuts {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
	return Object.fromEntries(
		Object.entries(raw)
			.filter(
				(entry): entry is [string, string] =>
					/^(command|item):[\w:.-]{1,200}$/.test(entry[0]) &&
					typeof entry[1] === "string" &&
					(entry[1] === "" || normalShortcut(entry[1], true) === entry[1]) &&
					(entry[1] === "" || shortcutProblem(entry[1]) === null),
			)
			.slice(0, MAX_SHORTCUTS),
	);
}

/**
 * The shortcuts with `id`'s changed to `keys`: the command that had them
 * loses them, and one put back as Kalem gave it is not kept at all.
 */
export function withShortcut(
	own: Shortcuts,
	all: readonly ShortcutInfo[],
	id: string,
	keys: string,
): Shortcuts {
	const next: Record<string, string> = { ...own };
	const set = (each: ShortcutInfo, value: string): void => {
		if (value === each.initial) delete next[each.id];
		else next[each.id] = value;
	};
	for (const each of all) {
		if (each.id === id) set(each, keys);
		else if (keys !== "" && each.keys === keys && !each.fixed) set(each, "");
	}
	return next;
}
