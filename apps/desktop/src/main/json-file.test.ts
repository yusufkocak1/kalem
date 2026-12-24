import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrokenFile } from "./json-file.js";
import { onBrokenFile, readJsonFile, readJsonFileSync, writeJsonFile } from "./json-file.js";
import { SettingsStore } from "./settings.js";

let folder: string;
let told: BrokenFile[];

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "kalem-json-"));
	told = [];
	onBrokenFile((broken) => told.push(broken));
	vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
	onBrokenFile(null);
	vi.restoreAllMocks();
});

describe("the app's JSON files", () => {
	it("are written whole and read back, a hand-made byte order mark too", async () => {
		const file = join(folder, "alt", "a.json");
		await writeJsonFile(file, { bir: 1 });
		expect(await readJsonFile(file)).toEqual({ bir: 1 });
		expect(await readdir(join(folder, "alt"))).toEqual(["a.json"]);
		await writeFile(file, '\ufeff{"iki":2}');
		expect(await readJsonFile(file)).toEqual({ iki: 2 });
		expect(readJsonFileSync(file)).toEqual({ iki: 2 });
		expect(told).toEqual([]);
	});

	it("say nothing when there is none yet", async () => {
		expect(await readJsonFile(join(folder, "a.json"))).toBeUndefined();
		expect(readJsonFileSync(join(folder, "a.json"), { backup: true })).toBeUndefined();
		expect(told).toEqual([]);
	});

	it.each([
		["cut short", '{"docs": {"a'],
		["zeros", "\0\0\0\0"],
		["empty", ""],
		["no object", "7"],
	])("are set aside when they cannot be read (%s)", async (_name, text) => {
		const file = join(folder, "a.json");
		await writeFile(file, text);
		// Two readers at once tell of it once.
		expect(await Promise.all([readJsonFile(file), readJsonFile(file)])).toEqual([
			undefined,
			undefined,
		]);
		expect(told).toHaveLength(1);
		expect(told[0]).toMatchObject({ file, restored: false });
		expect(await readFile(told[0]?.kept as string, "utf8")).toBe(text);
		expect(await readdir(folder)).toHaveLength(1);
	});

	it("go back to the last good copy where one is kept", async () => {
		const file = join(folder, "a.json");
		await writeJsonFile(file, { bir: 1 });
		await readJsonFile(file, { backup: true });
		await writeFile(file, "{");
		expect(await readJsonFile(file, { backup: true })).toEqual({ bir: 1 });
		expect(told).toMatchObject([{ file, restored: true }]);
	});

	it("tells who comes to listen later", async () => {
		onBrokenFile(null);
		await writeFile(join(folder, "a.json"), "{");
		await readJsonFile(join(folder, "a.json"));
		onBrokenFile((broken) => told.push(broken));
		expect(told).toHaveLength(1);
	});
});

describe("the settings", () => {
	it("survive a file cut short by a power loss", async () => {
		const file = join(folder, "settings.json");
		const store = new SettingsStore(file);
		store.update({ welcomed: true, workspaces: ["/notlar"] });
		// The next start keeps a good copy.
		new SettingsStore(file);
		await writeFile(file, '{"settings": {');
		const after = new SettingsStore(file);
		expect(after.state).toMatchObject({ welcomed: true, workspaces: ["/notlar"] });
		expect(told).toMatchObject([{ restored: true }]);
		// The next change does not write over what was set aside.
		after.update({ welcomed: true });
		expect(await readFile(told[0]?.kept as string, "utf8")).toBe('{"settings": {');
	});
});
