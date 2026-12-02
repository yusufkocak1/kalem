import { describe, expect, it } from "vitest";
import type { FindQuery } from "./find.js";
import { clipLine, lineMatcher, markdownHeadings } from "./find.js";

const query = (text: string, extra: Partial<FindQuery> = {}): FindQuery => ({
	text,
	matchCase: false,
	wholeWords: false,
	regex: false,
	mask: "",
	...extra,
});

const spans = (q: FindQuery, line: string, lang = "en") => {
	const matcher = lineMatcher(q, lang);
	if (typeof matcher === "string") throw new Error(matcher);
	return matcher(line).map(({ column, length }) => line.slice(column, column + length));
};

describe("lineMatcher", () => {
	it("ignores case unless asked, with Turkish İ/ı folding", () => {
		expect(spans(query("trophy"), "resolveTkPnrFromTrophy(bean);")).toEqual(["Trophy"]);
		expect(spans(query("trophy", { matchCase: true }), "resolveTkPnrFromTrophy(bean);")).toEqual(
			[],
		);
		expect(spans(query("işlem"), "İŞLEM tamam", "tr")).toEqual(["İŞLEM"]);
	});

	it("finds whole words only when asked", () => {
		expect(spans(query("bean"), "bean.isPNRTK() && beanCount")).toEqual(["bean", "bean"]);
		expect(spans(query("bean", { wholeWords: true }), "bean.isPNRTK() && beanCount")).toEqual([
			"bean",
		]);
	});

	it("runs regular expressions and reports broken ones", () => {
		expect(
			spans(query("get\\w+Number", { regex: true }), "bean.getEmdNumber() bean.getPnrNumber()"),
		).toEqual(["getEmdNumber", "getPnrNumber"]);
		expect(typeof lineMatcher(query("(", { regex: true }), "en")).toBe("string");
	});
});

describe("clipLine", () => {
	it("keeps short lines whole and cuts long ones around the match", () => {
		expect(clipLine("short", 2)).toEqual({ text: "short", offset: 0 });
		const long = `${"a".repeat(500)}X${"b".repeat(500)}`;
		const clipped = clipLine(long, 500);
		expect(clipped.text[500 - clipped.offset]).toBe("X");
	});
});

describe("markdownHeadings", () => {
	it("reads # and underlined headings, not those in code fences", () => {
		const text = [
			"# Giriş",
			"",
			"```",
			"# not a heading",
			"```",
			"Kurulum",
			"=======",
			"## Ayarlar ##",
		].join("\n");
		expect(markdownHeadings(text)).toEqual([
			{ line: 1, level: 1, text: "Giriş" },
			{ line: 6, level: 1, text: "Kurulum" },
			{ line: 8, level: 2, text: "Ayarlar" },
		]);
	});
});
