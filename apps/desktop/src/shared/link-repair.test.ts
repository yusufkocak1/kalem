import { parse, serialize } from "@kalem-editor/core";
import { describe, expect, it } from "vitest";
import { exportPage, importPage } from "./confluence-sync.js";
import { repairMarkdownLinks, repairStorageLinks } from "./link-repair.js";

const U = "https://a.example.com/bookingWS/Irops";

/** What Kalem before 3.62.2 made of `<a href="U">U</a>`, one save after another. */
function wrapped(times: number, label = U, url = U, rest = ""): string {
	const scheme = label.startsWith("www.") ? "http://" : "";
	let link = `${label}](${url})${rest}`;
	for (let i = 1; i < times; i++) {
		const text = link.replace(/[\\\]]/g, "\\$&");
		link = `${text}](${scheme}${link.replace(/\\/g, "\\\\")})`;
	}
	return link;
}

const anchor = (times: number, label = U, url = U, rest = "") => {
	const link = wrapped(times, label, url, rest);
	const href = label.startsWith("www.") ? `http://${link}` : link;
	return `${"[".repeat(times)}<a href="${href}">${link}</a>`;
};

describe("links wrapped in themselves", () => {
	it("are made as the earlier versions made them", () => {
		expect(wrapped(2, "U", "U")).toBe("U\\](U)](U](U))");
		expect(wrapped(3, "U", "U")).toBe("U\\\\\\](U)\\](U\\](U))](U\\\\](U)](U](U)))");
	});

	for (const times of [1, 2, 3, 4]) {
		it(`are one link again in a page after ${times} save(s)`, () => {
			expect(repairStorageLinks(`<p>IROPS: ${anchor(times)} adresi</p>`)).toEqual({
				text: `<p>IROPS: <a href="${U}">${U}</a> adresi</p>`,
				links: 1,
			});
		});

		it(`are one link again in Markdown after ${times} save(s)`, () => {
			const escaped = `${"\\[".repeat(times)}${wrapped(times)}`;
			expect(repairMarkdownLinks(`(IROPS: ${escaped}) adresi.`)).toEqual({
				text: `(IROPS: [${U}](${U})) adresi.`,
				links: 1,
			});
		});
	}

	it("keep a different address, a bare www label and what was swallowed with them", () => {
		for (const times of [1, 2, 3]) {
			expect(repairStorageLinks(anchor(times, U, `${U}/?a=1&amp;b=2`, "'a")).text).toBe(
				`<a href="${U}/?a=1&amp;b=2">${U}</a>'a`,
			);
			expect(repairStorageLinks(anchor(times, "www.a.com", "http://www.a.com")).text).toBe(
				'<a href="http://www.a.com">www.a.com</a>',
			);
			expect(
				repairMarkdownLinks(`${"\\[".repeat(times)}${wrapped(times, U, U, "'a")} git`).text,
			).toBe(`[${U}](${U})'a git`);
		}
	});

	it("are repaired whole or not at all", () => {
		const once = `([<a href="${U}](${U}))'dan">${U}](${U}))'dan</a>.`;
		expect(repairStorageLinks(once).text).toBe(`(<a href="${U}">${U}</a>)'dan.`);
		const odd = `A (\\[\\[\\[${U}\\\\\\](${U}/))'dan\\](${U}\\]\\\\(${U}/\\\\)\\\\)'dan](${U}\\\\]\\(${U}/\\)\\)'dan]\\(${U}]\\\\\\(${U}/\\\\\\)\\\\\\)'dan)).`;
		expect(repairMarkdownLinks(odd)).toEqual({ text: odd, links: 0 });
	});

	it("lose the backslashes put in an address that was plain text", () => {
		expect(
			repairStorageLinks('<p><a href="https://a.com/\\_x\\_/y">https://a.com/\\_x\\_/y</a> ve</p>'),
		).toEqual({
			text: '<p><a href="https://a.com/_x_/y">https://a.com/_x_/y</a> ve</p>',
			links: 1,
		});
	});

	it("leave sound links, code and other brackets as they are", () => {
		for (const markdown of [
			`[${U}](${U})`,
			`[metin](${U}) ve [${U}](${U}), sonra [x](${U})`,
			`[not] ${U}`,
			`\`\\[${U}](${U})\``,
			`\`\`\`\n\\[${U}](${U})\n\`\`\``,
			`[![rozet](${U}.svg)](${U})`,
		]) {
			expect(repairMarkdownLinks(markdown)).toEqual({ text: markdown, links: 0 });
		}
		const storage = `<p>[<a href="${U}">${U}</a>] (<a href="${U}">x</a>)</p>`;
		expect(repairStorageLinks(storage)).toEqual({ text: storage, links: 0 });
	});
});

describe("a page with links whose text is their address", () => {
	const storage = [
		"<h2>Servisler</h2>",
		`<p>IROPS: <a href="${U}">${U}</a> adresi</p>`,
		`<table><tbody><tr><th>Adres</th></tr><tr><td><a href="${U}">${U}</a></td></tr></tbody></table>`,
		`<ul><li><strong><a href="${U}/a_b_/*x*?q[]=1">${U}/a_b_/*x*?q[]=1</a></strong></li></ul>`,
	].join("");

	it("is the same after any number of edits and saves", () => {
		let page = storage;
		for (let i = 0; i < 4; i++) {
			const text = serialize(parse(importPage(page).markdown));
			page = exportPage(text.replace(/ adresi\d*/, ` adresi${i}`), page).storage;
			const links = [...page.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)];
			expect(links).toHaveLength(3);
			for (const [, href, body] of links) expect(href).toBe(body);
			expect(page).not.toContain("](");
		}
	});

	it("goes back repaired where it was broken, also in parts that were not edited", () => {
		const broken = `<p>${anchor(2)} bir</p><p>iki</p>`;
		const { markdown } = importPage(broken);
		expect(markdown).toBe(`[${U}](${U}) bir\n\niki\n`);
		expect(exportPage(markdown.replace("iki", "üç"), broken).storage).toBe(
			`<p><a href="${U}">${U}</a> bir</p><p>üç</p>`,
		);
	});
});
