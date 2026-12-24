/**
 * Find in Files and the workspace lists behind Search Everywhere. The open
 * folders' files come from the same index the assistant uses (Git's file
 * list, or a walk), ripgrep narrows a search to the files that may match,
 * and file texts are kept in memory while they do not change on disk.
 */

import { stat } from "node:fs/promises";
import { basename, join, normalize } from "node:path";
import type {
	FilePreview,
	FindMatch,
	FindQuery,
	FindResult,
	WorkspaceFile,
	WorkspaceHeading,
} from "../shared/find.js";
import { clipLine, lineMatcher, markdownHeadings } from "../shared/find.js";
import { isInside } from "./workspace-files.js";
import type { FolderIndex, IndexedFile, WorkspaceIndexes } from "./workspace-tools.js";
import {
	globMatcher,
	MAX_SEARCH_BYTES,
	mapLimit,
	PARALLEL_FILES,
	ripgrepFiles,
} from "./workspace-tools.js";

export const MAX_MATCHES = 2000;
const MAX_HEADING_FILES = 5000;
const PREVIEW_RADIUS = 40;

/** Whether a path below the folder passes the file mask: `*.java, *.xml, !*Test.java`. */
export function maskMatcher(mask: string): (path: string) => boolean {
	const parts = mask
		.split(/[,;]/)
		.map((part) => part.trim())
		.filter((part) => part !== "" && part !== "!");
	const wanted = parts.filter((part) => !part.startsWith("!")).map(globMatcher);
	const unwanted = parts
		.filter((part) => part.startsWith("!"))
		.map((part) => globMatcher(part.slice(1)));
	return (path) =>
		(wanted.length === 0 || wanted.some((test) => test(path))) &&
		!unwanted.some((test) => test(path));
}

/** The one pattern ripgrep can be given for the mask, when it means the same there. */
function ripgrepGlob(mask: string): string {
	const parts = mask
		.split(/[,;]/)
		.map((part) => part.trim())
		.filter((part) => part !== "");
	const only = parts[0];
	return parts.length === 1 && only !== undefined && !only.startsWith("!") ? only : "";
}

function shownPath(roots: readonly string[], root: string, path: string): string {
	return roots.length > 1 ? `${basename(root)}/${path}` : path;
}

async function indexesOf(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
): Promise<FolderIndex[]> {
	const found = await Promise.all(roots.map((root) => indexes.get(root).catch(() => null)));
	return found.filter((index): index is FolderIndex => index !== null);
}

export interface SearchedFile {
	readonly path: string;
	/** As `FindMatch` has it. */
	readonly relative: string;
	readonly text: string;
}

/**
 * Calls `each` with every file of the open folders that may have what is
 * looked for, one after another, until it answers `false` or `stopped()`
 * says a newer search took its place. Whether all of them were seen.
 */
export async function eachSearchedFile(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
	query: FindQuery,
	each: (file: SearchedFile) => boolean | Promise<boolean>,
	stopped: () => boolean = () => false,
): Promise<boolean> {
	const inMask = maskMatcher(query.mask);
	for (const index of await indexesOf(roots, indexes)) {
		// ripgrep is case-insensitive and blind to whole words: it may find too many, never too few.
		const candidates = await ripgrepFiles(index, query.text, query.regex, ripgrepGlob(query.mask));
		if (stopped()) return false;
		const searched = index.files.filter(
			(file) =>
				file.size <= MAX_SEARCH_BYTES &&
				inMask(file.path) &&
				(candidates === null || candidates.has(file.path)),
		);
		for (let start = 0; start < searched.length; start += PARALLEL_FILES) {
			if (stopped()) return false;
			const batch = searched.slice(start, start + PARALLEL_FILES);
			const texts = await mapLimit(batch, PARALLEL_FILES, (file) =>
				indexes.text(join(index.root, file.path)),
			);
			for (const [i, text] of texts.entries()) {
				if (text === null) continue;
				const file = batch[i] as IndexedFile;
				const path = join(index.root, file.path);
				const relative = shownPath(roots, index.root, file.path);
				if (!(await each({ path, relative, text }))) return false;
			}
		}
	}
	return true;
}

