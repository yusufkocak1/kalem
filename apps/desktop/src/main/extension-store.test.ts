import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { ExtensionPackageError, ExtensionStore, readPackage } from "./extension-store.js";

const manifest = {
	id: "acme.hello",
	name: "Hello",
	version: "1.0.0",
	engines: { kalem: ">=3.0.0" },
	host: "host.js",
	contributes: {
		commands: [{ id: "greet", title: "Greet" }],
		settings: [{ key: "limit", type: "number", default: 5 }],
		secrets: [{ key: "token", title: "Token" }],
	},
};

async function zip(files: Record<string, string>): Promise<Uint8Array> {
	const archive = new JSZip();
	for (const [path, content] of Object.entries(files)) archive.file(path, content);
	return archive.generateAsync({ type: "uint8array" });
}

const box = {
	encrypt: (text: string) => Buffer.from(`sealed:${text}`),
	decrypt: (data: Buffer) => data.toString().replace(/^sealed:/, ""),
};

let root = "";
afterEach(async () => {
	if (root !== "") await rm(root, { recursive: true, force: true });
});

describe("readPackage", () => {
	it("reads a package with its files in a folder", async () => {
		const pkg = await readPackage(
			await zip({ "hello/manifest.json": JSON.stringify(manifest), "hello/host.js": "export {}" }),
			"3.32.0",
		);
		expect(pkg.manifest.id).toBe("acme.hello");
		expect([...pkg.files.keys()].sort()).toEqual(["host.js", "manifest.json"]);
	});

	it("refuses what it cannot trust", async () => {
		await expect(readPackage(new Uint8Array([1, 2, 3]), "3.32.0")).rejects.toThrow(
			ExtensionPackageError,
		);
		await expect(
			readPackage(await zip({ "manifest.json": JSON.stringify(manifest) }), "3.32.0"),
		).rejects.toThrow(/host\.js/);
		await expect(
			readPackage(await zip({ "manifest.json": JSON.stringify(manifest), "host.js": "" }), "2.0.0"),
		).rejects.toThrow(/needs Kalem/);
	});
});

