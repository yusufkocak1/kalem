import { describe, expect, it } from "vitest";
import type { KeyPress, ShortcutInfo } from "./shortcuts.js";
import {
	normalShortcut,
	parseShortcuts,
	pressedShortcut,
	shortcutProblem,
	withShortcut,
} from "./shortcuts.js";

const press = (keys: string, key: string, code: string): KeyPress => ({
	key,
	code,
	ctrl: keys.includes("c"),
	alt: keys.includes("a"),
	shift: keys.includes("s"),
	meta: keys.includes("m"),
});

describe("normalShortcut", () => {
	it("writes a shortcut one way, whatever way the menu does", () => {
		expect(normalShortcut("Shift+Alt+F", false)).toBe("Alt+Shift+F");
		expect(normalShortcut("CommandOrControl+Shift+Alt+N", false)).toBe("CmdOrCtrl+Alt+Shift+N");
		expect(normalShortcut("Ctrl+Tab", false)).toBe("CmdOrCtrl+Tab");
		expect(normalShortcut("Ctrl+Tab", true)).toBe("Ctrl+Tab");
		expect(normalShortcut("Shift+Cmd+Z", true)).toBe("CmdOrCtrl+Shift+Z");
		expect(normalShortcut("Ctrl+Escape", false)).toBeNull();
	});
});

describe("pressedShortcut", () => {
	it("reads a key press on any keyboard", () => {
		expect(pressedShortcut(press("cs", "K", "KeyK"), false)).toBe("CmdOrCtrl+Shift+K");
		// Shift+8 is "(" on a Turkish keyboard.
		expect(pressedShortcut(press("cs", "(", "Digit8"), false)).toBe("CmdOrCtrl+Shift+8");
		expect(pressedShortcut(press("c", "ı", "KeyI"), false)).toBe("CmdOrCtrl+I");
		expect(pressedShortcut(press("m", "k", "KeyK"), true)).toBe("CmdOrCtrl+K");
		expect(pressedShortcut(press("c", "k", "KeyK"), true)).toBe("Ctrl+K");
		expect(pressedShortcut(press("ma", "µ", "KeyM"), true)).toBe("CmdOrCtrl+Alt+M");
		expect(pressedShortcut(press("", "F6", "F6"), false)).toBe("F6");
	});

	it("leaves what AltGr writes, and modifiers alone", () => {
		expect(pressedShortcut(press("ca", "@", "KeyQ"), false)).toBeNull();
		expect(pressedShortcut(press("ca", "#", "Digit3"), false)).toBeNull();
		expect(pressedShortcut(press("ca", "3", "Digit3"), false)).toBe("CmdOrCtrl+Alt+3");
		expect(pressedShortcut(press("c", "Control", "ControlLeft"), false)).toBeNull();
	});
});

describe("shortcutProblem", () => {
	it("keeps typing and the clipboard as they are", () => {
		expect(shortcutProblem("K")).toBe("bare");
		expect(shortcutProblem("Shift+K")).toBe("bare");
		expect(shortcutProblem("Alt+K")).toBe("bare");
		expect(shortcutProblem("Tab")).toBe("bare");
		expect(shortcutProblem("CmdOrCtrl+C")).toBe("typing");
		for (const good of ["F6", "Alt+Shift+F", "CmdOrCtrl+K", "CmdOrCtrl+Tab"])
			expect(shortcutProblem(good), good).toBeNull();
	});
});

describe("parseShortcuts", () => {
	it("drops what is not a shortcut", () => {
		expect(
			parseShortcuts({
				"command:bold": "CmdOrCtrl+Shift+B",
				"command:italic": "",
				"command:link": "K",
				"command:find": "CmdOrCtrl+C",
				"command:save": 3,
				__proto__x: "F6",
			}),
		).toEqual({ "command:bold": "CmdOrCtrl+Shift+B", "command:italic": "" });
		expect(parseShortcuts(null)).toEqual({});
	});
});

describe("withShortcut", () => {
	const info = (id: string, keys: string, initial = keys): ShortcutInfo => ({
		id,
		label: id,
		group: "",
		keys,
		initial,
		fixed: false,
	});

	it("takes the keys from the command that had them", () => {
		const all = [info("command:bold", "CmdOrCtrl+B"), info("command:split-view", "")];
		expect(withShortcut({}, all, "command:split-view", "CmdOrCtrl+B")).toEqual({
			"command:bold": "",
			"command:split-view": "CmdOrCtrl+B",
		});
	});

	it("does not keep one that is as Kalem gave it", () => {
		const all = [info("command:bold", "F8", "CmdOrCtrl+B")];
		expect(withShortcut({ "command:bold": "F8" }, all, "command:bold", "CmdOrCtrl+B")).toEqual({});
	});
});
