import { type MathSpan, mathSpans } from "../shared/inline-math.js";
import { el } from "./dom.js";
import type { Previews, Rendered } from "./previews.js";
import { MATH_FONT_SIZE } from "./previews.js";

/**
 * Draws `$E=mc^2$` in a line as a formula. Its text stays in the page, in a
 * span the editor reads through, so what is written, found, selected and
 * saved is the LaTeX; the drawing is the span's picture (see style.css).
 * With the caret in it the LaTeX shows, the drawing under it.
 */
const CLASS = "inline-math";
/** Text that is never a formula, or not the document's. */
const SKIPPED = "code, pre, button, input, textarea";

const isMathElement = (node: Node | null | undefined): node is HTMLElement =>
	node instanceof HTMLElement && node.classList.contains(CLASS);

const inEm = (pixels: number): string => `${(pixels / MATH_FONT_SIZE).toFixed(3)}em`;

function paint(element: HTMLElement, source: string, previews: Previews): void {
	const outcome = previews.peek("inline", source);
	if (outcome === undefined) return;
	if (!outcome.ok) {
		element.dataset.state = "error";
		element.title = outcome.error;
		return;
	}
	if (element.dataset.source === source && element.dataset.state === "ready") return;
	const { image, width, height, depth = 0 }: Rendered = outcome.value;
	element.dataset.source = source;
	element.dataset.state = "ready";
	element.removeAttribute("title");
	const { style } = element;
	style.setProperty(
		"--math",
		`url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(image)}")`,
	);
	style.setProperty("--math-width", inEm(width));
	style.setProperty("--math-height", inEm(height));
	style.setProperty("--math-depth", inEm(-depth));
}

/** Neighbouring texts and formulas: what reads as one text. */
function runsIn(parent: Element): ChildNode[][] {
	const runs: ChildNode[][] = [];
	let run: ChildNode[] = [];
	for (const node of parent.childNodes) {
		if (node instanceof Text || isMathElement(node)) run.push(node);
		else if (run.length > 0) {
			runs.push(run);
			run = [];
		}
	}
	if (run.length > 0) runs.push(run);
	return runs;
}

const textOf = (node: Node): string => node.textContent ?? "";

/** Where a point of the selection is in the run's text; `null` when it is elsewhere. */
function pointIn(
	parent: Element,
	run: readonly ChildNode[],
	node: Node | null,
	offset: number,
): number | null {
	if (node === null) return null;
	let at = 0;
	for (const each of run) {
		if (node === parent && parent.childNodes[offset] === each) return at;
		if (each === node || each.contains(node)) {
			if (node instanceof Text) return at + offset;
			return at + (offset === 0 ? 0 : textOf(each).length);
		}
		at += textOf(each).length;
	}
	return node === parent && run.at(-1) === parent.childNodes[offset - 1] ? at : null;
}

/** The place of an offset of the run's text, outside a formula where it is at the edge of one. */
function placeOf(nodes: readonly ChildNode[], offset: number): [Node, number] | null {
	let at = 0;
	let found: [Node, number] | null = null;
	for (const node of nodes) {
		const text = isMathElement(node) ? (node.firstChild as Text) : (node as Text);
		const { length } = text.data;
		if (offset >= at && offset <= at + length) {
			found = [text, offset - at];
			if (!isMathElement(node)) return found;
		}
		at += length;
	}
	return found;
}

function dressRun(parent: Element, run: ChildNode[], previews: Previews): void {
	const text = run.map(textOf).join("");
	const drawn: { from: number; to: number; element: HTMLElement }[] = [];
	let at = 0;
	for (const node of run) {
		const { length } = textOf(node);
		if (isMathElement(node)) drawn.push({ from: at, to: at + length, element: node });
		at += length;
	}
	const spans = mathSpans(text);
	if (spans.length === 0 && drawn.length === 0) return;

	const selection = document.getSelection();
	const anchor =
		selection === null ? null : pointIn(parent, run, selection.anchorNode, selection.anchorOffset);
	const focus =
		selection === null ? null : pointIn(parent, run, selection.focusNode, selection.focusOffset);
	const typing = (span: MathSpan): boolean =>
		[anchor, focus].some((point) => point !== null && point > span.from && point <= span.to);
	// One being written is drawn once the caret has left it.
	const wanted = spans.filter(
		(span) => drawn.some(({ from, to }) => from === span.from && to === span.to) || !typing(span),
	);

	const same =
		wanted.length === drawn.length &&
		wanted.every(({ from, to }, i) => drawn[i]?.from === from && drawn[i]?.to === to);
	if (same) {
		for (const [i, { source }] of wanted.entries())
			paint(drawn[i]?.element as HTMLElement, source, previews);
		return;
	}

	const nodes: ChildNode[] = [];
	const plain = (value: string): void => {
		if (value !== "") nodes.push(document.createTextNode(value));
	};
	let end = 0;
	for (const { from, to, source } of wanted) {
		plain(text.slice(end, from));
		const element = el("span", { class: CLASS, text: text.slice(from, to) });
		paint(element, source, previews);
		nodes.push(element);
		end = to;
	}
	plain(text.slice(end));
	run[0]?.before(...nodes);
	for (const node of run) node.remove();
	if (selection === null || anchor === null || focus === null) return;
	const start = placeOf(nodes, anchor);
	const stop = placeOf(nodes, focus);
	if (start !== null && stop !== null) selection.setBaseAndExtent(...start, ...stop);
}

/** Draws the formulas under `root`; runs after every change. */
export function dressMath(root: HTMLElement, previews: Previews): void {
	const parents = new Set<Element>();
	for (const element of root.getElementsByClassName(CLASS)) {
		if (element.parentElement !== null) parents.add(element.parentElement);
	}
	if (textOf(root).includes("$")) {
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
			const parent = node.parentElement;
			if (parent === null || !(node as Text).data.includes("$")) continue;
			if (parent.closest(`${SKIPPED}, .${CLASS}`) === null) parents.add(parent);
		}
	}
	for (const parent of parents) {
		for (const run of runsIn(parent)) dressRun(parent, run, previews);
	}
}

/** Shows the LaTeX of the formula the caret is in, and draws the one it came out of. */
export function watchMath(previews: Previews): void {
	let open: HTMLElement | null = null;
	let line: HTMLElement | null = null;
	// An input method writes into the text node it began in: it stays until that ends.
	let composing = false;
	document.addEventListener("compositionstart", () => {
		composing = true;
	});
	document.addEventListener("compositionend", () => {
		composing = false;
	});
	document.addEventListener("selectionchange", () => {
		if (composing) return;
		const node = document.getSelection()?.focusNode ?? null;
		const parent: Element | null = node instanceof Element ? node : (node?.parentElement ?? null);
		const nowOpen = parent?.closest<HTMLElement>(`.${CLASS}`) ?? null;
		if (nowOpen !== open) {
			open?.removeAttribute("data-open");
			nowOpen?.setAttribute("data-open", "");
			open = nowOpen;
		}
		const before = line;
		line = parent?.closest<HTMLElement>("[data-canvas] [data-kalem-path]") ?? null;
		for (const each of new Set<HTMLElement | null>([before, line])) {
			if (each?.textContent?.includes("$") === true) dressMath(each, previews);
		}
	});
}
