/**
 * A document's table of contents: a list of links to its headings, plain
 * Markdown that GitHub and the like follow too. It carries no marker; a
 * list is taken for one when every item of it is a link into the document.
 * Pure.
 */
import type { Block, Inline, Root } from "@kalem-editor/core";

type List = Extract<Block, { type: "list" }>;
type Item = List["children"][number];

export interface TocHeading {
	readonly level: number;
	readonly text: string;
	/** Its address in the document, without the `#`. */
	readonly slug: string;
}

/** Three levels of headings: deeper ones make a table longer than it helps. */
const LEVELS = 3;

function plain(node: Inline): string {
	switch (node.type) {
		case "text":
		case "inlineCode":
			return node.value;
		case "html":
		case "image":
		case "imageReference":
			return "";
		case "break":
			return " ";
		default:
			return node.children.map(plain).join("");
	}
}

const textOf = (nodes: readonly Inline[]): string =>
	nodes.map(plain).join("").replace(/\s+/g, " ").trim();

/** The address GitHub gives a heading; a second one of the same name gets `-1`. */
function slugger(): (text: string) => string {
	const seen = new Map<string, number>();
	return (text) => {
		const base = text
			// kalem-locale-ok: GitHub lowercases the same way in every language
			.toLowerCase()
			.replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
			.replace(/ /g, "-");
		let slug = base;
		while (seen.has(slug)) {
			const next = (seen.get(base) as number) + 1;
			seen.set(base, next);
			slug = `${base}-${next}`;
		}
		seen.set(slug, 0);
		return slug;
	};
}

/** Every heading of the document, those in quotes and lists too, in order. */
export function headingsOf(doc: Root): TocHeading[] {
	const slug = slugger();
	const found: TocHeading[] = [];
	const visit = (node: { type: string; children?: readonly unknown[] }): void => {
		if (node.type === "heading") {
			const { depth, children } = node as Extract<Block, { type: "heading" }>;
			const text = textOf(children);
			found.push({ level: depth, text, slug: slug(text) });
			return;
		}
		for (const child of node.children ?? []) visit(child as typeof node);
	};
	visit(doc);
	return found;
}

/** Which heading a link's address (`#kapsam`, encoded or not) goes to; -1 for none. */
export function headingAt(headings: readonly TocHeading[], url: string): number {
	let address = url.replace(/^#/, "");
	try {
		address = decodeURIComponent(address);
	} catch {
		// Not encoded: as it is written.
	}
	const exact = headings.findIndex(({ slug }) => slug === address);
	if (exact !== -1) return exact;
	// "İ" in lower case has a dot of its own, which nobody writes.
	const plain = (slug: string): string => slug.replace(/\u0307/g, "").normalize("NFC");
	return headings.findIndex(({ slug }) => plain(slug) === plain(address));
}

/** The headings a table lists: not the document's own title, and three levels at most. */
function listed(headings: readonly TocHeading[]): TocHeading[] {
	const named = headings.filter(({ text }) => text !== "");
	const [first, ...rest] = named;
	const isTitle = first?.level === 1 && rest.every(({ level }) => level > 1);
	const shown = isTitle ? rest : named;
	const top = Math.min(...shown.map(({ level }) => level));
	return shown.filter(({ level }) => level < top + LEVELS);
}

/** The table for these headings; `null` when there is nothing to list. */
export function tocOf(headings: readonly TocHeading[]): List | null {
	const entries = listed(headings);
	if (entries.length === 0) return null;
	const build = (from: number, to: number): List => {
		const items: Item[] = [];
		let at = from;
		while (at < to) {
			const { level, text, slug } = entries[at] as TocHeading;
			let end = at + 1;
			while (end < to && (entries[end] as TocHeading).level > level) end++;
			items.push({
				type: "listItem",
				checked: null,
				spread: false,
				children: [
					{
						type: "paragraph",
						children: [
							{
								type: "link",
								url: `#${slug}`,
								title: null,
								children: [{ type: "text", value: text }],
							},
						],
					},
					...(end > at + 1 ? [build(at + 1, end)] : []),
				],
			});
			at = end;
		}
		return { type: "list", ordered: false, start: null, spread: false, children: items };
	};
	return build(0, entries.length);
}

/** A table's links in order, with how deep each is; `null` when the block is not one. */
function linksOf(block: Block | undefined): string[] | null {
	const links: string[] = [];
	const visit = (list: Block, depth: number): boolean => {
		if (list.type !== "list") return false;
		return list.children.every((item) => {
			const [line, ...rest] = item.children;
			if (line?.type !== "paragraph" || item.checked !== null || rest.length > 1) return false;
			const [link, ...more] = line.children;
			if (link?.type !== "link" || more.length > 0 || !link.url.startsWith("#")) return false;
			// Confluence's kept parts are links into the page too (`confluence-storage.ts`).
			if (link.url.startsWith("#confluence-")) return false;
			links.push(`${depth}${link.url} ${textOf(link.children)}`);
			return rest[0] === undefined || visit(rest[0], depth + 1);
		});
	};
	return block !== undefined && visit(block, 0) ? links : null;
}

/** Where the document's table of contents is among its blocks; -1 when it has none. */
export function tocIndex(doc: Root): number {
	return doc.children.findIndex((block) => linksOf(block as Block) !== null);
}

/** Whether two tables list the same headings in the same way. */
export function sameToc(a: Block | undefined, b: Block | null): boolean {
	const [left, right] = [linksOf(a), b === null ? null : linksOf(b)];
	return left !== null && right !== null && left.join("\n") === right.join("\n");
}

/**
 * The document with its table brought up to its headings; `null` when it has
 * none, or it is right already. With `before` (the headings as they were),
 * only a table that listed those: one the user made their own stays.
 */
export function withFreshToc(doc: Root, before?: readonly TocHeading[]): Root | null {
	const index = tocIndex(doc);
	const block = doc.children[index] as Block | undefined;
	if (block === undefined) return null;
	const fresh = tocOf(headingsOf(doc));
	if (fresh === null || sameToc(block, fresh)) return null;
	if (before !== undefined && !sameToc(block, tocOf(before))) return null;
	const children = [...doc.children];
	children[index] = { ...fresh, ...(block.id === undefined ? {} : { id: block.id }) };
	return { ...doc, children };
}
