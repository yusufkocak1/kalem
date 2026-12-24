import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FindQuery } from "../shared/find.js";
import type { ReplacePlan, ReplaceRequest } from "./replace-in-files.js";
import { joined, planReplace, replacePlanned, undoReplace } from "./replace-in-files.js";
import { WorkspaceIndexes } from "./workspace-tools.js";

const never = (): boolean => false;

async function folder(files: Record<string, string | Uint8Array>): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "kalem-replace-"));
	for (const [path, text] of Object.entries(files)) await writeFile(join(root, path), text);
	return root;
}

function asked(text: string, replacement: string, more: Partial<ReplaceRequest> = {}) {
	const query: FindQuery = {
		text,
		matchCase: false,
		wholeWords: false,
		regex: false,
		mask: "",
		...more.query,
	};
	return { replacement, only: null, lang: "en", unsaved: never, ...more, query };
}

async function plan(root: string, request: ReplaceRequest): Promise<ReplacePlan> {
	const made = await planReplace([root], new WorkspaceIndexes(), request);
	if (typeof made === "string") throw new Error(made);
	return made;
}

describe("replacing in the open folders", () => {
	it("changes every match, keeps byte order mark and line ends, and can be undone", async () => {
		const root = await folder({
			"A.java": "\ufeffint old;\r\nold = Old;\r\n",
			"b.md": "nothing\n",
			"c.md": "old\n",
		});
		const made = await plan(root, asked("old", "fresh"));
		expect(made.matches).toBe(4);
		const { done, matches, kept } = await replacePlanned(made);
		expect([done.length, matches, kept]).toEqual([2, 4, []]);
		const read = (name: string) => readFile(join(root, name), "utf8");
		expect(await read("A.java")).toBe("\ufeffint fresh;\r\nfresh = fresh;\r\n");
		expect(await read("c.md")).toBe("fresh\n");

		expect(await undoReplace(done, never)).toEqual({ files: 2, kept: [] });
		expect(await read("A.java")).toBe("\ufeffint old;\r\nold = Old;\r\n");
		expect(await read("c.md")).toBe("old\n");
	});

	it("changes one match only, and undoes several such as one", async () => {
		const root = await folder({ "a.txt": "x x\nx\n" });
		const path = join(root, "a.txt");
		const one = async (line: number, column: number) =>
			replacePlanned(await plan(root, asked("x", "yy", { only: { path, line, column } })));
		const first = await one(1, 2);
		expect(await readFile(path, "utf8")).toBe("x yy\nx\n");
		const second = await one(2, 0);
		expect(await readFile(path, "utf8")).toBe("x yy\nyy\n");
		expect((await one(1, 1)).matches).toBe(0);
		await undoReplace(joined(first.done, second.done), never);
		expect(await readFile(path, "utf8")).toBe("x x\nx\n");
	});

	it("leaves out unsaved files, other encodings and files changed meanwhile, and says so", async () => {
		const root = await folder({
			"a.txt": "old\n",
			"b.txt": "old\n",
			"c.txt": Uint8Array.from([...Buffer.from("old "), 0xfe, 0x0a]),
		});
		const made = await plan(
			root,
			asked("old", "new", { unsaved: (path) => path === join(root, "a.txt") }),
		);
		expect(made.kept).toEqual([
			{ relative: "a.txt", why: "unsaved" },
			{ relative: "c.txt", why: "encoding" },
		]);
		await writeFile(join(root, "b.txt"), "old and more\n");
		const { done, kept } = await replacePlanned(made);
		expect(done).toEqual([]);
		expect(kept.at(-1)).toEqual({ relative: "b.txt", why: "failed" });
		expect(await readFile(join(root, "b.txt"), "utf8")).toBe("old and more\n");
	});

	it("does not undo over what was written since", async () => {
		const root = await folder({ "a.txt": "old\n" });
		const { done } = await replacePlanned(await plan(root, asked("old", "new")));
		await new Promise((resolve) => setTimeout(resolve, 15));
		await writeFile(join(root, "a.txt"), "mine\n");
		expect(await undoReplace(done, never)).toEqual({
			files: 0,
			kept: [{ relative: "a.txt", why: "changed" }],
		});
		expect(await readFile(join(root, "a.txt"), "utf8")).toBe("mine\n");
	});
});
