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
			name: "QuickRes",
			color: "#2563eb",
			folders: ["/code/quickres", "/code/quickpack"],
			overrides: { jiraProject: "QR", confluenceSpace: "QUICKRES" },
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
		store.switchProfile("quickres");
		expect(store.settings).toMatchObject({
			theme: "dark",
			jiraProject: "QR",
			confluenceSpace: "QUICKRES",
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
		store.switchProfile("quickres");
		expect(store.state.workspaces).toEqual(["/code/quickres", "/code/quickpack"]);
		store.update({ workspaces: ["/code/quickres"] });
		store.switchProfile("bookinws");
		expect(store.state.workspaces).toEqual(["/code/bws"]);
		store.switchProfile("quickres");
		expect(store.state.workspaces).toEqual(["/code/quickres"]);
		store.switchProfile(null);
		expect(store.state.workspaces).toEqual(["/code/notes"]);
	});

	it("writes a profile's own setting to it and a shared one to all", () => {
		const store = twoProfiles();
		store.switchProfile("quickres");
		store.updateSettings({ confluenceSpace: "QR2", theme: "light" });
		store.switchProfile("bookinws");
		expect(store.settings.confluenceSpace).toBe("BWS");
		expect(store.settings.theme).toBe("light");
	});

	it("takes a setting in and lets it go", () => {
		const store = twoProfiles();
		store.switchProfile("quickres");
		store.updateSettings({ assistantApprovals: "all" });
		store.setOwn("assistantApprovals", true);
		store.switchProfile("bookinws");
		store.updateSettings({ assistantApprovals: "ask" });
		store.switchProfile("quickres");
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
			{ path: "/code/quickres", profile: "quickres" },
			{ path: "/code/quickpack", profile: "quickres" },
		]);
		store.updateSettings({ profilesSideBySide: false });
		expect(store.shownFolders).toEqual([{ path: "/code/bws", profile: "bookinws" }]);
	});

	it("keeps it all across a restart", async () => {
		const store = twoProfiles();
		store.switchProfile("quickres");
		const again = new SettingsStore(file);
		expect(again.activeProfile?.name).toBe("QuickRes");
		expect(again.settings.jiraProject).toBe("QR");
		expect(JSON.parse(await readFile(file, "utf8")).settings.jiraProject).toBe(
			DEFAULT_SETTINGS.jiraProject,
		);
	});

	it("saves the active profile's name, folders and own settings together", () => {
		const store = twoProfiles();
		store.switchProfile("quickres");
		store.saveProfile({
			id: "quickres",
			name: "QuickRes Team",
			color: "#16a34a",
			folders: ["/code/quickres"],
			overrides: { assistantContext: "Analyses follow the QR template." },
		});
		expect(store.activeProfile).toMatchObject({ name: "QuickRes Team", color: "#16a34a" });
		expect(store.state.workspaces).toEqual(["/code/quickres"]);
		expect(store.settings).toMatchObject({
			jiraProject: "QR",
			assistantContext: "Analyses follow the QR template.",
		});
	});

	it("goes back to no profile when the active one is deleted", () => {
		const store = twoProfiles();
		store.switchProfile("quickres");
		store.deleteProfile("quickres");
		expect(store.activeProfile).toBeNull();
		expect(store.state.workspaces).toEqual(["/code/notes"]);
		expect(store.state.profiles.map((profile) => profile.id)).toEqual(["bookinws"]);
	});
});
