/**
 * A text file that is not Markdown (.txt, .java, .json, .xml…), shown in a
 * tab as plain text with line numbers, find, line wrap and, for JSON, XML,
 * HTML and YAML, formatting. The text is never read as Markdown: what is
 * typed is what is saved. Code is there at once as plain text, and in
 * colour as soon as its editor is loaded; without it the plain text stays.
 */
import { beautify, detectLanguage } from "../shared/beautify.js";
import { codeLanguage } from "../shared/code-files.js";
import type { FindQuery } from "../shared/find.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { extension } from "../shared/paths.js";
import type { TextChange, TextSpan } from "../shared/replace.js";
import { everyMatch, lineReplacer, replacements, spansIn } from "../shared/replace.js";
import { el } from "./dom.js";
import { icon } from "./icons.js";
import { createTextBox } from "./text-box.js";
import type { TextSurface } from "./text-surface.js";

export interface TextViewOptions {
	readonly t: Strings;
	/** Folds case in find. */
	readonly lang: string;
	readonly text: string;
	/** The file's path: its extension tells the formatter what the text is. */
	readonly path: string;
	/** Line numbers beside the text (the setting). */
	readonly lineNumbers: boolean;
	/** The text was edited. */
	onChange(): void;
	/** The caret moved; for the status bar. */
	onCaret(line: number, column: number): void;
	readonly mac: boolean;
	/** The name at `offset` is to be followed to its declaration or its uses. */
	onFollow(offset: number): void;
	/** Back to where a name was followed from, or forward again. */
	onTravel(direction: "back" | "forward"): void;
	/** Something to tell the user (a formatting error, no matches…). */
	notify(text: string, kind: "info" | "warning" | "error"): void;
}

export interface TextView {
	readonly element: HTMLElement;
	value(): string;
	focus(): void;
	undo(): void;
	redo(): void;
	/** The selected text; `null` while the focus is elsewhere. */
	selectedText(): string | null;
	/** From 1. */
	caret(): { readonly line: number; readonly column: number };
	/** Whether there is somewhere to go back or forward to. */
	setTravel(back: boolean, forward: boolean): void;
	/** Opens the find bar, with `query` when given; `replacing` shows the row to replace with. */
	openFind(query?: string, replacing?: boolean): void;
	/** Selects `length` characters at `line` (from 1) and `column`, scrolled into the middle. */
	reveal(line: number, column: number, length: number): void;
	/** Formats the text as JSON, XML, HTML or YAML, as one undoable edit. */
	beautify(): void;
	/** Puts `text` at the caret (in place of the selection), as one undoable edit. */
	insert(text: string): boolean;
	/** Puts `text` in place of the whole file, as one undoable edit. */
	replaceAll(text: string): boolean;
	readOnly(): boolean;
	setReadOnly(readOnly: boolean): void;
	/** Shows or hides the line numbers. */
	setLineNumbers(on: boolean): void;
	destroy(): void;
}

const MAX_FOUND = 10_000;

let wrapLines = false;
/** How the find bar searches, the same in every file until the window closes. */
const how = { matchCase: false, wholeWords: false, regex: false };
type How = keyof typeof how;

function button(name: Parameters<typeof icon>[0], label: string): HTMLButtonElement {
	return el("button", {
		class: "text-view-button",
		attrs: { type: "button", title: label, "aria-label": label },
		children: [icon(name)],
	});
}

/** The formatter's language for the file: from its extension, else from the text itself. */
function formatterLanguage(path: string): string | null {
	const ext = extension(path);
	return ext !== "" && detectLanguage("", ext) !== null ? ext : null;
}

