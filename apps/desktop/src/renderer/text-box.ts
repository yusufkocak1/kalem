/** The plain text box: a file that is not code, and code until its editor is loaded. */
import type { Strings } from "../shared/i18n.js";
import type { TextChange } from "../shared/replace.js";
import { applyChanges } from "../shared/replace.js";
import { el } from "./dom.js";
import { wrappedRows } from "./line-numbers.js";
import type { TextSurface } from "./text-surface.js";

export interface TextBoxOptions {
	readonly t: Strings;
	readonly text: string;
	readonly lineNumbers: boolean;
	readonly wrap: boolean;
	onChange(): void;
	onCaret(): void;
	onFormat(): void;
}

function countLines(text: string, end = text.length): number {
	let lines = 1;
	for (let i = text.indexOf("\n"); i !== -1 && i < end; i = text.indexOf("\n", i + 1)) lines++;
	return lines;
}

export function createTextBox(options: TextBoxOptions): TextSurface {
	let wrapLines = options.wrap;
	let numbered = options.lineNumbers;
	const area = el("textarea", {
		class: "text-view-area",
		attrs: {
			spellcheck: "false",
			autocomplete: "off",
			autocapitalize: "off",
			wrap: wrapLines ? "soft" : "off",
			"aria-label": options.t.document,
		},
	});
	area.value = options.text;
	// Setting the text leaves the caret after it.
	area.setSelectionRange(0, 0);
	const gutter = el("pre", { class: "text-view-gutter", attrs: { "aria-hidden": "true" } });
	gutter.hidden = !numbered;
	const element = el("div", { class: "text-view-body", children: [gutter, area] });

	/** What the gutter shows now, so an edit that adds no line does not redraw it. */
	let drawn = "";
	let gutterTimer: ReturnType<typeof setTimeout> | undefined;
	/**
	 * One number a line. A wrapped line takes more than one row of the box;
	 * its number stays on its first row and the rows under it are left
	 * empty, so the numbers below do not slide away from their lines.
	 */
	function updateGutter(): void {
		clearTimeout(gutterTimer);
		if (!numbered) return;
		let text: string;
		if (wrapLines && area.clientWidth > 0) {
			const rows = wrappedRows(area, area.value.split("\n"));
			text = rows.map((count, i) => String(i + 1) + "\n".repeat(count - 1)).join("\n");
		} else {
			const count = countLines(area.value);
			text = Array.from({ length: count }, (_, i) => i + 1).join("\n");
		}
		if (text === drawn) return;
		drawn = text;
		gutter.textContent = text;
		gutter.scrollTop = area.scrollTop;
	}

	/** Measuring wrapped lines takes a moment in a long file: once typing pauses. */
	function updateGutterSoon(): void {
		clearTimeout(gutterTimer);
		if (!wrapLines) updateGutter();
		else gutterTimer = setTimeout(updateGutter, 80);
	}

	// A new width wraps the lines again.
	let lastWidth = 0;
	const resize = new ResizeObserver(() => {
		if (area.clientWidth === lastWidth) return;
		lastWidth = area.clientWidth;
		if (wrapLines) updateGutter();
	});
	resize.observe(area);

	/** Replaces the selection; the browser's own undo keeps the edit. */
	function insert(text: string): boolean {
		if (area.readOnly) return false;
		area.focus();
		return document.execCommand("insertText", false, text);
	}

	area.addEventListener("input", () => {
		updateGutterSoon();
		options.onChange();
	});
	area.addEventListener("scroll", () => {
		gutter.scrollTop = area.scrollTop;
	});
	for (const type of ["keyup", "click", "select", "focus"])
		area.addEventListener(type, options.onCaret);
	area.addEventListener("keydown", (event) => {
		const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
		// Tab writes a tab, as in any code editor.
		if (event.key === "Tab" && plain && !event.shiftKey) {
			event.preventDefault();
			insert("\t");
		} else if (event.shiftKey && event.altKey && !event.ctrlKey && event.code === "KeyF") {
			event.preventDefault();
			options.onFormat();
		}
	});
	updateGutter();

	return {
		element,
		value: () => area.value,
		selection: () => ({ from: area.selectionStart, to: area.selectionEnd }),
		select: (from, to) => area.setSelectionRange(from, to),
		reveal(from, to) {
			area.setSelectionRange(from, to);
			// The text box does not scroll to a selection it has no focus for.
			const lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 18;
			area.scrollTop = Math.max(
				0,
				(countLines(area.value, from) - 1) * lineHeight - area.clientHeight / 2,
			);
		},
		insert,
		replaceAll(text) {
			if (area.readOnly) return false;
			area.focus();
			area.select();
			return insert(text);
		},
		change(changes) {
			const [first] = changes;
			if (area.readOnly || first === undefined) return false;
			// The browser undoes one insertion at a time: many changes are written as one text.
			const last = changes[changes.length - 1] as TextChange;
			const inside = changes.map(({ from, to, text }) => ({
				from: from - first.from,
				to: to - first.from,
				text,
			}));
			const text = applyChanges(area.value.slice(first.from, last.to), inside);
			const top = area.scrollTop;
			area.focus({ preventScroll: true });
			area.setSelectionRange(first.from, last.to);
			const done = document.execCommand(text === "" ? "delete" : "insertText", false, text);
			area.scrollTop = top;
			return done;
		},
		caret() {
			const at = area.selectionStart;
			return {
				line: countLines(area.value, at),
				column: at - (area.value.lastIndexOf("\n", at - 1) + 1) + 1,
			};
		},
		focus: () => area.focus({ preventScroll: true }),
		hasFocus: () => document.activeElement === area,
		undo: () => void document.execCommand("undo"),
		redo: () => void document.execCommand("redo"),
		readOnly: () => area.readOnly,
		setReadOnly(readOnly) {
			area.readOnly = readOnly;
		},
		setWrap(on) {
			wrapLines = on;
			area.setAttribute("wrap", on ? "soft" : "off");
			updateGutter();
		},
		setLineNumbers(on) {
			numbered = on;
			gutter.hidden = !on;
			drawn = "";
			updateGutter();
		},
		scrollTop: () => area.scrollTop,
		scrollTo(top) {
			area.scrollTop = top;
		},
		destroy() {
			clearTimeout(gutterTimer);
			resize.disconnect();
			element.remove();
		},
	};
}
