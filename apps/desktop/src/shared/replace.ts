/** Replace in a file and in files: what takes a match's place, the same way for both. */
import type { FindQuery, LineMatcher, Span } from "./find.js";
import { lineMatcher } from "./find.js";

/** What is put in place of the match at `span` in `line`. */
export type LineReplacer = (line: string, span: Span) => string;

const TEMPLATE = /\$(?:([$&])|(\d)(\d?)|<([^>]*)>)|\\([nt\\])/g;
const ESCAPED: Readonly<Record<string, string>> = { n: "\n", t: "\t", "\\": "\\" };

/** `$1`, `$&`, `$<name>`, `$$` and `\n`, `\t`, `\\` in a regular expression's replacement. */
function expand(template: string, found: RegExpExecArray): string {
	return template.replace(TEMPLATE, (all, sign, first, second, name, escaped) => {
		if (escaped !== undefined) return ESCAPED[escaped] ?? all;
		if (sign !== undefined) return sign === "$" ? "$" : found[0];
		if (name !== undefined) return found.groups === undefined ? all : (found.groups[name] ?? "");
		const both = Number(`${first}${second}`);
		if (second !== "" && both > 0 && both < found.length) return found[both] ?? "";
		const one = Number(first);
		return one > 0 && one < found.length ? `${found[one] ?? ""}${second}` : all;
	});
}

export function lineReplacer(query: FindQuery, replacement: string): LineReplacer {
	if (!query.regex) return () => replacement;
	let pattern: RegExp;
	try {
		pattern = new RegExp(query.text, query.matchCase ? "g" : "gi");
	} catch {
		return () => replacement;
	}
	return (line, span) => {
		pattern.lastIndex = span.column;
		const found = pattern.exec(line);
		return found === null || found.index !== span.column ? replacement : expand(replacement, found);
	};
}

export interface TextSpan {
	readonly from: number;
	readonly to: number;
}

const LINE = /([^\r\n]*)(\r\n|\r|\n|$)/g;

/** Calls `each` with every line of `text` and where it starts; stops when it returns `false`. */
function eachLine(text: string, each: (line: string, start: number) => boolean): void {
	LINE.lastIndex = 0;
	for (let found = LINE.exec(text); found !== null; found = LINE.exec(text)) {
		const start = found.index;
		const goOn = each(found[1] as string, start);
		if (!goOn || found[2] === "") break;
		// `each` may search another text with the same pattern.
		LINE.lastIndex = start + found[0].length;
	}
}

/** Where `text` has what is looked for, at most `limit` times. */
export function spansIn(text: string, matcher: LineMatcher, limit: number): TextSpan[] {
	const spans: TextSpan[] = [];
	eachLine(text, (line, start) => {
		for (const { column, length } of matcher(line)) {
			spans.push({ from: start + column, to: start + column + length });
			if (spans.length >= limit) return false;
		}
		return true;
	});
	return spans;
}

export interface TextChange extends TextSpan {
	readonly text: string;
}

/** The changes that replace every match in `text`, from its start to its end. */
export function replacements(
	text: string,
	matcher: LineMatcher,
	replacer: LineReplacer,
): TextChange[] {
	const changes: TextChange[] = [];
	eachLine(text, (line, start) => {
		for (const span of matcher(line)) {
			const from = start + span.column;
			changes.push({ from, to: from + span.length, text: replacer(line, span) });
		}
		return true;
	});
	return changes;
}

export function applyChanges(text: string, changes: readonly TextChange[]): string {
	const parts: string[] = [];
	let at = 0;
	for (const change of changes) {
		parts.push(text.slice(at, change.from), change.text);
		at = change.to;
	}
	parts.push(text.slice(at));
	return parts.join("");
}

/** A matcher that finds every match of a line, for replacing; a message when the expression is not one. */
export function everyMatch(query: FindQuery, lang: string): LineMatcher | string {
	return lineMatcher(query, lang, Number.POSITIVE_INFINITY);
}
