/**
 * Formulas inside a line, `$E=mc^2$`. Markdown itself knows no formulas: to
 * its parser `$\{a_1\}$` is text with escapes in it. `literalMath` escapes
 * what is between the dollars before a text is parsed, so the document holds
 * the LaTeX as written; `plainMath` takes the escapes out of what is written
 * back. Pure.
 */

export interface MathSpan {
	readonly from: number;
	readonly to: number;
	/** The LaTeX between the dollars. */
	readonly source: string;
}

/** No space inside the dollars, no letter or digit right outside them: `$5 ve 10$` in a sentence is money. */
const SPAN = /(?<![\p{L}\p{N}_\\$])\$(?![\s$])([^$\n`]{1,500}?)(?<![\s\\])\$(?![\p{L}\p{N}_$])/gu;
const PUNCTUATION = /[!-/:-@[-`{-~]/;
/** What Markdown reads as its own inside a line. */
const MARKDOWN = /[*_[\]<>&~]/;

/** Whether what is between two dollars is a formula, and not a price, a path or a placeholder. */
function isMath(source: string): boolean {
	if (source.includes("\\")) return true;
	if (/[^\s\p{L}\p{N}_^{}()+\-*/=<>.,:;!|'[\]&~]/u.test(source)) return false;
	// `$user_id$`: a name, not a subscript.
	if (/\p{L}{3,}_/u.test(source)) return false;
	if (/[\^_=]/.test(source)) return true;
	if (!/\p{L}/u.test(source)) return false;
	// Words with spaces between them are a sentence: "$5/kg ve 6$".
	if (/\p{L}{2,}\s|\s\p{L}{2,}/u.test(source)) return false;
	if (!/[+\-*/<>()|]/.test(source)) return source.length <= 2;
	return /(^|\P{L})\p{L}{1,2}($|\P{L})/u.test(source);
}

/** The formulas in a run of plain text. */
export function mathSpans(text: string): MathSpan[] {
	if (!text.includes("$")) return [];
	return [...text.matchAll(SPAN)]
		.filter((match) => isMath(match[1] as string))
		.map((match) => ({
			from: match.index,
			to: match.index + match[0].length,
			source: match[1] as string,
		}));
}

const FENCE = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})(.*)$/;
const CODE = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g;

/** `markdown` with `change` run on what is between the dollars of its formulas; code is left as it is. */
function eachFormula(
	markdown: string,
	change: (source: string, inTable: boolean) => string,
	read: (source: string) => string,
): string {
	if (!markdown.includes("$")) return markdown;
	const lines = markdown.split("\n");
	let fence: string | null = null;
	let frontmatter = /^---[ \t]*\r?$/.test(lines[0] ?? "");
	for (const [index, line] of lines.entries()) {
		if (frontmatter) {
			if (index > 0 && /^(?:---|\.\.\.)[ \t]*\r?$/.test(line)) frontmatter = false;
			continue;
		}
		const mark = FENCE.exec(line);
		const after = mark?.[2] ?? "";
		if (fence !== null) {
			if (mark?.[1]?.startsWith(fence) === true && after.trim() === "") fence = null;
			continue;
		}
		if (mark?.[1] !== undefined && !after.includes("`")) {
			fence = mark[1];
			continue;
		}
		if (!line.includes("$")) continue;
		const codes = [...line.matchAll(CODE)].map(
			(match) => [match.index, match.index + match[0].length] as const,
		);
		const inTable = line.trimStart().startsWith("|");
		lines[index] = line.replace(SPAN, (whole, source: string, at: number) => {
			if (codes.some(([from, to]) => at < to && at + whole.length > from)) return whole;
			return isMath(read(source)) ? `$${change(source, inTable)}$` : whole;
		});
	}
	return lines.join("\n");
}

function escaped(source: string, inTable: boolean): string {
	let out = "";
	for (let i = 0; i < source.length; i++) {
		const char = source[i] as string;
		const next = source[i + 1];
		if (char !== "\\" || next === undefined || !PUNCTUATION.test(next)) {
			out += MARKDOWN.test(char) ? `\\${char}` : char;
		} else if (inTable && next === "|") {
			// A table's own `\|`, the one way to have a bar in a cell.
			out += "\\|";
			i++;
		} else out += "\\\\";
	}
	return out;
}

function unescaped(source: string, inTable: boolean): string {
	return source.replace(/\\([!-/:-@[-`{-~])/g, (whole, char: string) =>
		inTable && char === "|" ? whole : char,
	);
}

/** Markdown whose formulas its parser leaves alone: every formula is plain text to it. */
export function literalMath(markdown: string): string {
	return eachFormula(markdown, escaped, (source) => source);
}

/** What `literalMath` put in, out again: the formulas as LaTeX has them. */
export function plainMath(markdown: string): string {
	return eachFormula(markdown, unescaped, (source) => unescaped(source, false));
}
