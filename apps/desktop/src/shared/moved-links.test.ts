import { describe, expect, it } from "vitest";
import type { Rename } from "./moved-links.js";
import { movedUrl, relinkMarkdown } from "./moved-links.js";

const file: Rename = { from: "/n/b.md", to: "/n/yeni ad.md", ignoreCase: false };
const folder: Rename = { from: "/n/eski", to: "/n/yeni", ignoreCase: false };

describe("movedUrl", () => {
	it("rewrites only the renamed part of the address", () => {
		expect(movedUrl("b.md", "/n/a.md", [file])).toBe("yeni%20ad.md");
		expect(movedUrl("./b.md#iki", "/n/a.md", [file])).toBe("./yeni%20ad.md#iki");
		expect(movedUrl("../../n/b.md?x", "/n/alt/a.md", [file])).toBe("../../n/yeni%20ad.md?x");
		expect(movedUrl("eski/%C3%BC%20%C3%A7.md", "/n/a.md", [folder])).toBe(
			"yeni/%C3%BC%20%C3%A7.md",
		);
	});

	it("keeps to how the old name was encoded", () => {
		const rename: Rename = { from: "/n/ölçüm.md", to: "/n/çalışma.md", ignoreCase: false };
		expect(movedUrl("ölçüm.md", "/n/a.md", [rename])).toBe("çalışma.md");
		expect(movedUrl("%C3%B6l%C3%A7%C3%BCm.md", "/n/a.md", [rename])).toBe(
			"%C3%A7al%C4%B1%C5%9Fma.md",
		);
	});

	it("leaves the web, anchors, other files and broken addresses alone", () => {
		for (const url of ["https://x.test/b.md", "#b.md", "/n/b.md", "alt/b.md", "ab.md", "%zz/b.md"])
			expect(movedUrl(url, "/n/a.md", [file])).toBeNull();
	});

	it("follows a renamed folder from inside it only where the address names it", () => {
		expect(movedUrl("../eski/c.md", "/n/eski/a.md", [folder])).toBe("../yeni/c.md");
		expect(movedUrl("c.md", "/n/eski/a.md", [folder])).toBeNull();
		expect(movedUrl("../d.md", "/n/eski/a.md", [folder])).toBeNull();
	});

	it("reads Windows paths, and folds case where the file system does", () => {
		const rename: Rename = {
			from: "C:\\Notlar\\Plan.md",
			to: "C:\\Notlar\\Plan 2.md",
			ignoreCase: true,
		};
		expect(movedUrl("../PLAN.md", "c:\\notlar\\alt\\a.md", [rename])).toBe("../Plan%202.md");
		expect(movedUrl("PLAN.md", "/n/a.md", [{ ...file, from: "/n/plan.md" }])).toBeNull();
	});
});

describe("movedUrl, to another folder", () => {
	const move: Rename = { from: "/n/b.md", to: "/n/alt/b.md", ignoreCase: false };
	const pictures: Rename = { from: "/n/b.assets", to: "/n/alt/b.assets", ignoreCase: false };

	it("leads from other documents to the new place, keeping query, anchor and `./`", () => {
		expect(movedUrl("b.md#iki", "/n/a.md", [move])).toBe("alt/b.md#iki");
		expect(movedUrl("./b.md?x", "/n/a.md", [move])).toBe("./alt/b.md?x");
		expect(movedUrl("../b.md", "/n/alt/c.md", [move])).toBe("b.md");
		expect(movedUrl("../b.md", "/n/öteki/c.md", [move])).toBe("../alt/b.md");
		expect(movedUrl("c.md", "/n/a.md", [move])).toBeNull();
	});

	it("leads out of the moved document to where its links led", () => {
		expect(movedUrl("a%20b.md", "/n/b.md", [move])).toBe("../a%20b.md");
		expect(movedUrl("alt/c.md", "/n/b.md", [move])).toBe("c.md");
		expect(movedUrl("#iki", "/n/b.md", [move])).toBeNull();
		expect(movedUrl("b.assets/x.png", "/n/b.md", [move])).toBe("../b.assets/x.png");
		expect(movedUrl("b.assets/x.png", "/n/b.md", [move, pictures])).toBeNull();
	});

	it("keeps links inside a moved folder", () => {
		const moved: Rename = { from: "/n/eski", to: "/n/arşiv/eski", ignoreCase: false };
		expect(movedUrl("c.md", "/n/eski/a.md", [moved])).toBeNull();
		expect(movedUrl("../d.md", "/n/eski/a.md", [moved])).toBe("../../d.md");
		expect(movedUrl("eski/a.md", "/n/d.md", [moved])).toBe("arşiv/eski/a.md");
		expect(movedUrl("eski/", "/n/d.md", [moved])).toBe("arşiv/eski/");
	});

	it("gives up between Windows drives", () => {
		const away: Rename = { from: "C:\\n\\b.md", to: "D:\\m\\b.md", ignoreCase: true };
		expect(movedUrl("b.md", "C:\\n\\a.md", [away])).toBeNull();
		expect(movedUrl("b.md", "c:\\N\\a.md", [{ ...away, to: "C:\\n\\alt\\b.md" }])).toBe("alt/b.md");
	});
});

describe("relinkMarkdown", () => {
	it("changes the links, pictures and definitions, and nothing else of the text", () => {
		const text = [
			"---",
			"title:   b.md",
			"---",
			"* bir [b](b.md) ve [başlık](<./b.md#iki> 'b.md')",
			"+ b.md düz metin",
			"",
			'![resim](b.md "b")  <a class="x" href="b.md?a=1&amp;b=2">b</a>',
			"",
			"[ref]:   b.md",
			"",
			"```md",
			'[örnek](c.md) <a href="b.md">b</a>',
			"```",
			"",
		].join("\r\n");
		const { text: changed, count } = relinkMarkdown(text, "/n/a.md", [file]);
		expect(count).toBe(5);
		expect(changed).toBe(
			text
				.replace("[b](b.md)", "[b](yeni%20ad.md)")
				.replace("<./b.md#iki>", "<./yeni%20ad.md#iki>")
				.replace("](b.md ", "](yeni%20ad.md ")
				.replace('href="b.md?a', 'href="yeni%20ad.md?a')
				.replace("[ref]:   b.md", "[ref]:   yeni%20ad.md"),
		);
	});

	it("finds an address written with escapes or parentheses", () => {
		const rename: Rename = { from: "/n/b_(1).md", to: "/n/c.md", ignoreCase: false };
		expect(
			relinkMarkdown("[x](b_(1).md) [y](b\\_\\(1\\).md) [z](b_%281%29.md)", "/n/a.md", [rename]),
		).toEqual({ text: "[x](c.md) [y](c.md) [z](c.md)", count: 3 });
	});

	it("rewrites a moved document's own links though it does not name itself", () => {
		const move: Rename = { from: "/n/b.md", to: "/n/alt/b.md", ignoreCase: false };
		expect(relinkMarkdown("[a](a.md) ![r](r.png)", "/n/b.md", [move])).toEqual({
			text: "[a](../a.md) ![r](../r.png)",
			count: 2,
		});
	});

	it("leaves a link shown as code alone when nothing else links there", () => {
		const text = "Yazımı: `[b](b.md)`\n\n    [b](b.md)\n";
		expect(relinkMarkdown(text, "/n/a.md", [file])).toEqual({ text, count: 0 });
	});
});
