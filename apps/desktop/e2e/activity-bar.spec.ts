import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch, stubMessageBox, tempDir } from "./launch.js";

test("the panes' buttons on the edges are icons, named beside them when pointed at, with the notes' count", async () => {
	const folder = await tempDir("activity");
	const doc = join(folder, "notlar.md");
	await writeFile(doc, "# Notlar\n\nKullanıcı siparişi iptal edebilir.\n");
	const { app, page, errors } = await launch({ args: [doc] });

	const files = page.locator('.stripe-left .stripe-button[data-pane="files"]');
	await expect(files).toBeVisible();
	// An icon, not a word written down the edge.
	const box = await files.boundingBox();
	expect(box?.height).toBeLessThan(40);
	await expect(files).toHaveAccessibleName("Files");

	// Pointed at, its name shows beside it, at its right.
	await files.hover();
	const tip = page.locator(".app-tip");
	await expect(tip).toBeVisible();
	await expect(tip).toHaveText("Files");
	const tipBox = await tip.boundingBox();
	expect(tipBox?.x ?? 0).toBeGreaterThan((box?.x ?? 0) + (box?.width ?? 0));
	await page.mouse.move(700, 500);
	await expect(tip).toBeHidden();

	// A note in the document: its count on My Notes' button.
	const notes = page.locator('.stripe-button[data-pane="notes"]');
	await expect(notes.locator(".stripe-badge")).toHaveCount(0);
	await page.evaluate(() => {
		const words = document.querySelector("#editor p")?.firstChild as Text;
		const range = document.createRange();
		range.setStart(words, 0);
		range.setEnd(words, 9);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(range);
	});
	await page.locator('.ribbon-tab:has-text("Review")').click();
	await page.locator('[data-command="note-new"]').click();
	await page.keyboard.type("Kim?");
	await page.keyboard.press("ControlOrMeta+Enter");
	await expect(notes.locator(".stripe-badge")).toHaveText("1");
	await expect(notes).toHaveAccessibleName("My Notes (1)");

	// The assistant's button is an icon too, its name beside it.
	const assistant = page.locator(".assistant-rail-button");
	await assistant.hover();
	await expect(tip).toContainText("Assistant");
	expect(errors).toEqual([]);
	await stubMessageBox(app, 1);
	await app.close();
});

test("the assistant takes a side as the panes do: its button on that edge, one panel open there at a time", async () => {
	const folder = await tempDir("assistant-side");
	const doc = join(folder, "notlar.md");
	await writeFile(doc, "# Notlar\n\nKullanıcı siparişi iptal edebilir.\n");
	const { app, page, errors } = await launch({
		args: [doc],
		env: { KALEM_CLAUDE: join(folder, "nothing-here") },
	});
	const assistant = page.locator(".assistant");
	const notes = page.locator(".dock-right");
	const assistantButton = page.locator(".assistant-rail-button");
	const notesButton = page.locator('.stripe-button[data-pane="notes"]');

	// On the right, after the right dock's panes.
	await expect(page.locator(".stripe-right .assistant-rail-button")).toBeVisible();

	// My Notes and the assistant share the right side: one opens, the other closes.
	await notesButton.click();
	await expect(notes).toBeVisible();
	await assistantButton.click();
	await expect(assistant).toBeVisible();
	await expect(notes).toBeHidden();
	await expect(notesButton).toHaveAttribute("aria-pressed", "false");
	await notesButton.click();
	await expect(notes).toBeVisible();
	await expect(assistant).toBeHidden();
	await expect(assistantButton).toHaveAttribute("aria-expanded", "false");

	// Moved to the left from its button's menu: its button goes with it, the right edge keeps My Notes'.
	await assistantButton.click({ button: "right" });
	await page.locator(".dock-menu").getByRole("menuitem", { name: "Move to Left" }).click();
	await expect(page.locator(".stripe-left .assistant-rail-button")).toBeVisible();
	await expect(page.locator(".stripe-right .assistant-rail-button")).toHaveCount(0);
	// Opened there, it takes the left side's place: the headings pane closes.
	await page.locator(".stripe-left .assistant-rail-button").click();
	await expect(assistant).toBeVisible();
	await expect(assistant).toHaveAttribute("data-place", "left");
	await expect(page.locator(".dock-left")).toBeHidden();
	await expect(notes).toBeVisible();

	expect(errors).toEqual([]);
	await stubMessageBox(app, 1);
	await app.close();
});

