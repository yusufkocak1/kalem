import { describe, expect, it } from "vitest";
import type { FindQuery, LineMatcher } from "./find.js";
import { applyChanges, everyMatch, lineReplacer, replacements, spansIn } from "./replace.js";

const query = (text: string, more: Partial<FindQuery> = {}): FindQuery => ({
	text,
	matchCase: false,
	wholeWords: false,
	regex: false,
	mask: "",
	...more,
});

function replace(text: string, asked: FindQuery, by: string, lang = "en"): string {
	const matcher = everyMatch(asked, lang) as LineMatcher;
	return applyChanges(text, replacements(text, matcher, lineReplacer(asked, by)));
}

describe("replacing in a text", () => {
	it("replaces every match and keeps the line ends", () => {
		expect(replace("foo\r\nFoo bar\nfoofoo", query("foo"), "x")).toBe("x\r\nx bar\nxx");
	});

	it("keeps to the case and to whole words when asked", () => {
		expect(replace("foo Foo", query("foo", { matchCase: true }), "x")).toBe("x Foo");
		expect(replace("foo food", query("foo", { wholeWords: true }), "x")).toBe("x food");
	});

	it("takes a plain replacement as it is", () => {
		expect(replace("a.b", query("."), "$1\\n")).toBe("a$1\\nb");
	});

	it("fills in a regular expression's groups", () => {
		const swap = query("(\\w+)=(?<value>\\w+)", { regex: true });
		expect(replace("a=1, b=2", swap, "$<value>:$1")).toBe("1:a, 2:b");
		expect(replace("a=1", swap, "[$&] $$ $9 $12\\n\\\\")).toBe("[a=1] $ $9 a2\n\\");
	});

	it("looks at what is around a match", () => {
		expect(replace("aXb aXc", query("(?<=a)X(?=b)", { regex: true }), "-")).toBe("a-b aXc");
	});

	it("folds case with the document's language", () => {
		expect(replace("IŞIK ışık", query("ışık"), "x", "tr")).toBe("x x");
		expect(replace("IŞIK", query("işik"), "x", "tr")).toBe("IŞIK");
	});

	it("finds more than a results list shows in one long line, and stops at a limit", () => {
		const text = "a ".repeat(5000);
		expect(replace(text, query("a"), "b")).toBe("b ".repeat(5000));
		expect(spansIn(text, everyMatch(query("a"), "en") as LineMatcher, 100)).toHaveLength(100);
	});

	it("names an expression that is not one", () => {
		expect(everyMatch(query("(", { regex: true }), "en")).toBeTypeOf("string");
	});
});
