/**
 * Links that follow a renamed file or folder. Only the renamed part of each
 * link's address is written anew: the rest of the document stays as it was,
 * byte for byte.
 */
import type { Node } from "@kalem-editor/core";
import { parse } from "@kalem-editor/core";
import { relativeUrl } from "./images.js";
import { isLocalUrl } from "./local-urls.js";

/** A rename: both paths absolute, in the same folder. */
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

function samePlace(a: readonly string[], b: readonly string[], ignoreCase: boolean): boolean {
	const key = (part: string): string => {
		const whole = part.normalize("NFC");
		// kalem-locale-ok: file-system comparison; the Turkish rule would be wrong here
		return ignoreCase ? whole.toLowerCase() : whole;
	};
	return a.length === b.length && a.every((part, i) => key(part) === key(b[i] as string));
}

/** The new name as an address has it, encoded no more than the old one was. */
function nameInUrl(name: string, old: string): string {
	if (old.includes("%")) return relativeUrl(name);
	return name.replace(/[\s()<>%#?"&|^`{}[\]\\]/g, (char) => relativeUrl(char));
}

/**
 * `url` as it must be once the rename is done, in the document that was at
 * `document` before it; `null` when it does not go through the renamed file
 * or folder.
 */
export function movedUrl(url: string, document: string, rename: Rename): string | null {
	if (!isLocalUrl(url)) return null;
	const cut = url.search(/[?#]/);
	const segments = (cut === -1 ? url : url.slice(0, cut)).split("/");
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
	return changed ? segments.join("/") + (cut === -1 ? "" : url.slice(cut)) : null;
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
 * The document's text with its links to the renamed file or folder (or to
 * what is in it) following it, and how many did.
 */
export function relinkMarkdown(
	markdown: string,
	document: string,
	rename: Rename,
): { text: string; count: number } {
	// Most documents do not name it at all: those are not looked into any further.
	const name = partsOf(rename.from).at(-1) as string;
	if (!mentions(markdown, name)) return { text: markdown, count: 0 };

	const known = urlsOf(markdown);
	const skipped = fences(markdown);
	const edits: { start: number; end: number; url: string }[] = [];
	const consider = (start: number, end: number, html: boolean): void => {
		const raw = markdown.slice(start, end);
		const url = html ? raw.replace(/&amp;/g, "&") : raw.replace(ESCAPED, "$1");
		if (html ? skipped.some(([a, b]) => start >= a && start < b) : !known.has(url)) return;
		const next = movedUrl(url, document, rename);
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
