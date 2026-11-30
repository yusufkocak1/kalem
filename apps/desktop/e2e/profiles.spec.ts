import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clickMenu, closeSettings, launch, showPane, tempDir } from "./launch.js";

const shots = process.env.KALEM_SHOTS;

async function seed(): Promise<{ userData: string; qr: string; pack: string; bws: string }> {
	const root = await tempDir("profiles");
	const qr = join(root, "quickres");
	const pack = join(root, "quickpack");
	const bws = join(root, "bws-api");
	for (const [folder, file] of [
		[qr, "analiz.md"],
		[pack, "paketleme.md"],
		[bws, "rezervasyon.md"],
	] as const) {
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, file), `# ${file}\n`);
	}
	const userData = join(root, "user");
	await mkdir(userData, { recursive: true });
	await writeFile(
		join(userData, "settings.json"),
		JSON.stringify({
			settings: {
				language: "en",
				theme: "light",
				restoreSession: false,
				kalemCatalog: false,
				sidePane: "files",
				navigation: true,
			},
			welcomed: true,
			workspaces: [qr, pack],
			activeProfile: "quickres",
			profiles: [
				{
					id: "quickres",
					name: "QuickRes",
					color: "#2563eb",
					folders: [qr, pack],
					overrides: {
						jiraProject: "QR",
						confluenceSpace: "QUICKRES",
						assistantContext: "QuickRes ekibi.",
					},
				},
				{
					id: "bookinws",
					name: "BookinWS",
					color: "#db2777",
					folders: [bws],
					overrides: { jiraProject: "BWS", confluenceSpace: "BWS" },
				},
			],
		}),
	);
	return { userData, qr, pack, bws };
}

test("switches between work profiles and shows both side by side", async () => {
	const { userData, bws } = await seed();
	const { app, page, errors } = await launch({ userData });

	const chip = page.locator(".status-profile");
	await expect(chip).toHaveText("QuickRes");
	await showPane(page, "files");

	const headers = page.locator(".files-profile");
	await expect(headers).toHaveCount(2);
	await expect(headers.nth(0)).toContainText("QuickRes");
	await expect(headers.nth(0)).toHaveClass(/is-active/);
	await expect(headers.nth(1)).toContainText("BookinWS");
	await expect(page.locator(".files-item", { hasText: "rezervasyon.md" })).toBeVisible();
	await expect(page.locator(".files-item", { hasText: "analiz.md" })).toBeVisible();
	if (shots) await page.screenshot({ path: join(shots, "1-side-by-side.png") });

	await page.locator(".files-item", { hasText: "rezervasyon.md" }).click();
	await expect(page.locator(".doc-tab", { hasText: "rezervasyon" })).toBeVisible();
	const hint = page.locator(".status-profile-hint");
	await expect(hint).toBeVisible();
	await expect(hint).toHaveText("Switch to BookinWS");
	if (shots) await page.screenshot({ path: join(shots, "2-document-of-other.png") });

	await hint.click();
	await expect(chip).toHaveText("BookinWS");
	await expect(hint).toBeHidden();
	await expect(page.locator(".files-profile").nth(0)).toContainText("BookinWS");

	await page.keyboard.press("Control+Alt+KeyW");
	await expect(chip).toHaveText("QuickRes");

	await chip.click();
	await expect(page.locator(".profile-menu-item")).toHaveCount(5);
	await page.locator(".profile-menu-item", { hasText: "Manage Workspaces…" }).click();
	const dialog = page.locator(".profiles-dialog");
	await expect(dialog).toBeVisible();
	await expect(dialog.locator("#profile-name")).toHaveValue("QuickRes");
	await expect(dialog.locator("#profile-jira")).toHaveValue("QR");
	await expect(dialog.locator("#profile-space")).toHaveValue("QUICKRES");
	await expect(dialog.locator(".profile-folder-path")).toHaveCount(2);
	if (shots) await page.screenshot({ path: join(shots, "3-manage.png") });

	await dialog.locator(".profiles-item", { hasText: "BookinWS" }).click();
	await expect(dialog.locator("#profile-jira")).toHaveValue("BWS");
	await dialog.locator("#profile-context").fill("BWS rezervasyon ekibi.");
	await dialog.locator(".dialog-button.primary").click();
	await expect(dialog).toBeHidden();

	const stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
	expect(stored.activeProfile).toBe("quickres");
	const bwsProfile = stored.profiles.find((profile: { id: string }) => profile.id === "bookinws");
	expect(bwsProfile.overrides.assistantContext).toBe("BWS rezervasyon ekibi.");
	expect(bwsProfile.folders).toEqual([bws]);

	const settings = await page.evaluate(
		() =>
			new Promise<{ jiraProject: string; confluenceSpace: string }>((resolve) => {
				const bridge = (
					window as unknown as { kalem: { onSettings(h: (s: never) => void): () => void } }
				).kalem;
				const stop = bridge.onSettings((value) => {
					stop();
					resolve(value);
				});
				(window as unknown as { kalem: { updateSettings(p: object): void } }).kalem.updateSettings({
					zoom: 110,
				});
			}),
	);
	expect(settings.jiraProject).toBe("QR");
	expect(settings.confluenceSpace).toBe("QUICKRES");

	await clickMenu(app, "File", "Settings…");
	const panel = page.locator(".settings-dialog");
	await panel.locator('[data-category="assistantTools"]').click();
	const scope = panel.locator('.settings-row[data-key="assistantApprovals"] .settings-row-scope');
	await expect(scope).toHaveText("Shared");
	await scope.click();
	await expect(scope).toHaveText("Only in QuickRes");
	if (shots) await page.screenshot({ path: join(shots, "4-setting-scope.png") });
	await closeSettings(page);

	expect(errors).toEqual([]);
	await app.close();
});

