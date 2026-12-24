/** Find in Files and Search Everywhere: what is asked, what comes back, and how a line matches. */

export interface FindQuery {
	readonly text: string;
	readonly matchCase: boolean;
	readonly wholeWords: boolean;
	readonly regex: boolean;
	/** Globs separated by commas; `!` before one leaves those files out. Empty for all files. */
	readonly mask: string;
}

export interface FindMatch {
	readonly path: string;
	/** Below the workspace folder, with `/`; with several folders, from the folder's name. */
	readonly relative: string;
	/** From 1. */
	readonly line: number;
	/** In the whole line. */
	readonly column: number;
	readonly length: number;
	/** The line, or the part of a long line around the match. */
	readonly text: string;
	/** Where `text` starts in the line. */
	readonly offset: number;
}

export interface FindResult {
	readonly matches: readonly FindMatch[];
	readonly files: number;
	readonly truncated: boolean;
	/** A regular expression that does not compile, with why. */
	readonly error: string | null;
}

/** One match, as `FindMatch` tells where it is. */
export type ReplaceTarget = Pick<FindMatch, "path" | "line" | "column">;

/** A file a replacement left as it was, with why. */
export interface KeptFile {
	readonly relative: string;
	readonly why: "unsaved" | "encoding" | "changed" | "failed";
}

export interface ReplaceResult {
	/** How many matches were replaced; for the way back, 0. */
	readonly matches: number;
	/** How many files were written. */
	readonly files: number;
	readonly kept: readonly KeptFile[];
	/** The user said no. */
	readonly cancelled: boolean;
}

export interface FilePreview {
	/** The line number of `lines[0]`. */
	readonly first: number;
	readonly lines: readonly string[];
}

export interface WorkspaceFile {
	readonly path: string;
	readonly relative: string;
	readonly name: string;
}

export interface WorkspaceHeading {
	readonly path: string;
	readonly relative: string;
	readonly line: number;
	readonly level: number;
	readonly text: string;
}

export interface Span {
	readonly column: number;
	readonly length: number;
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;
const MAX_PER_LINE = 50;

/** Lower case, one character for one, so that columns stay the line's. */
export function foldCase(text: string, lang: string): string {
	let folded = "";
	for (const char of text) {
		const lower = char.toLocaleLowerCase(lang);
		folded += lower.length === char.length ? lower : char;
	}
	return folded;
}

function isWordAt(line: string, column: number, length: number): boolean {
	const before = line[column - 1];
	const after = line[column + length];
	return (
		(before === undefined || !WORD_CHAR.test(before)) &&
		(after === undefined || !WORD_CHAR.test(after))
	);
}

export type LineMatcher = (line: string) => Span[];

/** How a line is searched for `query`; a message when the regular expression is not one. */
export function lineMatcher(
	query: FindQuery,
	lang: string,
	most = MAX_PER_LINE,
): LineMatcher | string {
	if (query.text === "") return () => [];
	const keep = (line: string, span: Span): boolean =>
		!query.wholeWords || isWordAt(line, span.column, span.length);

	if (query.regex) {
		let pattern: RegExp;
		try {
			pattern = new RegExp(query.text, query.matchCase ? "g" : "gi");
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
		return (line) => {
			const spans: Span[] = [];
			pattern.lastIndex = 0;
			for (let found = pattern.exec(line); found !== null; found = pattern.exec(line)) {
				if (found[0] === "") {
					pattern.lastIndex++;
					continue;
				}
				const span = { column: found.index, length: found[0].length };
				if (keep(line, span)) spans.push(span);
				if (spans.length >= most) break;
			}
			return spans;
		};
	}

	const needle = query.matchCase ? query.text : foldCase(query.text, lang);
	return (line) => {
		const hay = query.matchCase ? line : foldCase(line, lang);
		const spans: Span[] = [];
		for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
			const span = { column: at, length: needle.length };
			if (keep(line, span)) spans.push(span);
			if (spans.length >= most) break;
		}
		return spans;
	};
}

const PREVIEW_WIDTH = 240;

/** The part of a long line shown for a match: some before it, more after. */
export function clipLine(line: string, column: number): { text: string; offset: number } {
	if (line.length <= PREVIEW_WIDTH) return { text: line, offset: 0 };
	const offset = Math.max(0, column - 60);
	return { text: line.slice(offset, offset + PREVIEW_WIDTH), offset };
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;

/** A Markdown text's headings, `#` and underlined, outside code fences. */
export function markdownHeadings(text: string): { line: number; level: number; text: string }[] {
	const headings: { line: number; level: number; text: string }[] = [];
	const lines = text.split(/\r\n|\r|\n/);
	let fence: string | null = null;
	for (const [i, line] of lines.entries()) {
		const opened = FENCE.exec(line);
		if (fence !== null) {
			if (opened !== null && (opened[1] as string).startsWith(fence)) fence = null;
			continue;
		}
		if (opened !== null) {
			fence = (opened[1] as string).slice(0, 3);
			continue;
		}
		const atx = ATX.exec(line);
		if (atx !== null) {
			const title = (atx[2] as string).trim();
			if (title !== "")
				headings.push({ line: i + 1, level: (atx[1] as string).length, text: title });
			continue;
		}
		const under = SETEXT.exec(line);
		const previous = lines[i - 1];
		if (
			under !== null &&
			previous !== undefined &&
			previous.trim() !== "" &&
			!ATX.test(previous) &&
			!FENCE.test(previous) &&
			headings.at(-1)?.line !== i
		) {
			headings.push({
				line: i,
				level: (under[1] as string).startsWith("=") ? 1 : 2,
				text: previous.trim(),
			});
		}
	}
	return headings;
}
