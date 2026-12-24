import type { Caret } from "@kalem-editor/editor";
import type { SlashItem } from "@kalem-editor/ui";
import type { Lang, Strings } from "../shared/i18n.js";
import { keepTrailingSpace } from "./atom-picker.js";
import { insertCode, insertText, insertToc } from "./edits.js";

/** What the `/` menu starts and something else finishes: a dialog, a drawing. */
export interface SlashActions {
	image(): void;
	attachFile(): void;
	diagram(caret: Caret): void;
	template(caret: Caret): void;
	/** A formula was put at the caret: its LaTeX is selected, to be written over. */
	formula(caret: Caret): void;
	/** There is no heading to make a table of contents from. */
	noHeadings(): void;
}

export const SAMPLE_FORMULA = "x^2";
const SAMPLE_BLOCK = "\\int_0^1 x^2 \\, dx = \\frac{1}{3}";

/** Today, as the interface's language writes it. */
export function today(lang: Lang): string {
	return new Date().toLocaleDateString(lang, { day: "numeric", month: "long", year: "numeric" });
}

export function insertSlashItems(t: Strings, lang: Lang, actions: SlashActions): SlashItem[] {
	const item = (
		id: string,
		label: string,
		glyph: string,
		apply: SlashItem["apply"],
	): SlashItem => ({ id, label, group: t.slashInsertGroup, glyph, apply });
	/** Only the `/search` goes; `run` does the rest once that edit is in. */
	const after = (run: (caret: Caret) => void): SlashItem["apply"] => {
		return (doc, caret) => {
			queueMicrotask(() => run(caret));
			return { doc: keepTrailingSpace(doc, caret), caret };
		};
	};
	return [
		item("image", t.image, "▣", after(actions.image)),
		item("attach-file", t.attachFile, "⎙", after(actions.attachFile)),
		item("diagram", t.diagramDrawn, "◇", after(actions.diagram)),
		item("mermaid", t.diagramWritten, "⇢", (doc, caret) =>
			insertCode(doc, caret, "mermaid", t.diagramSample),
		),
		item("formula", t.formulaInline, "ƒ", (doc, caret) => {
			queueMicrotask(() => actions.formula(caret));
			return insertText(doc, caret, `$${SAMPLE_FORMULA}$`);
		}),
		item("formula-block", t.formulaBlock, "∑", (doc, caret) =>
			insertCode(doc, caret, "math", SAMPLE_BLOCK),
		),
		item("toc", t.toc, "≡", (doc, caret) => {
			const result = insertToc(doc, caret);
			if (result === null) queueMicrotask(actions.noHeadings);
			return result ?? { doc, caret };
		}),
		item("date", t.insertDate, "◷", (doc, caret) => insertText(doc, caret, today(lang))),
		item("template", t.insertTemplate, "▤", after(actions.template)),
	];
}
