import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../shared/bridge.js";
import { SettingsStore } from "./settings.js";

describe("SettingsStore with work profiles", () => {
	let dir: string;
	let file: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "kalem-profiles-"));
		file = join(dir, "settings.json");
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	function twoProfiles(): SettingsStore {
		const store = new SettingsStore(file);
		store.update({ workspaces: ["/code/notes"] });
		store.updateSettings({ theme: "dark" });
		store.saveProfile({
			name: "Orion",
			color: "#2563eb",
			folders: ["/code/orion", "/code/nova"],
			overrides: { jiraProject: "QR", confluenceSpace: "ORION" },
		});
		store.saveProfile({
			name: "BookinWS",
			color: "#db2777",
			folders: ["/code/bws"],
			overrides: { jiraProject: "BWS", confluenceSpace: "BWS", assistantMcpOff: ["postgres-qr"] },
		});
		return store;
	}

	it("lays the active profile's own settings over the shared ones", () => {
		const store = twoProfiles();
		expect(store.settings.jiraProject).toBe("");
		store.switchProfile("orion");
		expect(store.settings).toMatchObject({
			theme: "dark",
			jiraProject: "QR",
			confluenceSpace: "ORION",
		});
		store.switchProfile("bookinws");
		expect(store.settings).toMatchObject({
			theme: "dark",
			jiraProject: "BWS",
			assistantMcpOff: ["postgres-qr"],
		});
	});

	it("opens the profile's folders and brings the loose ones back after", () => {
		const store = twoProfiles();
		store.switchProfile("orion");
		expect(store.state.workspaces).toEqual(["/code/orion", "/code/nova"]);
		store.update({ workspaces: ["/code/orion"] });
		store.switchProfile("bookinws");
		expect(store.state.workspaces).toEqual(["/code/bws"]);
		store.switchProfile("orion");
		expect(store.state.workspaces).toEqual(["/code/orion"]);
		store.switchProfile(null);
		expect(store.state.workspaces).toEqual(["/code/notes"]);
	});

	it("writes a profile's own setting to it and a shared one to all", () => {
		const store = twoProfiles();
		store.switchProfile("orion");
		store.updateSettings({ confluenceSpace: "QR2", theme: "light" });
		store.switchProfile("bookinws");
		expect(store.settings.confluenceSpace).toBe("BWS");
		expect(store.settings.theme).toBe("light");
	});

	it("takes a setting in and lets it go", () => {
		const store = twoProfiles();
		store.switchProfile("orion");
		store.updateSettings({ assistantApprovals: "all" });
		store.setOwn("assistantApprovals", true);
		store.switchProfile("bookinws");
		store.updateSettings({ assistantApprovals: "ask" });
		store.switchProfile("orion");
		expect(store.settings.assistantApprovals).toBe("all");
		store.setOwn("assistantApprovals", false);
		expect(store.settings.assistantApprovals).toBe("ask");
		store.setOwn("theme", true);
		expect(store.activeProfile?.overrides).not.toHaveProperty("theme");
	});

	it("shows every profile's folders, the active one's first", () => {
		const store = twoProfiles();
		store.switchProfile("bookinws");
		expect(store.shownFolders).toEqual([
			{ path: "/code/bws", profile: "bookinws" },
			{ path: "/code/orion", profile: "orion" },
			{ path: "/code/nova", profile: "orion" },
		]);
		store.updateSettings({ profilesSideBySide: false });
		expect(store.shownFolders).toEqual([{ path: "/code/bws", profile: "bookinws" }]);
	});

	it("keeps it all across a restart", async () => {
		const store = twoProfiles();
		store.switchProfile("orion");
		const again = new SettingsStore(file);
		expect(again.activeProfile?.name).toBe("Orion");
		expect(again.settings.jiraProject).toBe("QR");
		expect(JSON.parse(await readFile(file, "utf8")).settings.jiraProject).toBe(
			DEFAULT_SETTINGS.jiraProject,
		);
	});

	it("saves the active profile's name, folders and own settings together", () => {
		const store = twoProfiles();
		store.switchProfile("orion");
		store.saveProfile({
			id: "orion",
			name: "Orion Team",
			color: "#16a34a",
			folders: ["/code/orion"],
			overrides: { assistantContext: "Analyses follow the QR template." },
		});
		expect(store.activeProfile).toMatchObject({ name: "Orion Team", color: "#16a34a" });
		expect(store.state.workspaces).toEqual(["/code/orion"]);
		expect(store.settings).toMatchObject({
			jiraProject: "QR",
			assistantContext: "Analyses follow the QR template.",
		});
	});

	it("goes back to no profile when the active one is deleted", () => {
		const store = twoProfiles();
		store.switchProfile("orion");
		store.deleteProfile("orion");
		expect(store.activeProfile).toBeNull();
		expect(store.state.workspaces).toEqual(["/code/notes"]);
		expect(store.state.profiles.map((profile) => profile.id)).toEqual(["bookinws"]);
	});
});
