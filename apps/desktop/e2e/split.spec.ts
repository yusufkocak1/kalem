import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	clickMenu,
	launch,
	recordMessageBoxes,
	showPane,
	stubOpenDialog,
	tempDir,
} from "./launch.js";
import { shot } from "./shots.js";

/** The names over the two sides, the active one marked. */
async function sides(page: Page): Promise<string[]> {
	return page
		.locator(".split-head:visible")
		.evaluateAll((heads) =>
			heads.map(
				(head) =>
					`${head.querySelector(".split-head-name")?.textContent}${head.hasAttribute("data-active") ? "*" : ""}`,
			),
		);
}

/** Drops the tab on the page, `at` of its width from the left. */
async function dropTab(page: Page, name: string, at: number): Promise<void> {
	await page.evaluate(
		([title, share]) => {
			const tab = [...document.querySelectorAll<HTMLElement>(".doc-tab")].find((each) =>
				each.textContent?.includes(title as string),
			);
			const host = document.querySelector(".desk-area");
			if (tab === undefined || host === null) throw new Error("No tab or page");
			const data = new DataTransfer();
			const box = host.getBoundingClientRect();
			const place = {
				bubbles: true,
				cancelable: true,
				dataTransfer: data,
				clientX: box.left + box.width * (share as number),
				clientY: box.top + 100,
			};
			tab.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: data }));
			const target = host.querySelector(".desk:not([hidden])") ?? host;
			target.dispatchEvent(new DragEvent("dragover", place));
			target.dispatchEvent(new DragEvent("drop", place));
		},
		[name, at] as const,
	);
}

