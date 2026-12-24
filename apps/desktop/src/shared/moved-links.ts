/**
 * Links that follow a renamed or moved file or folder. Only the address of
 * a link that broke is written anew, of a renamed one only that part: the
 * rest of the document stays as it was, byte for byte.
 */
import type { Node } from "@kalem-editor/core";
import { parse } from "@kalem-editor/core";
import { relativeUrl } from "./images.js";
import { isLocalUrl } from "./local-urls.js";

/** A file or folder that got another name or another place: both paths absolute. */
export interface Rename {
	readonly from: string;
	readonly to: string;
	/** The file system takes `A.md` and `a.md` for one file (Windows, macOS). */
	readonly ignoreCase: boolean;
}

const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\)/i;

function partsOf(path: string): string[] {
	return path.split(WINDOWS_PATH.test(path) ? /[\\/]+/ : /\/+/).filter((part) => part !== "");
}

function sameName(a: string | undefined, b: string | undefined, ignoreCase: boolean): boolean {
	const key = (part: string | undefined): string | undefined => {
		const whole = part?.normalize("NFC");
		// kalem-locale-ok: file-system comparison; the Turkish rule would be wrong here
		return ignoreCase ? whole?.toLowerCase() : whole;
	};
	return key(a) === key(b);
}

function samePlace(a: readonly string[], b: readonly string[], ignoreCase: boolean): boolean {
	return a.length === b.length && a.every((part, i) => sameName(part, b[i], ignoreCase));
}

/** Where `path` is once the moves are done; `null` when it stays. */
function placeAfter(path: readonly string[], moves: readonly Rename[]): string[] | null {
	for (const { from, to, ignoreCase } of moves) {
		const start = partsOf(from);
		if (samePlace(path.slice(0, start.length), start, ignoreCase))
			return [...partsOf(to), ...path.slice(start.length)];
	}
	return null;
}

function isInPlace({ from, to, ignoreCase }: Rename): boolean {
	return samePlace(partsOf(from).slice(0, -1), partsOf(to).slice(0, -1), ignoreCase);
}

