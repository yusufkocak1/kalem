import { describe, expect, it } from "vitest";
import { parseEnvironments } from "./environments.js";
import { parseMemoryCards } from "./memory.js";
import { exportMemory, mergeMemory, parseMemoryFile } from "./memory-share.js";

const cards = parseMemoryCards([
	{ id: "tests", title: "UI tests", text: "Run them at BASE_URL." },
	{ id: "leak", title: "Login", text: "password: Hunter-22" },
]);
const environments = parseEnvironments([
	{
		id: "env-a",
		name: "test",
		variables: { BASE_URL: "https://test.example.com" },
		secrets: [{ name: "TEST_PASSWORD", allowedFor: ["playwright"] }],
	},
]);

describe("sharing memory", () => {
	it("leaves out a card that holds a secret, and environments unless asked", () => {
		const { file, leftOut } = exportMemory(cards, environments, false);
		expect(file.cards.map((card) => card.id)).toEqual(["tests"]);
		expect(leftOut).toBe(1);
		expect(file.environments).toEqual([]);
		const withEnvironments = exportMemory(cards, environments, true).file;
		expect(JSON.stringify(withEnvironments)).not.toContain("Hunter");
		expect(withEnvironments.environments[0]?.secrets).toEqual([
			{ name: "TEST_PASSWORD", allowedFor: ["playwright"] },
		]);
	});

	it("reads a file, and refuses what is not one", () => {
		const text = JSON.stringify(exportMemory(cards, environments, true).file);
		const read = parseMemoryFile(text);
		expect(read.ok && read.file.cards.length).toBe(1);
		expect(parseMemoryFile("{")).toEqual({ ok: false, error: "json" });
		expect(parseMemoryFile('{"kalem":"mode"}')).toEqual({ ok: false, error: "kind" });
		expect(parseMemoryFile('{"kalem":"kalem-memory","version":9}')).toEqual({
			ok: false,
			error: "newer",
		});
		expect(
			parseMemoryFile(
				JSON.stringify({
					kalem: "kalem-memory",
					version: 1,
					cards: [{ id: "x", title: "token = ghp_abcdefghijklmnop" }],
				}),
			),
		).toEqual({ ok: false, error: "empty" });
	});

	it("adds what is new and updates what is the same, keeping the user's own", () => {
		const mine = parseMemoryCards([
			{ id: "tests", title: "Old", text: "old" },
			{ id: "own", title: "Mine", text: "x" },
		]);
		const myEnvs = parseEnvironments([
			{ id: "env-1", name: "test", variables: { TEST_USER: "me" }, secrets: [] },
		]);
		const read = parseMemoryFile(JSON.stringify(exportMemory(cards, environments, true).file));
		if (!read.ok) throw new Error();
		const merged = mergeMemory(mine, myEnvs, read.file, () => "env-new");
		expect(merged.cards.map((card) => [card.id, card.title])).toEqual([
			["tests", "UI tests"],
			["own", "Mine"],
		]);
		expect(merged.environments).toEqual([
			{
				id: "env-1",
				name: "test",
				variables: { TEST_USER: "me", BASE_URL: "https://test.example.com" },
				secrets: [{ name: "TEST_PASSWORD", allowedFor: ["playwright"] }],
			},
		]);
		expect(merged.secretsToFill).toEqual(["test: TEST_PASSWORD"]);
		expect([merged.added, merged.updated]).toEqual([0, 2]);
	});
});
