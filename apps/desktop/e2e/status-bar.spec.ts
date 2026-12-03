import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { installFolder } from "./extension-install.js";
import { fakeClaude } from "./fake-claude.js";
import { launch, stubMessageBox, tempDir } from "./launch.js";

test("the status bar counts the selection, keeps a word goal, offers the usual zooms, and says what the assistant does", async () => {
	const folder = await tempDir("status");
	const path = join(folder, "hedef.md");
	await writeFile(path, "# Hedef\n\nBir iki üç dört beş altı yedi sekiz dokuz on.\n");
	const claude = await fakeClaude(folder, "Tamam.", [], { delay: 1500 });
	const { app, page, errors } = await launch({
		args: [path],
		settings: { assistant: true },
		env: { KALEM_CLAUDE: claude.path },
	});
	const bar = page.locator(".statusbar");
	// Saved or not, at the status bar's right now.
	await expect(bar.locator(".save-status")).toHaveText("Saved");
	// Not connected: no Confluence or Jira chip.
	await expect(bar.locator(".status-confluence")).toBeHidden();
	await expect(bar.locator(".status-jira")).toBeHidden();

	// The selection's words.
	await expect(bar.locator(".status-selection")).toBeHidden();
	await page.locator("#editor p").click();
	await page.locator("#editor p").evaluate((paragraph) => {
		const range = document.createRange();
		range.selectNodeContents(paragraph);
		document.getSelection()?.removeAllRanges();
		document.getSelection()?.addRange(range);
	});
	await expect(bar.locator(".status-selection")).toHaveText("10 words selected");
	await page.keyboard.press("Control+End");
	await expect(bar.locator(".status-selection")).toBeHidden();

	// A goal for this document: its words of it, and a ring.
	const goal = bar.locator(".status-goal");
	await expect(goal).toHaveText("Word goal");
	await goal.click();
	await page.locator(".status-goal-input").fill("20");
	await page.locator(".status-goal-save").click();
	await expect(goal).toHaveText("11 / 20");
	await expect(goal).toHaveAttribute("title", "11 of 20 words (55%)");
	await page.locator("#editor p").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" on bir on iki");
	await expect(goal).toHaveText("14 / 20");

	// The usual zooms, from the zoom's value.
	await bar.locator(".zoom-value").click();
	const menu = page.locator(".zoom-menu");
	await expect(menu.locator(".zoom-menu-item")).toHaveText([
		"80%",
		"90%",
		"100%",
		"110%",
		"120%",
		"150%",
		"200%",
	]);
	await menu.getByText("120%").click();
	await expect(bar.locator(".zoom-value")).toHaveText("120%");

	// The assistant at work: a chip while it answers.
	const chip = bar.locator(".status-assistant");
	await expect(chip).toBeHidden();
	await page.locator(".assistant-input").fill("Merhaba");
	await page.locator(".assistant-input").press("Enter");
	await expect(chip).toBeVisible();
	await expect(chip).toBeHidden({ timeout: 15000 });
	expect(errors).toEqual([]);
	await stubMessageBox(app, 1);
	await app.close();
});

test("many panes on the bottom edge show their icons only, and the status bar keeps its end in the window", async () => {
	const folder = await tempDir("many-panes");
	const titles = ["Deployments", "Pipelines", "Containers", "Messages", "Dashboards"];
	await writeFile(
		join(folder, "manifest.json"),
		JSON.stringify({
			id: "kalem.many-panes",
			name: "Many Panes",
			version: "1.0.0",
			description: "A test fixture: five panes on the bottom edge.",
			publisher: "Kalem",
			icon: "icon.svg",
			engines: { kalem: ">=3.37.0" },
			host: "host.js",
			ui: "ui.html",
			permissions: {},
			contributes: {
				panes: titles.map((title, index) => ({ id: `p${index}`, title, dock: "bottom" })),
			},
		}),
	);
	await writeFile(join(folder, "host.js"), "export async function activate() {}\n");
	await writeFile(join(folder, "ui.html"), "<!doctype html><title>pane</title><p>pane</p>\n");
	await writeFile(
		join(folder, "icon.svg"),
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#0f4e4a"/></svg>\n',
	);
	const { app, page, errors } = await launch();
	await installFolder(app, page, folder, "p0", "Deployments");
	await page.locator('.doc-tab[data-page="settings"] .doc-tab-close').click();
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1400, 900));
	const stripe = page.locator(".stripe-bottom");
	const button = stripe.locator('[data-pane="ext:kalem.many-panes/p0"]');
	// The extension's own icon, not the same one for every extension.
	await expect(button.locator("img.icon-image")).toHaveAttribute(
		"src",
		"kalem-ext://kalem.many-panes/icon.svg",
	);
	await expect
		.poll(() => button.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
		.toBeGreaterThan(0);
	await expect(stripe).not.toHaveAttribute("data-compact");

	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(700, 600));
	await expect(stripe).toHaveAttribute("data-compact", "");
	await expect(button.locator(".stripe-label")).toHaveCSS("position", "absolute");
	await expect(button).toHaveAttribute("title", "Deployments");
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth,
	);
	expect(overflow).toBeLessThanOrEqual(0);
	const zoom = await page.locator(".statusbar .zoom-value").boundingBox();
	expect((zoom?.x ?? 0) + (zoom?.width ?? 0)).toBeLessThanOrEqual(700);

	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1400, 900));
	await expect(stripe).not.toHaveAttribute("data-compact");
	expect(errors).toEqual([]);
	await app.close();
});
