/**
 * A text file that is not Markdown (.txt, .java, .json, .xml…), shown in a
 * tab as plain text with line numbers, find, line wrap and, for JSON, XML,
 * HTML and YAML, formatting. The text is never read as Markdown: what is
 * typed is what is saved. Code is there at once as plain text, and in
 * colour as soon as its editor is loaded; without it the plain text stays.
 */
import { beautify, detectLanguage } from "../shared/beautify.js";
import { codeLanguage } from "../shared/code-files.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { extension } from "../shared/paths.js";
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
	/** Opens the find bar, with `query` when given. */
	openFind(query?: string): void;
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

let wrapLines = false;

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
	const findCount = el("span", { class: "text-view-find-count" });
	const findPrevious = button("arrowUp", t.textFindPrevious);
	const findNext = button("arrowDown", t.textFindNext);
	const findClose = button("close", t.textFindClose);
	const findBar = el("div", {
		class: "text-view-find",
		attrs: { hidden: "", role: "search" },
		children: [findInput, findCount, findPrevious, findNext, findClose],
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

	let matches: number[] = [];
	let current = -1;

	/** Where the text has the query, ignoring case when that keeps the positions. */
	function findAll(text: string, query: string): number[] {
		if (query === "") return [];
		const lower = text.toLocaleLowerCase(options.lang);
		const exact = lower.length !== text.length;
		const hay = exact ? text : lower;
		const needle = exact ? query : query.toLocaleLowerCase(options.lang);
		const found: number[] = [];
		for (
			let i = hay.indexOf(needle);
			i !== -1 && found.length < 10_000;
			i = hay.indexOf(needle, i + 1)
		) {
			found.push(i);
		}
		return found;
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
		const start = matches[index];
		if (start === undefined) return;
		current = index;
		surface.reveal(start, start + findInput.value.length);
		findCount.textContent = format(t.textMatches, index + 1, matches.length);
		reportCaret();
	}

	/** Looks again; `quiet` only refreshes the count, keeping the selection where it is. */
	function runFind(step: boolean, quiet = false): void {
		matches = findAll(surface.value(), findInput.value);
		if (matches.length === 0) {
			current = -1;
			findCount.textContent = findInput.value === "" ? "" : t.textNoMatches;
			return;
		}
		if (quiet) {
			findCount.textContent = format(
				t.textMatches,
				Math.min(current + 1, matches.length),
				matches.length,
			);
			return;
		}
		const from = surface.selection().from + (step ? 1 : 0);
		const next = matches.findIndex((at) => at >= from);
		select(next === -1 ? 0 : next);
	}

	function move(by: number): void {
		if (matches.length === 0) runFind(false);
		if (matches.length === 0) return;
		select((current + by + matches.length) % matches.length);
	}

	function openFind(query?: string): void {
		findBar.hidden = false;
		const { from, to } = surface.selection();
		const selected = surface.value().slice(from, to);
		if (query !== undefined) findInput.value = query;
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
	findInput.addEventListener("keydown", (event) => {
		if (event.key === "Enter" || event.key === "F3") {
			event.preventDefault();
			move(event.shiftKey ? -1 : 1);
		} else if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			closeFind();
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
