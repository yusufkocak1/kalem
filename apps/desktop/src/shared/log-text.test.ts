import { describe, expect, it } from "vitest";
import { maskLogText } from "./log-text.js";
import { MASK } from "./network.js";

describe("maskLogText", () => {
	it.each([
		["Authorization: Bearer abcdef123456", `Authorization: Bearer ${MASK}`],
		["Basic dXNlcjpwYXNzd29yZA==", `Basic ${MASK}`],
		['{"password":"p\\"q r","user":"x"}', `{"password":"${MASK}","user":"x"}`],
		["access_token=abc&state=1", `access_token=${MASK}&state=1`],
		["Cookie: JSESSIONID=1234; a=b", `Cookie: ${MASK}; a=b`],
		["key ghp_0123456789abcdef and sk-ant-0123456789", `key ${MASK} and ${MASK}`],
		[
			"https://ada:gizli@x.test/a?token=1&q=2 yok",
			`https://${MASK}@x.test/a?token=${MASK}&q=2 yok`,
		],
		["ada.lovelace@example.com.tr yazdı", `${MASK} yazdı`],
	])("masks %s", (text, masked) => expect(maskLogText(text)).toBe(masked));

	it("leaves the words of an ordinary message alone", () => {
		const text = "Token expired: Basic settings, 3 tokens left; HTTP 401 at jira.example.com:8443";
		expect(maskLogText(text)).toBe(text);
	});

	it("is quick with a long line of anything", () => {
		const started = performance.now();
		for (const part of ["x", "a.", "a-", "%", "token", '"', "a@"]) maskLogText(part.repeat(8000));
		expect(performance.now() - started).toBeLessThan(500);
	});

	it("puts ~ for the user's folder, however its path is written", () => {
		const home = "C:\\Users\\Ada";
		expect(maskLogText("C:\\Users\\Ada\\notlar\\a.md", home)).toBe("~\\notlar\\a.md");
		expect(maskLogText("file:///c:/users/ada/a.js:3", home)).toBe("file:///~/a.js:3");
		expect(maskLogText('"C:\\\\Users\\\\Ada\\\\a.md"', home)).toBe('"~\\\\a.md"');
		expect(maskLogText("C:\\Users\\Adalet\\a.md", home)).toBe("C:\\Users\\Adalet\\a.md");
	});
});
