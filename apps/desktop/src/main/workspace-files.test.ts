import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	checkName,
	createEntry,
	isInside,
	movedPath,
	moveEntries,
	plannedMoves,
	refreshDelay,
	renameEntry,
	WorkspaceFileError,
} from "./workspace-files.js";

const problem = async (work: Promise<unknown>): Promise<string> => {
	try {
		await work;
		return "none";
	} catch (error) {
		return error instanceof WorkspaceFileError ? error.problem : String(error);
	}
};

describe("workspace files", () => {
	it("takes one usable name, never a path", () => {
		expect(checkName("  Rapor.md ")).toBe("Rapor.md");
		for (const bad of [
			"",
			" ",
			".",
			"..",
			"a/b",
			"a\\b",
			"ne?",
			"nokta.",
			"CON",
			"nul.txt",
			"x".repeat(256),
		]) {
			expect(() => checkName(bad), bad).toThrow(WorkspaceFileError);
		}
	});

	it("knows what lies inside the shown folders", () => {
		const root = join(tmpdir(), "kok");
		expect(isInside(root, [root])).toBe(true);
		expect(isInside(join(root, "a", "b.md"), [root])).toBe(true);
		expect(isInside(`${root}-baska`, [root])).toBe(false);
		expect(isInside(join(root, "..", "x"), [root])).toBe(false);
	});

	it("creates files and folders in a shown folder only, and not over another", async () => {
		const root = await mkdtemp(join(tmpdir(), "kalem-files-"));
		const file = await createEntry(root, "notlar.md", "file", [root]);
		expect(file).toBe(join(root, "notlar.md"));
		await createEntry(root, "alt", "folder", [root]);
		expect((await readdir(root)).sort()).toEqual(["alt", "notlar.md"]);
		expect(await problem(createEntry(root, "notlar.md", "file", [root]))).toBe("exists");
		expect(await problem(createEntry(tmpdir(), "x.md", "file", [root]))).toBe("outside");
		expect(await problem(createEntry(root, "../kacak.md", "file", [root]))).toBe("invalid-name");
	});

	it("renames within the folder; a root itself or onto another file is refused", async () => {
		const root = await mkdtemp(join(tmpdir(), "kalem-files-"));
		await mkdir(join(root, "eski"));
		await writeFile(join(root, "eski", "a.md"), "a");
		await writeFile(join(root, "b.md"), "b");
		const renamed = await renameEntry(join(root, "eski"), "yeni", [root]);
		expect(renamed).toBe(join(root, "yeni"));
		expect(await readdir(join(root, "yeni"))).toEqual(["a.md"]);
		expect(await problem(renameEntry(join(root, "b.md"), "yeni", [root]))).toBe("exists");
		expect(await problem(renameEntry(root, "baska", [root]))).toBe("outside");
		expect(await problem(renameEntry(join(root, "yok.md"), "x.md", [root]))).toBe("missing");
		// Only the case changes: allowed.
		expect(await renameEntry(join(root, "b.md"), "B.md", [root])).toBe(join(root, "B.md"));
	});

	it("moves into another shown folder, a document's pictures with it", async () => {
		const root = await mkdtemp(join(tmpdir(), "kalem-move-"));
		for (const name of ["alt", "a.assets", "dolu"]) await mkdir(join(root, name));
		await writeFile(join(root, "a.md"), "a");
		await writeFile(join(root, "a.assets", "x.png"), "x");
		await writeFile(join(root, "dolu", "a.md"), "other");
		const plan = (from: string, to: string) =>
			plannedMoves(join(root, from), to === "" ? root : join(root, to), [root]);

		expect(await problem(plan("a.md", "dolu"))).toBe("exists");
		expect(await problem(plan("alt", "alt"))).toBe("outside");
		expect(await problem(plannedMoves(join(root, "a.md"), tmpdir(), [root]))).toBe("outside");
		expect(await problem(plannedMoves(root, join(root, "alt"), [root]))).toBe("outside");
		expect(await problem(plan("yok.md", "alt"))).toBe("missing");
		expect(await plan("a.md", "")).toEqual([]);

		const moves = await plan("a.md", "alt");
		expect(moves.map((move) => move.to)).toEqual([
			join(root, "alt", "a.md"),
			join(root, "alt", "a.assets"),
		]);
		await moveEntries(moves);
		expect((await readdir(join(root, "alt"))).sort()).toEqual(["a.assets", "a.md"]);
		expect((await readdir(root)).sort()).toEqual(["alt", "dolu"]);
	});

	it("puts back what it moved when the rest cannot be moved", async () => {
		const root = await mkdtemp(join(tmpdir(), "kalem-move-"));
		await writeFile(join(root, "a.md"), "a");
		const work = moveEntries([
			{ from: join(root, "a.md"), to: join(root, "b.md") },
			{ from: join(root, "yok"), to: join(root, "c") },
		]);
		await expect(work).rejects.toThrow();
		expect(await readdir(root)).toEqual(["a.md"]);
	});

	it("follows a renamed file or folder", () => {
		const root = join(tmpdir(), "kok");
		expect(movedPath(join(root, "a.md"), join(root, "a.md"), join(root, "b.md"))).toBe(
			join(root, "b.md"),
		);
		expect(movedPath(join(root, "eski", "x", "a.md"), join(root, "eski"), join(root, "yeni"))).toBe(
			join(root, "yeni", "x", "a.md"),
		);
		expect(
			movedPath(join(root, "eskiler", "a.md"), join(root, "eski"), join(root, "yeni")),
		).toBeNull();
	});
});

describe("what refreshes the Files pane", () => {
	it("is files coming and going soon, a file's text and Git's state a little later", () => {
		expect(refreshDelay("rename", "src/a.md")).toBe(400);
		expect(refreshDelay("change", "src/a.md")).toBe(1500);
		expect(refreshDelay("change", ".git/HEAD")).toBe(800);
		expect(refreshDelay("rename", ".git/index")).toBe(800);
		expect(refreshDelay("rename", ".git\\refs\\heads\\main")).toBe(800);
		expect(refreshDelay("change", ".git/objects/ab/cdef")).toBeNull();
		expect(refreshDelay("rename", ".git/index.lock")).toBeNull();
		expect(refreshDelay("change", "node_modules/x/index.js")).toBeNull();
		expect(refreshDelay("rename", "notlar.assets/resim.png")).toBeNull();
	});
});
