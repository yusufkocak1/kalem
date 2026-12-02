import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { FindQuery } from "../shared/find.js";
import {
	filePreview,
	findInFiles,
	HeadingCache,
	maskMatcher,
	workspaceFiles,
} from "./find-in-files.js";
import { WorkspaceIndexes } from "./workspace-tools.js";

async function folder(files: Record<string, string>): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "kalem-find-"));
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), text);
	}
	return root;
}

const query = (text: string, extra: Partial<FindQuery> = {}): FindQuery => ({
	text,
	matchCase: false,
	wholeWords: false,
	regex: false,
	mask: "",
	...extra,
});

describe("maskMatcher", () => {
	it("takes several globs and leaves out the ones with !", () => {
		const test = maskMatcher("*.java, *.xml, !*Test.java");
		expect(test("src/GetTicketDataOperation.java")).toBe(true);
		expect(test("pom.xml")).toBe(true);
		expect(test("src/GetTicketDataOperationTest.java")).toBe(false);
		expect(test("README.md")).toBe(false);
		expect(maskMatcher("")("anything.txt")).toBe(true);
	});
});

describe("findInFiles", () => {
	let root: string;
	const indexes = new WorkspaceIndexes();

	beforeAll(async () => {
		root = await folder({
			"src/GetTicketDataOperation.java": [
				"class GetTicketDataOperation {",
				"\tvoid run() {",
				"\t\tresolveTkPnrFromTrophy(bean);",
				"\t}",
				"\tprivate void resolveTkPnrFromTrophy(TicketItemDataBean bean) {",
				"\t}",
				"}",
			].join("\n"),
			"src/Other.java": "class Other { int resolveTkPnrFromTrophyCount; }\n",
			"notes/README.md": "# Kurulum\n\nresolveTkPnrFromTrophy çağrılır.\n\n## Ayarlar\n",
			"node_modules/x/index.js": "resolveTkPnrFromTrophy",
		});
	});

	it("finds every match with its line and column, skipping dependency folders", async () => {
		const result = await findInFiles([root], indexes, query("resolveTkPnrFromTrophy"), "en");
		expect(result.error).toBeNull();
		expect(result.files).toBe(3);
		expect(result.matches.map((m) => `${m.relative}:${m.line}:${m.column}`).sort()).toEqual([
			"notes/README.md:3:0",
			"src/GetTicketDataOperation.java:3:2",
			"src/GetTicketDataOperation.java:5:14",
			"src/Other.java:1:18",
		]);
	});

	it("narrows by file mask and whole words", async () => {
		const result = await findInFiles(
			[root],
			indexes,
			query("resolveTkPnrFromTrophy", { mask: "*.java", wholeWords: true }),
			"en",
		);
		expect(result.matches.map((m) => m.line)).toEqual([3, 5]);
	});

	it("reports a broken regular expression instead of searching", async () => {
		const result = await findInFiles([root], indexes, query("resolve(", { regex: true }), "en");
		expect(result.error).not.toBeNull();
		expect(result.matches).toEqual([]);
	});

	it("lists files and Markdown headings, and previews lines of a file", async () => {
		const files = await workspaceFiles([root], indexes);
		expect(files.map((file) => file.relative).sort()).toEqual([
			"notes/README.md",
			"src/GetTicketDataOperation.java",
			"src/Other.java",
		]);
		const headings = await new HeadingCache().headings([root], indexes);
		expect(headings.map((h) => `${h.level} ${h.text}`)).toEqual(["1 Kurulum", "2 Ayarlar"]);
		const preview = await filePreview(
			[root],
			indexes,
			join(root, "src/GetTicketDataOperation.java"),
			3,
			1,
		);
		expect(preview).toEqual({
			first: 2,
			lines: ["\tvoid run() {", "\t\tresolveTkPnrFromTrophy(bean);", "\t}"],
		});
		expect(await filePreview([root], indexes, "/etc/passwd", 1)).toBeNull();
	});
});