describe("ExtensionStore", () => {
	it("installs, keeps settings and secrets, and uninstalls", async () => {
		root = await mkdtemp(join(tmpdir(), "kalem-ext-"));
		const store = new ExtensionStore(root, box);
		const pkg = await readPackage(
			await zip({ "manifest.json": JSON.stringify(manifest), "host.js": "export {}" }),
			"3.32.0",
		);
		const installed = await store.install(pkg, "file");
		expect(installed.enabled).toBe(true);
		expect(await readFile(join(store.folderOf("acme.hello"), "host.js"), "utf8")).toBe("export {}");

		expect(await store.settingsOf("acme.hello")).toEqual({ limit: 5 });
		await store.setSetting("acme.hello", "limit", "12");
		await store.setSecret("acme.hello", "token", "abc");
		await expect(store.setSecret("acme.hello", "other", "x")).rejects.toThrow();

		const again = new ExtensionStore(root, box);
		expect(await again.settingsOf("acme.hello")).toEqual({ limit: 12 });
		expect(await again.secret("acme.hello", "token")).toBe("abc");
		expect(await readFile(join(root, "secrets.json"), "utf8")).not.toContain('"abc"');

		await again.setEnabled("acme.hello", false);
		expect((await again.get("acme.hello"))?.enabled).toBe(false);
		// Updated while it is off, it stays off.
		expect((await again.install(pkg, "file")).enabled).toBe(false);

		await again.setEnabled("acme.hello", true);
		await again.setBlocked("acme.hello", "Leaks the token.");
		expect(await again.get("acme.hello")).toMatchObject({
			enabled: false,
			blocked: "Leaks the token.",
		});
		await expect(again.setEnabled("acme.hello", true)).rejects.toThrow(/blocked/);

		await again.setData("acme.hello", "history", [{ url: "https://x" }]);
		expect(await new ExtensionStore(root, box).data("acme.hello")).toEqual({
			history: [{ url: "https://x" }],
		});
		await again.setData("acme.hello", "history", null);
		expect(await again.data("acme.hello")).toEqual({});
		await again.setData("acme.hello", "kept", 1);

		await again.uninstall("acme.hello");
		expect(await again.list()).toEqual([]);
		await expect(stat(again.folderOf("acme.hello"))).rejects.toThrow();
		expect(await again.secret("acme.hello", "token")).toBeNull();
		expect(await new ExtensionStore(root, box).data("acme.hello")).toEqual({});
	});

	it("keeps a value encrypted, and gives nothing for one sealed elsewhere", async () => {
		root = await mkdtemp(join(tmpdir(), "kalem-ext-"));
		const store = new ExtensionStore(root, box);
		const pkg = await readPackage(
			await zip({ "manifest.json": JSON.stringify(manifest), "host.js": "export {}" }),
			"3.0.0",
		);
		await store.install(pkg, "file");
		await store.setSealed("acme.hello", "passwords", { prod: "s3cret" });
		await store.setData("acme.hello", "plain", { a: 1 });
		expect(await readFile(join(root, "data", "acme.hello.json"), "utf8")).not.toContain("s3cret");
		const again = new ExtensionStore(root, box);
		expect(await again.value("acme.hello", "passwords")).toEqual({ prod: "s3cret" });
		expect(await again.value("acme.hello", "plain")).toEqual({ a: 1 });
		const elsewhere = new ExtensionStore(root, {
			encrypt: () => null,
			decrypt: () => {
				throw new Error("sealed elsewhere");
			},
		});
		expect(await elsewhere.value("acme.hello", "passwords")).toBeNull();
		expect(elsewhere.canEncrypt).toBe(false);
		await expect(elsewhere.setSealed("acme.hello", "passwords", { prod: "x" })).rejects.toThrow();
		await again.setSealed("acme.hello", "passwords", null);
		expect(await again.data("acme.hello")).toEqual({ plain: { a: 1 } });
	});

	it("keeps every key when an extension writes many at once", async () => {
		root = await mkdtemp(join(tmpdir(), "kalem-ext-"));
		const store = new ExtensionStore(root, box);
		const pkg = await readPackage(
			await zip({ "manifest.json": JSON.stringify(manifest), "host.js": "export {}" }),
			"3.32.0",
		);
		await store.install(pkg, "file");
		const fresh = new ExtensionStore(root, box);
		const keys = Array.from({ length: 40 }, (_, index) => `key${index}`);
		await Promise.all(keys.map((key, index) => fresh.setData("acme.hello", key, index)));

		const expected = Object.fromEntries(keys.map((key, index) => [key, index]));
		expect(await fresh.data("acme.hello")).toEqual(expected);
		expect(await new ExtensionStore(root, box).data("acme.hello")).toEqual(expected);

		await Promise.allSettled([
			fresh.setData("acme.hello", "last", 1),
			fresh.uninstall("acme.hello"),
		]);
		expect(await new ExtensionStore(root, box).data("acme.hello")).toEqual({});
	});

	it("keeps the size limit by the changed value and writes the latest data", async () => {
		root = await mkdtemp(join(tmpdir(), "kalem-ext-"));
		const store = new ExtensionStore(root, box);
		const pkg = await readPackage(
			await zip({ "manifest.json": JSON.stringify(manifest), "host.js": "export {}" }),
			"3.32.0",
		);
		await store.install(pkg, "file");
		const big = "x".repeat(3 * 1024 * 1024);
		await store.setData("acme.hello", "a", big);
		await expect(store.setData("acme.hello", "b", big)).rejects.toThrow(/at most 5 MB/);
		await store.setData("acme.hello", "a", big);
		await store.setData("acme.hello", "a", null);
		await store.setData("acme.hello", "b", big);
		const writes = Array.from({ length: 30 }, (_, index) =>
			store.setData("acme.hello", "n", index),
		);
		await Promise.all(writes);
		const saved = JSON.parse(await readFile(join(root, "data", "acme.hello.json"), "utf8"));
		expect(saved.n).toBe(29);
		expect(saved.a).toBeUndefined();
		expect(saved.b).toHaveLength(big.length);
	});

	it("remembers the tools a version gave the assistant, until another version is installed", async () => {
		root = await mkdtemp(join(tmpdir(), "kalem-ext-"));
		const store = new ExtensionStore(root, box);
		const pkg = await readPackage(
			await zip({ "manifest.json": JSON.stringify(manifest), "host.js": "export {}" }),
			"3.32.0",
		);
		await store.install(pkg, "file");
		expect(await store.learned("acme.hello", "1.0.0")).toBeNull();
		const tools = [{ name: "hello_greet", description: "Greets", writes: true }];
		await store.setLearned("acme.hello", { version: "1.0.0", tools });

		const again = new ExtensionStore(root, box);
		expect(await again.learned("acme.hello", "1.0.0")).toEqual(tools);
		expect(await again.learned("acme.hello", "1.1.0")).toBeNull();
		await again.install(pkg, "file");
		expect(await again.learned("acme.hello", "1.0.0")).toBeNull();
	});
});
