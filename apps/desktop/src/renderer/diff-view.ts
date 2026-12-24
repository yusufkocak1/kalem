/**
 * A text diff drawn as `git diff` shows it: hunks with line numbers,
 * removed lines in red, added ones in green, the words that differ marked,
 * in one column or the old text beside the new.
 */
import { atomsAsText } from "../shared/confluence-storage.js";
import type { DiffHunk, DiffRow, WordPart } from "../shared/text-diff.js";
import { pairedRows, wordDiff } from "../shared/text-diff.js";
import { el } from "./dom.js";

export type DiffLayout = "unified" | "split";

/** The names of the two texts, over the hunks. */
export function diffColumns(layout: DiffLayout, before: string, after: string): HTMLElement {
	return el("div", {
		class: `changes-columns ${layout}`,
		attrs: { "aria-hidden": "true" },
		children:
			layout === "split"
				? [el("span", { text: before }), el("span", { text: after })]
				: [el("span", { text: `${before} → ${after}` })],
	});
}

/** A hunk under its head, with `action` at the head's end. */
export function hunkView(hunk: DiffHunk, layout: DiffLayout, action?: HTMLElement): HTMLElement {
	const range = `@@ -${hunk.oldStart + 1},${hunk.oldCount} +${hunk.newStart + 1},${hunk.newCount} @@`;
	return el("section", {
		class: "changes-hunk",
		children: [
			el("header", {
				class: "changes-hunk-head",
				children: [
					el("code", { class: "changes-hunk-range", text: range }),
					...(hunk.heading === ""
						? []
						: [el("span", { class: "changes-hunk-heading", text: hunk.heading })]),
					...(action === undefined ? [] : [action]),
				],
			}),
			layout === "split" ? splitRows(hunk.rows) : unifiedRows(hunk.rows),
		],
	});
}

/**
 * A row as it is read: Confluence's mentions and Jira issues by their
 * text, not their `#confluence-keep-…` links. The comparison itself, and
 * undoing a part of it, work on the Markdown as it is.
 */
function parts(row: DiffRow, pairs: Map<DiffRow, DiffRow>): (Node | string)[] {
	const other = pairs.get(row);
	const text = atomsAsText(row.text);
	if (other === undefined || row.kind === " ") return [text === "" ? " " : text];
	const otherText = atomsAsText(other.text);
	const words =
		row.kind === "-" ? wordDiff(text, otherText).before : wordDiff(otherText, text).after;
	return words.map((part: WordPart) =>
		part.changed ? el("mark", { class: "changes-word", text: part.text }) : part.text,
	);
}

const kindClass = (kind: DiffRow["kind"]): string =>
	kind === "+" ? "add" : kind === "-" ? "remove" : "keep";

function unifiedRows(rows: readonly DiffRow[]): HTMLElement {
	const pairs = pairedRows(rows);
	return el("div", {
		class: "changes-rows unified",
		children: rows.map((row) =>
			el("div", {
				class: `changes-row ${kindClass(row.kind)}`,
				children: [
					el("span", { class: "changes-number", text: row.oldLine?.toString() ?? "" }),
					el("span", { class: "changes-number", text: row.newLine?.toString() ?? "" }),
					el("span", { class: "changes-sign", text: row.kind }),
					el("span", { class: "changes-text", children: parts(row, pairs) }),
				],
			}),
		),
	});
}

function splitRows(rows: readonly DiffRow[]): HTMLElement {
	const pairs = pairedRows(rows);
	// Each row is a line of the old text beside its counterpart in the new one.
	const lines: [DiffRow | null, DiffRow | null][] = [];
	for (let index = 0; index < rows.length; ) {
		const row = rows[index] as DiffRow;
		if (row.kind === " ") {
			lines.push([row, row]);
			index++;
			continue;
		}
		const removed: DiffRow[] = [];
		const added: DiffRow[] = [];
		while (index < rows.length && (rows[index] as DiffRow).kind === "-") {
			removed.push(rows[index++] as DiffRow);
		}
		while (index < rows.length && (rows[index] as DiffRow).kind === "+") {
			added.push(rows[index++] as DiffRow);
		}
		for (let k = 0; k < Math.max(removed.length, added.length); k++) {
			lines.push([removed[k] ?? null, added[k] ?? null]);
		}
	}
	const side = (row: DiffRow | null, number: number | null): HTMLElement[] =>
		row === null
			? [el("span", { class: "changes-number empty" }), el("span", { class: "changes-text empty" })]
			: [
					el("span", {
						class: `changes-number ${kindClass(row.kind)}`,
						text: number?.toString() ?? "",
					}),
					el("span", {
						class: `changes-text ${kindClass(row.kind)}`,
						children: parts(row, pairs),
					}),
				];
	return el("div", {
		class: "changes-rows split",
		children: lines.map(([left, right]) =>
			el("div", {
				class: "changes-row",
				children: [...side(left, left?.oldLine ?? null), ...side(right, right?.newLine ?? null)],
			}),
		),
	});
}