test("someone from before work profiles is offered one, made from what is set up now", async () => {
	const root = await tempDir("profiles-legacy");
	const qr = join(root, "quickres");
	await mkdir(qr, { recursive: true });
	await writeFile(join(qr, "analiz.md"), "# Analiz\n");
	const userData = join(root, "user");
	await mkdir(userData, { recursive: true });
	await writeFile(
		join(userData, "settings.json"),
		JSON.stringify({
			settings: {
				language: "en",
				theme: "light",
				restoreSession: false,
				kalemCatalog: false,
				confluenceSpace: "QUICKRES",
			},
			welcomed: true,
			workspaces: [qr],
		}),
	);
	const { app, page, errors } = await launch({ userData });

	const chip = page.locator(".status-profile");
	await expect(chip).toHaveText("No workspace");
	const offer = page.locator(".notice", { hasText: "Working on more than one project?" });
	await expect(offer).toBeVisible();
	if (shots) await page.screenshot({ path: join(shots, "5-offer.png") });
	await offer.locator(".notice-action", { hasText: "Create a Workspace" }).click();

	const dialog = page.locator(".profiles-dialog");
	await expect(dialog).toBeVisible();
	await expect(dialog.locator("#profile-from-current")).toBeChecked();
	await expect(dialog.locator(".profile-folder-path")).toHaveText([qr]);
	await expect(dialog.locator("#profile-space")).toHaveValue("QUICKRES");
	await dialog.locator("#profile-name").fill("QuickRes");
	await dialog.locator("#profile-jira").fill("qr");
	if (shots) await page.screenshot({ path: join(shots, "6-first-workspace.png") });
	await dialog.locator(".dialog-button.primary").click();
	await expect(dialog).toBeHidden();
	await expect(chip).toHaveText("QuickRes");

	let stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
	expect(stored.profilesOffered).toBe(true);
	expect(stored.activeProfile).toBe("quickres");
	expect(stored.profiles[0].folders).toEqual([qr]);
	expect(stored.profiles[0].overrides).toMatchObject({
		confluenceSpace: "QUICKRES",
		jiraProject: "QR",
	});

	await clickMenu(app, "View", "Workspaces…");
	await expect(dialog).toBeVisible();
	await dialog.locator(".profiles-add").click();
	await expect(dialog.locator("#profile-from-current")).not.toBeChecked();
	await expect(dialog.locator("#profile-space")).toHaveValue("");
	await dialog.locator("#profile-name").fill("BookinWS");
	await dialog.locator("#profile-space").fill("BWS");
	await dialog.locator(".dialog-button.primary").click();
	await expect(chip).toHaveText("BookinWS");

	await showPane(page, "files");
	await expect(page.locator(".files-profile")).toHaveCount(0);
	await expect(page.locator(".files-item", { hasText: "analiz.md" })).toBeVisible();

	stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
	expect(stored.activeProfile).toBe("bookinws");
	expect(stored.workspaces).toEqual([]);
	expect(stored.profiles[1].overrides.confluenceSpace).toBe("BWS");
	expect(stored.profiles[0].overrides.confluenceSpace).toBe("QUICKRES");

	expect(errors).toEqual([]);
	await app.close();
});

