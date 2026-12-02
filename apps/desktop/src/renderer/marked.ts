import type { MatchRange } from "../shared/fuzzy.js";
import { el } from "./dom.js";

/** `text` with its `ranges` in `<mark>`. */
export function markedText(
	text: string,
	ranges: readonly MatchRange[],
	className: string,
): HTMLElement {
	const parts: (Node | string)[] = [];
	let at = 0;
	for (const [start, end] of ranges) {
		const from = Math.max(at, Math.min(start, text.length));
		const to = Math.min(end, text.length);
		if (to <= from) continue;
		if (from > at) parts.push(text.slice(at, from));
		parts.push(el("mark", { text: text.slice(from, to) }));
		at = to;
	}
	if (at < text.length) parts.push(text.slice(at));
	return el("span", { class: className, children: parts });
}