test("two documents side by side: the one clicked is worked on, and they come back", async () => {
	const folder = await tempDir("yanyana");
	const spec = join(folder, "istek.md");
	const design = join(folder, "tasarim.md");
	const code = join(folder, "Order.java");
	const lines = Array.from({ length: 60 }, (_, i) => `Satır ${i + 1}.`).join("\n\n");
	await writeFile(spec, `# İstek\n\nMüşteri iade ister.\n\n${lines}\n`);
	await writeFile(design, `# Tasarım\n\nİade servisi.\n\n## Akış\n\n${lines}\n`);
	await writeFile(code, "class Order {}\n");
	const first = await launch({
		args: [design, spec],
		settings: { restoreSession: true, autoSave: false },
	});
	const { app, page } = first;
	await stubOpenDialog(app, [folder]);
	await clickMenu(app, "File", "Open Folder…");

	await clickMenu(app, "View", "Two Documents Side by Side");
	await expect.poll(() => sides(page)).toEqual(["istek*", "tasarim"]);
	const desks = page.locator(".desk:visible");
	await expect(desks).toHaveCount(2);
	const [left, right] = await Promise.all([
		page.locator('.desk[data-side="left"]').boundingBox(),
		page.locator('.desk[data-side="right"]').boundingBox(),
	]);
	expect(Math.abs((left?.width ?? 0) - (right?.width ?? 0))).toBeLessThan(3);
	expect(left?.y).toBe(right?.y);
	// The two are drawn alike, though one of them is not the active one.
	const look = (side: string) =>
		page
			.locator(`.desk[data-side="${side}"] h1`)
			.evaluate((h1) => `${getComputedStyle(h1).fontSize} ${getComputedStyle(h1).fontFamily}`);
	expect(await look("left")).toBe(await look("right"));
	// The map is beside the active side's scrollbar.
	const map = await page.locator(".doc-map").boundingBox();
	expect((map?.x ?? 0) + (map?.width ?? 0)).toBeLessThan((left?.x ?? 0) + (left?.width ?? 0));
	await shot(page, "yanyana");
	// On paper, the active one.
	await page.emulateMedia({ media: "print" });
	await expect(desks).toHaveCount(1);
	await expect(desks.locator("h1")).toHaveText("İstek");
	await page.emulateMedia({ media: null });
	await expect(desks).toHaveCount(2);

	// Typing on the right side goes to its document; the status bar and the headings are its.
	await page.locator('.desk[data-side="right"] p', { hasText: "İade servisi." }).click();
	await expect.poll(() => sides(page)).toEqual(["istek", "tasarim*"]);
	await page.keyboard.press("End");
	await page.keyboard.type(" Yeni.");
	await expect(page.locator(".save-status")).toHaveText("Unsaved");
	await expect(page.locator('.split-head[data-side="right"]')).toHaveAttribute("data-dirty", "");
	await clickMenu(app, "File", "Save");
	await expect.poll(() => readFile(design, "utf8")).toContain("İade servisi. Yeni.");
	expect(await readFile(spec, "utf8")).not.toContain("Yeni.");

	// F6 goes over and back, the caret where it was.
	await clickMenu(app, "View", "Go to the Other Side");
	await expect.poll(() => sides(page)).toEqual(["istek*", "tasarim"]);
	await page.keyboard.type("Solda ");
	await clickMenu(app, "View", "Go to the Other Side");
	await expect.poll(() => sides(page)).toEqual(["istek", "tasarim*"]);
	await page.keyboard.type(" Sağda.");
	await expect(page.locator('.desk[data-side="right"] p').first()).toHaveText(
		"İade servisi. Yeni. Sağda.",
	);
	await expect(page.locator('.desk[data-side="left"] [data-canvas]')).toContainText("Solda ");
	await clickMenu(app, "File", "Save");

	// Each side scrolls by itself.
	await page.locator('.desk[data-side="left"]').evaluate((desk) => {
		desk.scrollTop = 400;
	});
	expect(await page.locator('.desk[data-side="right"]').evaluate((desk) => desk.scrollTop)).toBe(0);

	// A code file opened beside from the Files pane takes the other side.
	await clickMenu(app, "View", "Go to the Other Side");
	await expect.poll(() => sides(page)).toEqual(["istek*", "tasarim"]);
	await showPane(page, "files");
	await page.locator(".files-item", { hasText: "Order.java" }).click({ button: "right" });
	await page.getByRole("menuitem", { name: "Open Beside" }).click();
	await expect.poll(() => sides(page)).toEqual(["istek", "Order.java*"]);
	await expect(page.locator(".doc-map")).toBeHidden();
	await shot(page, "yanyana-kod");

	// A tab from the strip replaces the active side; dropped on the left half, it goes there.
	await page.locator(".doc-tab", { hasText: "tasarim" }).click();
	await expect.poll(() => sides(page)).toEqual(["istek", "tasarim*"]);
	await dropTab(page, "Order", 0.2);
	await expect.poll(() => sides(page)).toEqual(["Order.java*", "tasarim"]);
	await dropTab(page, "Order", 0.8);
	await expect.poll(() => sides(page)).toEqual(["tasarim", "Order.java*"]);

	// The divider gives one side more room.
	const divider = page.getByRole("separator", { name: /share the width/ });
	await divider.focus();
	await page.keyboard.press("ArrowRight");
	await expect(divider).toHaveAttribute("aria-valuenow", "55");

	// Closed and opened again: the same two, as they were.
	await clickMenu(app, "View", "Go to the Other Side");
	await expect.poll(() => sides(page)).toEqual(["tasarim*", "Order.java"]);
	await recordMessageBoxes(app, 1);
	await app.close();
	const again = await launch({ userData: first.userData });
	await expect.poll(() => sides(again.page)).toEqual(["tasarim*", "Order.java"]);
	await expect(again.page.getByRole("separator", { name: /share the width/ })).toHaveAttribute(
		"aria-valuenow",
		"55",
	);

	// Closing one side leaves the other alone.
	await again.page.locator('.split-head[data-side="right"] .icon-button').click();
	await expect(again.page.locator(".desk:visible")).toHaveCount(1);
	await expect(again.page.locator('.doc-tab[aria-selected="true"]')).toContainText("tasarim");
	await expect(again.page.locator(".doc-tab")).toHaveCount(3);

	// A closed tab takes its side with it.
	await clickMenu(again.app, "View", "Two Documents Side by Side");
	await expect(again.page.locator(".desk:visible")).toHaveCount(2);
	await clickMenu(again.app, "File", "Close Tab");
	await expect(again.page.locator(".desk:visible")).toHaveCount(1);
	await expect(again.page.locator(".doc-tab")).toHaveCount(2);
});

test("a document alone gets a new one beside it", async () => {
	const file = join(await tempDir("tek"), "tek.md");
	await writeFile(file, "# Tek\n");
	const { app, page } = await launch({ args: [file] });
	await clickMenu(app, "View", "Two Documents Side by Side");
	await expect.poll(() => sides(page)).toEqual(["tek", "Untitled*"]);
	await page.keyboard.type("Not");
	await expect(page.locator('.desk[data-side="right"] [data-canvas]')).toContainText("Not");
	await shot(page, "yanyana-yeni");

	// A window with no room for two shows the active one.
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(500, 700));
	await expect(page.locator(".desk:visible")).toHaveCount(1);
	await shot(page, "yanyana-dar");
	await clickMenu(app, "View", "Two Documents Side by Side");
	await expect(page.locator(".split-head:visible")).toHaveCount(0);
	await recordMessageBoxes(app, 1);
});
