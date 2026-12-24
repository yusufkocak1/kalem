import { describe, expect, it } from "vitest";
import type { Settings } from "./bridge.js";
import { DEFAULT_SETTINGS } from "./bridge.js";
import { stringsFor } from "./i18n.js";
import { describeImport, exportSettings, readSettingsFile } from "./settings-share.js";

const mine: Settings = {
	...DEFAULT_SETTINGS,
	theme: "dark",
	zoom: 120,
	claudePath: "/home/ben/claude",
	assistantApprovals: "all",
	assistantPermissions: ["document"],
	shortcuts: { "command:bold": "F8" },
	assistantMcpServers: [
		{
			...(DEFAULT_SETTINGS.assistantMcpServers[0] as Settings["assistantMcpServers"][number]),
			name: "takip",
			env: { API_TOKEN: "gizli-deger", BASE: "https://ornek.test" },
		},
	],
	assistantEnvironments: [
		{ id: "test", name: "Test", variables: { URL: "x", PASSWORD: "gizli-parola" }, secrets: [] },
	],
};

const read = (text: string, current = DEFAULT_SETTINGS) => {
	const result = readSettingsFile(text, current);
	if (!result.ok) throw new Error(result.error);
	return result.found;
};

describe("settings in a file", () => {
	it("brings back what differs, without secrets, paths and permissions", () => {
		const text = exportSettings(mine);
		for (const hidden of ["gizli-deger", "gizli-parola", "/home/ben", "assistantApprovals"])
			expect(text).not.toContain(hidden);
		const { patch, servers } = read(text);
		expect(patch).toEqual({
			theme: "dark",
			zoom: 120,
			shortcuts: { "command:bold": "F8" },
			assistantEnvironments: [
				{ id: "test", name: "Test", variables: { URL: "x", PASSWORD: "" }, secrets: [] },
			],
		});
		expect(servers.map(({ name }) => name)).toEqual(["takip"]);
		expect(read(text, mine)).toEqual({ patch: {}, servers: [] });
	});

	it("does not take permissions or paths from a file someone wrote", () => {
		const file = JSON.stringify({
			kind: "kalem-settings",
			version: 1,
			settings: {
				assistantApprovals: "all",
				claudePath: "/tmp/x",
				zoom: 100000,
				theme: "x",
				yok: 1,
			},
		});
		expect(Object.keys(read(file).patch)).toEqual(["zoom"]);
	});

	it("says why another file is not one", () => {
		const error = (text: string) => {
			const result = readSettingsFile(text, DEFAULT_SETTINGS);
			return result.ok ? null : result.error;
		};
		expect(error("{")).toBe("json");
		expect(error("[]")).toBe("kind");
		expect(error('{"kind":"kalem-assistant-mode"}')).toBe("kind");
		expect(error('{"kind":"kalem-settings","version":9,"settings":{}}')).toBe("newer");
	});

	it("lists the changes by name", () => {
		const lines = describeImport(stringsFor("en"), read(exportSettings(mine)).patch);
		expect(lines).toContain("Theme: Dark");
	});
});
