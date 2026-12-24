/**
 * Reads code well enough to follow a name: where it is declared, in which
 * block, and what a file imports. The code is not compiled; comments and
 * strings are blanked, and declarations are told by the words around them.
 */
import { extension } from "./paths.js";

export type CodeFamily = "java" | "script" | "markup" | "other";

const SCRIPT = ["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"];
const MARKUP = ["vue", "html", "htm", "svelte"];
/** Languages whose names are only looked up by their declaring words, each among its own files. */
const OTHER: readonly (readonly string[])[] = [
	["py"],
	["kt", "kts"],
	["groovy", "gradle"],
	["cs"],
	["go"],
	["rs"],
	["php"],
	["rb"],
	["swift"],
	["scala"],
	["c", "h", "cc", "cpp", "hpp"],
	["sql"],
];

/** The kind of code a file has; `null` for one with no names to follow. */
export function codeFamily(path: string): CodeFamily | null {
	const ext = extension(path);
	if (ext === "java") return "java";
	if (SCRIPT.includes(ext)) return "script";
	if (MARKUP.includes(ext)) return "markup";
	return OTHER.some((group) => group.includes(ext)) ? "other" : null;
}

/** The extensions of the files a name in `path` may be declared or used in. */
export function relatedExtensions(path: string): readonly string[] {
	const ext = extension(path);
	if (ext === "java") return ["java"];
	if (SCRIPT.includes(ext) || MARKUP.includes(ext)) return [...SCRIPT, ...MARKUP];
	return OTHER.find((group) => group.includes(ext)) ?? [];
}

// --- Comments and strings -----------------------------------------------------

function blank(text: string): string {
	return text.replace(/[^\r\n]/g, " ");
}

/** `text` with the insides of its comments and strings blanked; every offset stays. */
function maskCurly(text: string): string {
	let out = "";
	/** The depth of `{` in each open `${`, so its `}` goes back to the template. */
	const templates: number[] = [];
	let depth = 0;
	let i = 0;
	const take = (end: number, keep: boolean): void => {
		out += keep ? text.slice(i, end) : blank(text.slice(i, end));
		i = end;
	};
	const template = (): void => {
		let end = i;
		while (end < text.length && text[end] !== "`" && !text.startsWith("${", end)) {
			end += text[end] === "\\" ? 2 : 1;
		}
		take(Math.min(end, text.length), false);
		if (text[i] === "`") take(i + 1, true);
		else if (i < text.length) {
			take(i + 2, true);
			templates.push(depth);
			depth++;
		}
	};
	while (i < text.length) {
		const char = text[i] as string;
		if (char === "/" && text[i + 1] === "/") {
			const end = text.indexOf("\n", i);
			take(end === -1 ? text.length : end, false);
		} else if (char === "/" && text[i + 1] === "*") {
			const end = text.indexOf("*/", i + 2);
			take(end === -1 ? text.length : end + 2, false);
		} else if (text.startsWith('"""', i)) {
			const end = text.indexOf('"""', i + 3);
			take(end === -1 ? text.length : end + 3, false);
		} else if (char === '"' || char === "'") {
			let end = i + 1;
			while (end < text.length && text[end] !== char && text[end] !== "\n") {
				end += text[end] === "\\" ? 2 : 1;
			}
			take(i + 1, true);
			take(Math.min(end, text.length), false);
			if (text[i] === char) take(i + 1, true);
		} else if (char === "`") {
			take(i + 1, true);
			template();
		} else if (char === "}") {
			depth--;
			take(i + 1, true);
			if (templates.at(-1) === depth) {
				templates.pop();
				template();
			}
		} else {
			if (char === "{") depth++;
			take(i + 1, true);
		}
	}
	return out;
}

