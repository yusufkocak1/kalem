import { describe, expect, it } from "vitest";
import {
	cardFromContext,
	cardsFor,
	holdsSecret,
	inScope,
	memoryPrompt,
	parseMemoryCards,
} from "./memory.js";

const cards = parseMemoryCards([
	{
		id: "tests",
		title: "How UI tests are run",
		text: "Run them at the environment's BASE_URL; with AUTH=none there is no sign-in.",
		scope: { servers: ["playwright"] },
	},
	{ id: "naming", title: "Service names", text: "kebab-case, always.", pinned: true },
	{
		id: "review",
		title: "Review rules",
		text: "Every criterion needs a number.",
		scope: { modes: ["review"] },
	},
	{
		id: "qa",
		title: "Tester habits",
		text: "Check empty lists first.",
		scope: { roles: ["Tester"] },
	},
	{ id: "Bad Id", title: "x" },
	{ id: "empty" },
]);

describe("memory cards", () => {
	it("keeps what is valid", () => {
		expect(cards.map((card) => card.id)).toEqual(["tests", "naming", "review", "qa"]);
		expect(cards[0]?.scope).toEqual({ modes: [], servers: ["playwright"], roles: [] });
	});

	it("is in scope where each part of its scope is met", () => {
		const review = cards[2];
		if (review === undefined) throw new Error();
		expect(inScope(review, { modes: ["review"], servers: [] })).toBe(true);
		expect(inScope(review, { modes: ["write"], servers: [] })).toBe(false);
		const qa = cards[3];
		if (qa === undefined) throw new Error();
		expect(inScope(qa, { modes: ["review"], servers: [] })).toBe(false);
		expect(inScope(qa, { modes: ["review"], servers: [], role: "Tester" })).toBe(true);
	});

	it("tells in full the pinned cards and those for a server in use; the rest by title", () => {
		const withPlaywright = cardsFor(cards, { modes: ["ask"], servers: ["playwright"] });
		expect(withPlaywright.full.map((card) => card.id)).toEqual(["tests", "naming"]);
		expect(withPlaywright.titles.map((card) => card.id)).toEqual([]);
		const without = cardsFor(cards, { modes: ["review"], servers: [] });
		expect(without.full.map((card) => card.id)).toEqual(["naming"]);
		expect(without.titles.map((card) => card.id)).toEqual(["review"]);
		const prompt = memoryPrompt(cards, { modes: ["review"], servers: [] });
		expect(prompt).toContain("### Service names\nkebab-case, always.");
		expect(prompt).toContain("- review: Review rules");
		expect(prompt).not.toContain("Every criterion needs a number");
		expect(memoryPrompt([], { modes: [], servers: [] })).toBe("");
	});

	it("tells a role its own cards in full", () => {
		const prompt = memoryPrompt(cards, { modes: ["review"], servers: [], role: "Tester" });
		expect(prompt).toContain("Check empty lists first.");
	});

	it("finds a secret written in a card", () => {
		expect(holdsSecret("Test user qa.user, password: Abc123!")).toBe(true);
		expect(holdsSecret("şifre = Gizli-42")).toBe(true);
		expect(holdsSecret("token ghp_abcdefghijkl1234")).toBe(true);
		expect(holdsSecret("Sign in with {{secret:TEST_PASSWORD}}")).toBe(false);
		expect(holdsSecret("Locally there is no password.")).toBe(false);
	});

	it("turns the old work context into a pinned card", () => {
		expect(cardFromContext("  We ship on Fridays. ", "Work context", "2026-12-21")).toMatchObject({
			id: "work-context",
			text: "We ship on Fridays.",
			pinned: true,
		});
		expect(cardFromContext("   ", "x", "y")).toBeNull();
	});
});