/** The new name as an address has it, encoded no more than the old one was. */
function nameInUrl(name: string, old: string): string {
	if (old.includes("%")) return relativeUrl(name);
	return name.replace(/[\s()<>%#?"&|^`{}[\]\\]/g, (char) => relativeUrl(char));
}

/**
 * `url` as it must be once the moves are done, in the document that was at
 * `document` before them; `null` when it still leads where it did.
 */
export function movedUrl(url: string, document: string, moves: readonly Rename[]): string | null {
	if (!isLocalUrl(url)) return null;
	const cut = url.search(/[?#]/);
	const path = cut === -1 ? url : url.slice(0, cut);
	if (path === "") return null;
	const [only] = moves;
	const next =
		only !== undefined && moves.length === 1 && isInPlace(only)
			? renamedPath(path, document, only)
			: relocatedPath(path, document, moves);
	return next === null ? null : next + (cut === -1 ? "" : url.slice(cut));
}

function decoded(segments: readonly string[]): string[] | null {
	try {
		return segments.map((segment) => decodeURIComponent(segment));
	} catch {
		return null;
	}
}

/** Where the segments lead from the folder `at`. */
function resolved(at: readonly string[], segments: readonly string[]): string[] {
	const place = [...at];
	for (const segment of segments) {
		if (segment === "..") place.pop();
		else if (segment !== "" && segment !== ".") place.push(segment);
	}
	return place;
}

/** A link whose document or target went to another folder: the way there is written anew. */
function relocatedPath(path: string, document: string, moves: readonly Rename[]): string | null {
	const segments = path.split("/");
	const names = decoded(segments);
	if (names === null) return null;
	const ignoreCase = moves.some((move) => move.ignoreCase);
	const own = partsOf(document);
	const target = resolved(own.slice(0, -1), names);
	const goal = placeAfter(target, moves) ?? target;
	const folder = (placeAfter(own, moves) ?? own).slice(0, -1);
	if (samePlace(resolved(folder, names), goal, ignoreCase)) return null;

	let shared = 0;
	while (shared < folder.length && sameName(folder[shared], goal[shared], ignoreCase)) shared++;
	// Another drive: no relative address leads there.
	if (shared === 0 && WINDOWS_PATH.test(document)) return null;
	const kept = new Map(names.map((name, i) => [name, segments[i] as string]));
	const way = [
		...folder.slice(shared).map(() => ".."),
		...goal.slice(shared).map((name) => kept.get(name) ?? nameInUrl(name, path)),
	];
	if (way.length === 0) return ".";
	return (
		(path.startsWith("./") && way[0] !== ".." ? "./" : "") +
		way.join("/") +
		(path.endsWith("/") ? "/" : "")
	);
}

/** A link through a renamed file or folder: only that name in it changes. */
function renamedPath(path: string, document: string, rename: Rename): string | null {
	const segments = path.split("/");
	const from = partsOf(rename.from);
	const name = partsOf(rename.to).at(-1) as string;
	const at = partsOf(document).slice(0, -1);
	let changed = false;
	for (const [i, segment] of segments.entries()) {
		let part: string;
		try {
			part = decodeURIComponent(segment);
		} catch {
			return null;
		}
		if (part === "" || part === ".") continue;
		if (part === "..") {
			at.pop();
			continue;
		}
		at.push(part);
		if (!samePlace(at, from, rename.ignoreCase)) continue;
		const renamed = nameInUrl(name, segment);
		if (renamed !== segment) {
			segments[i] = renamed;
			changed = true;
		}
	}
	return changed ? segments.join("/") : null;
}

const ESCAPED = /\\([!-/:-@[-`{-~])/g;

/** Where a link's address ends that begins at `start`, outside `<…>`. */
function bareEnd(text: string, start: number): number {
	let depth = 0;
	let i = start;
	for (; i < text.length; i++) {
		const char = text[i] as string;
		if (char === "\\") i++;
		else if (/\s/.test(char)) break;
		else if (char === "(") depth++;
		else if (char === ")" && depth-- === 0) break;
	}
	return Math.min(i, text.length);
}

function urlsOf(markdown: string): Set<string> {
	const urls = new Set<string>();
	const walk = (node: Node): void => {
		if ("url" in node && typeof node.url === "string") urls.add(node.url);
		if ("children" in node) for (const child of node.children as Node[]) walk(child);
	};
	walk(parse(markdown));
	return urls;
}

/** The ranges of the fenced code blocks: what looks like a link there is only text. */
function fences(text: string): [number, number][] {
	const ranges: [number, number][] = [];
	let open: { mark: string; start: number } | null = null;
	for (const line of text.matchAll(/^.*$/gm)) {
		const mark = /^[ \t>]*(`{3,}|~{3,})(.*)$/.exec(line[0].replace(/\r$/, ""));
		if (mark === null) continue;
		const [, fence, rest] = mark as unknown as [string, string, string];
		if (open === null) {
			if (fence[0] === "~" || !rest.includes("`")) open = { mark: fence, start: line.index };
		} else if (fence.startsWith(open.mark) && rest.trim() === "") {
			ranges.push([open.start, line.index]);
			open = null;
		}
	}
	if (open !== null) ranges.push([open.start, text.length]);
	return ranges;
}

/**
 * The document's text with its links to what was renamed or moved (or to
 * what is in it) following it, and how many did. `document` is where the
 * document was before.
 */
export function relinkMarkdown(
	markdown: string,
	document: string,
	moves: readonly Rename[],
): { text: string; count: number } {
	// Most documents stay and do not name what moved: those are not looked into any further.
	const goes = placeAfter(partsOf(document), moves) !== null;
	const named = moves.some(({ from }) => mentions(markdown, partsOf(from).at(-1) as string));
	if (!goes && !named) return { text: markdown, count: 0 };

	const known = urlsOf(markdown);
	const skipped = fences(markdown);
	const edits: { start: number; end: number; url: string }[] = [];
	const consider = (start: number, end: number, html: boolean): void => {
		const raw = markdown.slice(start, end);
		const url = html ? raw.replace(/&amp;/g, "&") : raw.replace(ESCAPED, "$1");
		if (html ? skipped.some(([a, b]) => start >= a && start < b) : !known.has(url)) return;
		const next = movedUrl(url, document, moves);
		if (next === null) return;
		// What had to be escaped where the address stands is escaped again.
		const written =
			raw === url ? next : html ? next.replace(/&/g, "&amp;") : next.replace(/[()\\]/g, "\\$&");
		edits.push({ start, end, url: written });
	};
	// `[text](address "title")` and `[label]: address`.
	for (const found of markdown.matchAll(/\](?:\(|:)[ \t]*(?:\r?\n[ \t]*)?(<?)/g)) {
		const start = found.index + found[0].length;
		if (found[1] === "<") {
			const end = markdown.slice(start, start + 4096).search(/[>\r\n]/);
			if (end !== -1) consider(start, start + end, false);
		} else consider(start, bareEnd(markdown, start), false);
	}
	// An HTML picture or link: `<img src="address">`.
	for (const found of markdown.matchAll(/<[a-z][^<>]*?\s(?:src|href)\s*=\s*(["'])/gi)) {
		const start = found.index + found[0].length;
		const end = markdown.indexOf(found[1] as string, start);
		if (end !== -1 && end - start < 4096) consider(start, end, true);
	}

	edits.sort((a, b) => a.start - b.start);
	let text = "";
	let last = 0;
	for (const edit of edits) {
		text += markdown.slice(last, edit.start) + edit.url;
		last = edit.end;
	}
	return { text: text + markdown.slice(last), count: edits.length };
}

/** Whether the text may have `name` in an address, however it is encoded there. */
function mentions(text: string, name: string): boolean {
	const plain = (value: string): string =>
		// kalem-locale-ok: both sides fold the same way; this only sorts out documents
		value.normalize("NFC").toLowerCase();
	const wanted = plain(name);
	if (plain(text).includes(wanted)) return true;
	if (!/[%\\&]/.test(text)) return false;
	const decoded = text
		.replace(ESCAPED, "$1")
		.replace(/&amp;/g, "&")
		.replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
			try {
				return decodeURIComponent(encoded);
			} catch {
				return encoded;
			}
		});
	return plain(decoded).includes(wanted);
}
