import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import { markdownToDocx } from "../src/main/docx.js";
import { createSampleDocx, PNG_1X1 } from "../src/main/sample-docx.test-helper.js";
import type { KalemBridge } from "../src/shared/bridge.js";
import { DEFAULT_SETTINGS } from "../src/shared/bridge.js";
import { codeEditor, expectCode } from "./code.js";
import type { Launched } from "./launch.js";
import {
	clickMenu,
	closeSettings,
	lastSaveDialog,
	launch,
	openSettingsPage,
	showPane,
	stubMessageBox,
	stubOpenDialog,
	stubSaveDialog,
	tempDir,
} from "./launch.js";

const status = (page: Page) => page.locator(".save-status");
const save = (page: Page) => page.locator('[data-command="save"]').click();

/** Closes the app, answering "Don't Save" if it asks about unsaved changes. */
async function discardAndClose(app: ElectronApplication): Promise<void> {
	await stubMessageBox(app, 1);
	await app.close();
}

/** The single-instance lock of a killed process is released a moment after it exits. */
async function relaunch(userData: string): Promise<Launched> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await launch({ userData });
		} catch (error) {
			if (attempt >= 20) throw error;
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
	}
}

async function windowTitle(app: ElectronApplication): Promise<string> {
	return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle() ?? "");
}

test("writes a new document and saves it as Markdown", async () => {
	const target = join(await tempDir("save"), "rapor.md");
	const { app, page, errors } = await launch();

	await expect(status(page)).toHaveText("New document");
	await page.keyboard.type("# Çeyrek Raporu");
	await page.keyboard.press("Enter");
	await page.keyboard.type("Bir paragraf.");
	await expect(page.locator("#editor h1")).toHaveText("Çeyrek Raporu");
	await expect(status(page)).toHaveText("Unsaved");
	expect(await windowTitle(app)).toBe("● Untitled – Kalem");

	await stubSaveDialog(app, target);
	await save(page);
	await expect(status(page)).toHaveText("Saved");

	expect(await readFile(target, "utf8")).toBe("# Çeyrek Raporu\n\nBir paragraf.\n");
	expect(await windowTitle(app)).toBe("rapor – Kalem");
	expect(errors).toEqual([]);
	await app.close();
});

test("applies formatting from the ribbon", async () => {
	const target = join(await tempDir("format"), "a.md");
	const { app, page, errors } = await launch();

	await page.keyboard.type("kalın");
	await page.keyboard.press("Control+A");
	await page.locator('[data-command="bold"]').click();
	await expect(page.locator("#editor strong")).toHaveText("kalın");
	await expect(page.locator('[data-command="bold"]')).toHaveAttribute("aria-pressed", "true");

	await page.locator('[data-command="style-heading-2"]').click();
	await expect(page.locator("#editor h2")).toHaveText("kalın");
	await expect(page.locator('[data-command="style-heading-2"]')).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	await stubSaveDialog(app, target);
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(target, "utf8")).toBe("## **kalın**\n");
	expect(errors).toEqual([]);
	await app.close();
});

test("opens a file from the command line and keeps its BOM and CRLF", async () => {
	const path = join(await tempDir("open"), "notlar.md");
	const original = Buffer.concat([
		Buffer.from([0xef, 0xbb, 0xbf]),
		Buffer.from("# Notlar\r\n\r\nİlk satır.\r\n", "utf8"),
	]);
	await writeFile(path, original);

	const { app, page, errors } = await launch({ args: [path] });
	await expect(page.locator("#editor h1")).toHaveText("Notlar");
	await expect(page.locator(".status-format")).toHaveText("UTF-8 BOM · CRLF");
	await expect(status(page)).toHaveText("Saved");
	expect(await windowTitle(app)).toBe("notlar – Kalem");

	await page.locator("#editor p").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" Eklendi.");
	await expect(status(page)).toHaveText("Unsaved");
	await save(page);
	await expect(status(page)).toHaveText("Saved");

	const written = await readFile(path);
	expect(written.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
	expect(written.subarray(3).toString("utf8")).toBe("# Notlar\r\n\r\nİlk satır. Eklendi.\r\n");
	expect(errors).toEqual([]);
	await app.close();
});

test("imports a Word document and writes its images next to the Markdown file", async () => {
	const folder = await tempDir("word");
	const docx = join(folder, "Çeyrek Raporu.docx");
	const target = join(folder, "rapor.md");
	await writeFile(docx, await createSampleDocx());

	const { app, page, errors } = await launch();
	await page.evaluate(
		(path) => (window as unknown as { kalem: KalemBridge }).kalem.openPath(path),
		docx,
	);

	await expect(page.locator("#editor h1").first()).toHaveText("Çeyrek Raporu");
	await expect(page.locator(".notice")).toContainText("1 image(s) in an unsupported format");
	await expect(status(page)).toHaveText("Unsaved");
	expect(await windowTitle(app)).toBe("● Çeyrek Raporu – Kalem");

	await stubSaveDialog(app, target);
	await save(page);
	await expect(status(page)).toHaveText("Saved");

	const markdown = await readFile(target, "utf8");
	expect(markdown).toContain("# Çeyrek Raporu\n");
	expect(markdown).toContain("**üç**");
	expect(markdown).toContain("~~iptal~~");
	expect(markdown).toContain("[detaylı rapor](https://ornek.com/rapor)");
	expect(markdown).toContain("- Maliyet sabit kaldı\n  - Kira\n  - Personel\n");
	expect(markdown).toContain("1. Bütçe gözden geçirilecek\n2. Ekip bilgilendirilecek\n");
	expect(markdown).toContain("> Ölçmediğin şeyi yönetemezsin.");
	// The cell's two paragraphs stay two lines.
	expect(markdown).toContain("| Kalem | Tutar |\n| --- | --- |\n| Gelir | 120<br>(tahmini) |");
	expect(markdown).toContain("Son paragraf: a < b & c.");
	expect(markdown).not.toContain("data:image");

	const assets = await readdir(join(folder, "rapor.assets"));
	expect(assets).toEqual(["Kırmızı-nokta.png"]);
	expect(markdown).toContain("![Kırmızı nokta](rapor.assets/K%C4%B1rm%C4%B1z%C4%B1-nokta.png)");

	// The relinked image must still display: relative URL → <base> → kalem-doc://.
	const image = page.locator("#editor img");
	await expect(image).toHaveAttribute("src", "rapor.assets/K%C4%B1rm%C4%B1z%C4%B1-nokta.png");
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

	expect(errors).toEqual([]);
	await app.close();
});

test("keeps footnotes through a Word export and import", async () => {
	const folder = await tempDir("footnotes");
	const docx = join(folder, "Dipnotlar.docx");
	await writeFile(
		docx,
		await markdownToDocx(
			"Bir iddia[^1] ve bir kaynak[^2].\n\n[^1]: Kısa\n\n[^2]: Uzun bir **açıklama**.\n",
			{
				title: "Dipnotlar",
				page: DEFAULT_SETTINGS,
				loadImage: async () => null,
			},
		),
	);

	const { app, page, errors } = await launch();
	await page.evaluate(
		(path) => (window as unknown as { kalem: KalemBridge }).kalem.openPath(path),
		docx,
	);
	await expect(page.locator("#editor p").first()).toContainText("ve bir kaynak[^2].");

	const target = join(folder, "dipnotlar.md");
	await stubSaveDialog(app, target);
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(target, "utf8")).toBe(
		"Bir iddia[^1] ve bir kaynak[^2].\n\n[^1]: Kısa\n\n[^2]: Uzun bir **açıklama**.\n",
	);

	expect(errors).toEqual([]);
	await app.close();
});

