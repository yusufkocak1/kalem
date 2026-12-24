import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { clickMenu, launch, stubSaveDialog, tempDir } from "./launch.js";
import { shot } from "./shots.js";

const line = (page: Page, text: string) =>
	page.locator("#editor .kalem-block", { hasText: text }).last();

/** Opens the `/` menu in an empty last line and picks what `query` finds first. */
async function slash(page: Page, query: string): Promise<void> {
	await page.keyboard.type(`/${query}`);
	await expect(page.locator(".kalem-slash:visible [role=option]").first()).toBeVisible();
	await page.keyboard.press("Enter");
	await expect(page.locator(".kalem-slash:visible")).toHaveCount(0);
}

test("a formula in a line is drawn, shows its LaTeX under the caret, and is saved as it was", async () => {
	const folder = await tempDir("formul");
	const file = join(folder, "formul.md");
	const text =
		"# Enerji\n\nKütle $E = mc^2$ ile, $a_1 * b_1 * c_1$ de öyle. Fiyat $5 ile $10 arası.\n\nSon satır\n";
	await writeFile(file, text);
	const { app, page, errors } = await launch({ args: [file] });
	const formulas = page.locator("#editor .inline-math");
	await expect(formulas).toHaveCount(2);
	await expect(formulas.first()).toHaveAttribute("data-state", "ready");
	await expect(formulas.first()).toHaveCSS("display", "inline-block");
	await expect(formulas.first()).toHaveText("$E = mc^2$");
	await shot(page, "formul-satirda");

	await formulas.first().click();
	await expect(formulas.first()).toHaveAttribute("data-open", "");
	await shot(page, "formul-acik");
	await line(page, "Son satır").click();
	await expect(formulas.first()).not.toHaveAttribute("data-open", "");

	// Written by hand: drawn once the caret is out of it.
	await page.keyboard.press("End");
	await page.keyboard.type(" ve $\\frac{1}{2}$ de");
	await expect(formulas).toHaveCount(3);
	await expect(formulas.last()).toHaveAttribute("data-state", "ready");
	await clickMenu(app, "File", "Save");
	await expect
		.poll(() => readFile(file, "utf8"))
		.toBe(text.replace("Son satır", "Son satır ve $\\frac{1}{2}$ de"));

	const html = join(folder, "formul.html");
	await stubSaveDialog(app, html);
	await clickMenu(app, "File", "Export", "HTML…");
	await expect.poll(() => readFile(html, "utf8").catch(() => "")).toContain("<math");
	expect(await readFile(html, "utf8")).toContain("$5 ile $10");
	expect(errors).toEqual([]);
	await app.close();
});

test("the / menu inserts a table of contents that follows the headings, a formula, a date and a template", async () => {
	const folder = await tempDir("ekle");
	const file = join(folder, "belge.md");
	await writeFile(file, "# Belge\n\nGiriş\n\n## Kapsam\n\nMetin\n\n### Ayrıntı\n\nSon\n");
	const { app, page, errors } = await launch({ args: [file] });
	const saved = async () => {
		await clickMenu(app, "File", "Save");
		return readFile(file, "utf8");
	};
	await line(page, "Giriş").click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await slash(page, "contents");
	await expect(page.locator('#editor a[href="#kapsam"]')).toBeVisible();
	await expect.poll(saved).toContain("- [Kapsam](#kapsam)\n  - [Ayrıntı](#ayrıntı)\n");

	// The table follows a heading that is written anew.
	await page.locator("#editor h2", { hasText: "Kapsam" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" ve Sınır");
	await expect(page.locator('#editor a[href="#kapsam-ve-sınır"]')).toBeVisible();
	// Typing goes on where it was.
	await page.keyboard.type("lar");
	await expect(page.locator("#editor h2")).toHaveText("Kapsam ve Sınırlar");
	await expect(page.locator('#editor a[href="#kapsam-ve-sınırlar"]')).toBeVisible();
	await shot(page, "icindekiler");

	await page.locator("#editor p", { hasText: "Son" }).click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await slash(page, "date");
	await page.keyboard.press("Enter");
	await slash(page, "formula");
	await page.keyboard.type("y^3");
	await expect.poll(saved).toContain("$y^3$");
	await expect.poll(saved).toContain(String(new Date().getFullYear()));

	await line(page, "$y^3$").click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await slash(page, "template");
	const picker = page.locator("dialog.template-picker");
	await expect(picker).toBeVisible();
	await picker.locator(".template-item").first().click();
	await expect(picker).toBeHidden();
	const before = (await readFile(file, "utf8")).length;
	await expect.poll(async () => (await saved()).length).toBeGreaterThan(before + 100);
	expect(errors).toEqual([]);
	await app.close();
});
