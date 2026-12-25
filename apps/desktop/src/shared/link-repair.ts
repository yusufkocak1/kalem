/**
 * Repairs links that Kalem before 3.62.2 wrapped in themselves: a link whose
 * text is its address, `[U](U)`, was read back as one long address and was
 * wrapped once more on every save (`[[U\](U)](U](U))`).
 */

export interface Repaired {
	readonly text: string;
	readonly links: number;
}

interface Unwrapped {
	readonly label: string;
	readonly url: string;
	/** What stood right after the link and was swallowed with it. */
	readonly rest: string;
	/** How many times the link was wrapped. */
	readonly depth: number;
	/** Where the wrapped link ends in the text. */
	readonly end: number;
}

const LABEL = /^(?:https?:\/\/|www\.)(?:(?!\\*\]\()[^\s[\]<>])+/;
const TARGET = /^\\*\]\((?=https?:\/\/)/;
const LEFT_OVER = /^[^\s<>[]*\]\\*\(/;
const REST = /^(?:(?!\\*\]\()[^\s[\]<>])*/;

/** The end of the bracket that opened just before `from`; -1 when it does not close. */
function closing(text: string, from: number): number {
	let depth = 1;
	for (let i = from; i < text.length; i++) {
		const ch = text[i] as string;
		if (/[\s<>]/.test(ch)) return -1;
		if (ch === "\\") i++;
		else if (ch === "(") depth++;
		else if (ch === ")" && --depth === 0) return i;
	}
	return -1;
}

/** Reads `U](U)`, `U\](U)](U](U))`, … at the start of `text`. */
function unwrap(text: string): Unwrapped | null {
	const label = LABEL.exec(text)?.[0];
	if (label === undefined) return null;
	let end = label.length;
	let url: string | null = null;
	let rest = "";
	let depth = 0;
	for (;;) {
		const swallowed = depth > 0 && text.startsWith(rest, end) ? rest.length : 0;
		const open = TARGET.exec(text.slice(end + swallowed));
		if (open === null) break;
		const from = end + swallowed + open[0].length;
		const close = closing(text, from);
		if (close === -1) break;
		url ??= text.slice(from, close);
		end = close + 1;
		depth++;
		if (depth === 1) rest = REST.exec(text.slice(end))?.[0] ?? "";
	}
	// Something of the wrapping is left over: half a repair would be worse than none.
	if (url === null || url.includes("](") || LEFT_OVER.test(text.slice(end))) return null;
	return { label, url, rest, depth, end };
}

/** Code, which is left as it is, or the brackets a wrapped link starts with. */
const CODE_OR_LINK =
	/(?:^|(?<=\n)) {0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n {0,3}\1[`~]*[ \t]*(?=\n|$)|$)|$)|(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\2(?!`)|((?:\\?\[)+)(?=https?:\/\/|www\.)/g;

export function repairMarkdownLinks(markdown: string): Repaired {
	if (!/\]\(https?:\/\//.test(markdown)) return { text: markdown, links: 0 };
	let text = "";
	let links = 0;
	let at = 0;
	CODE_OR_LINK.lastIndex = 0;
	for (let match = CODE_OR_LINK.exec(markdown); match; match = CODE_OR_LINK.exec(markdown)) {
		const brackets = match[3]?.match(/\\?\[/g);
		if (brackets === undefined || brackets === null) continue;
		const start = match.index + match[0].length;
		const link = unwrap(markdown.slice(start, start + 20_000));
		if (link === null || (link.depth === 1 && brackets.at(-1) === "[")) continue;
		const kept = brackets.slice(0, Math.max(0, brackets.length - link.depth)).join("");
		const rest = link.depth > 1 ? link.rest : "";
		text += `${markdown.slice(at, match.index)}${kept}[${link.label}](${link.url})${rest}`;
		at = start + link.end;
		CODE_OR_LINK.lastIndex = at;
		links++;
	}
	return { text: text + markdown.slice(at), links };
}

/** An address written as text, whose marks were escaped: `https://a.com/\_x\_`. */
const ESCAPED_ANCHOR = /(<a\b[^>]*\bhref=")(https?:[^"\\]*\\[_*~[\]][^"]*)("[^>]*>)\2<\/a>/g;
const WRAPPED_ANCHOR = /(\[*)(<a\b[^>]*\bhref=")[^"]*\]\(https?:[^"]*("[^>]*>)([^<]*)<\/a>/g;

/** The same in Confluence storage: `[<a href="U](U)">U](U)</a>`. */
export function repairStorageLinks(storage: string): Repaired {
	let links = 0;
	const unwrapped = storage.replace(
		WRAPPED_ANCHOR,
		(whole, brackets: string, open: string, close: string, body: string) => {
			const link = unwrap(body);
			if (link === null) return whole;
			const after = body.slice(link.end);
			if (after !== "" && after !== link.rest) return whole;
			links++;
			return `${brackets.slice(link.depth)}${open}${link.url}${close}${link.label}</a>${link.rest}`;
		},
	);
	const text = unwrapped.replace(
		ESCAPED_ANCHOR,
		(whole, open: string, href: string, close: string) => {
			if (href.includes("](")) return whole;
			links++;
			const url = href.replace(/\\([_*~[\]])/g, "$1");
			return `${open}${url}${close}${url}</a>`;
		},
	);
	return { text, links };
}
