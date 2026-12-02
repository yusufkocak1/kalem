import { describe, expect, it } from "vitest";
import { fuzzyMatch, fuzzyRank, fuzzyTerms } from "./fuzzy.js";

const names = [
	"PaymentValidationService.java",
	"AvailabilityFareQuotationCommand.java",
	"FareQuotationCommand.java",
	"FareQuotationBlock.java",
	"quick-open.ts",
	"command-palette.ts",
	"README.md",
];

const rank = (query: string): string[] =>
	fuzzyRank(names, query, (name) => name).map(({ item }) => item);

describe("fuzzyMatch", () => {
	it("needs every letter, in order", () => {
		expect(fuzzyMatch("qop", "quick-open.ts")).not.toBeNull();
		expect(fuzzyMatch("poq", "quick-open.ts")).toBeNull();
	});

	it("marks the letters that matched, at the starts of words", () => {
		expect(fuzzyMatch("fqc", "FareQuotationCommand.java")?.ranges).toEqual([
			[0, 1],
			[4, 5],
			[13, 14],
		]);
	});

	it("folds Turkish İ and ı with the language's rules", () => {
		expect(fuzzyMatch("istanbul", "İstanbul gezisi.md", "tr")?.ranges).toEqual([[0, 8]]);
		expect(fuzzyMatch("ılık", "Ilık su.md", "tr")).not.toBeNull();
	});
});

describe("fuzzyRank", () => {
	it("prefers word starts: camel humps find the class", () => {
		expect(rank("fqc")[0]).toBe("FareQuotationCommand.java");
		expect(rank("pvs")[0]).toBe("PaymentValidationService.java");
	});

	it("prefers a run of letters at the start over scattered ones", () => {
		expect(rank("qop")[0]).toBe("quick-open.ts");
		expect(rank("read")[0]).toBe("README.md");
	});

	it("puts the shorter of two equal matches first", () => {
		expect(rank("farequot").slice(0, 2)).toEqual([
			"FareQuotationBlock.java",
			"FareQuotationCommand.java",
		]);
	});
});

describe("fuzzyTerms", () => {
	it("matches each word of the query on its own", () => {
		expect(fuzzyTerms("serv pay", "PaymentValidationService.java")).not.toBeNull();
		expect(fuzzyTerms("serv xyz", "PaymentValidationService.java")).toBeNull();
	});
});
