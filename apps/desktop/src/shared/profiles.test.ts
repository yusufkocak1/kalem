import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./bridge.js";
import { parseProfiles, profileId, splitPatch, workContextPrompt } from "./profiles.js";

describe("parseProfiles", () => {
	it("keeps only valid profiles and the settings a profile may keep", () => {
		const profiles = parseProfiles([
			{
				id: "qr",
				name: " Orion ",
				folders: ["/a", "relative", "/a"],
				overrides: { jiraProject: "qr", theme: "dark" },
			},
			{ id: "qr", name: "Again" },
			{ id: "Bad Id", name: "X" },
			{ id: "empty", name: "" },
		]);
		expect(profiles).toEqual([
			{
				id: "qr",
				name: "Orion",
				color: "#0f766e",
				folders: ["/a"],
				overrides: { jiraProject: "QR" },
			},
		]);
	});
});

describe("profileId", () => {
	it("makes a unique slug", () => {
		expect(profileId("Orion Web", [])).toBe("orion-web");
		expect(profileId("Orion Web", ["orion-web"])).toBe("orion-web-2");
		expect(profileId("Işık Şirketi", [])).toBe("isik-sirketi");
	});
});

describe("splitPatch", () => {
	it("sends what the profile keeps to it, the rest to the shared settings", () => {
		const profile = {
			id: "qr",
			name: "QR",
			color: "#000000",
			folders: [],
			overrides: { jiraProject: "QR" },
		};
		expect(splitPatch(profile, { jiraProject: "X", theme: "dark" })).toEqual({
			shared: { theme: "dark" },
			own: { jiraProject: "X" },
		});
		expect(splitPatch(null, { jiraProject: "X" })).toEqual({
			shared: { jiraProject: "X" },
			own: {},
		});
	});
});

describe("workContextPrompt", () => {
	it("is empty with nothing to tell", () => {
		expect(workContextPrompt(null, DEFAULT_SETTINGS)).toBe("");
	});

	it("names the profile, its project, its space and the user's notes", () => {
		const text = workContextPrompt("Orion", {
			...DEFAULT_SETTINGS,
			jiraProject: "QR",
			confluenceSpace: "ORION",
			assistantContext: "Analyses follow the QR template.",
		});
		expect(text).toContain('"Orion"');
		expect(text).toContain("project = QR");
		expect(text).toContain('space = "ORION"');
		expect(text).toContain("Analyses follow the QR template.");
	});
});
