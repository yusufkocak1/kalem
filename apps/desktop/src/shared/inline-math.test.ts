import type { Root } from "@kalem-editor/core";
import { parse, serialize } from "@kalem-editor/core";
import { describe, expect, it } from "vitest";
import { literalMath, mathSpans, plainMath } from "./inline-math.js";

const sources = (text: string): string[] => mathSpans(text).map((span) => span.source);

describe("mathSpans", () => {
	it("finds formulas in a line", () => {
		expect(sources("Enerji $E=mc^2$ ve $x$, $\\alpha$'nın değeri $f(x) < 3$.")).toEqual([
			"E=mc^2",
			"x",
			"\\alpha",
			"f(x) < 3",
		]);
		expect(mathSpans("a $x^2$ b")).toEqual([{ from: 2, to: 7, source: "x^2" }]);
	});

	it("leaves prices, paths and placeholders alone", () => {
		for (const text of [
			"Fiyat $5 ve 6$ arası",
			"100$ ile 200$ arası",
			"$100-200$",
			"$5/kg ve 6$",
			"$HOME/bin:$PATH",
			"$HOME$",
			"$user_id$",
			"$name$",
			"US$x$",
			"$ x $",
			"$$x$$",
			"$x$5",
		])
			expect(sources(text), text).toEqual([]);
	});
});

const FORMULAS = [
	"$E=mc^2$",
	"$\\{1, 2\\}$",
	"$\\bar{x}_{1} + \\bar{y}_{2}$",
	"$a*b*c = d$",
	"$a_{i} [k] | x$",
	"$\\alpha \\, \\beta$",
	"$a & b \\\\ c$",
	"$a \\\\\\alpha$",
	"$\\|v\\| = 1$",
	"$x~y = \\_$",
	"$a<b>c$",
	"$[x](y)^2$",
	"$\\frac{a}{b}$",
];

describe("literalMath and plainMath", () => {
	it("keep the LaTeX through the parser, and write it back as it was", () => {
		for (const formula of FORMULAS) {
			const markdown = `Önce ${formula} sonra.\n`;
			const doc = parse(literalMath(markdown));
			expect(doc.children[0], formula).toMatchObject({
				children: [{ type: "text", value: `Önce ${formula} sonra.` }],
			});
			expect(plainMath(serialize(doc)), formula).toBe(markdown);
			// Typed in the editor: a text of its own, with no source to keep.
			const typed: Root = {
				type: "root",
				children: [{ type: "paragraph", children: [{ type: "text", value: `a ${formula}` }] }],
			};
			expect(plainMath(serialize(typed)), formula).toBe(`a ${formula}\n`);
		}
	});

	it("leave a table's bars to the table", () => {
		const table = "| a | b |\n| --- | --- |\n| $\\|x_1\\|$ | $y_{2}^{*}$ |\n";
		const doc = parse(literalMath(table));
		const cells = (doc.children[0] as { children: { children: unknown[] }[] }).children[1];
		expect(cells?.children).toMatchObject([
			{ children: [{ value: "$|x_1|$" }] },
			{ children: [{ value: "$y_{2}^{*}$" }] },
		]);
		expect(plainMath(serialize(doc))).toBe(table);
	});

	it("leave code, front matter and everything else as it is", () => {
		const text = [
			"---",
			'x: "$a_1$"',
			"---",
			"",
			"`$a_1$` ve \\*yıldız\\*",
			"",
			"```php",
			"$a_1$",
			"```",
			"",
			"> ~~~",
			"> $a_1$",
			"> ~~~",
			"",
			"$b_1$",
		].join("\n");
		expect(literalMath(text)).toBe(text.replace("$b_1$", "$b\\_1$"));
		expect(plainMath(literalMath(text))).toBe(text);
		expect(plainMath("a \\* b")).toBe("a \\* b");
	});
});