test("the Files pane is the workspace's home, and Settings keeps tools, modes and MCP servers for each workspace", async () => {
	const root = await tempDir("profiles-home");
	const a = join(root, "billing");
	const b = join(root, "booking");
	await mkdir(a, { recursive: true });
	await mkdir(b, { recursive: true });
	await writeFile(join(a, "notes.md"), "# notes\n");
	const userData = join(root, "user");
	await mkdir(userData, { recursive: true });
	await writeFile(
		join(userData, "settings.json"),
		JSON.stringify({
			settings: {
				language: "en",
				theme: "light",
				restoreSession: false,
				kalemCatalog: false,
				sidePane: "files",
				assistantMcpServers: [
					{ name: "serena", command: "serena", args: [] },
					{ name: "docs", command: "docs", args: [] },
				],
			},
			welcomed: true,
			workspaces: [a],
			activeProfile: "billing",
			profiles: [
				{
					id: "billing",
					name: "Billing",
					color: "#2563eb",
					folders: [a],
					overrides: { jiraProject: "BIL", assistantMcpOff: ["docs"] },
				},
				{ id: "booking", name: "Booking", color: "#db2777", folders: [b], overrides: {} },
			],
		}),
	);
	const { app, page, errors } = await launch({ userData });
	await showPane(page, "files");

	const home = page.locator(".files-home");
	await expect(home.locator(".files-home-name")).toHaveText("Billing");
	await expect(home.locator(".files-home-summary")).toHaveText("Jira BIL · 1 MCP off");

	// Its settings open from the pane; they list what else it keeps and lead to Settings.
	await home.getByRole("button", { name: "Workspace Settings…" }).click();
	const dialog = page.locator(".profiles-dialog");
	await expect(dialog.locator("#profile-name")).toHaveValue("Billing");
	await expect(dialog.locator(".profile-own")).toContainText("It uses the shared ones.");
	await dialog.getByRole("button", { name: "Open Settings" }).click();
	await expect(dialog).toBeHidden();

	// Tools and modes say whether they are the workspace's own; the MCP page which servers it uses.
	const panel = page.locator(".settings-dialog");
	await panel.locator('[data-category="assistantTools"]').click();
	const tools = panel.locator(
		'.settings-block-scope[data-scope="assistantToolPolicies"] .settings-row-scope',
	);
	await expect(tools).toHaveText("Shared");
	await tools.click();
	await expect(tools).toHaveText("Only in Billing");
	await panel.locator('[data-category="modes"]').click();
	await expect(
		panel.locator(
			'.settings-block-scope[data-scope="assistantModes assistantCustomModes"] .settings-row-scope',
		),
	).toHaveText("Shared");
	await panel.locator('[data-category="mcp"]').click();
	const here = panel.locator('[data-block="mcp-here"]');
	await expect(here).toContainText("In Billing");
	await expect(here.locator('[data-mcp-here="serena"]')).toBeChecked();
	await expect(here.locator('[data-mcp-here="docs"]')).not.toBeChecked();
	await here.locator('[data-mcp-here="serena"]').uncheck();
	await expect(home.locator(".files-home-summary")).toHaveText(
		"Jira BIL · 2 MCP off · own settings: 1",
	);
	await closeSettings(page);

	// Another workspace is chosen from the pane: its MCP servers are all on, its tools shared.
	await home.locator(".files-home-switch").click();
	await page.locator(".files-menu-item", { hasText: "Booking" }).click();
	await expect(page.locator(".status-profile")).toHaveText("Booking");
	await expect(home.locator(".files-home-name")).toHaveText("Booking");
	await expect(home.locator(".files-home-summary")).toBeHidden();
	await clickMenu(app, "File", "Settings…");
	await panel.locator('[data-category="mcp"]').click();
	await expect(here.locator('[data-mcp-here="serena"]')).toBeChecked();
	await expect(here.locator('[data-mcp-here="docs"]')).toBeChecked();
	await panel.locator('[data-category="assistantTools"]').click();
	await expect(tools).toHaveText("Shared");
	await closeSettings(page);

	const stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
	const billing = stored.profiles.find((profile: { id: string }) => profile.id === "billing");
	expect(billing.overrides.assistantMcpOff).toEqual(["docs", "serena"]);
	expect(Object.keys(billing.overrides)).toContain("assistantToolPolicies");
	expect(stored.settings.assistantMcpOff ?? []).toEqual([]);
	expect(errors).toEqual([]);
	await app.close();
});