/** Only the scripts of a page are code; elsewhere an apostrophe is an apostrophe. */
function maskMarkup(text: string): string {
	return text.replace(
		/(<script\b[^>]*>)([\s\S]*?)(<\/script>)|<!--[\s\S]*?-->/gi,
		(whole, open?: string, code?: string, close?: string) =>
			open === undefined ? blank(whole) : `${open}${maskCurly(code ?? "")}${close}`,
	);
}

export function maskCode(text: string, family: CodeFamily): string {
	if (family === "markup") return maskMarkup(text);
	return family === "other" ? text : maskCurly(text);
}

// --- Blocks ---------------------------------------------------------------------

interface Block {
	readonly open: number;
	readonly close: number;
}

/** The end of the bracket opened at `open`; the text's end when it is not closed. */
export function closing(code: string, open: number): number {
	const start = code[open] as string;
	const end = start === "(" ? ")" : start === "{" ? "}" : "]";
	let depth = 0;
	for (let i = open; i < code.length; i++) {
		if (code[i] === start) depth++;
		else if (code[i] === end && --depth === 0) return i;
	}
	return code.length;
}

/** The innermost `{` or `(` around `offset`, of the kinds asked for. */
function opening(code: string, offset: number, kinds = "{("): number {
	let curly = 0;
	let round = 0;
	for (let i = offset - 1; i >= 0; i--) {
		const char = code[i];
		if (char === "}") curly++;
		else if (char === ")") round++;
		else if (char === "{") {
			if (curly > 0) curly--;
			else if (kinds.includes("{")) return i;
			else return -1;
		} else if (char === "(") {
			if (round > 0) round--;
			else if (kinds.includes("(")) return i;
		}
	}
	return -1;
}

/** What is written before a `{`, back to the statement before it. */
function headOf(code: string, open: number): string {
	let start = open;
	while (start > 0 && !";{}".includes(code[start - 1] as string)) start--;
	return code.slice(start, open);
}

const TYPE_HEAD =
	/(?:^|[\s)])(?:class|interface|enum|record)\s+[\p{L}\p{N}_$]|\btype\s+[\p{L}\p{N}_$]+[^=]*=\s*$/u;

function isTypeBody(code: string, open: number): boolean {
	return TYPE_HEAD.test(headOf(code, open));
}

// --- Declarations -----------------------------------------------------------------

export type DeclarationKind = "type" | "function" | "member" | "property" | "variable";

export interface Declaration {
	readonly offset: number;
	readonly kind: DeclarationKind;
	/** Where a local name can be used; `null` for a name of the file or of a type. */
	readonly scope: Block | null;
}

const escapeWord = (word: string): string => word.replace(/[$]/g, "\\$&");

/** Each place `word` stands by itself. */
export function occurrences(code: string, word: string): number[] {
	const found: number[] = [];
	for (let at = code.indexOf(word); at !== -1; at = code.indexOf(word, at + word.length)) {
		if (!isNameChar(code[at - 1]) && !isNameChar(code[at + word.length])) found.push(at);
	}
	return found;
}

export function isNameChar(char: string | undefined): boolean {
	return char !== undefined && /[\p{L}\p{N}_$]/u.test(char);
}

const NOT_A_TYPE = new Set(
	(
		"return new throw else case assert instanceof yield do goto import package extends implements throws " +
		"in of typeof await delete export default if while for switch"
	).split(" "),
);

/** Whether what stands before `offset` can be a Java type: `String `, `List<X> `, `int[] `. */
function afterType(code: string, offset: number): boolean {
	const before = code.slice(Math.max(0, offset - 200), offset);
	const match = /(?:([\p{L}\p{N}_$]+)|[\p{L}\p{N}_$?>\]]>|\]|\.\.\.)\s+$/u.exec(before);
	if (match === null) return false;
	return match[1] === undefined || !(NOT_A_TYPE.has(match[1]) || /^\d/.test(match[1]));
}

