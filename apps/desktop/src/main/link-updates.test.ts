import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { filesLinkingTo, relinkFile, renameOf } from "./link-updates.js";
import { WorkspaceIndexes } from "./workspace-tools.js";

async function folder(files: Record<string, string | Uint8Array>): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "kalem-links-"));
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), text);
	}
	return root;
}

describe("links to a renamed file", () => {
	it("are found and changed, byte for byte the same around them", async () => {
		const root = await folder({
			"a.md": "\ufeff* bir [b](b.md#iki)\r\n+ iki\r\n",
			"alt/c.md": "[b](../b.md)\n",
			"d.md": "b.md yalnızca yazıda\n",
			"b.md": "# b\n",
		});
		const indexes = new WorkspaceIndexes();
		// The index is from before the rename.
		await indexes.get(root);
		await rename(join(root, "b.md"), join(root, "yeni.md"));
		const move = [renameOf(join(root, "b.md"), join(root, "yeni.md"))];
		const files = await filesLinkingTo([root], indexes, move);
		expect(files.map((file) => file.path)).toEqual([join(root, "a.md"), join(root, "alt/c.md")]);
		for (const file of files) await relinkFile(file, move);
		expect(await readFile(join(root, "a.md"), "utf8")).toBe(
			"\ufeff* bir [b](yeni.md#iki)\r\n+ iki\r\n",
		);
		expect(await readFile(join(root, "alt/c.md"), "utf8")).toBe("[b](../yeni.md)\n");
	});

	it("follow a renamed folder, from outside and from inside it", async () => {
		const root = await folder({
			"a.md": "[c](eski/c.md)\n",
			"eski/c.md": "[d](d.md) [a](../a.md)\n",
			"eski/d.md": "[c](../eski/c.md)\n",
		});
		await rename(join(root, "eski"), join(root, "yeni"));
		const move = [renameOf(join(root, "eski"), join(root, "yeni"))];
		const files = await filesLinkingTo([root], new WorkspaceIndexes(), move);
		expect(files.map((file) => file.path)).toEqual([join(root, "a.md"), join(root, "yeni/d.md")]);
		for (const file of files) await relinkFile(file, move);
		expect(await readFile(join(root, "a.md"), "utf8")).toBe("[c](yeni/c.md)\n");
		expect(await readFile(join(root, "yeni/d.md"), "utf8")).toBe("[c](../yeni/c.md)\n");
	});

	it("leaves a file it would have to convert as it is, and says so", async () => {
		// `ş` in windows-1254.
		const bytes = Uint8Array.from([...Buffer.from("[b](b.md) "), 0xfe]);
		const root = await folder({ "a.md": bytes });
		const move = [renameOf(join(root, "b.md"), join(root, "c.md"))];
		const files = await filesLinkingTo([root], new WorkspaceIndexes(), move);
		expect(files).toHaveLength(1);
		await expect(relinkFile(files[0] as (typeof files)[0], move)).rejects.toThrow();
		expect(new Uint8Array(await readFile(join(root, "a.md")))).toEqual(bytes);
	});
});
