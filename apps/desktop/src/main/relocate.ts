import { constants } from "node:fs";
import { copyFile, mkdir, readdir, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Node, Root } from "@kalem-editor/core";
import { parse, serialize } from "@kalem-editor/core";
import { isDiagramPicture } from "../shared/diagram.js";
import {
	fileNameKey,
	relativeUrl,
	safeBaseName,
	safeExtension,
	uniqueFileName,
} from "../shared/images.js";
import { literalMath, plainMath } from "../shared/inline-math.js";
import { isLocalUrl, splitUrl } from "../shared/local-urls.js";
import { copyDiagramInto } from "./diagram-files.js";
import { pathKey } from "./path-key.js";

interface UrlNode {
	url: string;
}

export function urlNodes(root: Root): UrlNode[] {
	const out: UrlNode[] = [];
	const walk = (node: Node): void => {
		if ("url" in node && typeof node.url === "string") out.push(node as UrlNode);
		if ("children" in node) for (const child of node.children as Node[]) walk(child);
	};
	walk(root);
	return out;
}

async function isFile(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}

function isInside(folder: string, path: string): boolean {
	const rel = relative(folder, path);
	return rel !== "" && !rel.startsWith("..") && !rel.includes(`..${sep}`) && !/^[a-z]:/i.test(rel);
}

function urlFrom(folder: string, path: string): string {
	return relativeUrl(...relative(folder, path).split(sep));
}

/**
 * Makes the document's local links work from a new location.
 *
 * `from` and `to` are the paths the links are resolved against before and
 * after the move. A link that already resolves at the destination is left
 * alone (with `contained`, only if it is inside the destination folder); a
 * file inside the destination folder is linked relatively; anything
 * else is copied into `assetsFolder` next to `to`. Web links, anchors and
 * missing files are untouched.
 */
export async function relocateLinks(
	markdown: string,
	from: string,
	to: string,
	assetsFolder: string,
	/** Every linked file must end up inside the destination folder (a package). */
	contained = false,
): Promise<{ text: string; changed: boolean }> {
	const source = dirname(from);
	const target = dirname(to);
	if (pathKey(source) === pathKey(target)) return { text: markdown, changed: false };

	const root = parse(literalMath(markdown));
	const copies = new Map<string, string>();
	let changed = false;

	for (const node of urlNodes(root)) {
		if (!isLocalUrl(node.url)) continue;
		const parts = splitUrl(node.url);
		if (parts === null || parts.path === "") continue;
		const there = resolve(target, parts.path);
		if ((!contained || isInside(target, there)) && (await isFile(there))) continue;

		const file = resolve(source, parts.path);
		if (!(await isFile(file))) continue;

		let url: string;
		if (isInside(target, file)) {
			url = urlFrom(target, file);
		} else {
			const key = pathKey(file);
			// A diagram goes with its data file and keeps a diagram's name.
			const copied =
				copies.get(key) ??
				(isDiagramPicture(file)
					? await copyDiagramInto(join(target, assetsFolder), file)
					: await copyInto(join(target, assetsFolder), file));
			copies.set(key, copied);
			url = relativeUrl(assetsFolder, copied);
		}
		node.url = url + parts.suffix;
		changed = true;
	}
	return changed ? { text: plainMath(serialize(root)), changed } : { text: markdown, changed };
}

/** Copies a file into `folder` under a free, safe name and returns that name. */
export async function copyInto(folder: string, file: string): Promise<string> {
	await mkdir(folder, { recursive: true });
	const taken = new Set((await readdir(folder)).map(fileNameKey));
	const name = basename(file);
	const base = safeBaseName(name, "file");
	const ext = safeExtension(name);
	for (;;) {
		const candidate = uniqueFileName(base, ext, taken);
		try {
			await copyFile(file, join(folder, candidate), constants.COPYFILE_EXCL);
			return candidate;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			taken.add(fileNameKey(candidate));
		}
	}
}