function localScope(code: string, offset: number): Block | null {
	const open = opening(code, offset, "{(");
	if (open === -1) return null;
	if (code[open] === "{") {
		return isTypeBody(code, open) ? null : { open, close: closing(code, open) };
	}
	// A parameter, or a loop's variable: it lives in the block that follows.
	const end = closing(code, open);
	const after = /^\)\s*(?:throws\s+[\p{L}\p{N}_$.,\s]+|:[^={;]+)?(?:=>|->)?\s*\{/u.exec(
		code.slice(end, end + 400),
	);
	if (after !== null) {
		return { open, close: closing(code, end + after[0].length - 1) };
	}
	if (/^\)\s*(?::[^={;]+)?(?:=>|->)/.test(code.slice(end, end + 200))) {
		return { open, close: expressionEnd(code, end + 1) };
	}
	const outer = opening(code, open, "{");
	return { open, close: outer === -1 ? code.length : closing(code, outer) };
}

/** Where an arrow's expression ends: at the bracket, comma or semicolon that is not its own. */
function expressionEnd(code: string, from: number): number {
	let depth = 0;
	for (let i = from; i < code.length; i++) {
		const char = code[i] as string;
		if ("([{".includes(char)) depth++;
		else if (")]}".includes(char)) {
			if (depth === 0) return i;
			depth--;
		} else if (depth === 0 && (char === ";" || char === ",")) return i;
	}
	return code.length;
}

function javaDeclaration(code: string, at: number, word: string): Declaration | null {
	const after = code.slice(at + word.length, at + word.length + 40);
	const before = code.slice(Math.max(0, at - 60), at);
	if (/(?:\bclass|\binterface|\benum|\brecord)\s+$/.test(before)) {
		return { offset: at, kind: "type", scope: null };
	}
	const call = /^\s*\(/.exec(after);
	if (call !== null) {
		const constructs = /(?:^|[;{}])\s*$/.test(before) && javaTypeAround(code, at) === word;
		if (constructs || afterType(code, at)) {
			const end = closing(code, at + word.length + call[0].length - 1);
			if (/^\)\s*(?:\{|;|throws\b|default\b)/.test(code.slice(end, end + 40))) {
				return { offset: at, kind: "member", scope: null };
			}
		}
	} else if (/^\s*(?:=(?!=)|;|,|\)|:(?!:)|\[\s*\]\s*[=;])/.test(after) && afterType(code, at)) {
		const open = opening(code, at);
		if (open !== -1 && code[open] === "(") {
			// `record Point(int x)`: the parts of a record are its members.
			if (
				/\brecord\s+[\p{L}\p{N}_$]+(?:<[^(]*>)?\s*$/u.test(
					code.slice(Math.max(0, open - 120), open),
				)
			) {
				return { offset: at, kind: "member", scope: null };
			}
		}
		const scope = localScope(code, at);
		return { offset: at, kind: scope === null ? "member" : "variable", scope };
	} else if (/^\s*->/.test(after)) {
		const arrow = code.indexOf("->", at) + 2;
		const block = /^\s*\{/.exec(code.slice(arrow, arrow + 20));
		const close =
			block === null ? expressionEnd(code, arrow) : closing(code, arrow + (block[0].length - 1));
		return { offset: at, kind: "variable", scope: { open: at, close } };
	}
	if (/[{,;]\s*(?:@[\p{L}\p{N}_$.]+\s+)*$/u.test(before) && /^\s*[(,;{}]/.test(after)) {
		const open = opening(code, at, "{(");
		if (
			open !== -1 &&
			code[open] === "{" &&
			/\benum\s+[\p{L}\p{N}_$]+/u.test(headOf(code, open)) &&
			// The constants come before the enum's first semicolon.
			!topLevelSemicolon(code, open + 1, at)
		) {
			return { offset: at, kind: "member", scope: null };
		}
	}
	return null;
}

function topLevelSemicolon(code: string, from: number, to: number): boolean {
	let depth = 0;
	for (let i = from; i < to; i++) {
		const char = code[i] as string;
		if ("({".includes(char)) depth++;
		else if (")}".includes(char)) depth--;
		else if (char === ";" && depth === 0) return true;
	}
	return false;
}

const MODIFIERS =
	/(?:^|[\n{};,])[ \t]*(?:(?:export|default|async|static|get|set|public|private|protected|readonly|override|abstract|declare)\s+)*\*?\s*$/;
const NOT_A_METHOD = new Set("if for while switch catch function return with".split(" "));

function scriptDeclaration(code: string, at: number, word: string): Declaration | null {
	const before = code.slice(Math.max(0, at - 160), at);
	const after = code.slice(at + word.length, at + word.length + 200);
	if (/\b(?:class|interface|type|enum|namespace)\s+$/.test(before)) {
		if (/^\s*[{<=]|^\s+(?:extends|implements)\b/.test(after)) {
			return { offset: at, kind: "type", scope: null };
		}
	}
	const scopeOf = (): Block | null => localScope(code, at);
	if (/\bfunction\s*\*?\s*$/.test(before)) {
		return { offset: at, kind: "function", scope: scopeOf() };
	}
	if (/\b(?:const|let|var)\s+$/.test(before)) {
		return { offset: at, kind: "variable", scope: scopeOf() };
	}
	if (/\.\s*$/.test(before) && !/\.\.\.\s*$/.test(before)) return null;
	// `const { a, b: c } = …`
	const pattern = /\b(?:const|let|var)\s*([{[][^=;]*)$/.exec(before);
	if (pattern !== null && !/^\s*:/.test(after) && /^[^=;(]*[}\]]/.test(after)) {
		const open = at - (pattern[1] as string).length;
		return { offset: at, kind: "variable", scope: localScope(code, open) };
	}
	const starts = MODIFIERS.test(before);
	const call = /^\s*(?:<[^>(]*>)?\s*\(/.exec(after);
	if (call !== null && starts && !NOT_A_METHOD.has(word)) {
		const end = closing(code, at + word.length + call[0].length - 1);
		if (/^\)\s*(?::[^{};=]+)?\{|^\)\s*:\s*[^\s]/.test(code.slice(end, end + 200))) {
			return { offset: at, kind: "member", scope: null };
		}
	}
	const open = opening(code, at);
	if (starts && open !== -1 && code[open] === "{") {
		if (isTypeBody(code, open) && /^\s*[?!]?\s*(?:=(?![=>])|:|;)/.test(after)) {
			return { offset: at, kind: "member", scope: null };
		}
		if (
			/^\s*:\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*(?::[^=]+)?=>|[\p{L}\p{N}_$]+\s*=>)/u.test(
				after,
			)
		) {
			return { offset: at, kind: "member", scope: null };
		}
		if (/^\s*\??:(?!:)/.test(after)) return { offset: at, kind: "property", scope: null };
	}
	if (/^\s*=>/.test(after) && !/=\s*$/.test(before.replace(/=\s*$/, ""))) {
		const arrow = code.indexOf("=>", at) + 2;
		const block = /^\s*\{/.exec(code.slice(arrow, arrow + 20));
		const close =
			block === null ? expressionEnd(code, arrow) : closing(code, arrow + block[0].length - 1);
		return { offset: at, kind: "variable", scope: { open: at, close } };
	}
	// A parameter: in the brackets of a function, and not a default's value.
	const round = opening(code, at, "(");
	if (
		round !== -1 &&
		/[(,{[]\s*(?:\.\.\.)?\s*$/.test(before) &&
		/^\s*[?]?\s*[:,)=}\]]/.test(after)
	) {
		const end = closing(code, round);
		const name = /([\p{L}\p{N}_$]+)\s*(?:<[^>(]*>)?\s*$/u.exec(
			code.slice(Math.max(0, round - 80), round),
		);
		const follows = code.slice(end, end + 200);
		if (
			/^\)\s*(?::[^={;]+)?=>/.test(follows) ||
			(/^\)\s*(?::[^={;]+)?\{/.test(follows) &&
				(name === null || name[1] === "function" || !NOT_A_METHOD.has(name[1] as string)))
		) {
			return { offset: at, kind: "variable", scope: localScope(code, round + 1) };
		}
	}
	return null;
}

const DECLARING =
	/\b(?:class|def|function|func|fun|fn|interface|enum|struct|type|trait|object|module|record|val|var|let|const|sub|procedure|table|view)\s+(?:if\s+not\s+exists\s+)?(?:\([^)]*\)\s*)?["`[]?$/i;

/** Every declaration of `word` in a file's masked code. */
export function declarations(code: string, word: string, family: CodeFamily): Declaration[] {
	const found: Declaration[] = [];
	for (const at of occurrences(code, word)) {
		let declaration: Declaration | null;
		if (family === "java") declaration = javaDeclaration(code, at, word);
		else if (family === "other") {
			declaration = DECLARING.test(code.slice(Math.max(0, at - 80), at))
				? { offset: at, kind: "function", scope: null }
				: null;
		} else {
			declaration =
				family === "markup" && !inScript(code, at) ? null : scriptDeclaration(code, at, word);
		}
		if (declaration !== null) found.push(declaration);
	}
	return found;
}

export function inScript(code: string, offset: number): boolean {
	const open = code.lastIndexOf("<script", offset);
	return open !== -1 && code.indexOf("</script", open) >= offset;
}

/** The declaration a name at `offset` means, when it is in the same file. */
export function visibleDeclaration(
	found: readonly Declaration[],
	offset: number,
): Declaration | null {
	let best: Declaration | null = null;
	for (const each of found) {
		if (each.scope === null) continue;
		if (offset < each.scope.open || offset > each.scope.close) continue;
		if (each.kind === "variable" && each.offset > offset) continue;
		if (
			best?.scope == null ||
			each.scope.open > best.scope.open ||
			(each.scope.open === best.scope.open && each.offset > best.offset)
		) {
			best = each;
		}
	}
	return best;
}

// --- Java -------------------------------------------------------------------------

export interface JavaImports {
	/** By simple name, the full one. */
	readonly names: ReadonlyMap<string, string>;
	/** Packages (or classes, for a static one) imported whole. */
	readonly wild: readonly string[];
	/** Static imports: the member's name, and the class it is in. */
	readonly members: ReadonlyMap<string, string>;
	readonly wildMembers: readonly string[];
}

export function javaImports(code: string): JavaImports {
	const names = new Map<string, string>();
	const members = new Map<string, string>();
	const wild: string[] = [];
	const wildMembers: string[] = [];
	for (const match of code.matchAll(
		/^\s*import\s+(static\s+)?([\p{L}\p{N}_$.]+?)\.([\p{L}\p{N}_$]+|\*)\s*;/gmu,
	)) {
		const [, isStatic, from, name] = match as unknown as [
			string,
			string | undefined,
			string,
			string,
		];
		if (isStatic !== undefined) {
			if (name === "*") wildMembers.push(from);
			else members.set(name, from);
		} else if (name === "*") wild.push(from);
		else names.set(name, `${from}.${name}`);
	}
	return { names, wild, members, wildMembers };
}

/** The type written before a declared name: `Map<String, X> ` is `Map`. */
export function javaTypeBefore(code: string, offset: number): string | null {
	const before = code.slice(Math.max(0, offset - 300), offset).trimEnd();
	let end = before.length;
	const suffix = /(?:\s*\[\s*\]|\s*\.\.\.)+$/.exec(before);
	if (suffix !== null) end -= suffix[0].length;
	if (before[end - 1] === ">") {
		let depth = 0;
		while (end > 0) {
			end--;
			if (before[end] === ">") depth++;
			else if (before[end] === "<" && --depth === 0) break;
		}
	}
	const name = /([\p{L}\p{N}_$]+)\s*$/u.exec(before.slice(0, end));
	return name?.[1] ?? null;
}

/** The types a class or interface of the file takes after. */
export function javaParents(code: string, type: string): string[] {
	const head = new RegExp(
		`\\b(?:class|interface|enum|record)\\s+${escapeWord(type)}(?![\\p{L}\\p{N}_$])([^{]*)\\{`,
		"u",
	).exec(code)?.[1];
	if (head === undefined) return [];
	let depth = 0;
	let plain = "";
	for (const char of head) {
		if (char === "<" || char === "(") depth++;
		else if (char === ">" || char === ")") depth--;
		else if (depth === 0) plain += char;
	}
	return [
		...plain.matchAll(
			/\b(?:extends|implements)\s+([\p{L}\p{N}_$.,\s]+?)(?=\b(?:extends|implements|permits)\b|$)/gu,
		),
	]
		.flatMap((match) => (match[1] as string).split(","))
		.map((name) => name.trim().split(".").pop() ?? "")
		.filter((name) => name !== "");
}

/** The type whose body `offset` is in. */
export function javaTypeAround(code: string, offset: number): string | null {
	for (let open = opening(code, offset, "{"); open !== -1; open = opening(code, open, "{")) {
		const name = /\b(?:class|interface|enum|record)\s+([\p{L}\p{N}_$]+)/u.exec(headOf(code, open));
		if (name !== null) return name[1] as string;
	}
	return null;
}

/** How many values a call or a declaration at `open` (its bracket) has. */
export function countArguments(code: string, open: number): number {
	const end = closing(code, open);
	const inside = code.slice(open + 1, end);
	if (inside.trim() === "") return 0;
	let depth = 0;
	let count = 1;
	for (let i = 0; i < inside.length; i++) {
		const char = inside[i] as string;
		if ("([{".includes(char)) depth++;
		else if (")]}".includes(char)) depth--;
		else if (
			char === "<" &&
			/^<[\p{L}\p{N}_$?,.\s<>[\]]*>\s*[\p{L}\p{N}_$.(]/u.test(inside.slice(i, i + 80))
		)
			depth++;
		else if (char === ">" && depth > 0 && inside[i - 1] !== "-") depth--;
		else if (char === "," && depth === 0) count++;
	}
	return count;
}

// --- JavaScript ---------------------------------------------------------------------

export interface ScriptImport {
	/** The name used in this file. */
	readonly local: string;
	/** The name it has in the module; `default`, or `*` for all of it. */
	readonly name: string;
	readonly module: string;
}

export interface ScriptModule {
	readonly imports: readonly ScriptImport[];
	/** `export { a as b } from "…"`; without `from` the module is `null`. */
	readonly exports: readonly { local: string; name: string; module: string | null }[];
	/** `export * from "…"` */
	readonly all: readonly string[];
	/** Where the modules' addresses and the statements around them stand. */
	readonly statements: readonly { start: number; end: number; module: string }[];
}

function namedParts(list: string): { local: string; name: string }[] {
	return list
		.split(",")
		.map((part) =>
			/^\s*(?:type\s+)?([\p{L}\p{N}_$]+)(?:\s+as\s+([\p{L}\p{N}_$]+))?\s*$/u.exec(part),
		)
		.filter((part) => part !== null)
		.map((part) => ({ name: part[1] as string, local: part[2] ?? (part[1] as string) }));
}

/** Read from the text itself, for a module's address is a string. */
export function scriptModule(text: string): ScriptModule {
	const imports: ScriptImport[] = [];
	const exports: { local: string; name: string; module: string | null }[] = [];
	const all: string[] = [];
	const statements: { start: number; end: number; module: string }[] = [];
	const from =
		/^[ \t]*(import|export)\s+(?:type\s+)?([\p{L}\p{N}_$*{][^"'`;()=]*?)\s*\bfrom\s*(["'])([^"'\n]+)\3/gmu;
	for (const match of text.matchAll(from)) {
		const [whole, verb, clause, , module] = match as unknown as [
			string,
			string,
			string,
			string,
			string,
		];
		statements.push({ start: match.index, end: match.index + whole.length, module });
		const braces = /\{([\s\S]*)\}/.exec(clause)?.[1];
		if (verb === "export") {
			if (braces !== undefined) {
				// Here `a as b` names what is exported second.
				for (const { local, name } of namedParts(braces)) {
					exports.push({ local: name, name: local, module });
				}
			} else if (clause.trim() === "*") all.push(module);
			continue;
		}
		for (const { local, name } of namedParts(braces ?? "")) imports.push({ local, name, module });
		const rest = clause.replace(/\{[\s\S]*\}/, "");
		const whole_ = /\*\s*as\s+([\p{L}\p{N}_$]+)/u.exec(rest)?.[1];
		if (whole_ !== undefined) imports.push({ local: whole_, name: "*", module });
		const main = /^\s*([\p{L}\p{N}_$]+)/u.exec(rest)?.[1];
		if (main !== undefined) imports.push({ local: main, name: "default", module });
	}
	const required =
		/\b(?:const|let|var)\s+(\{[^}]*\}|[\p{L}\p{N}_$]+)\s*=\s*require\(\s*(["'])([^"'\n]+)\2\s*\)/gu;
	for (const match of text.matchAll(required)) {
		const [whole, target, , module] = match as unknown as [string, string, string, string];
		statements.push({ start: match.index, end: match.index + whole.length, module });
		if (target.startsWith("{")) {
			for (const part of target.slice(1, -1).split(",")) {
				const names = /^\s*([\p{L}\p{N}_$]+)(?:\s*:\s*([\p{L}\p{N}_$]+))?\s*$/u.exec(part);
				if (names !== null) {
					imports.push({
						local: names[2] ?? (names[1] as string),
						name: names[1] as string,
						module,
					});
				}
			}
		} else imports.push({ local: target, name: "default", module });
	}
	for (const match of text.matchAll(
		/\bimport\s*\(\s*(["'])([^"'\n]+)\1|^[ \t]*import\s*(["'])([^"'\n]+)\3/gm,
	)) {
		const module = (match[2] ?? match[4]) as string;
		statements.push({ start: match.index, end: match.index + match[0].length, module });
	}
	for (const match of text.matchAll(/^[ \t]*export\s*\{([^}]*)\}(?!\s*from\b)/gm)) {
		for (const { local, name } of namedParts(match[1] as string)) {
			exports.push({ local: name, name: local, module: null });
		}
	}
	return { imports, exports, all, statements };
}

// --- The name under the pointer --------------------------------------------------------

export interface NameAt {
	readonly name: string;
	readonly start: number;
	readonly end: number;
}

/** The name at `offset`; in a page's tag, one with its hyphens (`my-button`). */
export function nameAt(text: string, offset: number, family: CodeFamily): NameAt | null {
	let start = offset;
	let end = offset;
	while (isNameChar(text[start - 1])) start--;
	while (isNameChar(text[end])) end++;
	if (family === "markup") {
		let tagStart = start;
		let tagEnd = end;
		while (isNameChar(text[tagStart - 1]) || text[tagStart - 1] === "-") tagStart--;
		while (isNameChar(text[tagEnd]) || text[tagEnd] === "-") tagEnd++;
		if (/<\/?$/.test(text.slice(Math.max(0, tagStart - 2), tagStart))) {
			start = tagStart;
			end = tagEnd;
		}
	}
	const name = text.slice(start, end);
	return name === "" || /^\d/.test(name) ? null : { name, start, end };
}
