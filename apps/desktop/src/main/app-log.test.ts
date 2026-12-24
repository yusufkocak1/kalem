import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppLog } from "./app-log.js";

const folder = async () => join(await mkdtemp(join(tmpdir(), "kalem-log-")), "logs");
const at = () => new Date("2026-01-02T03:04:05Z");

describe("AppLog", () => {
	it("writes masked lines, and says once that a line repeated", async () => {
		const log = new AppLog(await folder(), "/home/ada", at);
		for (let i = 0; i < 4; i++) log.write("warn", "Kaydedilemedi: %s", "/home/ada/a.md");
		log.write("error", "token=abc");
		expect(log.read()).toBe(
			[
				"2026-01-02T03:04:05.000Z warn Kaydedilemedi: ~/a.md",
				"2026-01-02T03:04:05.000Z info (the line before came 3 more times)",
				"2026-01-02T03:04:05.000Z error token=••••••",
				"",
			].join("\n"),
		);
	});

	it("keeps an error's stack", async () => {
		const log = new AppLog(await folder());
		log.write("error", "Failed:", new Error("oops"));
		expect(log.read()).toMatch(/error Failed: Error: oops\n\s+at /);
	});

	it("stays small: the older half goes to a second file, a flood is cut", async () => {
		let minute = 0;
		const log = new AppLog(await folder(), "", () => new Date(minute++ * 60_000));
		for (let i = 0; i < 300; i++) log.write("error", i, "x".repeat(6000));
		expect(await readdir(log.folder)).toEqual(["kalem.log", "kalem.old.log"]);
		for (const name of await readdir(log.folder)) {
			expect((await readFile(join(log.folder, name))).length).toBeLessThan(600 * 1024);
		}
		expect(log.read()).toContain("error 299 ");

		const flooded = new AppLog(await folder(), "", at);
		for (let i = 0; i < 1000; i++) flooded.write("error", i);
		expect(flooded.read().split("\n")).toHaveLength(201);
	});

	it("does not mind a folder it cannot write to", () => {
		const log = new AppLog("/dev/null/logs");
		expect(() => log.write("error", "x")).not.toThrow();
		expect(log.read()).toBe("");
	});
});