export function createTextView(options: TextViewOptions): TextView {
	const { t } = options;
	const formatter = formatterLanguage(options.path);

	const language = codeLanguage(options.path);
	const shared = {
		t,
		onChange(): void {
			options.onChange();
			if (!findBar.hidden) runFind(false, true);
		},
		onCaret: reportCaret,
		onFormat: runBeautify,
	};
	let surface: TextSurface = createTextBox({
		...shared,
		text: options.text,
		lineNumbers: options.lineNumbers,
		wrap: wrapLines,
	});
	let numbered = options.lineNumbers;
	let gone = false;

	const back = button("arrowLeft", `${t.codeBack} (${options.mac ? "Cmd+Alt" : "Alt"}+←)`);
	const forward = button("arrowRight", `${t.codeForward} (${options.mac ? "Cmd+Alt" : "Alt"}+→)`);
	back.hidden = true;
	forward.hidden = true;
	back.addEventListener("click", () => options.onTravel("back"));
	forward.addEventListener("click", () => options.onTravel("forward"));

	const beautifyButton = el("button", {
		class: "text-view-button text-view-format",
		attrs: { type: "button", title: `${t.textFormat} (Shift+Alt+F)` },
		children: [icon("braces"), t.textFormat],
	});
	const findButton = button("find", `${t.textFind} (Ctrl+F)`);
	const wrapToggle = el("input", { attrs: { type: "checkbox" } });
	wrapToggle.checked = wrapLines;
	const toolbar = el("div", {
		class: "text-view-toolbar",
		children: [
			el("span", {
				class: "text-view-kind",
				text: extension(options.path).toLocaleUpperCase("en"),
			}),
			back,
			forward,
			beautifyButton,
			findButton,
			el("label", { class: "text-view-wrap", children: [wrapToggle, t.textWrap] }),
		],
	});

	const findInput = el("input", {
		class: "field small text-view-find-input",
		attrs: { type: "search", placeholder: t.textFindPlaceholder, "aria-label": t.textFind },
	});
	const findCount = el("span", { class: "text-view-find-count", attrs: { "aria-live": "polite" } });
	const toggle = (name: How, text: string, label: string): HTMLButtonElement => {
		const made = el("button", {
			class: "fif-toggle",
			text,
			attrs: { type: "button", title: label, "aria-label": label, "data-toggle": name },
		});
		made.addEventListener("mousedown", (event) => event.preventDefault());
		made.addEventListener("click", () => flip(name));
		return made;
	};
	const toggles: Readonly<Record<How, HTMLButtonElement>> = {
		matchCase: toggle("matchCase", "Aa", t.findMatchCase),
		wholeWords: toggle("wholeWords", "W", t.findWholeWords),
		regex: toggle("regex", ".*", t.findRegex),
	};
	const replaceToggle = button("replace", `${t.replace} (${options.mac ? "Cmd" : "Ctrl"}+H)`);
	const replaceInput = el("input", {
		class: "field small text-view-replace-input",
		attrs: {
			type: "text",
			placeholder: t.textReplacePlaceholder,
			"aria-label": t.textReplacePlaceholder,
			spellcheck: "false",
		},
	});
	const replaceButton = (label: string): HTMLButtonElement =>
		el("button", { class: "button small", text: label, attrs: { type: "button" } });
	const replaceOneButton = replaceButton(t.replace);
	const replaceAllButton = replaceButton(t.replaceAll);
	const replaceRow = el("div", {
		class: "text-view-replace",
		attrs: { hidden: "" },
		children: [replaceInput, replaceOneButton, replaceAllButton],
	});
	const findPrevious = button("arrowUp", t.textFindPrevious);
	const findNext = button("arrowDown", t.textFindNext);
	const findClose = button("close", t.textFindClose);
	const findBar = el("div", {
		class: "text-view-find",
		attrs: { hidden: "", role: "search" },
		children: [
			el("div", {
				class: "text-view-find-row",
				children: [
					findInput,
					toggles.matchCase,
					toggles.wholeWords,
					toggles.regex,
					findCount,
					findPrevious,
					findNext,
					replaceToggle,
					findClose,
				],
			}),
			replaceRow,
		],
	});

	const element = el("div", {
		class: "text-view",
		children: [toolbar, findBar, surface.element],
	});

	function reportCaret(): void {
		const { line, column } = surface.caret();
		options.onCaret(line, column);
	}

	/** The code editor takes the plain box's place, with what was typed and selected in it. */
	async function colour(name: string): Promise<void> {
		const { createCodeEditor } = await import("./code-editor.js");
		if (gone) return;
		const plain = surface;
		const code = await createCodeEditor({
			...shared,
			text: plain.value(),
			path: options.path,
			language: name,
			mac: options.mac,
			lineNumbers: numbered,
			wrap: wrapLines,
			readOnly: plain.readOnly(),
			onFollow: options.onFollow,
			onTravel: options.onTravel,
		});
		if (gone) {
			code.destroy();
			return;
		}
		if (code.value() !== plain.value()) code.replaceAll(plain.value());
		code.setReadOnly(plain.readOnly());
		code.setLineNumbers(numbered);
		code.setWrap(wrapLines);
		const { from, to } = plain.selection();
		const top = plain.scrollTop();
		const focused = plain.hasFocus();
		plain.element.replaceWith(code.element);
		plain.destroy();
		surface = code;
		if (from > 0) code.reveal(from, to);
		else code.scrollTo(top);
		if (focused) code.focus();
	}

	function runBeautify(): void {
		if (surface.readOnly()) return;
		const text = surface.value();
		const result = beautify(text, formatter);
		if (!result.ok) {
			if (result.reason === "unsupported") options.notify(t.textFormatUnsupported, "warning");
			else
				options.notify(
					format(t.formatInvalidFile, result.language.toLocaleUpperCase("en"), result.message),
					"error",
				);
			return;
		}
		if (result.text === text) return;
		const caret = Math.min(surface.selection().from, result.text.length);
		surface.replaceAll(result.text);
		surface.focus();
		surface.select(caret, caret);
		surface.scrollTo(0);
	}

	beautifyButton.addEventListener("click", runBeautify);
	wrapToggle.addEventListener("change", () => {
		wrapLines = wrapToggle.checked;
		surface.setWrap(wrapLines);
	});

	// --- Find ---

	let matches: readonly TextSpan[] = [];
	let current = -1;

	function query(): FindQuery {
		return { text: findInput.value, ...how, mask: "" };
	}

	function flip(name: How): void {
		how[name] = !how[name];
		paintToggles();
		runFind(false);
	}

	function paintToggles(): void {
		for (const name of Object.keys(toggles) as How[])
			toggles[name].setAttribute("aria-pressed", String(how[name]));
	}

	function reveal(line: number, column: number, length: number): void {
		const lines = surface.value().split("\n");
		let start = 0;
		for (let i = 0; i < Math.min(line - 1, lines.length - 1); i++)
			start += (lines[i] as string).length + 1;
		const own = lines[Math.min(line - 1, lines.length - 1)] ?? "";
		const at = Math.min(column, own.length);
		surface.focus();
		surface.reveal(start + at, start + Math.min(at + length, own.length));
		reportCaret();
	}

	function select(index: number): void {
		const found = matches[index];
		if (found === undefined) return;
		current = index;
		surface.reveal(found.from, found.to);
		showCount();
		reportCaret();
	}

	function showCount(): void {
		findCount.textContent = format(
			t.textMatches,
			Math.min(current + 1, matches.length),
			matches.length,
		);
	}

	/** Looks again; `quiet` only refreshes the count, keeping the selection where it is. */
	function runFind(step: boolean, quiet = false): void {
		const matcher = everyMatch(query(), options.lang);
		const wrong = typeof matcher === "string";
		matches = wrong ? [] : spansIn(surface.value(), matcher, MAX_FOUND);
		findInput.setAttribute("aria-invalid", String(wrong));
		findCount.title = wrong ? format(t.findBadRegex, matcher) : "";
		const locked = surface.readOnly();
		replaceToggle.hidden = locked;
		if (locked) replaceRow.hidden = true;
		replaceOneButton.disabled = matches.length === 0;
		replaceAllButton.disabled = matches.length === 0;
		if (matches.length === 0) {
			current = -1;
			findCount.textContent = findInput.value === "" ? "" : t.textNoMatches;
			return;
		}
		if (quiet) {
			showCount();
			return;
		}
		const from = surface.selection().from + (step ? 1 : 0);
		const next = matches.findIndex((found) => found.from >= from);
		select(next === -1 ? 0 : next);
	}

	function move(by: number): void {
		if (matches.length === 0) runFind(false);
		if (matches.length === 0) return;
		select((current + by + matches.length) % matches.length);
	}

	/** Changes the text and puts the focus back where the user types the replacement. */
	function change(changes: readonly TextChange[]): boolean {
		const focused = document.activeElement;
		const done = surface.change(changes);
		if (focused instanceof HTMLElement && element.contains(focused)) focused.focus();
		return done;
	}

	/** Replaces the match that is selected and goes to the next; selects one first when none is. */
	function replaceCurrent(): void {
		const matcher = everyMatch(query(), options.lang);
		if (typeof matcher === "string" || surface.readOnly()) return;
		const { from, to } = surface.selection();
		const chosen = matches.find((found) => found.from === from && found.to === to);
		if (chosen === undefined) {
			runFind(false);
			return;
		}
		const all = replacements(surface.value(), matcher, lineReplacer(query(), replaceInput.value));
		const one = all.find((each) => each.from === from);
		if (one === undefined || !change([one])) return;
		surface.select(from + one.text.length, from + one.text.length);
		runFind(false);
	}

	function replaceEvery(): void {
		const matcher = everyMatch(query(), options.lang);
		if (typeof matcher === "string" || surface.readOnly()) return;
		const all = replacements(surface.value(), matcher, lineReplacer(query(), replaceInput.value));
		if (all.length === 0 || !change(all)) return;
		runFind(false, true);
		findCount.textContent = format(t.textReplaced, all.length);
	}

	function showReplace(on: boolean): void {
		replaceRow.hidden = !on || surface.readOnly();
		replaceToggle.setAttribute("aria-pressed", String(!replaceRow.hidden));
	}

	function openFind(text?: string, replacing = replaceRow.hidden === false): void {
		findBar.hidden = false;
		paintToggles();
		showReplace(replacing);
		const { from, to } = surface.selection();
		const selected = surface.value().slice(from, to);
		if (text !== undefined) findInput.value = text;
		else if (selected !== "" && !selected.includes("\n")) findInput.value = selected;
		findInput.focus();
		findInput.select();
		runFind(false);
	}

	function closeFind(): void {
		findBar.hidden = true;
		surface.focus();
	}

	findButton.addEventListener("click", () => openFind());
	findInput.addEventListener("input", () => runFind(false));
	replaceToggle.addEventListener("click", () => {
		showReplace(replaceRow.hidden !== false);
		(replaceRow.hidden ? findInput : replaceInput).focus();
	});
	replaceOneButton.addEventListener("click", replaceCurrent);
	replaceAllButton.addEventListener("click", replaceEvery);
	const alternates: Readonly<Record<string, How>> = {
		KeyC: "matchCase",
		KeyW: "wholeWords",
		KeyX: "regex",
	};
	findBar.addEventListener("keydown", (event) => {
		const name = event.altKey && !event.ctrlKey ? alternates[event.code] : undefined;
		if (name !== undefined) {
			event.preventDefault();
			flip(name);
		} else if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			closeFind();
		} else if (event.key === "Enter" && event.target === findInput) {
			event.preventDefault();
			move(event.shiftKey ? -1 : 1);
		} else if (event.key === "Enter" && event.target === replaceInput) {
			event.preventDefault();
			if (event.ctrlKey || event.metaKey) replaceEvery();
			else replaceCurrent();
		}
	});
	element.addEventListener("keydown", (event) => {
		if (event.key === "F3") {
			event.preventDefault();
			move(event.shiftKey ? -1 : 1);
		}
	});
	findPrevious.addEventListener("click", () => move(-1));
	findNext.addEventListener("click", () => move(1));
	findClose.addEventListener("click", closeFind);

	if (language !== null) {
		// The plain text stays when the editor does not load.
		colour(language).catch((error: unknown) => console.error(error));
	}

	return {
		element,
		value: () => surface.value(),
		focus: () => surface.focus(),
		undo: () => surface.undo(),
		redo: () => surface.redo(),
		selectedText() {
			if (!surface.hasFocus()) return null;
			const { from, to } = surface.selection();
			return surface.value().slice(from, to);
		},
		caret: () => surface.caret(),
		setTravel(canBack, canForward) {
			back.hidden = !canBack && !canForward;
			forward.hidden = back.hidden;
			back.disabled = !canBack;
			forward.disabled = !canForward;
		},
		openFind,
		reveal,
		beautify: runBeautify,
		insert(text) {
			surface.focus();
			return surface.insert(text);
		},
		replaceAll(text) {
			surface.focus();
			return surface.replaceAll(text);
		},
		readOnly: () => surface.readOnly(),
		setReadOnly(readOnly) {
			surface.setReadOnly(readOnly);
			beautifyButton.disabled = readOnly;
			if (!findBar.hidden) runFind(false, true);
		},
		setLineNumbers(on) {
			if (on === numbered) return;
			numbered = on;
			surface.setLineNumbers(on);
		},
		destroy() {
			gone = true;
			surface.destroy();
			element.remove();
		},
	};
}
