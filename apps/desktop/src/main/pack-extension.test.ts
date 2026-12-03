import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";

const script = "../../scripts/pack-extension.mjs";
const { packFolder } = (await import(script)) as {
	packFolder: (folder: string) => Promise<{ manifest: { id: string }; bytes: Uint8Array }>;
};

afterEach(() => {
	vi.useRealTimers();
});

describe("packFolder", () => {
	it("packs the same folder to the same bytes at any time, sub-folders too", async () => {
		const folder = await mkdtemp(join(tmpdir(), "kalem-pack-"));
		await writeFile(
			join(folder, "manifest.json"),
			JSON.stringify({ id: "acme.tool", version: "1.0.0" }),
		);
		await mkdir(join(folder, "vendor", "lib"), { recursive: true });
		await writeFile(join(folder, "vendor", "lib", "a.js"), "export const a = 1;\n");
		await writeFile(join(folder, "host.js"), "export async function activate() {}\n");

		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-02T06:53:00Z"));
		const first = await packFolder(folder);
		vi.setSystemTime(new Date("2026-12-03T08:34:00Z"));
		const second = await packFolder(folder);

		expect(Buffer.from(second.bytes).equals(Buffer.from(first.bytes))).toBe(true);
		const zip = await JSZip.loadAsync(first.bytes);
		expect(Object.keys(zip.files).sort()).toEqual(["host.js", "manifest.json", "vendor/lib/a.js"]);
		expect(await zip.file("vendor/lib/a.js")?.async("string")).toBe("export const a = 1;\n");
	});
});
