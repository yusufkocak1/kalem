import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sheet = (name: string): string =>
	readFileSync(new URL(`./${name}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Text of the document itself, or drawn as it: its sizes are the document's. */
const DOCUMENT = /\.page\b|#editor|\.text-page|\.typography-preview|\.ribbon-style-heading/;
/** The few words or signs larger than any title. */
const DISPLAY = [".role-picker h2", ".copilot-device-code", ".team-live-title"];

interface Rule {
	readonly where: string;
	readonly selector: string;
	readonly body: string;
}

const rules: readonly Rule[] = ["controls.css", "style.css", "assistant.css"].flatMap((name) =>
	[...sheet(name).matchAll(/([^{};]*)\{([^{}]*)\}/g)].map(([, selector = "", body = ""]) => ({
		where: name,
		selector: selector.replace(/\s+/g, " ").trim(),
		body,
	})),
);

/** The declarations of `property` that break the rule, as "file: selector { … }". */
function offenders(property: RegExp, wrong: RegExp, allowed: (rule: Rule) => boolean): string[] {
	return rules.flatMap((rule) =>
		allowed(rule)
			? []
			: rule.body
					.split(";")
					.map((line) => line.trim())
					.filter((line) => property.test(line) && wrong.test(line))
					.map((line) => `${rule.where}: ${rule.selector} { ${line} }`),
	);
}

describe("the interface's shared look", () => {
	it("takes text sizes from the --app-font variables", () => {
		const found = offenders(
			/^font-size:/,
			/\d(px|pt|rem)/,
			(rule) => DOCUMENT.test(rule.selector) || DISPLAY.includes(rule.selector),
		);
		expect(found, "use var(--app-font-…) from style.css").toEqual([]);
	});

	it("takes corners from the --app-radius variables", () => {
		const found = offenders(
			/^border(-\w+-\w+)?-radius:/,
			/(?<!- )\b\d+px/,
			(rule) => DOCUMENT.test(rule.selector) || rule.where === "controls.css",
		);
		expect(found, "use var(--app-radius…) from style.css").toEqual([]);
	});

	it("draws filled buttons, fields and dialog frames in controls.css alone", () => {
		const own = rules.filter(
			({ where, selector, body }) =>
				where !== "controls.css" &&
				!DOCUMENT.test(selector) &&
				((/\bborder: 1px solid var\(--app-border\)/.test(body) &&
					/\bfont: inherit/.test(body) &&
					/(\binput|\bselect|\btextarea|-button|-field)(\[[^\]]*\])*$/.test(selector)) ||
					(/::backdrop$/.test(selector) && /rgb\(/.test(body))),
		);
		expect(
			own.map((rule) => `${rule.where}: ${rule.selector}`),
			"use the classes button, field and dialog",
		).toEqual([]);
	});
});
