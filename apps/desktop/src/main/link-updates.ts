/** The documents of the open folders whose links a renamed or moved file or folder breaks. */
import { join } from "node:path";
import { willConvertToUtf8 } from "../shared/encoding.js";
import type { Rename } from "../shared/moved-links.js";
import { relinkMarkdown } from "../shared/moved-links.js";
import { writeDocument } from "./files.js";
import { isMarkdownFile } from "./find-in-files.js";
import { pathKey } from "./path-key.js";
import { readTextFile } from "./text-files.js";
import { movedPath } from "./workspace-files.js";
import type { WorkspaceIndexes } from "./workspace-tools.js";
import { MAX_SEARCH_BYTES, mapLimit, PARALLEL_FILES } from "./workspace-tools.js";

export interface LinkingFile {
	/** Where it is once the moves are done. */
	readonly path: string;
	/** Where it was: its links are read from there. */
	readonly before: string;
}

export function renameOf(from: string, to: string): Rename {
	return { from, to, ignoreCase: process.platform !== "linux" };
}

/** The path of a file once the moves are done; `null` when it stays. */
function pathAfter(path: string, moves: readonly Rename[]): string | null {
	for (const { from, to } of moves) {
		const moved = movedPath(path, from, to);
		if (moved !== null) return moved;
	}
	return null;
}

const reversed = (moves: readonly Rename[]): Rename[] =>
	moves.map(({ from, to, ignoreCase }) => ({ from: to, to: from, ignoreCase }));

/** The Markdown files under `roots` with a link the moves break, `done` or not yet. */
export async function filesLinkingTo(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
	moves: readonly Rename[],
	done = true,
): Promise<LinkingFile[]> {
	const candidates = new Map<string, LinkingFile>();
	for (const root of roots) {
		const index = await indexes.get(root).catch(() => null);
		for (const file of index?.files ?? []) {
			if (!isMarkdownFile(file.path)) continue;
			// The index may have been made before the moves or after them.
			const listed = join(root, file.path);
			const path = pathAfter(listed, moves) ?? listed;
			candidates.set(pathKey(path), { path, before: pathAfter(path, reversed(moves)) ?? path });
		}
	}
	const files = [...candidates.values()];
	const linking = await mapLimit(files, PARALLEL_FILES, async (file) => {
		const text = await indexes.text(done ? file.path : file.before);
		return text !== null && relinkMarkdown(text, file.before, moves).count > 0;
	});
	return files.filter((_file, i) => linking[i]);
}

/** Changes the file's links on disk; its encoding, line ends and the rest of it stay. */
export async function relinkFile(file: LinkingFile, moves: readonly Rename[]): Promise<void> {
	const read = await readTextFile(file.path, "windows-1254", MAX_SEARCH_BYTES);
	if (read === null || willConvertToUtf8(read.format)) throw new Error("Not a UTF-8 text file");
	const { text, count } = relinkMarkdown(read.text, file.before, moves);
	if (count > 0) await writeDocument(file.path, text, read.format);
}
