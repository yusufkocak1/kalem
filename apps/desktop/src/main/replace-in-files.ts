/** Replace in Files: every match in the open folders' files, or one of them, and the way back. */
import { stat } from "node:fs/promises";
import type { TextFormat } from "../shared/encoding.js";
import { willConvertToUtf8 } from "../shared/encoding.js";
import type { FindQuery, KeptFile, ReplaceTarget } from "../shared/find.js";
import type { TextChange } from "../shared/replace.js";
import { applyChanges, everyMatch, lineReplacer, replacements } from "../shared/replace.js";
import { writeDocument } from "./files.js";
import { eachSearchedFile } from "./find-in-files.js";
import { pathKey } from "./path-key.js";
import { readTextFile } from "./text-files.js";
import type { WorkspaceIndexes } from "./workspace-tools.js";
import { MAX_SEARCH_BYTES } from "./workspace-tools.js";

interface PlannedFile {
	readonly path: string;
	readonly relative: string;
	readonly text: string;
	readonly format: TextFormat;
	readonly modified: number;
	readonly changes: readonly TextChange[];
}

export interface ReplacePlan {
	readonly files: readonly PlannedFile[];
	readonly matches: number;
	/** Files with matches that are not changed, with why. */
	readonly kept: readonly KeptFile[];
}

/** What a replaced file was, to put it back. */
export interface ReplacedFile {
	readonly path: string;
	readonly relative: string;
	readonly text: string;
	readonly format: TextFormat;
	/** Its modification time before the replacement, and after it: a file changed since is not put back. */
	readonly read: number;
	readonly modified: number;
}

/** Two replacements as one to undo: a file changed by both goes back to before the first. */
export function joined(
	first: readonly ReplacedFile[],
	second: readonly ReplacedFile[],
): ReplacedFile[] {
	const all = new Map(first.map((file) => [pathKey(file.path), file]));
	for (const file of second) {
		const earlier = all.get(pathKey(file.path));
		const same = earlier !== undefined && earlier.modified === file.read;
		all.set(pathKey(file.path), same ? { ...earlier, modified: file.modified } : file);
	}
	return [...all.values()];
}

export interface ReplaceRequest {
	readonly query: FindQuery;
	readonly replacement: string;
	/** Only this match; `null` for all of them. */
	readonly only: ReplaceTarget | null;
	readonly lang: string;
	/** Whether a tab holds unsaved text of the file. */
	unsaved(path: string): boolean;
}

/** The start of `line` (from 1) in the text. */
function lineStart(text: string, line: number): number {
	const breaks = /\r\n|\r|\n/g;
	let start = 0;
	for (let n = 1; n < line; n++) {
		if (breaks.exec(text) === null) return -1;
		start = breaks.lastIndex;
	}
	return start;
}

/** What replacing would change; a message when the regular expression is not one. */
export async function planReplace(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
	{ query, replacement, only, lang, unsaved }: ReplaceRequest,
): Promise<ReplacePlan | string> {
	const matcher = everyMatch(query, lang);
	if (typeof matcher === "string") return matcher;
	const files: PlannedFile[] = [];
	const kept: KeptFile[] = [];
	let matches = 0;
	if (query.text === "") return { files, matches, kept };
	const replacer = lineReplacer(query, replacement);
	const onlyKey = only === null ? null : pathKey(only.path);

	await eachSearchedFile(roots, indexes, query, async ({ path, relative, text }) => {
		if (onlyKey !== null && pathKey(path) !== onlyKey) return true;
		if (!text.split(/\r\n|\r|\n/).some((line) => matcher(line).length > 0)) return true;
		const read = await readTextFile(path, "windows-1254", MAX_SEARCH_BYTES).catch(() => null);
		if (read === null) return true;
		let changes = replacements(read.text, matcher, replacer);
		if (only !== null) {
			const at = lineStart(read.text, only.line) + only.column;
			changes = changes.filter((change) => change.from === at);
		}
		if (changes.length === 0) return true;
		if (unsaved(path)) kept.push({ relative, why: "unsaved" });
		else if (willConvertToUtf8(read.format)) kept.push({ relative, why: "encoding" });
		else {
			const { text: found, format, modified } = read;
			files.push({ path, relative, text: found, format, modified, changes });
			matches += changes.length;
		}
		return only === null;
	});
	return { files, matches, kept };
}

/** Writes the plan. A file changed since it was read, or that cannot be written, stays as it is. */
export async function replacePlanned(
	plan: ReplacePlan,
): Promise<{ done: ReplacedFile[]; matches: number; kept: KeptFile[] }> {
	const done: ReplacedFile[] = [];
	const kept = [...plan.kept];
	let matches = 0;
	for (const { path, relative, text, format, modified, changes } of plan.files) {
		try {
			if ((await stat(path)).mtimeMs !== modified) throw new Error("Changed on disk");
			const written = await writeDocument(path, applyChanges(text, changes), format);
			done.push({ path, relative, text, format, read: modified, modified: written });
			matches += changes.length;
		} catch (error) {
			console.warn(`${path} could not be replaced in:`, error);
			kept.push({ relative, why: "failed" });
		}
	}
	return { done, matches, kept };
}

/** Puts replaced files back as they were, except those changed since. */
export async function undoReplace(
	files: readonly ReplacedFile[],
	unsaved: (path: string) => boolean,
): Promise<{ files: number; kept: KeptFile[] }> {
	const kept: KeptFile[] = [];
	for (const { path, relative, text, format, modified } of files) {
		try {
			if (unsaved(path)) kept.push({ relative, why: "unsaved" });
			else if ((await stat(path)).mtimeMs !== modified) kept.push({ relative, why: "changed" });
			else await writeDocument(path, text, format);
		} catch (error) {
			console.warn(`${path} could not be put back:`, error);
			kept.push({ relative, why: "failed" });
		}
	}
	return { files: files.length - kept.length, kept };
}
