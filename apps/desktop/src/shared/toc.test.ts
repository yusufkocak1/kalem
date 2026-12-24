import type { Root } from "@kalem-editor/core";
import { parse, serialize } from "@kalem-editor/core";
import { describe, expect, it } from "vitest";
import { headingAt, headingsOf, tocIndex, tocOf, withFreshToc } from "./toc.js";

const toc = (markdown: string): string => {
	const list = tocOf(headingsOf(parse(markdown)));
	return list === null ? "" : serialize({ type: "root", children: [list] });
};

describe("headingAt", () => {
	const headings = headingsOf(parse("# Bir\n\n## İki Söz\n\n## Üç\n"));

	it("finds the heading of a link, encoded or not", () => {
		expect(headingAt(headings, "#üç")).toBe(2);
		expect(headingAt(headings, "#%C3%BC%C3%A7")).toBe(2);
		expect(headingAt(headings, "#iki-söz")).toBe(1);
		expect(headingAt(headings, "#yok")).toBe(-1);
		expect(headingAt(headings, "#%E0%A4%A")).toBe(-1);
	});
});

describe("headingsOf", () => {
	it("gives each heading the address GitHub does", () => {
		const slugs = headingsOf(
			parse(
				"# İade *Süreci* (v2.0)\n\n## `api/v1` & Akış\n\n## Akış\n\n> ## Akış\n\n## Akış-1\n\n## snake_case",
			),
		).map(({ slug }) => slug);
		expect(slugs).toEqual([
			"i̇ade-süreci-v20",
			"apiv1--akış",
			"akış",
			"akış-1",
			"akış-1-1",
			"snake_case",
		]);
	});
});

describe("tocOf", () => {
	it("lists the headings under the title, nested, three levels deep", () => {
		expect(toc("# Belge\n\n## A\n\n### A1\n\n#### A1a\n\n##### A1a1\n\n## B")).toBe(
			"- [A](#a)\n  - [A1](#a1)\n    - [A1a](#a1a)\n- [B](#b)\n",
		);
	});

	it("lists first level headings when there are several", () => {
		expect(toc("# A\n\n# B\n\n### B1")).toBe("- [A](#a)\n- [B](#b)\n  - [B1](#b1)\n");
	});

	it("is nothing without headings", () => {
		expect(toc("Metin")).toBe("");
		expect(toc("# Yalnız başlık")).toBe("");
	});
});

describe("withFreshToc", () => {
	const doc = parse("# Belge\n\n- [A](#a)\n- [B](#b)\n\n## A\n\n## B\n");
	const renamed: Root = parse("# Belge\n\n- [A](#a)\n- [B](#b)\n\n## A\n\n## Yeni\n");

	it("follows the headings", () => {
		expect(withFreshToc(doc)).toBeNull();
		const fresh = withFreshToc(renamed, headingsOf(doc));
		expect(fresh === null ? "" : serialize(fresh)).toContain("- [A](#a)\n- [Yeni](#yeni)\n");
	});

	it("leaves a list the user made alone, unless asked", () => {
		const own = parse("# Belge\n\n- [Yalnız B](#b)\n\n## A\n\n## Yeni\n");
		expect(withFreshToc(own, headingsOf(doc))).toBeNull();
		expect(withFreshToc(own)).not.toBeNull();
	});

	it("does not take other lists for one", () => {
		for (const text of [
			"- A\n- B",
			"- [A](https://example.com)",
			"- [A](#a) ve B",
			"- [ ] [A](#a)",
			"- [x](#confluence-keep-1)",
		])
			expect(tocIndex(parse(text)), text).toBe(-1);
	});
});
