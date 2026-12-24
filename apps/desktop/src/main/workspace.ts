import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import type { SearchHit, WorkspaceEntry } from "../shared/bridge.js";
import { isPackagePath, isWordPath } from "../shared/paths.js";
import { readTextFile } from "./text-files.js";
import { mapLimit, PARALLEL_FILES } from "./workspace-tools.js";

/** A folder this large is listed only in part; the pane says so. */
export const MAX_ENTRIES = 20_000;
/** Deep enough for any package tree (`src/main/java/com/…`); stops a runaway one. */
export const MAX_DEPTH = 32;
const MAX_SEARCH_FILE_SIZE = 2 * 1024 * 1024;
export const MAX_HITS = 500;

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "out", "target", "vendor"]);

function skipFolder(name: string): boolean {
	// `notes.assets` holds a document's images and attachments, not documents.
	return name.startsWith(".") || SKIPPED_FOLDERS.has(name) || name.endsWith(".assets");
}

export interface Listing {
	readonly entries: readonly WorkspaceEntry[];
	readonly truncated: boolean;
}

interface FolderNode {
	readonly path: string;
	readonly name: string;
	folders: FolderNode[];
	files: string[];
	/** Not looked into, for the limits. */
	unread: boolean;
}

/**
 * Folders and files under `root`, depth first, folders before files, by
 * name. They are read level by level, so a folder too large to list whole
 * loses its deepest files first, not all that comes after its first folders.
 */
export async function listWorkspace(root: string, collator: Intl.Collator): Promise<Listing> {
	const node = (path: string, name: string): FolderNode => ({
		path,
		name,
		folders: [],
		files: [],
		unread: false,
	});
	const byName = (a: Dirent, b: Dirent): number => collator.compare(a.name, b.name);
	const top = node(root, basename(root));
	let count = 0;
	let truncated = false;
	let level = [top];
	for (let depth = 0; level.length > 0; depth++) {
		const readable = depth < MAX_DEPTH && count < MAX_ENTRIES;
		const listed = readable
			? await mapLimit(level, PARALLEL_FILES, (folder) =>
					readdir(folder.path, { withFileTypes: true }).catch((): Dirent[] => []),
				)
			: [];
		const next: FolderNode[] = [];
		for (const [i, folder] of level.entries()) {
			const children = listed[i];
			if (children === undefined || count >= MAX_ENTRIES) {
				folder.unread = true;
				truncated = true;
				continue;
			}
			const folders = children
				.filter((child) => child.isDirectory() && !skipFolder(child.name))
				.sort(byName);
			const files = children.filter((child) => child.isFile()).sort(byName);
			const room = MAX_ENTRIES - count;
			if (folders.length + files.length > room) truncated = true;
			folder.folders = folders
				.slice(0, room)
				.map((child) => node(join(folder.path, child.name), child.name));
			folder.files = files.slice(0, room - folder.folders.length).map((child) => child.name);
			count += folder.folders.length + folder.files.length;
			next.push(...folder.folders);
		}
		level = next;
	}

	const entries: WorkspaceEntry[] = [];
	const add = (folder: FolderNode, depth: number): boolean => {
		let found = folder.files.length > 0;
		for (const child of folder.folders) {
			const index = entries.length;
			entries.push({ path: child.path, name: child.name, depth, folder: true });
			// Empty folders are left out.
			if (child.unread || add(child, depth + 1)) found = true;
			else entries.length = index;
		}
		for (const name of folder.files) {
			entries.push({ path: join(folder.path, name), name, depth, folder: false });
		}
		return found;
	};
	add(top, 0);
	return { entries, truncated };
}

/**
 * Lines containing `query` in the text files of the workspace's folders.
 * Matching folds case with the interface language's rules (Turkish İ/ı)
 * and ignores nothing else. Packages and Word files are skipped: their
 * text is inside a zip; so are files that are not text. Stops as soon as
 * `stopped()` says a newer search took its place.
 */
export async function searchWorkspace(
	roots: readonly { readonly path: string; readonly entries: readonly WorkspaceEntry[] }[],
	query: string,
	locale: string,
	stopped: () => boolean = () => false,
): Promise<{ hits: SearchHit[]; truncated: boolean }> {
	const needle = query.trim().toLocaleLowerCase(locale);
	const hits: SearchHit[] = [];
	if (needle === "") return { hits, truncated: false };

	for (const { path: root, entries } of roots) {
		// With several folders, a path says which one it is in.
		const prefix = roots.length > 1 ? `${basename(root)}/` : "";
		const files = entries.filter(
			(entry) => !entry.folder && !isPackagePath(entry.path) && !isWordPath(entry.path),
		);
		for (let start = 0; start < files.length; start += PARALLEL_FILES) {
			if (stopped()) return { hits, truncated: true };
			const found = await mapLimit(
				files.slice(start, start + PARALLEL_FILES),
				PARALLEL_FILES,
				({ path }) =>
					hitsIn(path, `${prefix}${relative(root, path).split(sep).join("/")}`, needle, locale),
			);
			hits.push(...found.flat());
			if (hits.length >= MAX_HITS) return { hits: hits.slice(0, MAX_HITS), truncated: true };
		}
	}
	return { hits, truncated: false };
}

async function hitsIn(
	path: string,
	shown: string,
	needle: string,
	locale: string,
): Promise<SearchHit[]> {
	const hits: SearchHit[] = [];
	// An unreadable file is simply not searched.
	const file = await readTextFile(path, "windows-1254", MAX_SEARCH_FILE_SIZE).catch(() => null);
	for (const [i, line] of (file?.text ?? "").split(/\r\n|\r|\n/).entries()) {
		const column = line.toLocaleLowerCase(locale).indexOf(needle);
		if (column === -1) continue;
		hits.push({
			path,
			relative: shown,
			line: i + 1,
			column,
			text: line.length > 240 ? line.slice(Math.max(0, column - 80), column + 160) : line,
		});
		if (hits.length >= MAX_HITS) break;
	}
	return hits;
}
