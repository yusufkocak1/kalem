import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
	clickMenu,
	closeSettings,
	launch,
	openSettingsPage,
	recordMessageBoxes,
	stubOpenDialog,
	stubSaveDialog,
	tempDir,
} from "./launch.js";
import { shot } from "./shots.js";

test("shortcuts are changed in Settings, taken from another command, and put back", async () => {
	const { app, page, errors } = await launch();
	await clickMenu(app, "File", "Settings…");
	const settings = page.locator(".settings-dialog");
	await openSettingsPage(settings, "shortcuts");
	const row = (id: string) => settings.locator(`[data-shortcut="${id}"]`);
	const keys = (id: string) => row(id).locator(".shortcut-keys");
	await expect(keys("command:bold")).toHaveText("Ctrl+B");
	await expect(keys("command:undo")).toBeDisabled();

	// Keys that are free are taken at once.
	await keys("command:toc").click();
	await expect(keys("command:toc")).toHaveText("Press the keys…");
	await page.keyboard.press("k");
	await expect(row("command:toc").getByRole("alert")).toBeVisible();
	await page.keyboard.press("Control+Shift+U");
	await expect(keys("command:toc")).toHaveText("Ctrl+Shift+U");

	// Another command's are, after asking.
	await keys("command:divider").click();
	await page.keyboard.press("Control+B");
	await expect(row("command:divider").getByRole("alert")).toContainText("Bold");
	await shot(page, "kisayollar");
	await row("command:divider").getByRole("button", { name: "Use it here" }).click();
	await expect(keys("command:divider")).toHaveText("Ctrl+B");
	await expect(keys("command:bold")).toHaveText("None");
	await closeSettings(page);

	await page.locator("#editor [contenteditable]").first().click();
	await page.keyboard.type("Metin");
	// As the system sends it: the main process sees the keys before the page does.
	await app.evaluate(({ BrowserWindow }) => {
		const [window] = BrowserWindow.getAllWindows();
		window?.webContents.sendInputEvent({ type: "keyDown", keyCode: "B", modifiers: ["control"] });
		window?.webContents.sendInputEvent({ type: "keyUp", keyCode: "B", modifiers: ["control"] });
	});
	await expect(page.locator("#editor hr")).toHaveCount(1);
	await expect(page.locator("#editor strong")).toHaveCount(0);

	await clickMenu(app, "File", "Settings…");
	await openSettingsPage(settings, "shortcuts");
	await settings.getByRole("button", { name: "All to default" }).click();
	await expect(keys("command:bold")).toHaveText("Ctrl+B");
	await expect(keys("command:toc")).toHaveText("None");
	expect(errors).toEqual([]);
	await recordMessageBoxes(app, 1);
	await app.close();
});

test("the settings go to a file and come back from it, after showing what changes", async () => {
	const folder = await tempDir("ayarlar");
	const file = join(folder, "ayar.json");
	const { app, page, errors } = await launch();
	const zoom = () =>
		page.evaluate(() =>
			document.querySelector<HTMLElement>(".app")?.style.getPropertyValue("--zoom"),
		);
	await clickMenu(app, "View", "Zoom In");
	await expect.poll(zoom).toBe("1.1");
	await clickMenu(app, "File", "Settings…");
	await openSettingsPage(page.locator(".settings-dialog"), "general");
	const block = page.locator('.settings-dialog [data-block="transfer"]');
	await stubSaveDialog(app, file);
	await block.getByRole("button", { name: "Export settings…" }).click();
	await expect(block.getByRole("status")).toContainText("Saved");
	expect(JSON.parse(await readFile(file, "utf8")).settings.zoom).toBe(110);

	await clickMenu(app, "View", "Actual Size");
	await expect.poll(zoom).toBe("1");
	await stubOpenDialog(app, [file]);
	await recordMessageBoxes(app, 0);
	await block.getByRole("button", { name: "Import settings…" }).click();
	await expect(block.getByRole("status")).toContainText("taken from the file");
	await expect.poll(zoom).toBe("1.1");
	await shot(page, "ayar-tasima");
	expect(errors).toEqual([]);
	await app.close();
});
