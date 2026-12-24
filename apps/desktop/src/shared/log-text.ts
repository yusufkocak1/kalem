/** What a log line loses before it is written: logins, e-mail addresses and the user's own folder's name. */
import { MASK, maskUrl } from "./network.js";

const URL_TEXT = /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s"'<>`]+/gi;
/** `Bearer abc123…`: a scheme and what looks like a credential, not a word. */
const SCHEME = /\b(Bearer|Basic|Token|ApiKey|Digest|Negotiate|NTLM)(\s+)([\w+/=.~-]{8,})/gi;
/** `token=…`, `"password": "…"`, `Cookie: …`. */
const NAMED =
	/(?<![\w-])(["']?)([\w-]{0,60}?(?:token|secret|passw(?:or)?d|parola|api[-_]?key|cookie|session[-_]?id))\1(\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,;&)}\]]+)/gi;
/** Tokens told by how they begin: GitHub's, OpenAI's and Anthropic's, Slack's, Atlassian's, a JWT. */
const KNOWN = /\b(?:gh[pousr]_|github_pat_|sk-|xox[abprs]-|ATATT|AKIA|eyJ)[\w.=/+-]{8,}/g;
const EMAIL = /(?<![\w.+-])[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+/g;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `text` without credentials; `home` (the user's folder, their name in it) becomes `~`. */
export function maskLogText(text: string, home = ""): string {
	let masked = text.replace(URL_TEXT, (url) => maskUrl(url));
	if (home.length > 3) {
		// `C:\Users\Ada`, `C:/Users/Ada` and `C:\\Users\\Ada` (JSON) are one folder.
		const parts = home.split(/[\\/]+/).map(escaped);
		masked = masked.replace(new RegExp(`${parts.join("[\\\\/]+")}(?![\\w-])`, "gi"), "~");
	}
	return masked
		.replace(NAMED, (_all, quote: string, name: string, sep: string, value: string) => {
			const mark = /^["']/.exec(value)?.[0] ?? "";
			return `${quote}${name}${quote}${sep}${mark}${MASK}${mark}`;
		})
		.replace(SCHEME, (all, scheme: string, space: string, value: string) =>
			/\d/.test(value) || value.length >= 20 ? `${scheme}${space}${MASK}` : all,
		)
		.replace(KNOWN, MASK)
		.replace(EMAIL, MASK);
}
