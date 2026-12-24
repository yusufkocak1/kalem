import type { Code, Inline, Root } from "@kalem-editor/core";
import { escapeHtml, parse } from "@kalem-editor/core";
import type { Footnotes } from "./footnotes.js";
import {
	collectFootnotes,
	footnoteDefinitionLabel,
	referenceLabel,
	splitReferences,
} from "./footnotes.js";
import { mathSpans } from "./inline-math.js";
import { extractTableStyles, renderStyledHtml, styleByOrder } from "./table-style.js";
import { headingsOf, type TocHeading } from "./toc.js";

export interface HtmlExportOptions {
	/** May carry table style comments; they become inline styles. */
	readonly markdown: string;
	readonly title: string;
	readonly lang: string;
	/** Text of the Kalem theme stylesheets, inlined so the file is self-contained. */
	readonly css: string;
	/** Markup that replaces a code block (a rendered diagram or formula), or `null` to keep it. */
	readonly preview?: (code: Code) => string | null;
	/** Markup of a formula in a line, or `null` to keep its LaTeX. */
	readonly formula?: (source: string) => string | null;
}

const footnoteLink = (n: number): Inline => ({
	type: "link",
	url: `#kalem-fn-${n}`,
	title: null,
	children: [{ type: "text", value: String(n) }],
});

/** References become links to the notes; the definitions leave the body. */
function linkFootnotes(doc: Root, footnotes: Footnotes): Root {
	const number = (label: string): number => footnotes.order.indexOf(label) + 1;
	const inline = (nodes: readonly Inline[]): Inline[] =>
		nodes.flatMap((node): Inline[] => {
			if (node.type === "text") {
				return splitReferences(node.value, footnotes.notes).map((part) =>
					typeof part === "string"
						? { type: "text", value: part }
						: footnoteLink(number(part.label)),
				);
			}
			const label = referenceLabel(node, footnotes.notes);
			if (label !== null) return [footnoteLink(number(label))];
			return "children" in node ? [{ ...node, children: inline(node.children) } as Inline] : [node];
		});
	const visit = <T>(node: T): T => {
		const value = node as { type?: string; children?: readonly unknown[] };
		if (!Array.isArray(value.children)) return node;
		const inlineParent = ["paragraph", "heading", "tableCell"].includes(value.type ?? "");
		return {
			...node,
			children: inlineParent ? inline(value.children as Inline[]) : value.children.map(visit),
		} as T;
	};
	return visit({
		...doc,
		children: doc.children.filter((block) => footnoteDefinitionLabel(block) === null),
	});
}

/** The document with a mark in place of each formula in its lines; what is drawn there goes to `drawn`. */
function withFormulas(
	doc: Root,
	formula: (source: string) => string | null,
	drawn: string[],
): Root {
	const change = <T>(node: T): T => {
		const each = node as { type?: string; value?: string; children?: readonly unknown[] };
		if (each.type === "text" && each.value !== undefined) {
			const { value } = each;
			let text = "";
			let end = 0;
			for (const { from, to, source } of mathSpans(value)) {
				const html = formula(source);
				if (html === null) continue;
				text += `${value.slice(end, from)}\uE000${drawn.push(html) - 1}\uE001`;
				end = to;
			}
			return end === 0 ? node : { ...node, value: text + value.slice(end) };
		}
		return each.children === undefined ? node : { ...node, children: each.children.map(change) };
	};
	return change(doc);
}

/** The headings with the addresses the table of contents links to. */
function withAddresses(html: string, headings: readonly TocHeading[]): string {
	if (!html.includes('href="#')) return html;
	let index = 0;
	return html.replace(/<h([1-6])>/g, (tag, level: string) => {
		const heading = headings[index++];
		return heading === undefined ? tag : `<h${level} id="${escapeHtml(heading.slug)}">`;
	});
}

/** The formulas in the lines of the document, each once. */
export function formulasOf(doc: Root): string[] {
	const found = new Set<string>();
	withFormulas(
		doc,
		(source) => {
			found.add(source);
			return null;
		},
		[],
	);
	return [...found];
}

/** The numbered notes after the body, each with a link back to its first reference. */
function footnoteSection(footnotes: Footnotes): string {
	const items = footnotes.order.map((label, i) => {
		const note: Root = {
			type: "root",
			children: [{ type: "paragraph", children: [...(footnotes.notes.get(label) ?? [])] }],
		};
		const html = renderStyledHtml(linkFootnotes(note, footnotes), () => undefined)
			.trim()
			.replace(/^<p>|<\/p>$/g, "");
		const n = i + 1;
		return `<li id="kalem-fn-${n}">${html} <a href="#kalem-fnref-${n}" aria-label="↩">↩</a></li>`;
	});
	return `<section class="kalem-footnotes"><hr><ol>${items.join("")}</ol></section>`;
}

/** Every code block, nested ones included, in document order. */
export function codeBlocks(doc: Root): Code[] {
	const found: Code[] = [];
	const visit = (node: { type?: string; children?: readonly unknown[] }): void => {
		if (node.type === "code") found.push(node as Code);
		for (const child of node.children ?? []) visit(child as typeof node);
	};
	visit(doc);
	return found;
}

const PAGE_CSS = `html { color-scheme: light dark; }
.kalem-preview { margin: 1em 0; overflow-x: auto; }
.kalem-footnotes { margin-top: 3em; font-size: 0.9em; }
.kalem-footnotes a[aria-label] { text-decoration: none; }
.kalem-preview svg { max-width: 100%; height: auto; }
body { margin: 0 auto; max-width: 46rem; padding: 2.5rem 1.25rem 4rem; }
@media (prefers-color-scheme: dark) { html { background: #1a191f; } }
@media print { body { max-width: none; padding: 0; } }`;

export function buildHtmlDocument(options: HtmlExportOptions): string {
	const extracted = extractTableStyles(options.markdown);
	const source = parse(extracted.markdown);
	const formulas: string[] = [];
	const { formula } = options;
	const parsed = formula === undefined ? source : withFormulas(source, formula, formulas);
	const footnotes = collectFootnotes(parsed);
	const doc = footnotes.order.length === 0 ? parsed : linkFootnotes(parsed, footnotes);
	const { preview } = options;
	const codes = preview === undefined ? [] : codeBlocks(doc);
	const rendered = renderStyledHtml(
		doc,
		styleByOrder(doc, extracted.styles),
		preview === undefined
			? undefined
			: (index) => {
					const code = codes[index];
					if (code === undefined) return null;
					const html = preview(code);
					return html === null ? null : `<figure class="kalem-preview">${html}</figure>`;
				},
	);
	const addressed = withAddresses(rendered, headingsOf(parsed));
	const body =
		footnotes.order.length === 0
			? addressed
			: addressed.replace(
					/<a href="#kalem-fn-(\d+)">\1<\/a>/g,
					'<sup id="kalem-fnref-$1"><a href="#kalem-fn-$1">$1</a></sup>',
				) + footnoteSection(footnotes);
	return `<!doctype html>
<html lang="${escapeHtml(options.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Kalem">
<title>${escapeHtml(options.title)}</title>
<style>
${options.css}
${PAGE_CSS}
</style>
</head>
<body class="kalem-doc kalem-theme">
${body.replace(/\uE000(\d+)\uE001/g, (_, index: string) => formulas[Number(index)] ?? "")}
</body>
</html>
`;
}
