import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { listWorkspace, MAX_DEPTH, MAX_ENTRIES, searchWorkspace } from "./workspace.js";
import { mapLimit } from "./workspace-tools.js";

const collator = new Intl.Collator("tr", { numeric: true, sensitivity: "base" });

async function folder(files: Record<string, string>): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "kalem-workspace-"));
	for (const [path, text] of Object.entries(files)) {
		const full = join(root, ...path.split("/"));
		await mkdir(join(full, ".."), { recursive: true });
		await writeFile(full, text);
	}
	return root;
}

describe("listWorkspace", () => {
	it("lists every file, folders first, and leaves out hidden, build and empty folders", async () => {
		const root = await folder({
			"b.md": "",
			"a10.md": "",
			"a2.md": "",
			"notlar.txt": "",
			"resim.png": "",
			"çalışma/ilk.md": "",
			"boş/.gitkeep/x": "",
			"rapor.assets/ek.md": "",
			".git/HEAD.md": "",
			"node_modules/x/readme.md": "",
		});
		const { entries, truncated } = await listWorkspace(root, collator);
		expect(entries.map((entry) => `${"  ".repeat(entry.depth)}${entry.name}`)).toEqual([
			"çalışma",
			"  ilk.md",
			"a2.md",
			"a10.md",
			"b.md",
			"notlar.txt",
			"resim.png",
		]);
		expect(entries[0]?.folder).toBe(true);
		expect(truncated).toBe(false);
	});

	it("lists a Java project's files, however deep its packages are", async () => {
		const file = "services/order/src/main/java/com/acme/order/domain/model/OrderLine.java";
		const root = await folder({ [file]: "class OrderLine {}" });
		const { entries, truncated } = await listWorkspace(root, collator);
		expect(entries.at(-1)).toMatchObject({
			path: join(root, ...file.split("/")),
			depth: 10,
			folder: false,
		});
		expect(truncated).toBe(false);
	});

	it("says when folders are too deep to look into, and still shows them", async () => {
		const deep = Array.from({ length: MAX_DEPTH + 2 }, (_, i) => `k${i}`).join("/");
		const root = await folder({ [`${deep}/son.md`]: "" });
		const { entries, truncated } = await listWorkspace(root, collator);
		expect(entries).toHaveLength(MAX_DEPTH);
		expect(entries.at(-1)).toMatchObject({ name: `k${MAX_DEPTH - 1}`, folder: true });
		expect(truncated).toBe(true);
	});

	it("leaves out the deepest files of a folder too large to list whole", async () => {
		const root = await folder({ "a/alt/derin.md": "", "z.md": "" });
		const names = Array.from({ length: MAX_ENTRIES }, (_, i) => `${i}.md`);
		await mapLimit(names, 64, (name) => writeFile(join(root, "a", name), ""));
		const { entries, truncated } = await listWorkspace(root, collator);
		expect(truncated).toBe(true);
		expect(entries.at(-1)?.name).toBe("z.md");
		expect(entries.some((entry) => entry.name === "derin.md")).toBe(false);
		expect(entries).toHaveLength(MAX_ENTRIES);
	}, 30_000);
});

describe("searchWorkspace", () => {
	it("finds lines with Turkish case folding and reports where they are", async () => {
		const root = await folder({
			"bir.md": "# Başlık\n\nISPARTA ve ılık su\n",
			"alt/iki.md": "Isparta gezisi\nbaşka satır\n",
			"üç.md": "hiçbir şey\n",
			"Kod.java": "// Isparta servisi\n",
			"resim.png": "Isparta",
		});
		const { entries } = await listWorkspace(root, collator);
		const roots = [{ path: root, entries }];
		const { hits, truncated } = await searchWorkspace(roots, "ısparta", "tr");
		expect(truncated).toBe(false);
		expect(hits.map((hit) => [hit.relative, hit.line, hit.column])).toEqual([
			["alt/iki.md", 1, 0],
			["bir.md", 3, 0],
			["Kod.java", 1, 3],
		]);
		expect((await searchWorkspace(roots, "  ", "tr")).hits).toEqual([]);
	});

	it("searches several folders, naming each hit's folder", async () => {
		const first = await folder({ "a.md": "kalem\n" });
		const second = await folder({ "b.txt": "Kalem\n" });
		const roots = await Promise.all(
			[first, second].map(async (path) => ({
				path,
				entries: (await listWorkspace(path, collator)).entries,
			})),
		);
		const { hits } = await searchWorkspace(roots, "kalem", "tr");
		expect(hits.map((hit) => hit.relative)).toEqual([
			`${basename(first)}/a.md`,
			`${basename(second)}/b.txt`,
		]);
	});
});