test("inserts a table and changes its structure from the Table tab", async () => {
	const target = join(await tempDir("table"), "tablo.md");
	const { app, page, errors } = await launch();

	await expect(page.locator('[data-tab="table"]')).toBeHidden();
	await page.locator('[data-tab="insert"]').click();
	await page.locator('#panel-insert [data-command="table"]').click();
	await page.locator('.table-picker-cell[data-rows="2"][data-columns="3"]').click();

	await expect(page.locator("#editor table tr")).toHaveCount(2);
	await page.keyboard.type("Ad");
	await expect(page.locator('[data-tab="table"]')).toBeVisible();

	await page.locator('[data-tab="table"]').click();
	await page.locator('[data-command="table-row-below"]').click();
	await page.keyboard.type("Ayşe");
	await page.locator('[data-command="table-column-right"]').click();
	await page.locator('[data-command="table-align-right"]').click();
	await expect(page.locator("#editor table tr")).toHaveCount(3);
	await expect(page.locator("#editor table tr").first().locator("th")).toHaveCount(4);

	await stubSaveDialog(app, target);
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	// The empty paragraph kept below the table serializes as a blank line.
	expect(await readFile(target, "utf8")).toBe(
		"| Ad |  |  |  |\n| --- | ---: | --- | --- |\n| Ayşe |  |  |  |\n|  |  |  |  |\n\n",
	);

	await page.locator('[data-command="table-delete"]').click();
	await expect(page.locator("#editor table")).toHaveCount(0);
	await expect(page.locator('[data-tab="table"]')).toBeHidden();
	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("recovers unsaved text after a crash", async () => {
	const first = await launch();
	await first.page.keyboard.type("Kaydedilmemiş cümle.");
	const drafts = join(first.userData, "drafts");
	await expect.poll(async () => (await readdir(drafts).catch(() => [])).length).toBe(1);

	// Hard-kill the real main process: `app.process()` is only Playwright's launcher.
	// SIGTERM would quit gracefully and stop at the unsaved-changes question.
	const mainPid = await first.app.evaluate(() => process.pid);
	process.kill(mainPid, "SIGKILL");

	const second = await relaunch(first.userData);
	await expect(second.page.locator("#editor p")).toHaveText("Kaydedilmemiş cümle.");
	await expect(second.page.locator(".notice")).toContainText("recovered");
	await expect(status(second.page)).toHaveText("Unsaved");

	// Discarding the recovered document removes its draft for good.
	await discardAndClose(second.app);
	expect(await readdir(drafts)).toEqual([]);
});

test("asks before closing a modified document", async () => {
	const { app, page } = await launch();
	await page.keyboard.type("değişiklik");
	await expect(status(page)).toHaveText("Unsaved");

	const close = () =>
		app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
	const windowCount = () =>
		app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

	await stubMessageBox(app, 2);
	await close();
	await page.waitForTimeout(300);
	expect(await windowCount()).toBe(1);

	const exited = new Promise((resolve) => app.process().once("exit", resolve));
	await stubMessageBox(app, 1);
	await close();
	await exited;
});

test("saves before closing when asked to", async () => {
	const target = join(await tempDir("close"), "son.md");
	const { app, page } = await launch();
	await page.keyboard.type("son söz");

	const exited = new Promise((resolve) => app.process().once("exit", resolve));
	await stubSaveDialog(app, target);
	await stubMessageBox(app, 0);
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
	await exited;

	expect(await readFile(target, "utf8")).toBe("son söz\n");
});

test("reloads an unmodified document when the file changes on disk", async () => {
	const path = join(await tempDir("external"), "a.md");
	await writeFile(path, "eski\n");
	const { app, page, errors } = await launch({ args: [path] });
	await expect(page.locator("#editor p")).toHaveText("eski");

	await writeFile(path, "yeni\n");
	const future = new Date((await stat(path)).mtimeMs + 5000);
	await utimes(path, future, future);
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.emit("focus"));

	await expect(page.locator("#editor p")).toHaveText("yeni");
	await expect(status(page)).toHaveText("Saved");
	expect(errors).toEqual([]);
	await app.close();
});

test("toggles source mode and keeps the text", async () => {
	const { app, page, errors } = await launch();
	await page.keyboard.type("# Başlık");
	await page.locator('[data-tab="view"]').click();
	await page.locator('[data-command="source"]').click();

	const source = page.locator("textarea.kalem-source");
	await expect(source).toBeVisible();
	await expect(source).toHaveValue("# Başlık");
	await source.fill("# Başlık\n\nKaynaktan eklendi.\n");
	await page.locator('[data-command="source"]').click();

	await expect(source).toBeHidden();
	await expect(page.locator("#editor p")).toHaveText("Kaynaktan eklendi.");
	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("stores a pasted image next to a saved document", async () => {
	const folder = await tempDir("paste");
	const path = join(folder, "notlar.md");
	await writeFile(path, "Görsel:\n");
	const { app, page, errors } = await launch({ args: [path] });

	await page.locator("#editor p").click();
	await page.evaluate((base64) => {
		const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
		const data = new DataTransfer();
		data.items.add(new File([bytes], "Ekran Görüntüsü.png", { type: "image/png" }));
		document.activeElement?.dispatchEvent(
			new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
		);
	}, PNG_1X1.toString("base64"));

	const image = page.locator("#editor img");
	await expect(image).toHaveAttribute(
		"src",
		"notlar.assets/Ekran-G%C3%B6r%C3%BCnt%C3%BCs%C3%BC.png",
	);
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
	expect(await readdir(join(folder, "notlar.assets"))).toEqual(["Ekran-Görüntüsü.png"]);

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toContain(
		"![Ekran Görüntüsü](notlar.assets/Ekran-G%C3%B6r%C3%BCnt%C3%BCs%C3%BC.png)",
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("pastes into a code block as plain code", async () => {
	const path = join(await tempDir("paste-code"), "kod.md");
	await writeFile(path, "```json\n{}\n```\n");
	const { app, page, errors } = await launch({ args: [path] });

	await page.locator("#editor pre").click();
	await page.keyboard.press("End");
	await page.keyboard.press("ArrowLeft");
	await page.evaluate(() => {
		const data = new DataTransfer();
		data.setData("text/html", "<p><b>ad</b></p>");
		data.setData("text/plain", '\r\n  "ad": "# Ayşe",\r\n  "yaş": 30\r\n');
		document.activeElement?.dispatchEvent(
			new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
		);
	});

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toBe('```json\n{\n  "ad": "# Ayşe",\n  "yaş": 30\n}\n```\n');
	expect(errors).toEqual([]);
	await app.close();
});

test("types in a color picked at the caret, including a custom one", async () => {
	const path = join(await tempDir("caret-color"), "renk.md");
	await writeFile(path, "Not\n");
	const { app, page, errors } = await launch({ args: [path] });
	const menu = page.locator('[data-command="text-color"]');

	await page.locator("#editor p").first().click();
	await page.keyboard.press("End");
	await menu.click();
	await page.locator('[data-command="text-color-e03131"]').click();
	await page.keyboard.type(" acil");
	await expect(page.locator("#editor [data-kalem-color]")).toHaveText(" acil");

	// Any other color from the system picker.
	await menu.click();
	await page.locator('[data-command="text-color-custom"]').evaluate((input: HTMLInputElement) => {
		input.value = "#123456";
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});
	await page.keyboard.type(" son");

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toBe(
		'Not<span style="color:#e03131"> acil</span><span style="color:#123456"> son</span>\n',
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("colors selected text and keeps the color in the file", async () => {
	const path = join(await tempDir("text-color"), "renk.md");
	await writeFile(path, "önemli not\n\n[bağlantı](https://example.com)\n");
	const { app, page, errors } = await launch({ args: [path] });
	const menu = page.locator('[data-command="text-color"]');
	const red = page.locator('[data-command="text-color-e03131"]');

	await page.locator("#editor p").first().click();
	await page.keyboard.press("End");
	for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
	await menu.click();
	await expect(red).toBeVisible();
	await red.click();
	await expect(red).toBeHidden();
	const colored = page.locator("#editor [data-kalem-color]");
	await expect(colored).toHaveText("not");
	await expect(colored).toHaveCSS("color", "rgb(224, 49, 49)");
	await menu.click();
	await expect(red).toHaveAttribute("aria-pressed", "true");
	await page.keyboard.press("Escape");

	// A colored link takes the color too.
	await page.locator("#editor p").nth(1).click();
	await page.keyboard.press("End");
	await page.keyboard.press("Shift+Home");
	await menu.click();
	await red.click();
	await expect(page.locator("#editor [data-kalem-color] a")).toHaveCSS("color", "rgb(224, 49, 49)");

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toBe(
		[
			'önemli <span style="color:#e03131">not</span>',
			"",
			'<span style="color:#e03131">[bağlantı](https://example.com)</span>',
			"",
		].join("\n"),
	);
	await app.close();

	const reopened = await launch({ args: [path] });
	await expect(reopened.page.locator("#editor [data-kalem-color]").first()).toHaveText("not");
	await reopened.page.locator("#editor p").first().click();
	await reopened.page.keyboard.press("End");
	for (let i = 0; i < 3; i++) await reopened.page.keyboard.press("Shift+ArrowLeft");
	await reopened.page.locator('[data-command="text-color"]').click();
	await reopened.page.locator('[data-command="text-color-none"]').click();
	await expect(
		reopened.page.locator("#editor p").first().locator("[data-kalem-color]"),
	).toHaveCount(0);
	await save(reopened.page);
	await expect(status(reopened.page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toContain("önemli not\n");
	expect([...errors, ...reopened.errors]).toEqual([]);
	await reopened.app.close();
});

test("merges selected blocks into one and turns them into a code block", async () => {
	const path = join(await tempDir("merge"), "birlestir.md");
	await writeFile(path, "satır bir\n\nsatır iki\n\nsatır üç\n\nson\n\nek\n");
	const { app, page, errors } = await launch({ args: [path] });
	const blocks = page.locator("#editor > [data-kalem-id]");
	const merge = page.locator('[data-command="merge-blocks"]');

	// Nothing above the first block to merge into.
	await blocks.first().click();
	await expect(merge).toBeDisabled();

	const first = await blocks.nth(0).boundingBox();
	const third = await blocks.nth(2).boundingBox();
	if (first === null || third === null) throw new Error("blocks are not laid out");
	await page.mouse.move(first.x + 6, first.y + first.height / 2);
	await page.mouse.down();
	await page.mouse.move(third.x + third.width - 6, third.y + third.height / 2, { steps: 12 });
	await page.mouse.up();
	await expect(page.locator("#editor .kalem-selected")).toHaveCount(3);

	await expect(merge).toBeEnabled();
	await merge.click();
	await expect(blocks).toHaveCount(3);
	await expect(blocks.first().locator("br")).toHaveCount(2);

	await page.locator('[data-command="style-code"]').click();
	await expect(page.locator("#editor > pre")).toHaveText("satır bir\nsatır iki\nsatır üç\n");

	// With only a caret, the block joins the one above it.
	await blocks.nth(2).click();
	await clickMenu(app, "Format", "Merge Blocks");
	await expect(blocks).toHaveCount(2);

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toBe(
		"```\nsatır bir\nsatır iki\nsatır üç\n```\n\nson\\\nek\n",
	);
	expect(errors).toEqual([]);
	await app.close();
});

for (const language of ["en", "tr"]) {
	test(`keeps every ribbon tab on one row (${language})`, async () => {
		const { app, page } = await launch({ settings: { language } });
		for (const tab of ["home", "insert", "view"]) {
			await page.locator(`[data-tab="${tab}"]`).click();
			const tops = await page
				.locator(".ribbon-group:visible")
				.evaluateAll((groups) =>
					groups.map((group) => Math.round(group.getBoundingClientRect().top)),
				);
			expect(new Set(tops).size, tab).toBe(1);
		}
		await app.close();
	});
}

test("folds a narrow window's ribbon groups into buttons, and has a simplified ribbon", async () => {
	const folder = await tempDir("ribbon-fold");
	const path = join(folder, "belge.md");
	await writeFile(path, "Bir paragraf.\n");
	const { app, page, userData, errors } = await launch({ args: [path] });
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(760, 700));
	const panel = page.locator("#panel-home");
	await expect(panel.locator(".ribbon-group[data-folded]").first()).toBeVisible();
	const tops = await panel
		.locator(".ribbon-group")
		.evaluateAll((groups) => groups.map((group) => Math.round(group.getBoundingClientRect().top)));
	expect(new Set(tops).size).toBe(1);

	// A folded group opens under its button; a command run from it closes it.
	const paragraph = panel.locator('.ribbon-group[aria-label="Paragraph"]');
	await expect(paragraph).toHaveAttribute("data-folded", "");
	await page.locator("#editor p").first().click();
	await paragraph.locator(".ribbon-group-fold").click();
	const popup = page.locator(".ribbon-fold-popup");
	await expect(popup).toBeVisible();
	await popup.locator('[data-command="bullet-list"]').click();
	await expect(page.locator("#editor ul li")).toHaveText("Bir paragraf.");
	await expect(popup).toBeHidden();
	// Escape closes it too, and its buttons go back into the group.
	await paragraph.locator(".ribbon-group-fold").click();
	await expect(popup).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(popup).toBeHidden();
	await expect(paragraph.locator('[data-command="bullet-list"]')).toHaveCount(1);

	// Wide again, nothing is folded.
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 900));
	await expect(panel.locator(".ribbon-group[data-folded]")).toHaveCount(0);

	// The simplified ribbon: no group names, shorter; kept in the settings.
	const height = await page
		.locator(".ribbon")
		.evaluate((ribbon) => (ribbon as HTMLElement).offsetHeight);
	await page.locator(".ribbon-simplify").click();
	await expect(page.locator(".ribbon")).toHaveAttribute("data-simple", "");
	await expect(panel.locator(".ribbon-group-label").first()).toBeHidden();
	expect(
		await page.locator(".ribbon").evaluate((ribbon) => (ribbon as HTMLElement).offsetHeight),
	).toBeLessThan(height);
	await expect
		.poll(async () => JSON.parse(await readFile(join(userData, "settings.json"), "utf8")).settings)
		.toMatchObject({ ribbonSimple: true });
	await clickMenu(app, "View", "Simplified Ribbon");
	await expect(page.locator(".ribbon")).not.toHaveAttribute("data-simple", "");
	expect(errors).toEqual([]);
	await stubMessageBox(app, 1);
	await app.close();
});

test("removes the loading screen once the editor is ready", async () => {
	const { app, page, errors } = await launch();
	await expect(page.locator("#editor")).toBeVisible();
	await expect(page.locator("#boot")).toHaveCount(0);
	expect(errors).toEqual([]);
	await app.close();
});

async function zipEntries(path: string): Promise<Record<string, Buffer>> {
	const zip = await JSZip.loadAsync(await readFile(path));
	const out: Record<string, Buffer> = {};
	for (const entry of Object.values(zip.files)) {
		if (!entry.dir) out[entry.name] = await entry.async("nodebuffer");
	}
	return out;
}

const imageWidth = (page: Page) =>
	page
		.locator("#editor img")
		.first()
		.evaluate((img: HTMLImageElement) => img.naturalWidth);

test("proposes Markdown when saving and a package only when asked", async () => {
	const folder = await tempDir("save-kind");
	const { app, page } = await launch();
	await page.locator("#editor p").first().click();
	await page.keyboard.type("Not");

	await stubSaveDialog(app, join(folder, "not.md"));
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	const asked = await lastSaveDialog(app);
	expect(asked.defaultPath?.endsWith(".md")).toBe(true);
	expect(asked.filters?.[0]?.extensions).toEqual(["md", "markdown"]);
	expect(asked.filters?.map((filter) => filter.extensions[0])).toContain("kmd");

	await stubSaveDialog(app, join(folder, "not.kmd"));
	await clickMenu(app, "File", "Save as Package…");
	await expect(page.locator(".doc-tab").first()).toContainText("not");
	await expect.poll(async () => (await lastSaveDialog(app)).defaultPath).toMatch(/not\.kmd$/);
	expect((await lastSaveDialog(app)).filters?.[0]?.extensions).toEqual(["kmd", "textpack"]);
	await expect
		.poll(async () =>
			Object.keys(await zipEntries(join(folder, "not.kmd")).catch(() => ({}))).sort(),
		)
		.toEqual(["info.json", "text.md"]);
	await app.close();
});

test("packs a document with its images and files and opens the package again", async () => {
	const folder = await tempDir("package");
	await mkdir(join(folder, "notlar.assets"));
	await writeFile(join(folder, "notlar.assets", "logo.png"), PNG_1X1);
	await writeFile(join(folder, "notlar.assets", "rapor.pdf"), "%PDF-1.4");
	const source =
		"# Notlar\n\n![logo](notlar.assets/logo.png)\n\n[rapor](notlar.assets/rapor.pdf)\n";
	await writeFile(join(folder, "notlar.md"), source);
	await mkdir(join(folder, "paylas"));
	const packagePath = join(folder, "paylas", "Notlar.kmd");

	const first = await launch({ args: [join(folder, "notlar.md")] });
	await stubSaveDialog(first.app, packagePath);
	await clickMenu(first.app, "File", "Save as Package…");
	await expect(status(first.page)).toHaveText("Saved");
	await expect.poll(() => windowTitle(first.app)).toBe("Notlar – Kalem");
	// The image now comes from inside the package.
	await expect.poll(() => imageWidth(first.page)).toBe(1);

	let files = await zipEntries(packagePath);
	expect(Object.keys(files).sort()).toEqual([
		"assets/logo.png",
		"assets/rapor.pdf",
		"info.json",
		"text.md",
	]);
	expect(files["text.md"]?.toString("utf8")).toBe(
		"# Notlar\n\n![logo](assets/logo.png)\n\n[rapor](assets/rapor.pdf)\n",
	);
	expect(files["assets/logo.png"]).toEqual(Buffer.from(PNG_1X1));
	// The Markdown file it came from is left as it was.
	expect(await readFile(join(folder, "notlar.md"), "utf8")).toBe(source);

	// An image pasted into the package goes into it on the next save.
	await first.page.locator("#editor h1").click();
	await first.page.keyboard.press("End");
	await first.page.keyboard.press("Enter");
	await first.page.evaluate((base64) => {
		const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
		const data = new DataTransfer();
		data.items.add(new File([bytes], "ekran.png", { type: "image/png" }));
		document.activeElement?.dispatchEvent(
			new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
		);
	}, PNG_1X1.toString("base64"));
	await expect(first.page.locator("#editor img")).toHaveCount(2);
	await save(first.page);
	await expect(status(first.page)).toHaveText("Saved");
	files = await zipEntries(packagePath);
	expect(Object.keys(files)).toContain("assets/ekran.png");
	expect(files["text.md"]?.toString("utf8")).toContain("![ekran](assets/ekran.png)");
	expect(first.errors).toEqual([]);
	await first.app.close();

	// Elsewhere, with the original files gone, the package carries everything.
	const moved = await tempDir("package-moved");
	await writeFile(join(moved, "Notlar.kmd"), await readFile(packagePath));
	const second = await launch({ args: [join(moved, "Notlar.kmd")] });
	await expect(second.page.locator("#editor h1")).toHaveText("Notlar");
	await expect.poll(() => imageWidth(second.page)).toBe(1);
	await expect(second.page.locator("#editor img")).toHaveCount(2);
	expect(second.errors).toEqual([]);
	await second.app.close();
});

test("brings images along when a document is saved into another folder", async () => {
	const folder = await tempDir("save-elsewhere");
	await mkdir(join(folder, "a", "rapor.assets"), { recursive: true });
	await writeFile(join(folder, "a", "rapor.assets", "grafik.png"), PNG_1X1);
	await writeFile(join(folder, "a", "rapor.md"), "![grafik](rapor.assets/grafik.png)\n");
	await mkdir(join(folder, "b"));

	const { app, page, errors } = await launch({ args: [join(folder, "a", "rapor.md")] });
	await stubSaveDialog(app, join(folder, "b", "kopya.md"));
	await clickMenu(app, "File", "Save As…");
	// The document was saved already: wait for the new file, not for the status.
	await expect
		.poll(() => readFile(join(folder, "b", "kopya.md"), "utf8").catch(() => ""))
		.toBe("![grafik](kopya.assets/grafik.png)\n");
	await expect(status(page)).toHaveText("Saved");
	expect(await readdir(join(folder, "b", "kopya.assets"))).toEqual(["grafik.png"]);
	await expect.poll(() => imageWidth(page)).toBe(1);
	expect(errors).toEqual([]);
	await app.close();
});

test("recovers unsaved changes to a package with its images", async () => {
	const folder = await tempDir("package-crash");
	const zip = new JSZip();
	zip.file("text.md", "# Albüm\n\n![foto](assets/foto.png)\n");
	zip.file("assets/foto.png", PNG_1X1);
	const path = join(folder, "Albüm.kmd");
	await writeFile(path, await zip.generateAsync({ type: "nodebuffer" }));

	const first = await launch({ args: [path] });
	await first.page.locator("#editor h1").click();
	await first.page.keyboard.press("End");
	await first.page.keyboard.type(" 2026");
	const drafts = join(first.userData, "drafts");
	await expect.poll(async () => (await readdir(drafts).catch(() => [])).length).toBe(1);
	process.kill(await first.app.evaluate(() => process.pid), "SIGKILL");

	const second = await relaunch(first.userData);
	await expect(second.page.locator("#editor h1")).toHaveText("Albüm 2026");
	await expect.poll(() => imageWidth(second.page)).toBe(1);
	await save(second.page);
	await expect(status(second.page)).toHaveText("Saved");
	expect((await zipEntries(path))["text.md"]?.toString("utf8")).toBe(
		"# Albüm 2026\n\n![foto](assets/foto.png)\n",
	);
	expect(second.errors).toEqual([]);
	await second.app.close();
});

test("opens a TextBundle package made by another app", async () => {
	const folder = await tempDir("textpack");
	const zip = new JSZip();
	zip.file("Gezi.textbundle/text.markdown", "# Gezi\n\n![foto](assets/foto.png)\n");
	zip.file("Gezi.textbundle/assets/foto.png", PNG_1X1);
	zip.file("Gezi.textbundle/info.json", '{"version":2}');
	const path = join(folder, "Gezi.textpack");
	await writeFile(path, await zip.generateAsync({ type: "nodebuffer" }));

	const { app, page, errors } = await launch({ args: [path] });
	await expect(page.locator("#editor h1")).toHaveText("Gezi");
	await expect.poll(() => imageWidth(page)).toBe(1);
	expect(errors).toEqual([]);
	await app.close();
});

test("switches the theme and remembers it", async () => {
	const { app, page, userData } = await launch();
	const isDark = () => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
	expect(await isDark()).toBe(false);

	await page.locator('[data-tab="view"]').click();
	await page.locator('[data-command="theme-dark"]').click();
	await expect.poll(isDark).toBe(true);
	await expect(page.locator('[data-command="theme-dark"]')).toHaveAttribute("aria-pressed", "true");

	await app.close();
	const stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
	expect(stored.settings.theme).toBe("dark");
});

test("keeps every setting in File → Settings, by category and by search", async () => {
	const { app, page, userData, errors } = await launch();
	const menu = await app.evaluate(({ Menu }) => {
		const labels = (name: string) =>
			Menu.getApplicationMenu()
				?.items.find((item) => item.label === name)
				?.submenu?.items.map((item) => item.label) ?? [];
		return { file: labels("File"), view: labels("View") };
	});
	expect(menu.file).toContain("Settings…");
	expect(menu.view).not.toContain("Settings…");
	// The menus keep their quick ways to the same settings.
	expect(menu.view).toEqual(expect.arrayContaining(["Theme", "Full Width", "Spell Check"]));

	await clickMenu(app, "File", "Settings…");
	const dialog = page.locator(".settings-dialog");
	await expect(dialog).toBeVisible();
	await expect(dialog.locator(".settings-search")).toBeFocused();
	// One page at a time: General first.
	await expect(dialog.locator('[data-section="general"]')).toBeVisible();
	await expect(dialog.locator('[data-section="interface"]')).toBeHidden();
	await expect(dialog.locator('[data-section="page"]')).toBeHidden();

	await openSettingsPage(dialog, "page");
	await expect(dialog.locator('[data-section="page"]')).toBeVisible();
	await dialog.locator('select[data-setting="pageSize"]').selectOption({ label: "A5" });

	// The search looks through every category, in either language's words.
	await dialog.locator(".settings-search").fill("dark");
	await expect(dialog.locator('select[data-setting="theme"]')).toBeVisible();
	await expect(dialog.locator('[data-section="page"]')).toBeHidden();
	await expect(dialog.locator('input[data-setting="autoSave"]')).toBeHidden();
	await dialog.locator('select[data-setting="theme"]').selectOption({ label: "Dark" });
	await expect
		.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches))
		.toBe(true);

	await dialog.locator(".settings-search").fill("nothing like this");
	await expect(dialog.locator(".settings-empty")).toContainText("nothing like this");

	// A setting changed from the menu shows in the window at once.
	await dialog.locator(".settings-search").fill("");
	await openSettingsPage(dialog, "writing");
	const spellCheck = dialog.locator('input[data-setting="spellCheck"]');
	await expect(spellCheck).toBeChecked();
	await app.evaluate(({ Menu }) => {
		const view = Menu.getApplicationMenu()?.items.find((item) => item.label === "View");
		view?.submenu?.items.find((item) => item.label === "Spell Check")?.click();
	});
	await expect(spellCheck).not.toBeChecked();

	// Reset puts the category back.
	await openSettingsPage(dialog, "page");
	await dialog.locator('[data-section="page"] .settings-reset').click();
	await expect(dialog.locator('select[data-setting="pageSize"]')).toHaveValue("0");

	await closeSettings(page);
	await app.close();
	const stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
	expect(stored.settings).toMatchObject({ theme: "dark", spellCheck: false, pageSize: "A4" });
	expect(errors).toEqual([]);
});

test("Settings keeps what is seldom changed closed, and offers Save only once there is something to save", async () => {
	const { app, page, errors } = await launch();
	await clickMenu(app, "File", "Settings…");
	const dialog = page.locator(".settings-dialog");
	const panels = dialog.locator('[data-section="panels"]');
	await openSettingsPage(dialog, "panels");
	await expect(panels.locator('select[data-pane="jira"]')).toBeVisible();
	const width = panels.locator('input[data-setting="rightWidth"]');
	await expect(width).toBeHidden();
	await panels.getByRole("button", { name: "Advanced" }).click();
	await expect(width).toBeVisible();
	await panels.getByRole("button", { name: "Advanced" }).click();
	await expect(width).toBeHidden();
	// A search finds it where it is, closed or not.
	await dialog.locator(".settings-search").fill("right dock width");
	await expect(width).toBeVisible();

	await openSettingsPage(dialog, "assistant");
	const form = dialog.locator(".assistant-settings");
	const save = form.getByRole("button", { name: "Save", exact: true });
	await expect(form.getByLabel("Model", { exact: true })).toBeVisible();
	await expect(save).toBeHidden();
	await form.getByLabel("Model", { exact: true }).fill("opus");
	await expect(save).toBeVisible();
	await form.getByRole("button", { name: "Cancel" }).click();
	await expect(save).toBeHidden();
	await expect(form.getByLabel("Model", { exact: true })).toHaveValue("");
	expect(errors).toEqual([]);
	await app.close();
});

test("Settings opens at once with the search ready, and starts the assistant's program only on its own page", async () => {
	const { app, page } = await launch();
	await app.evaluate(({ ipcMain }) => {
		const asked = globalThis as unknown as { usageAsked: number };
		asked.usageAsked = 0;
		ipcMain.removeHandler("kalem:confluence-account");
		ipcMain.handle("kalem:confluence-account", () => new Promise(() => {}));
		ipcMain.removeHandler("kalem:assistant-usage");
		ipcMain.handle("kalem:assistant-usage", () => {
			asked.usageAsked++;
			return null;
		});
	});
	const usageAsked = () =>
		app.evaluate(() => (globalThis as unknown as { usageAsked: number }).usageAsked);

	await clickMenu(app, "File", "Settings…");
	const settings = page.locator(".settings-dialog");
	await expect(settings.locator(".settings-search")).toBeFocused();
	await expect(settings.locator('[data-section="general"]')).toBeVisible();

	// A page's lists are drawn when it is opened.
	await settings.locator('[data-category="shortcuts"]').click();
	await expect(settings.locator("[data-shortcut]").first()).toBeVisible();
	await settings.locator('[data-category="teams"]').click();
	await expect(settings.locator('[data-section="teams"] .team-list').first()).toBeVisible();
	expect(await usageAsked()).toBe(0);

	await settings.locator('[data-category="assistant"]').click();
	await expect(settings.locator(".usage-card")).toBeVisible();
	await expect.poll(usageAsked).toBe(1);
	await app.close();
});

test("exports the document as HTML and PDF", async () => {
	const folder = await tempDir("export");
	const html = join(folder, "rapor.html");
	const pdf = join(folder, "rapor.pdf");
	const { app, page, errors } = await launch();
	await page.keyboard.type("# Dışa Aktarım");
	await page.keyboard.press("Enter");
	await page.keyboard.type("Türkçe karakterler: ğüşiöç.");

	await stubSaveDialog(app, html);
	await clickMenu(app, "File", "Export", "HTML…");
	await expect
		.poll(() => readFile(html, "utf8").catch(() => ""))
		.toContain("<h1>Dışa Aktarım</h1>");
	const exported = await readFile(html, "utf8");
	expect(exported).toContain("<p>Türkçe karakterler: ğüşiöç.</p>");
	expect(exported).toContain(".kalem-doc");

	await stubSaveDialog(app, pdf);
	await clickMenu(app, "File", "Export", "PDF…");
	await expect
		.poll(async () => (await stat(pdf).catch(() => null))?.size ?? 0)
		.toBeGreaterThan(1000);
	expect((await readFile(pdf)).subarray(0, 5).toString("latin1")).toBe("%PDF-");

	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("imports a Confluence page and exports it in both Confluence formats", async () => {
	const folder = await tempDir("confluence");
	const page = join(folder, "Sprint Planı.xml");
	const storage = join(folder, "plan.xml");
	const wiki = join(folder, "plan.txt");
	await writeFile(
		page,
		'<h1>Sprint Planı</h1><p>Hedef: <strong>sürüm</strong></p><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[run();]]></ac:plain-text-body></ac:structured-macro><ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>Tasarım</ac:task-body></ac:task></ac:task-list>',
	);

	const { app, page: window, errors } = await launch();
	await stubOpenDialog(app, [page]);
	await clickMenu(app, "File", "Import", "From Confluence…");
	await expect(window.locator("#editor h1").first()).toHaveText("Sprint Planı");
	await expect(window.locator(".notice")).toContainText("imported from Confluence");
	expect(await windowTitle(app)).toBe("● Sprint Planı – Kalem");

	await stubSaveDialog(app, storage);
	await clickMenu(app, "File", "Export", "Confluence (storage format)…");
	await expect
		.poll(() => readFile(storage, "utf8").catch(() => ""))
		.toContain("<h1>Sprint Planı</h1>");
	const xml = await readFile(storage, "utf8");
	expect(xml).toContain('<ac:parameter ac:name="language">js</ac:parameter>');
	expect(xml).toContain("<ac:task-status>complete</ac:task-status>");

	await stubSaveDialog(app, wiki);
	await clickMenu(app, "File", "Export", "Confluence (wiki markup)…");
	await expect.poll(() => readFile(wiki, "utf8").catch(() => "")).toContain("h1. Sprint Planı");
	expect(await readFile(wiki, "utf8")).toContain(
		"Hedef: *sürüm*\n\n{code:language=js}\nrun();\n{code}",
	);

	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("exports the document to Word with its images", async () => {
	const folder = await tempDir("docx");
	const path = join(folder, "rapor.md");
	const docx = join(folder, "rapor.docx");
	await mkdir(join(folder, "rapor.assets"));
	await writeFile(join(folder, "rapor.assets", "logo.png"), PNG_1X1);
	await writeFile(
		path,
		"# Rapor\n\nGiriş **kalın**.\n\n![Logo](rapor.assets/logo.png)\n\n- bir\n- iki\n",
	);
	const { app, errors } = await launch({ args: [path] });

	await stubSaveDialog(app, docx);
	await clickMenu(app, "File", "Export", "Word (.docx)…");
	await expect
		.poll(async () => (await stat(docx).catch(() => null))?.size ?? 0)
		.toBeGreaterThan(1000);
	const zip = await JSZip.loadAsync(await readFile(docx));
	const document = (await zip.file("word/document.xml")?.async("string")) ?? "";
	expect(document).toContain("Rapor");
	expect(document).toContain("kalın");
	expect(document).toContain("<w:numPr>");
	expect(Object.keys(zip.files).some((name) => name.startsWith("word/media/"))).toBe(true);
	expect((await lastSaveDialog(app)).defaultPath).toMatch(/rapor\.docx$/);

	expect(errors).toEqual([]);
	await app.close();
});

test("lays the PDF out with the page setup", async () => {
	const folder = await tempDir("page-setup");
	const pdf = join(folder, "yatay.pdf");
	const { app, page, errors } = await launch();
	await page.keyboard.type("Sayfa yapısı.");

	await clickMenu(app, "File", "Page Setup", "Size", "A5");
	await clickMenu(app, "File", "Page Setup", "Orientation", "Landscape");
	await clickMenu(app, "File", "Page Setup", "Page Numbers in PDF");
	await expect
		.poll(() =>
			page.evaluate(() =>
				Array.from(document.querySelectorAll("style")).some((style) =>
					style.textContent?.includes("A5 landscape"),
				),
			),
		)
		.toBe(true);
	await stubSaveDialog(app, pdf);
	await clickMenu(app, "File", "Export", "PDF…");
	await expect
		.poll(async () => (await stat(pdf).catch(() => null))?.size ?? 0)
		.toBeGreaterThan(1000);

	// A5 landscape is 210 × 148 mm, i.e. about 595 × 420 pt.
	const box = /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/.exec(
		(await readFile(pdf)).toString("latin1"),
	);
	expect(Math.round(Number(box?.[1]))).toBe(595);
	expect(Math.round(Number(box?.[2]))).toBe(420);

	// Kept for the next session.
	await clickMenu(app, "File", "Page Setup", "Orientation", "Portrait");
	const settings = await app.evaluate(({ Menu }) => {
		const setup = Menu.getApplicationMenu()
			?.items.find((item) => item.label === "File")
			?.submenu?.items.find((item) => item.label === "Page Setup")?.submenu;
		const checked = (label: string) =>
			setup?.items.find((item) => item.label === label)?.submenu?.items.find((item) => item.checked)
				?.label;
		return { size: checked("Size"), orientation: checked("Orientation") };
	});
	expect(settings).toEqual({ size: "A5", orientation: "Portrait" });

	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("opens other text files in a tab as they are, formats JSON, and several folders", async () => {
	const folder = await tempDir("text-files");
	const notes = join(folder, "notlar.txt");
	await writeFile(
		notes,
		"Alışveriş listesi\r\nsüt, ekmek\r\n\r\n2 * 3 * 4 = 24\r\n# değil başlık\r\n",
	);
	await mkdir(join(folder, "kod"));
	await writeFile(join(folder, "kod", "Main.java"), "class Main {\n\tint x = 1;\n}");
	await writeFile(join(folder, "veri.json"), '{"ad":"Ali","yas":3,"etiket":["a","b"]}');
	const other = await tempDir("text-files-other");
	await writeFile(join(other, "ayar.json"), '{ "a": 1 }\n');
	const doc = join(folder, "belge.md");
	await writeFile(doc, "# Belge\n");
	// Full width gives a document's page margins; a text file has none either way.
	const { app, page, errors } = await launch({ args: [doc], settings: { fullWidth: true } });
	const items = page.locator(".files-item");
	const tabs = page.locator(".doc-tab");
	const area = page.locator("#editor .text-view-area");
	await showPane(page, "files");
	// Folders start closed.
	await expect(items).toHaveText(["kod", "belge.md", "notlar.txt", "veri.json"]);

	// A text file opens in a tab of the same window, exactly as written: never as Markdown.
	await items.filter({ hasText: "notlar.txt" }).click();
	await expect(tabs).toHaveCount(2);
	expect(app.windows()).toHaveLength(1);
	await expect(tabs.filter({ hasText: "notlar.txt" })).toHaveAttribute("aria-selected", "true");
	await expect(area).toHaveValue(
		"Alışveriş listesi\nsüt, ekmek\n\n2 * 3 * 4 = 24\n# değil başlık\n",
	);
	await expect(page.locator("#editor h1")).toHaveCount(0);
	const view = await page.locator("#editor .text-view").boundingBox();
	const desk = await page.locator(".desk:visible").boundingBox();
	expect(Math.abs((view?.x ?? 0) - (desk?.x ?? -9))).toBeLessThanOrEqual(1);
	expect(Math.abs((view?.width ?? 0) - (desk?.width ?? -9))).toBeLessThanOrEqual(16);
	await expect(page.locator(".status-format")).toHaveText("UTF-8 · CRLF");
	await expect(page.locator("#editor .text-view-gutter")).toContainText("6");
	await expect(status(page)).toHaveText("Saved");

	await area.click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.press("End");
	await page.keyboard.type(" (pazar)");
	await expect(status(page)).toHaveText("Unsaved");
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(notes, "utf8")).toBe(
		"Alışveriş listesi (pazar)\r\nsüt, ekmek\r\n\r\n2 * 3 * 4 = 24\r\n# değil başlık\r\n",
	);

	// Code keeps its tabs and its missing final newline; find works in the file.
	await items.filter({ hasText: "kod" }).click();
	await items.filter({ hasText: "Main.java" }).click();
	await expect(tabs).toHaveCount(3);
	await expectCode(page, "class Main {\n\tint x = 1;\n}");
	await codeEditor(page).click();
	await page.keyboard.press("Control+End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("// son");
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(join(folder, "kod", "Main.java"), "utf8")).toBe(
		"class Main {\n\tint x = 1;\n}\n// son",
	);
	await clickMenu(app, "Edit", "Find…");
	await page.locator("#editor .text-view-find-input").fill("X");
	await expect(page.locator("#editor .text-view-find-count")).toHaveText("1 of 1");

	// JSON is formatted from the tab's toolbar (or the Code tab), as one edit that undo takes back.
	await items.filter({ hasText: "veri.json" }).click();
	await expectCode(page, '{"ad":"Ali","yas":3,"etiket":["a","b"]}');
	await page.locator("#editor .text-view-format").click();
	const formatted = '{\n  "ad": "Ali",\n  "yas": 3,\n  "etiket": [\n    "a",\n    "b"\n  ]\n}';
	await expectCode(page, formatted);
	await page.keyboard.press("Control+z");
	await expectCode(page, '{"ad":"Ali","yas":3,"etiket":["a","b"]}');
	await page.locator('.ribbon-tab:has-text("Code")').click();
	await page.locator('[data-command="format-code"]').click();
	await expectCode(page, formatted);
	await page.screenshot({ path: "test-results/text-tab.png" });
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(join(folder, "veri.json"), "utf8")).toBe(formatted);

	// Several folders: each is a heading of its own and closes by itself.
	await stubOpenDialog(app, [folder, other]);
	await clickMenu(app, "File", "Open Folder…");
	await expect(page.locator(".files-root-name")).toHaveText([basename(folder), basename(other)]);
	await expect(items.filter({ hasText: "ayar.json" })).toHaveCount(1);
	await page.screenshot({ path: "test-results/files-folders.png" });
	await page.locator(".files-search").fill("1");
	await expect(page.locator(".search-file-name")).toContainText([
		`${basename(folder)}/kod/Main.java`,
		`${basename(other)}/ayar.json`,
	]);
	await page.locator(".files-search").fill("");
	const otherRoot = page.locator(".files-root-name", { hasText: basename(other) });
	await otherRoot.hover();
	await otherRoot.getByRole("button", { name: `Close “${basename(other)}”` }).click();
	await expect(page.locator(".files-root-name")).toHaveCount(0);
	await expect(page.locator(".files-title")).toHaveText(basename(folder));

	expect(errors).toEqual([]);
	await app.close();
});

test("formats JSON and XML code blocks", async () => {
	const path = join(await tempDir("format-code"), "veri.md");
	await writeFile(
		path,
		[
			"# Veri",
			"",
			"```json",
			'{"ad":"Ayşe","etiketler":["a","b"]}',
			"```",
			"",
			"```xml",
			'<not><kime>Can</kime><ek tür="pdf"/></not>',
			"```",
			"",
			"```json",
			"{bozuk}",
			"```",
			"",
		].join("\n"),
	);
	const { app, page, errors } = await launch({ args: [path] });
	const blocks = page.locator("#editor pre");
	await expect(page.locator('[data-tab="code"]')).toBeHidden();

	// One block, from the contextual Code tab.
	await blocks.nth(0).click();
	await page.locator('[data-tab="code"]').click();
	await page.locator('[data-command="format-code"]').click();
	await expect(blocks.nth(0)).toHaveText(
		'{\n  "ad": "Ayşe",\n  "etiketler": [\n    "a",\n    "b"\n  ]\n}\n',
	);
	await expect(blocks.nth(1)).toContainText("<not><kime>");
	// The caret stays in the re-rendered block, so the contextual tab does too.
	await expect(page.locator('[data-tab="code"]')).toBeVisible();

	// Invalid content is reported and left alone.
	await blocks.nth(2).click();
	await page.locator('[data-command="format-code"]').click();
	await expect(page.locator(".notice")).toContainText("not valid JSON");
	await expect(blocks.nth(2)).toHaveText("{bozuk}\n");

	// The rest, from the menu.
	await clickMenu(app, "Format", "Format All Code Blocks");
	await expect(blocks.nth(1)).toHaveText('<not>\n  <kime>Can</kime>\n  <ek tür="pdf"/>\n</not>\n');
	await expect(page.locator(".notice")).toContainText(
		"1 code block(s) formatted; 1 left unchanged",
	);

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toBe(
		[
			"# Veri",
			"",
			"```json",
			"{",
			'  "ad": "Ayşe",',
			'  "etiketler": [',
			'    "a",',
			'    "b"',
			"  ]",
			"}",
			"```",
			"",
			"```xml",
			"<not>",
			"  <kime>Can</kime>",
			'  <ek tür="pdf"/>',
			"</not>",
			"```",
			"",
			"```json",
			"{bozuk}",
			"```",
			"",
		].join("\n"),
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("resizes, colors and sorts a table and keeps the styling in the file", async () => {
	const path = join(await tempDir("table-style"), "tablo.md");
	await writeFile(
		path,
		[
			"# Liste",
			"",
			"| Ad | Yaş | Şehir |",
			"| --- | ---: | --- |",
			"| Zeynep | 9 | İzmir |",
			"| Çağla | 30 | Ankara |",
			"| Ali | 100 | Bursa |",
			"",
		].join("\n"),
	);
	const { app, page, errors } = await launch({ args: [path] });
	const table = page.locator("#editor table");
	const header = (index: number) => table.locator("th").nth(index);
	const firstColumn = () => table.locator("tr td:first-child").allTextContents();
	const width = async (index: number) =>
		Math.round((await header(index).boundingBox())?.width ?? 0);

	await table.locator("td").first().click();
	await page.locator('[data-tab="table"]').click();

	// Sorting rewrites the rows; it is ordinary Markdown.
	await page.locator('[data-command="table-sort-ascending"]').click();
	expect(await firstColumn()).toEqual(["Ali", "Çağla", "Zeynep"]);
	await table.locator("tr").nth(1).locator("td").nth(1).click();
	await page.locator('[data-command="table-sort-descending"]').click();
	expect(await firstColumn()).toEqual(["Ali", "Çağla", "Zeynep"]);

	// Color.
	await page.locator('[data-command="color-blue"]').click();
	await expect(table).toHaveAttribute("data-table-color", "blue");
	await expect(page.locator('[data-command="color-blue"]')).toHaveAttribute("aria-pressed", "true");
	await expect(status(page)).toHaveText("Unsaved");

	// Width from the ribbon: the caret is in the second column.
	const before = await width(1);
	await page.locator('[data-command="table-column-widen"]').click();
	await page.locator('[data-command="table-column-widen"]').click();
	expect(await width(1)).toBe(before + 48);

	// Width by dragging the right border of the first column.
	const box = await header(0).boundingBox();
	if (box === null) throw new Error("header cell is not visible");
	await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
	await expect(page.locator("#editor")).toHaveAttribute("data-column-grip", "");
	await page.mouse.down();
	await page.mouse.move(box.x + box.width + 98, box.y + box.height / 2, { steps: 4 });
	await page.mouse.up();
	expect(await width(0)).toBe(Math.round(box.width) + 100);
	await expect(page.locator("#editor")).not.toHaveAttribute("data-column-grip", "");

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	const saved = await readFile(path, "utf8");
	expect(saved).toBe(
		[
			"# Liste",
			"",
			`<!-- kalem:table color=blue widths=${Math.round(box.width) + 100},${before + 48} -->`,
			"",
			"| Ad | Yaş | Şehir |",
			"| --- | ---: | --- |",
			"| Ali | 100 | Bursa |",
			"| Çağla | 30 | Ankara |",
			"| Zeynep | 9 | İzmir |",
			"",
		].join("\n"),
	);
	expect(errors).toEqual([]);
	await page.screenshot({ path: "test-results/table-style.png" });
	await app.close();

	// Reopening restores the look and shows no comment block.
	const reopened = await launch({ args: [path] });
	const again = reopened.page.locator("#editor table");
	await expect(again).toHaveAttribute("data-table-color", "blue");
	await expect(reopened.page.locator("#editor pre")).toHaveCount(0);
	await expect(status(reopened.page)).toHaveText("Saved");
	const reopenedWidth = (await again.locator("th").first().boundingBox())?.width ?? 0;
	expect(Math.round(reopenedWidth)).toBe(Math.round(box.width) + 100);
	await reopened.app.close();
});

test("undo and redo step through table styles", async () => {
	const path = join(await tempDir("table-undo"), "tablo.md");
	await writeFile(path, "| A | B |\n| --- | --- |\n| 1 | 2 |\n");
	const { app, page, errors } = await launch({ args: [path] });
	const table = page.locator("#editor table");
	const cell = table.locator("td").first();

	await cell.click();
	await page.locator('[data-tab="table"]').click();
	await page.locator('[data-command="color-blue"]').click();
	await page.locator('[data-command="table-column-widen"]').click();
	const widened = Math.round((await table.locator("th").first().boundingBox())?.width ?? 0);

	await cell.click();
	await page.keyboard.press("Control+z");
	await expect(table).toHaveAttribute("data-table-color", "blue");
	expect(Math.round((await table.locator("th").first().boundingBox())?.width ?? 0)).toBeLessThan(
		widened,
	);
	await page.keyboard.press("Control+z");
	await expect(table).not.toHaveAttribute("data-table-color", /.*/);
	await expect(status(page)).toHaveText("Saved");

	await page.keyboard.press("Control+y");
	await expect(table).toHaveAttribute("data-table-color", "blue");
	await expect(status(page)).toHaveText("Unsaved");
	await page.keyboard.press("Control+z");
	await expect(status(page)).toHaveText("Saved");
	expect(errors).toEqual([]);
	await app.close();
});

test("works with files from the tree: keys, menu, new, rename, delete and watching", async () => {
	const folder = await tempDir("files-tree");
	await mkdir(join(folder, "alt", "derin"), { recursive: true });
	await writeFile(join(folder, "notlar.md"), "# Notlar\n");
	await writeFile(join(folder, "alt", "derin", "a.md"), "Derin\n");
	await writeFile(join(folder, "veri.json"), "{}\n");
	const { app, page, errors } = await launch({ args: [join(folder, "notlar.md")] });
	await stubOpenDialog(app, [folder]);
	await clickMenu(app, "File", "Open Folder…");
	const items = page.locator(".files-item[data-path]");
	const row = (name: string) => page.locator(".files-item[data-path]", { hasText: name });
	const tabs = page.locator(".doc-tab");
	await expect(items).toHaveText(["alt", "notlar.md", "veri.json"]);
	// Each kind of file has its own colour.
	await expect(row("veri.json").locator(".tone-data")).toHaveCount(1);
	await expect(row("notlar.md").locator(".tone-markdown")).toHaveCount(1);

	// The keyboard walks the tree: down from the search box, right opens, left goes back up.
	await page.locator(".files-search").press("ArrowDown");
	await expect(row("alt")).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await expect(items).toHaveText(["alt", "derin", "notlar.md", "veri.json"]);
	await page.keyboard.press("ArrowRight");
	await expect(row("derin")).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowDown");
	await expect(row("a.md")).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(tabs).toHaveCount(2);
	await expect(row("a.md")).toHaveAttribute("aria-current", "page");
	await row("a.md").focus();
	await page.keyboard.press("ArrowLeft");
	await expect(row("derin")).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(items).toHaveText(["alt", "derin", "notlar.md", "veri.json"]);

	// New file from the folder's menu: named in place, created and opened.
	await row("alt").click({ button: "right" });
	await page.getByRole("menuitem", { name: "New File…" }).click();
	const box = page.locator(".files-rename");
	await expect(box).toHaveValue("New document.md");
	await box.fill("rapor.md");
	await box.press("Enter");
	await expect(row("rapor.md")).toHaveCount(1);
	await expect(tabs.filter({ hasText: "rapor" })).toHaveAttribute("aria-selected", "true");
	expect(await readFile(join(folder, "alt", "rapor.md"), "utf8")).toBe("");

	// Renaming an open file: its tab follows and saves to the new name.
	await row("rapor.md").focus();
	await page.keyboard.press("F2");
	await expect(box).toHaveValue("rapor.md");
	await box.fill("rapor-son.md");
	await box.press("Enter");
	await expect(row("rapor-son.md")).toHaveCount(1);
	await expect(tabs.filter({ hasText: "rapor-son" })).toHaveCount(1);
	await page.locator("#editor").click();
	await page.keyboard.type("Son hali");
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(join(folder, "alt", "rapor-son.md"), "utf8")).toBe("Son hali\n");

	// A name that is not one is refused, and the box stays.
	await row("veri.json").click({ button: "right" });
	await page.getByRole("menuitem", { name: "Rename…" }).click();
	await box.fill("a/b.json");
	await box.press("Enter");
	await expect(page.locator(".notice")).toContainText("is not a valid name");
	await expect(box).toBeVisible();
	await box.press("Escape");
	await expect(box).toHaveCount(0);

	// Copy Path, Show in Folder and Delete (to the recycle bin, once agreed).
	await app.evaluate(({ shell }) => {
		const store = globalThis as { revealed?: string; trashed?: string };
		shell.showItemInFolder = (path: string) => {
			store.revealed = path;
		};
		shell.trashItem = async (path: string) => {
			store.trashed = path;
		};
	});
	await row("veri.json").click({ button: "right" });
	await page.getByRole("menuitem", { name: "Copy Path" }).click();
	await expect
		.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
		.toBe(join(folder, "veri.json"));
	await row("veri.json").click({ button: "right" });
	await page.getByRole("menuitem", { name: "Show in Folder" }).click();
	await expect
		.poll(() => app.evaluate(() => (globalThis as { revealed?: string }).revealed))
		.toBe(join(folder, "veri.json"));
	await stubMessageBox(app, 0);
	await row("veri.json").focus();
	await page.keyboard.press("Delete");
	await expect
		.poll(() => app.evaluate(() => (globalThis as { trashed?: string }).trashed))
		.toBe(join(folder, "veri.json"));

	// Files made by another program appear by themselves.
	await writeFile(join(folder, "disaridan.txt"), "merhaba\n");
	await expect(row("disaridan.txt")).toHaveCount(1, { timeout: 10_000 });

	// Search shows matching file names first, then lines in files.
	await page.locator(".files-search").fill("rapor");
	await expect(page.locator(".search-name")).toHaveCount(1);
	await expect(page.locator(".search-name .files-name")).toHaveText("rapor-son.md");
	await page.locator(".files-search").fill("");

	await page.locator('.files-toolbar [aria-label="Collapse All"]').click();
	await expect(items).toHaveText(["alt", "disaridan.txt", "notlar.md", "veri.json"]);
	await page.screenshot({ path: "test-results/files-tree.png" });

	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("browses, searches and quick-opens the documents of a folder", async () => {
	const folder = await tempDir("workspace");
	await mkdir(join(folder, "alt"));
	await writeFile(join(folder, "elma.md"), "# Elma\n\nKırmızı elma.\n");
	await writeFile(join(folder, "alt", "kiraz.md"), "Kiraz ve ELMA.\n");
	await writeFile(join(folder, "resim.png"), PNG_1X1);
	const { app, page, errors } = await launch({ args: [join(folder, "elma.md")] });
	const items = page.locator(".files-item");

	// Without an open folder the pane shows the document's folder.
	await showPane(page, "files");
	// Every file is listed; documents open in the editor, others where they belong. Folders start closed.
	await expect(items).toHaveText(["alt", "elma.md", "resim.png"]);
	await expect(page.locator('.files-item[aria-current="page"]')).toHaveText("elma.md");

	await items.filter({ hasText: "alt" }).click();
	await expect(items).toHaveText(["alt", "kiraz.md", "elma.md", "resim.png"]);
	await items.filter({ hasText: "kiraz.md" }).click();
	await expect(page.locator(".doc-tab")).toHaveCount(2);
	await expect(page.locator("#editor p").first()).toHaveText("Kiraz ve ELMA.");
	await expect(page.locator('.files-item[aria-current="page"]')).toHaveText("kiraz.md");

	// Folders collapse.
	await items.filter({ hasText: "alt" }).click();
	await expect(items).toHaveText(["alt", "elma.md", "resim.png"]);

	// Search in files folds case and opens the match with the find panel filled in.
	await page.locator(".files-search").fill("elma");
	await expect(page.locator(".search-hit")).toHaveCount(3);
	await expect(page.locator(".files-message")).toHaveText("3 matches in 2 files");
	await page.locator('.search-hit[data-line="3"]').click();
	await expect(page.locator("#editor h1")).toHaveText("Elma");
	await expect(page.locator(".kalem-find-input:visible").first()).toHaveValue("elma");
	await expect(page.locator(".kalem-find-count:visible")).toContainText("1");

	// Open Folder pins the folder and offers Close Folder.
	await stubOpenDialog(app, [join(folder, "alt")]);
	await clickMenu(app, "File", "Open Folder…");
	await page.locator(".files-search").fill("");
	await expect(items).toHaveText(["kiraz.md"]);
	await expect(page.locator('.files-toolbar [aria-label="Close Folder"]')).toBeVisible();

	// Quick open.
	await clickMenu(app, "File", "Quick Open…");
	await expect(page.locator(".quick-open")).toBeVisible();
	await page.keyboard.type("kir");
	await expect(page.locator(".quick-open-item")).toHaveCount(1);
	await page.screenshot({ path: "test-results/quick-open.png" });
	await page.keyboard.press("Enter");
	await expect(page.locator(".quick-open")).toBeHidden();
	await expect(page.locator(".doc-tab", { hasText: "kiraz" })).toHaveAttribute(
		"aria-selected",
		"true",
	);

	await page.locator('.files-toolbar [aria-label="Close Folder"]').click();
	await expect(items).toHaveText(["alt", "elma.md", "resim.png"]);
	await expect(page.locator('.files-toolbar [aria-label="Close Folder"]')).toBeHidden();
	await page.screenshot({ path: "test-results/files-pane.png" });

	expect(errors).toEqual([]);
	await app.close();
});

test("keeps saved versions and restores one as an undoable edit", async () => {
	const path = join(await tempDir("versions"), "taslak.md");
	await writeFile(path, "Birinci.\n");
	const { app, page, errors } = await launch({ args: [path] });
	const paragraph = page.locator("#editor p").first();

	await paragraph.click();
	await page.keyboard.press("End");
	await page.keyboard.type(" ek");
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	await page.keyboard.press("End");
	await page.keyboard.type(" daha");
	await save(page);
	await expect(status(page)).toHaveText("Saved");

	await clickMenu(app, "File", "Version History…");
	const items = page.locator(".versions-item");
	await expect(items).toHaveCount(2);
	await expect(page.locator(".versions-preview")).toContainText("Birinci. ek daha");
	await items.nth(1).click();
	await expect(page.locator(".versions-preview")).toHaveText("Birinci. ek");
	await page.screenshot({ path: "test-results/versions.png" });
	await page.locator(".versions-actions .primary").click();
	await expect(page.locator(".versions")).toBeHidden();

	await expect(paragraph).toHaveText("Birinci. ek");
	await expect(status(page)).toHaveText("Unsaved");
	await paragraph.click();
	await page.keyboard.press("Control+z");
	await expect(paragraph).toHaveText("Birinci. ek daha");
	await expect(status(page)).toHaveText("Saved");

	expect(errors).toEqual([]);
	await app.close();
});

test("moves a tab with its unsaved edits into a new window", async () => {
	const folder = await tempDir("move-tab");
	const first = join(folder, "birinci.md");
	const second = join(folder, "ikinci.md");
	await writeFile(first, "Birinci.\n");
	await writeFile(second, "İkinci.\n");
	const { app, page, errors } = await launch({ args: [first, second] });

	await page.locator("#editor p").first().click();
	await page.keyboard.press("End");
	await page.keyboard.type(" taşındı");
	await expect(status(page)).toHaveText("Unsaved");

	const opened = app.waitForEvent("window");
	await clickMenu(app, "View", "Move Tab to New Window");
	const moved = await opened;
	await moved.locator("#editor [contenteditable]").first().waitFor();

	await expect(page.locator(".doc-tab")).toHaveCount(1);
	await expect(page.locator(".doc-tab")).toContainText("birinci");
	await expect(moved.locator(".doc-tab")).toHaveCount(1);
	await expect(moved.locator("#editor p").first()).toHaveText("İkinci. taşındı");
	await expect(status(moved)).toHaveText("Unsaved");

	// The new window may save to the document's path.
	await moved.locator("#editor p").first().click();
	await save(moved);
	await expect(status(moved)).toHaveText("Saved");
	expect(await readFile(second, "utf8")).toBe("İkinci. taşındı\n");

	expect(errors).toEqual([]);
	await app.close();
});

test("checks GitHub for a newer desktop release on request", async () => {
	const { app, errors } = await launch();
	await app.evaluate(({ dialog, net, shell }) => {
		const state = globalThis as unknown as { messages: string[]; opened: string[] };
		state.messages = [];
		state.opened = [];
		net.fetch = async () =>
			new Response(
				JSON.stringify([
					{ tag_name: "v99.0.0", draft: false, prerelease: false, assets: [] },
					{
						tag_name: "desktop-v99.0.0",
						draft: false,
						prerelease: false,
						html_url: "https://github.com/yusufkocak1/kalem/releases/tag/desktop-v99.0.0",
						assets: [],
					},
				]),
			);
		dialog.showMessageBox = (async (...args: unknown[]) => {
			const options = args.at(-1) as { message: string };
			state.messages.push(options.message);
			return { response: 0, checkboxChecked: false };
		}) as typeof dialog.showMessageBox;
		shell.openExternal = async (url: string) => {
			state.opened.push(url);
		};
	});

	await clickMenu(app, "Help", "Check for Updates…");
	const seen = () =>
		app.evaluate(() => globalThis as unknown as { messages: string[]; opened: string[] });
	await expect
		.poll(async () => (await seen()).opened)
		.toEqual(["https://github.com/yusufkocak1/kalem/releases/tag/desktop-v99.0.0"]);
	expect((await seen()).messages[0]).toMatch(
		/^Kalem 99\.0\.0 is available \(you have \d+\.\d+\.\d+\)\.$/,
	);

	expect(errors).toEqual([]);
	await app.close();
});

test("previews Mermaid diagrams and math under their code and exports them", async () => {
	const folder = await tempDir("previews");
	const path = join(folder, "diyagram.md");
	await writeFile(
		path,
		[
			"# Akış",
			"",
			"```mermaid",
			"graph LR",
			"  A[Başla] --> B{Karar}",
			"  B -->|Evet| C[Bitir]",
			"```",
			"",
			"```math",
			"E = mc^2 + \\sum_{i=1}^{n} \\frac{1}{i}",
			"```",
			"",
			"```mermaid",
			"graph LR",
			"  A -->",
			"```",
			"",
		].join("\n"),
	);
	const { app, page, errors } = await launch({ args: [path] });
	const blocks = page.locator("#editor pre");

	await expect(blocks.nth(0)).toHaveAttribute("data-preview", "ready", { timeout: 15000 });
	await expect(blocks.nth(1)).toHaveAttribute("data-preview", "ready");
	await expect(blocks.nth(2)).toHaveAttribute("data-preview", "error");
	// The code stays as written and editable.
	await expect(blocks.nth(0).locator("code")).toContainText("A[Başla] --> B{Karar}");
	const height = await blocks.nth(0).evaluate((pre) => {
		const after = getComputedStyle(pre, "::after");
		return Number.parseFloat(after.height);
	});
	expect(height).toBeGreaterThan(40);
	await page.screenshot({ path: "test-results/previews.png" });

	// Editing the diagram renders it again.
	await blocks.nth(0).locator("code").click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type("\n  C --> D[Son]");
	await expect
		.poll(() =>
			blocks.nth(0).evaluate((pre) => decodeURIComponent(pre.style.getPropertyValue("--preview"))),
		)
		.toContain("Son");

	const html = join(folder, "diyagram.html");
	await stubSaveDialog(app, html);
	await clickMenu(app, "File", "Export", "HTML…");
	await expect
		.poll(() => readFile(html, "utf8").catch(() => ""))
		.toContain('<figure class="kalem-preview"><svg');
	const exported = await readFile(html, "utf8");
	expect(exported).toContain("<math");
	expect(exported).toContain("language-mermaid");

	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("writes a quick note into the open folder and stays in the tray", async () => {
	const folder = await tempDir("quick-note");
	const { app, errors } = await launch();
	await stubOpenDialog(app, [folder]);
	await clickMenu(app, "File", "Open Folder…");
	await clickMenu(app, "View", "Run in Notification Area");

	const opened = app.waitForEvent("window");
	await clickMenu(app, "File", "Quick Note");
	const note = await opened;
	await note.locator("#editor [contenteditable]").first().waitFor();
	await expect(note.locator(".doc-tab")).toContainText(/^Note \d{4}-\d{2}-\d{2} \d{2}\.\d{2}/);
	// Nothing is written until there is something to keep.
	expect(await readdir(folder)).toEqual([]);

	await note.locator("#editor p").first().click();
	await note.keyboard.type("Hızlı fikir");
	await save(note);
	await expect(status(note)).toHaveText("Saved");
	const [file] = await readdir(folder);
	expect(file).toMatch(/^Note \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.md$/);
	expect(await readFile(join(folder, file as string), "utf8")).toBe("Hızlı fikir\n");

	// Closing every window leaves the app running in the tray.
	await app.evaluate(({ BrowserWindow }) => {
		for (const window of BrowserWindow.getAllWindows()) window.close();
	});
	await expect
		.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
		.toBe(0);
	expect(
		await app.evaluate(({ globalShortcut }) =>
			globalShortcut.isRegistered("CommandOrControl+Shift+Alt+N"),
		),
	).toBe(true);

	expect(errors).toEqual([]);
	await app.close();
});

test("changes the case of the selection or the word at the caret", async () => {
	const path = join(await tempDir("case"), "harf.md");
	await writeFile(path, "Bugün **iyi** bir   gün\n");
	const { app, page, errors } = await launch({ args: [path], settings: { language: "tr" } });
	const paragraph = page.locator("#editor p").first();

	await paragraph.click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+End");
	await clickMenu(app, "Biçim", "Büyük/Küçük Harf", "BÜYÜK HARF");
	await expect(paragraph).toHaveText("BUGÜN İYİ BİR   GÜN");
	await expect(paragraph.locator("strong")).toHaveText("İYİ");
	await clickMenu(app, "Biçim", "Büyük/Küçük Harf", "Fazla Boşlukları Sil");
	await expect(paragraph).toHaveText("BUGÜN İYİ BİR GÜN");

	// Shift+F3 on the word at the caret: UPPER → Title → lower.
	await page.keyboard.press("End");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("Shift+F3");
	await expect(paragraph).toHaveText("BUGÜN İYİ BİR Gün");
	await page.keyboard.press("Shift+F3");
	await expect(paragraph).toHaveText("BUGÜN İYİ BİR gün");
	await page.keyboard.press("Control+z");
	await expect(paragraph).toHaveText("BUGÜN İYİ BİR Gün");

	await save(page);
	await expect(status(page)).toHaveText("Kaydedildi");
	expect(await readFile(path, "utf8")).toBe("BUGÜN **İYİ** BİR Gün\n");
	expect(errors).toEqual([]);
	await app.close();
});

test("moves between table cells with Tab and adds a row at the end", async () => {
	const path = join(await tempDir("table-tab"), "tablo.md");
	await writeFile(path, "| Ad | Yaş |\n| --- | --- |\n| Ali | 30 |\n");
	const { app, page, errors } = await launch({ args: [path] });

	await page.locator("#editor td").first().click();
	await page.keyboard.press("Tab");
	await page.keyboard.type("31");
	await page.keyboard.press("Tab");
	await page.keyboard.type("Ayşe");
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.type("32");

	await expect(page.locator("#editor tr")).toHaveCount(3);
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toBe(
		"| Ad | Yaş |\n| --- | --- |\n| 32 | 31 |\n| Ayşe |  |\n",
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("keeps several documents open in tabs", async () => {
	const folder = await tempDir("tabs");
	const first = join(folder, "birinci.md");
	const second = join(folder, "ikinci.md");
	await writeFile(first, "Birinci belge.\n");
	await writeFile(second, "İkinci belge.\n");

	const { app, page, errors } = await launch({ args: [first, second] });
	const tabs = page.locator(".doc-tab");
	const tab = (name: string) => page.locator(".doc-tab", { hasText: name });
	const paragraph = page.locator("#editor p");

	// Both files open as tabs; the last one is active.
	await expect(tabs).toHaveCount(2);
	await expect(tab("ikinci")).toHaveAttribute("aria-selected", "true");
	await expect(paragraph).toHaveText("İkinci belge.");
	expect(await windowTitle(app)).toBe("ikinci – Kalem");

	// Each tab keeps its own text and save state.
	await tab("birinci").click();
	await expect(paragraph).toHaveText("Birinci belge.");
	expect(await windowTitle(app)).toBe("birinci – Kalem");
	await paragraph.click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type(" Değişti.");
	await expect(tab("birinci")).toHaveAttribute("data-dirty", "");
	await expect(status(page)).toHaveText("Unsaved");

	await tab("ikinci").click();
	await expect(status(page)).toHaveText("Saved");
	await expect(paragraph).toHaveText("İkinci belge.");
	await tab("birinci").click();
	await expect(paragraph).toHaveText("Birinci belge. Değişti.");

	// Saving writes the active tab's file only.
	await save(page);
	await expect(status(page)).toHaveText("Saved");
	await expect(tab("birinci")).not.toHaveAttribute("data-dirty", "");
	expect(await readFile(first, "utf8")).toBe("Birinci belge. Değişti.\n");
	expect(await readFile(second, "utf8")).toBe("İkinci belge.\n");

	// A document that is already open is brought forward instead of opened twice.
	await page.evaluate(
		(path) => (window as unknown as { kalem: KalemBridge }).kalem.openPath(path),
		second,
	);
	await expect(tabs).toHaveCount(2);
	await expect(tab("ikinci")).toHaveAttribute("aria-selected", "true");

	// New tab, then close it again.
	await page.locator('[data-command="new-tab"]').click();
	await expect(tabs).toHaveCount(3);
	await expect(tab("Untitled")).toHaveAttribute("aria-selected", "true");
	await expect(status(page)).toHaveText("New document");
	await page.keyboard.type("taslak");
	await stubMessageBox(app, 2);
	await tab("Untitled").locator(".doc-tab-close").click();
	await expect(tabs).toHaveCount(3);
	await stubMessageBox(app, 1);
	await tab("Untitled").locator(".doc-tab-close").click();
	await expect(tabs).toHaveCount(2);

	// Closing the last tab closes the window.
	const exited = new Promise((resolve) => app.process().once("exit", resolve));
	await tab("ikinci").locator(".doc-tab-close").click();
	await expect(tabs).toHaveCount(1);
	expect(errors).toEqual([]);
	// The window may be gone before the click is answered: its closing is what counts.
	const closing = tab("birinci").locator(".doc-tab-close").click();
	await Promise.all([exited, closing.catch(() => {})]);
});

test("asks about every unsaved tab when the window closes", async () => {
	const folder = await tempDir("tabs-close");
	const first = join(folder, "a.md");
	const second = join(folder, "b.md");
	await writeFile(first, "a\n");
	await writeFile(second, "b\n");

	const { app, page } = await launch({ args: [first, second] });
	for (const name of ["a", "b"]) {
		await page.locator(".doc-tab", { hasText: name }).click();
		await page.locator("#editor p").click();
		await page.keyboard.press("Control+End");
		await page.keyboard.type("!");
	}
	await expect(page.locator(".doc-tab[data-dirty]")).toHaveCount(2);

	// "Save" for both: each tab is written to its own file before the window goes.
	const exited = new Promise((resolve) => app.process().once("exit", resolve));
	await stubMessageBox(app, 0);
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
	await exited;

	expect(await readFile(first, "utf8")).toBe("a!\n");
	expect(await readFile(second, "utf8")).toBe("b!\n");
});

test("attaches a file by copying it next to the document", async () => {
	const folder = await tempDir("attach");
	const document = join(folder, "rapor.md");
	const source = join(await tempDir("attach-source"), "Sözleşme (son).pdf");
	await writeFile(document, "Ek:\n");
	await writeFile(source, "%PDF-1.4 sahte içerik");

	const { app, page, errors } = await launch({ args: [document] });
	await page.locator("#editor p").click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type(" ");

	await stubOpenDialog(app, [source]);
	await page.locator('[data-tab="insert"]').click();
	await page.locator('[data-command="attach-file"]').click();

	const link = page.locator("#editor a");
	await expect(link).toHaveText("Sözleşme (son).pdf");
	await expect(link).toHaveAttribute("href", "rapor.assets/S%C3%B6zle%C5%9Fme-son.pdf");
	expect(await readFile(join(folder, "rapor.assets", "Sözleşme-son.pdf"), "utf8")).toBe(
		"%PDF-1.4 sahte içerik",
	);
	// The original stays where it was.
	expect(await readFile(source, "utf8")).toBe("%PDF-1.4 sahte içerik");

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(document, "utf8")).toContain(
		"[Sözleşme (son).pdf](rapor.assets/S%C3%B6zle%C5%9Fme-son.pdf)",
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("saves an untitled document before attaching a file to it", async () => {
	const folder = await tempDir("attach-new");
	const document = join(folder, "yeni.md");
	const source = join(folder, "veri.csv");
	await writeFile(source, "a;b\n1;2\n");

	const { app, page } = await launch();
	await page.keyboard.type("Veri: ");
	await stubSaveDialog(app, document);
	await stubOpenDialog(app, [source]);
	await page.locator('[data-tab="insert"]').click();
	await page.locator('[data-command="attach-file"]').click();

	await expect(page.locator("#editor a")).toHaveAttribute("href", "yeni.assets/veri.csv");
	expect(await readdir(join(folder, "yeni.assets"))).toEqual(["veri.csv"]);
	expect(await windowTitle(app)).toContain("yeni");
	await discardAndClose(app);
});

test("copies text without Markdown marks, and blocks selected with Shift, Ctrl+A or the ribbon", async () => {
	const path = join(await tempDir("copy-plain"), "kopya.md");
	await writeFile(
		path,
		"Birinci **kalın** paragraf.\n\nİkinci paragraf.\n\nÜçüncü *eğik* paragraf.\n",
	);
	const { app, page, errors } = await launch({ args: [path] });
	const paras = page.locator("#editor p");
	const clipboard = (): Promise<string> => app.evaluate(({ clipboard }) => clipboard.readText());
	const clear = (): Promise<void> => app.evaluate(({ clipboard }) => clipboard.writeText("-"));
	const all = "Birinci kalın paragraf.\n\nİkinci paragraf.\n\nÜçüncü eğik paragraf.";

	// Bold text is copied as it reads, not as **Markdown**.
	await clear();
	await paras.first().locator("strong").dblclick();
	await page.keyboard.press("Control+c");
	await expect.poll(clipboard).toBe("kalın");

	// Shift+click in another block selects the blocks between.
	await clear();
	await paras.nth(0).click();
	await paras.nth(1).click({ modifiers: ["Shift"] });
	await expect(page.locator("#editor > .kalem-selected")).toHaveCount(2);
	await page.keyboard.press("Control+c");
	await expect.poll(clipboard).toBe("Birinci kalın paragraf.\n\nİkinci paragraf.");

	// Shift+Down goes on past the block's last line; once there, it moves the selection's end.
	await clear();
	await paras.nth(0).click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+ArrowDown");
	await page.keyboard.press("Shift+ArrowDown");
	await page.keyboard.press("Shift+ArrowDown");
	await expect(page.locator("#editor > .kalem-selected")).toHaveCount(3);
	await page.keyboard.press("Control+c");
	await expect.poll(clipboard).toBe(all);

	// Ctrl+A selects the block, and pressed again the whole document; the ribbon's Copy copies it.
	await clear();
	await paras.nth(1).click();
	await page.keyboard.press("Control+a");
	await expect(page.locator("#editor > .kalem-selected")).toHaveCount(0);
	await page.keyboard.press("Control+a");
	await expect(page.locator("#editor > .kalem-selected")).toHaveCount(3);
	await page.locator('[data-command="copy"]').click();
	await expect.poll(clipboard).toBe(all);

	// Pasted back into Kalem, the formatting comes back from the Markdown on the clipboard.
	await paras.nth(2).click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.press("Control+v");
	await expect(page.locator("#editor p strong")).toHaveCount(2);
	await expect(page.locator("#editor p em")).toHaveCount(2);

	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("copies blocks selected by dragging from the context menu", async () => {
	const path = join(await tempDir("block-copy"), "bloklar.md");
	await writeFile(path, "Birinci\n\nİkinci\n\nÜçüncü\n");
	const { app, page, errors } = await launch({ args: [path] });
	const blocks = page.locator("#editor > *");
	await expect(blocks).toHaveCount(3);

	const top = await blocks.nth(0).boundingBox();
	const bottom = await blocks.nth(2).boundingBox();
	if (top === null || bottom === null) throw new Error("blocks are not visible");
	await page.mouse.move(top.x + 6, top.y + top.height / 2);
	await page.mouse.down();
	await page.mouse.move(bottom.x + 20, bottom.y + bottom.height / 2, { steps: 12 });
	await page.mouse.up();

	await app.evaluate(({ webContents }) => {
		const store = globalThis as { canCopy?: boolean };
		webContents.getAllWebContents()[0]?.once("context-menu", (_event, params) => {
			store.canCopy = params.editFlags.canCopy;
		});
	});
	// A right click on a selected block keeps the selection.
	const middle = await blocks.nth(1).boundingBox();
	if (middle === null) throw new Error("block is not visible");
	await page.mouse.click(middle.x + 10, middle.y + middle.height / 2, { button: "right" });
	await expect
		.poll(() => app.evaluate(() => (globalThis as { canCopy?: boolean }).canCopy))
		.toBeDefined();
	await page.keyboard.press("Escape");
	await expect(page.locator("#editor > .kalem-selected")).toHaveCount(3);

	// What the context menu's Copy does.
	await app.evaluate(({ clipboard, webContents }) => {
		clipboard.clear();
		webContents.getAllWebContents()[0]?.copy();
	});
	await expect
		.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
		.toBe("Birinci\n\nİkinci\n\nÜçüncü");
	expect(errors).toEqual([]);
	await app.close();
});

test("copies a styled table with its style and pastes it back styled", async () => {
	const path = join(await tempDir("table-copy"), "tablo.md");
	await writeFile(
		path,
		[
			"Üst",
			"",
			"<!-- kalem:table color=green widths=150 -->",
			"",
			"| Ad | Yaş |",
			"| --- | --- |",
			"| Ali | 3 |",
			"",
			"Alt",
			"",
		].join("\n"),
	);
	const { app, page, errors } = await launch({ args: [path] });
	const blocks = page.locator("#editor > *");
	await expect(page.locator("#editor > table")).toHaveAttribute("data-table-color", "green");

	// Dragging from the first paragraph to the last selects all three blocks.
	const top = await blocks.nth(0).boundingBox();
	const bottom = await blocks.nth(2).boundingBox();
	if (top === null || bottom === null) throw new Error("blocks are not visible");
	await page.mouse.move(top.x + 6, top.y + top.height / 2);
	await page.mouse.down();
	await page.mouse.move(bottom.x + 20, bottom.y + bottom.height / 2, { steps: 12 });
	await page.mouse.up();

	const copied = await page.evaluate(() => {
		const data = new DataTransfer();
		document
			.getElementById("editor")
			?.dispatchEvent(
				new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }),
			);
		return {
			text: data.getData("text/plain"),
			html: data.getData("text/html"),
			markdown: data.getData("text/markdown"),
		};
	});
	// The plain text is the table as it reads (cells split by tabs); the style travels in the Markdown.
	expect(copied.text).toBe("Üst\n\nAd\tYaş\nAli\t3\n\nAlt");
	expect(copied.markdown).toContain("<!-- kalem:table color=green widths=150 -->");
	expect(copied.html).toContain("background:#2e8540");
	expect(copied.html).toContain("width:150px");
	expect(copied.html).not.toContain("kalem:table");

	await page.locator("#editor > p").last().click();
	await page.keyboard.press("End");
	await page.evaluate((input) => {
		const data = new DataTransfer();
		data.setData("text/plain", input.text);
		data.setData("text/html", input.html);
		data.setData("text/markdown", input.markdown);
		document.activeElement?.dispatchEvent(
			new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
		);
	}, copied);

	const tables = page.locator("#editor > table");
	await expect(tables).toHaveCount(2);
	await expect(tables.nth(1)).toHaveAttribute("data-table-color", "green");
	// The comment is consumed, not left above the table as raw HTML.
	await expect(page.locator("#editor")).not.toContainText("kalem:table");

	await save(page);
	await expect(status(page)).toHaveText("Saved");
	const saved = await readFile(path, "utf8");
	expect(saved.match(/<!-- kalem:table color=green widths=150 -->/g)).toHaveLength(2);
	expect(errors).toEqual([]);
	await app.close();
});

test("offers ways to start and the recent documents under an empty page, until something is written", async () => {
	const folder = await tempDir("start");
	const plan = join(folder, "plan.md");
	await writeFile(plan, "# Plan\n");
	const { app, page, errors } = await launch({ args: [plan] });
	await expect(page.locator("#editor h1")).toHaveText("Plan");
	// A document with something in it has no start page.
	await expect(page.locator(".start-page:visible")).toHaveCount(0);

	await page.locator(".doc-tab-new").click();
	const start = page.locator(".start-page:visible");
	await expect(start).toBeVisible();
	await expect(start.locator(".start-action-label")).toHaveText([
		"From a document template",
		"Open a file",
		"Open a folder",
		"Import from Word",
		"From Confluence",
	]);
	await expect(start.locator(".start-recent-name")).toHaveText(["plan.md"]);
	// A pin moves it to the pinned documents, which stay at the top.
	await start.locator(".start-file").hover();
	await start.getByRole("button", { name: "Pin to the start page: plan.md" }).click();
	await expect(start.locator(".start-pinned .start-recent-name")).toHaveText(["plan.md"]);
	await expect(start.locator(".start-recent:not(.start-pinned):visible")).toHaveCount(0);
	await start.getByRole("button", { name: "Unpin: plan.md" }).click();
	await expect(start.locator(".start-pinned")).toBeHidden();
	await start.locator(".start-file").hover();
	await start.getByRole("button", { name: "Pin to the start page: plan.md" }).click();
	// The tab says what kind of file it shows.
	await expect(page.locator('.doc-tab[aria-selected="true"] .doc-tab-icon')).toHaveClass(
		/tone-markdown/,
	);

	// Typing starts the document as before; the start page goes and does not come back.
	await page.keyboard.type("Not");
	await expect(start).toHaveCount(0);
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Backspace");
	await expect(page.locator(".start-page:visible")).toHaveCount(0);

	// A recent document opens from another empty tab.
	await page.locator(".doc-tab-new").click();
	await page.locator(".start-page:visible .start-pinned .start-recent-item").click();
	await expect(page.locator('.doc-tab[aria-selected="true"]')).toContainText("plan");
	expect(errors).toEqual([]);
	await discardAndClose(app);
});

test("runs a menu command by name from the command palette, and from > in Quick Open", async () => {
	const folder = await tempDir("palette");
	const doc = join(folder, "siparis-iptali.md");
	await writeFile(doc, "# Sipariş\n");
	const { app, page, errors } = await launch({ args: [doc] });
	await clickMenu(app, "View", "Command Palette…");
	const palette = page.locator(".command-palette");
	await expect(palette).toBeVisible();
	const input = palette.locator(".palette-input");
	await expect(input).toBeFocused();
	// Every word must match the name or its menus; shortcuts and check marks are shown.
	await input.fill("full width");
	const items = palette.locator(".palette-item");
	await expect(items.first().locator(".palette-name")).toHaveText("Full Width");
	await expect(items.first().locator(".palette-group")).toHaveText("View");
	await input.press("Enter");
	await expect(palette).toBeHidden();
	await expect(page.locator(".app")).toHaveAttribute("data-full-width", "");

	await clickMenu(app, "View", "Command Palette…");
	await input.fill("full width");
	await expect(items.first().locator(".palette-check svg")).toHaveCount(1);
	await input.fill("save as");
	await expect(items.first().locator(".palette-key")).toHaveText(/Shift\+S$/);
	// Each command has its icon.
	await expect(items.first().locator(".palette-icon svg")).toHaveCount(1);
	// A recent document by its name and folder, not its whole path; found by the folder too.
	await input.fill(basename(folder));
	await expect(items.first().locator(".palette-name")).toHaveText("siparis-iptali.md");
	await expect(items.first().locator(".palette-group")).toContainText(basename(folder));
	await expect(items.first().locator(".palette-icon.tone-markdown svg")).toHaveCount(1);
	await page.keyboard.press("Escape");

	// In Quick Open, ">" turns the search into one for commands.
	await clickMenu(app, "File", "Quick Open…");
	await page.locator(".quick-open .quick-open-input").fill(">full");
	await expect(palette).toBeVisible();
	await expect(input).toHaveValue("full");
	await input.press("Enter");
	await expect(page.locator(".app")).not.toHaveAttribute("data-full-width", "");
	expect(errors).toEqual([]);
	await app.close();
});

test("one box finds commands, the folder's files and the document's headings, and asks the assistant", async () => {
	const folder = await tempDir("everything");
	const doc = join(folder, "analiz.md");
	await writeFile(doc, "# Amaç\n\nMetin.\n\n## Kabul Ölçütleri\n\nSon.\n");
	await writeFile(join(folder, "kabul-testleri.md"), "# Testler\n");
	const { app, page, errors } = await launch({
		args: [doc],
		env: { KALEM_CLAUDE: join(folder, "nothing-here") },
	});
	await expect(page.locator("#editor h1")).toHaveText("Amaç");
	const palette = page.locator(".command-palette");
	const input = palette.locator(".palette-input");
	const items = palette.locator(".palette-item");

	// Everything at once, by kind: the folder's file and the heading both match.
	await clickMenu(app, "View", "Command Palette…");
	await input.fill("kabul");
	await expect(palette.locator(".palette-section")).toContainText(["Files", "In this document"]);
	await expect(palette.locator(".palette-file .palette-name")).toHaveText("kabul-testleri.md");
	await expect(palette.locator(".palette-heading .palette-name")).toHaveText("Kabul Ölçütleri");
	await expect(items.last()).toHaveText(/Ask the assistant: “kabul”/);

	// # for the headings only: Enter puts the caret there.
	await input.fill("#ölçüt");
	await expect(palette.locator(".palette-prompt")).toHaveText("#");
	await expect(input).toHaveValue("ölçüt");
	await expect(items).toHaveCount(1);
	await input.press("Enter");
	await expect(palette).toBeHidden();
	await expect
		.poll(() => page.evaluate(() => document.activeElement?.closest("h2")?.textContent ?? ""))
		.toBe("Kabul Ölçütleri");

	// A command run from the box comes first next time, with nothing typed.
	await clickMenu(app, "View", "Command Palette…");
	await input.fill(">full width");
	await input.press("Enter");
	await clickMenu(app, "View", "Command Palette…");
	await expect(palette.locator(".palette-section").first()).toHaveText("Used lately");
	await expect(items.first().locator(".palette-name")).toHaveText("Full Width");
	await page.keyboard.press("Escape");

	// ? asks the assistant: without a service yet, the question waits in its box.
	await clickMenu(app, "View", "Command Palette…");
	await input.fill("?bu belgeyi özetle");
	await expect(palette.locator(".palette-prompt")).toHaveText("?");
	await input.press("Enter");
	await expect(page.locator(".assistant")).toBeVisible();
	await expect(page.locator(".assistant-input")).toHaveValue("bu belgeyi özetle");
	expect(errors).toEqual([]);
	await stubMessageBox(app, 1);
	await app.close();
});

test("saves from the save status when the document has unsaved changes", async () => {
	const folder = await tempDir("save-status");
	const path = join(folder, "not.md");
	await writeFile(path, "Bir\n");
	const { app, page, errors } = await launch({ args: [path] });
	await expect(status(page)).toHaveText("Saved");
	await page.locator("#editor p").first().click();
	await page.keyboard.press("End");
	await page.keyboard.type(" iki");
	await expect(status(page)).toHaveText("Unsaved");
	await expect(status(page)).toHaveAttribute("title", /Click to save/);
	await status(page).click();
	await expect(status(page)).toHaveText("Saved");
	expect(await readFile(path, "utf8")).toBe("Bir iki\n");
	expect(errors).toEqual([]);
	await app.close();
});

test("picks a colour palette in the settings, or the user's own colours", async () => {
	const { app, page, userData, errors } = await launch();
	const accent = () =>
		page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue("--app-accent").trim(),
		);
	expect(await accent()).toBe("#0f4e4a");
	await clickMenu(app, "File", "Settings…");
	await openSettingsPage(page.locator(".settings-dialog"), "interface");
	const block = page.locator('.settings-dialog [data-block="palette"]');
	await expect(block.locator(".palette-swatch")).toHaveCount(11);
	await block.locator('[data-palette="forest"]').click();
	await expect(block.locator('[data-palette="forest"]')).toHaveAttribute("aria-checked", "true");
	await expect.poll(accent).toBe("#2f6b34");
	// The user's own colours show once they are chosen, starting from the palette in use.
	const color = block.locator('input[data-token="accent"][data-side="light"]');
	await expect(color).toBeHidden();
	await block.locator('[data-palette="custom"]').click();
	await expect(color).toHaveValue("#2f6b34");
	await color.evaluate((input: HTMLInputElement) => {
		input.value = "#aa3300";
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});
	await expect(block.locator('[data-palette="custom"]')).toHaveAttribute("aria-checked", "true");
	await expect.poll(accent).toBe("#aa3300");
	await expect
		.poll(async () => {
			const stored = JSON.parse(await readFile(join(userData, "settings.json"), "utf8"));
			return [stored.settings.palette, stored.settings.paletteCustom.light.accent];
		})
		.toEqual(["custom", "#aa3300"]);
	await block.getByRole("button", { name: "Back to Kalem's colours" }).click();
	await expect.poll(accent).toBe("#0f4e4a");
	expect(errors).toEqual([]);
	await app.close();
});
