import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { launch, recordMessageBoxes } from "./launch.js";
import { shot } from "./shots.js";

const QUESTION = "Close Kalem?";
const ask = { KALEM_ASK_TO_CLOSE: "on" };

/** Closes the window as its close button does, once the test has its answer. */
const closeWindow = (app: ElectronApplication) =>
	app.evaluate(({ BrowserWindow }) => {
		setImmediate(() => BrowserWindow.getAllWindows()[0]?.close());
	});

test("closing the app asks first; Cancel keeps it open, and it can stop asking", async () => {
	const { app, page, userData, errors } = await launch({
		env: ask,
		settings: { restoreSession: true },
	});
	const cancelled = await recordMessageBoxes(app, 1);
	await closeWindow(app);
	await expect.poll(cancelled).toEqual([QUESTION]);
	// Asked again, not taken as answered, and quitting from the menu asks too.
	await closeWindow(app);
	await expect.poll(cancelled).toEqual([QUESTION, QUESTION]);
	await app.evaluate(({ app: electronApp }) => setImmediate(() => electronApp.quit()));
	await expect.poll(cancelled).toEqual([QUESTION, QUESTION, QUESTION]);
	await expect(page.locator("#editor")).toBeVisible();
	expect(errors).toEqual([]);

	// Agreed to, with "Don't ask again".
	await app.evaluate(({ dialog }) => {
		dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: true });
	});
	const closed = app.waitForEvent("close");
	await closeWindow(app);
	await closed;

	const stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
	expect(stored.settings.confirmClose).toBe(false);
	const again = await launch({ userData, env: ask });
	const gone = again.app.waitForEvent("close");
	await closeWindow(again.app);
	await gone;
});

test("an unsaved document asks for itself, and nothing asks twice", async () => {
	const { app, page } = await launch({ env: ask });
	await page.locator("#editor").click();
	await page.keyboard.type("Kaydedilmedi");
	await expect(page.locator(".save-status")).toHaveText("Unsaved");
	const asked = await recordMessageBoxes(app, 2);
	await closeWindow(app);
	await expect.poll(async () => (await asked()).length).toBe(1);
	expect(await asked()).not.toContain(QUESTION);
	await recordMessageBoxes(app, 1);
	await app.close();
});

test("the status bar shows how far an update has come", async () => {
	const { app, page, errors } = await launch();
	const chip = page.locator(".status-update");
	await expect(chip).toBeHidden();
	const tell = (state: unknown) =>
		app.evaluate(({ BrowserWindow }, value) => {
			BrowserWindow.getAllWindows()[0]?.webContents.send("kalem:update-state", value);
		}, state);

	await tell({ stage: "downloading", version: "9.9.9", percent: 40 });
	await expect(chip).toHaveText("9.9.9 downloading · 40%");
	await shot(page, "update-downloading");
	await tell({ stage: "ready", version: "9.9.9" });
	await expect(chip).toHaveText("9.9.9 is ready · Restart");
	await shot(page, "update-ready");
	await tell(null);
	await expect(chip).toBeHidden();
	expect(errors).toEqual([]);
	await app.close();
});