test("a pane is dragged by its button or header to another side, and the assistant too", async () => {
	const folder = await tempDir("drag-panes");
	const doc = join(folder, "notlar.md");
	await writeFile(doc, "# Notlar\n\nMetin.\n");
	const { app, page, errors } = await launch({
		args: [doc],
		env: { KALEM_CLAUDE: join(folder, "nothing-here") },
	});
	const size =
		page.viewportSize() ??
		(await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
	const drag = async (from: string, x: number, y: number): Promise<void> => {
		const box = await page.locator(from).boundingBox();
		if (box === null) throw new Error(`${from} is not on the screen`);
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 20, { steps: 3 });
		await page.mouse.move(x, y, { steps: 8 });
		await expect(page.locator(".dock-drop")).toBeVisible();
		await page.mouse.up();
		await expect(page.locator(".dock-drop")).toBeHidden();
	};

	// The files' button dropped at the right edge: its button and pane go there, shown.
	await drag('.stripe-left .stripe-button[data-pane="files"]', size.width - 40, size.height / 2);
	await expect(page.locator('.stripe-right .stripe-button[data-pane="files"]')).toBeVisible();
	await expect(page.locator('.stripe-left .stripe-button[data-pane="files"]')).toHaveCount(0);
	await expect(page.locator(".dock-right")).toBeVisible();
	await expect(page.locator('.dock-right .dock-title h2[data-pane="files"]')).toBeVisible();

	// By its header, under the page.
	await drag(".dock-right .dock-title", size.width / 2, size.height - 40);
	await expect(page.locator('.stripe-bottom .stripe-button[data-pane="files"]')).toBeVisible();
	await expect(page.locator(".dock-bottom")).toBeVisible();

	// Dropped in the middle: it stays where it was.
	await drag('.stripe-bottom .stripe-button[data-pane="files"]', size.width / 2, size.height / 3);
	await expect(page.locator('.stripe-bottom .stripe-button[data-pane="files"]')).toBeVisible();

	// My Notes cannot go under the page: there is no place for it to drop there.
	const notes = await page.locator('.stripe-button[data-pane="notes"]').boundingBox();
	if (notes === null) throw new Error("My Notes' button is not on the screen");
	await page.mouse.move(notes.x + notes.width / 2, notes.y + notes.height / 2);
	await page.mouse.down();
	await page.mouse.move(size.width / 2, size.height - 40, { steps: 8 });
	await expect(page.locator(".dock-drop .drop-bottom")).toBeHidden();
	await page.keyboard.press("Escape");
	await page.mouse.up();
	await expect(page.locator(".dock-drop")).toBeHidden();
	await expect(page.locator('.stripe-right .stripe-button[data-pane="notes"]')).toBeVisible();

	// The assistant's button dropped on the left.
	await drag(".assistant-rail-button", 40, size.height / 2);
	await expect(page.locator(".stripe-left .assistant-rail-button")).toBeVisible();

	expect(errors).toEqual([]);
	await stubMessageBox(app, 1);
	await app.close();
});

test("a pane's button dragged among the buttons on its edge changes their order, and the order is kept", async () => {
	const folder = await tempDir("order-panes");
	const doc = join(folder, "notlar.md");
	await writeFile(doc, "# Notlar\n\nMetin.\n");
	const { app, page, errors } = await launch({ args: [doc] });
	const order = () =>
		page
			.locator(".stripe-left .stripe-button[data-pane]")
			.evaluateAll((buttons) => buttons.map((button) => (button as HTMLElement).dataset.pane));
	const before = await order();
	expect(before.slice(0, 2)).toEqual(["outline", "files"]);

	const files = await page.locator('.stripe-left .stripe-button[data-pane="files"]').boundingBox();
	const outline = await page
		.locator('.stripe-left .stripe-button[data-pane="outline"]')
		.boundingBox();
	if (files === null || outline === null) throw new Error("the buttons are not on the screen");
	await page.mouse.move(files.x + files.width / 2, files.y + files.height / 2);
	await page.mouse.down();
	await page.mouse.move(outline.x + outline.width / 2, outline.y + 4, { steps: 8 });
	await expect(page.locator(".dock-drop-marker")).toBeVisible();
	await page.mouse.up();
	await expect(page.locator(".dock-drop-marker")).toBeHidden();
	await expect.poll(order).toEqual(["files", "outline", ...before.slice(2)]);
	// Moved, not clicked: the headings pane stays open.
	await expect(page.locator('.dock-left .dock-title h2[data-pane="outline"]')).toBeVisible();

	// After the last one on the edge, by its header.
	const last = page.locator(".stripe-left .stripe-button[data-pane]").last();
	const lastBox = await last.boundingBox();
	const title = await page.locator(".dock-left .dock-title").boundingBox();
	if (lastBox === null || title === null) throw new Error("not on the screen");
	await page.mouse.move(title.x + 20, title.y + title.height / 2);
	await page.mouse.down();
	await page.mouse.move(lastBox.x + lastBox.width / 2, lastBox.y + lastBox.height + 6, {
		steps: 8,
	});
	await page.mouse.up();
	await expect.poll(async () => (await order()).at(-1)).toBe("outline");

	expect(errors).toEqual([]);
	await stubMessageBox(app, 1);
	await app.close();
});