/**
 * The lines of the open folders' files that match. Stops at `MAX_MATCHES`,
 * or as soon as `stopped()` says a newer search took its place.
 */
export async function findInFiles(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
	query: FindQuery,
	lang: string,
	stopped: () => boolean = () => false,
): Promise<FindResult> {
	const matcher = lineMatcher(query, lang);
	if (typeof matcher === "string")
		return { matches: [], files: 0, truncated: false, error: matcher };
	if (query.text === "") return { matches: [], files: 0, truncated: false, error: null };
	const matches: FindMatch[] = [];
	let files = 0;
	const all = await eachSearchedFile(
		roots,
		indexes,
		query,
		({ path, relative, text }) => {
			const before = matches.length;
			for (const [n, line] of text.split(/\r\n|\r|\n/).entries()) {
				for (const span of matcher(line)) {
					const clipped = clipLine(line, span.column);
					matches.push({ path, relative, line: n + 1, ...span, ...clipped });
					if (matches.length >= MAX_MATCHES) break;
				}
				if (matches.length >= MAX_MATCHES) break;
			}
			if (matches.length > before) files++;
			return matches.length < MAX_MATCHES;
		},
		stopped,
	);
	return { matches, files, truncated: !all, error: null };
}

/** The open folders' files, as the index has them. */
export async function workspaceFiles(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
): Promise<WorkspaceFile[]> {
	const files: WorkspaceFile[] = [];
	for (const index of await indexesOf(roots, indexes)) {
		for (const file of index.files) {
			files.push({
				path: join(index.root, file.path),
				relative: shownPath(roots, index.root, file.path),
				name: basename(file.path),
			});
		}
	}
	return files;
}

const MARKDOWN = /\.(md|markdown|mdown|mkd)$/i;

export function isMarkdownFile(path: string): boolean {
	return MARKDOWN.test(path);
}

/** Each Markdown file's headings, kept while the file does not change. */
export class HeadingCache {
	readonly #kept = new Map<
		string,
		{ modified: number; headings: ReturnType<typeof markdownHeadings> }
	>();

	async headings(roots: readonly string[], indexes: WorkspaceIndexes): Promise<WorkspaceHeading[]> {
		const all: WorkspaceHeading[] = [];
		for (const index of await indexesOf(roots, indexes)) {
			const markdown = index.files
				.filter((file) => isMarkdownFile(file.path) && file.size <= MAX_SEARCH_BYTES)
				.slice(0, MAX_HEADING_FILES);
			const found = await mapLimit(markdown, PARALLEL_FILES, async (file) => {
				const path = join(index.root, file.path);
				const kept = this.#kept.get(path);
				if (kept !== undefined && kept.modified === file.modified) return kept.headings;
				const text = await indexes.text(path);
				const headings = text === null ? [] : markdownHeadings(text);
				this.#kept.set(path, { modified: file.modified, headings });
				return headings;
			});
			for (const [i, headings] of found.entries()) {
				const file = markdown[i] as IndexedFile;
				const path = join(index.root, file.path);
				const relative = shownPath(roots, index.root, file.path);
				for (const heading of headings) all.push({ path, relative, ...heading });
			}
		}
		return all;
	}
}

/** Lines around `line` of a file in the open folders, for the preview under the results. */
export async function filePreview(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
	path: string,
	line: number,
	radius = PREVIEW_RADIUS,
): Promise<FilePreview | null> {
	const target = normalize(path);
	if (!isInside(target, roots)) return null;
	try {
		if (!(await stat(target)).isFile()) return null;
	} catch {
		return null;
	}
	const text = await indexes.text(target);
	if (text === null) return null;
	const lines = text.split(/\r\n|\r|\n/);
	const first = Math.max(1, line - radius);
	return { first, lines: lines.slice(first - 1, Math.min(lines.length, line + radius)) };
}
