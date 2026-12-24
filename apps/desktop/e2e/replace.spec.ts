import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clickMenu, launch, recordMessageBoxes, stubOpenDialog, tempDir } from "./launch.js";
import { shot } from "./shots.js";

test("replace in a code file: one, all, with groups, undone as one edit", async () => {
	const folder = await tempDir("degistir");
	const file = join(folder, "Order.java");
	await writeFile(join(folder, "a.md"), "# A\n");
	await writeFile(file, "class Order {\n\tint total;\n\tint Total;\n\tint totals;\n}\n");
	const { app, page, errors } = await launch({ args: [join(folder, "a.md")] });
	await stubOpenDialog(app, [file]);
	await clickMenu(app, "File", "Open…");
	const code = page.locator(".code-text:visible");
	await expect(code).toContainText("class Order");

	await clickMenu(app, "Edit", "Replace…");
	const bar = page.locator(".text-view-find:visible");
	const [find, by] = [bar.getByLabel("Find", { exact: true }), bar.getByLabel("Replace with")];
	await find.fill("total");
	await expect(bar.locator(".text-view-find-count")).toHaveText("1 of 3");
	await by.fill("sum");
	await by.press("Enter");
	await expect(code).toContainText("int sum;");
	await expect(bar.locator(".text-view-find-count")).toHaveText("1 of 2");
	await expect(by).toBeFocused();
	await shot(page, "kodda-degistir");

	await bar.locator('[data-toggle="regex"]').click();
	await find.fill("int (\\w+);");
	await by.fill("long $1Value;");
	await bar.getByRole("button", { name: "Replace All" }).click();
	await expect(code).toContainText("long sumValue;");
	await expect(code).toContainText("long totalsValue;");
	await expect(bar.locator(".text-view-find-count")).toHaveText("3 replaced");
	await code.press("Control+z");
	await expect(code).toContainText("int sum;");
	await expect(code).toContainText("int totals;");

	await find.fill("(");
	await expect(bar.locator(".text-view-find-count")).toHaveText("No matches");
	await bar.locator('[data-toggle="regex"]').click();
	await clickMenu(app, "File", "Save");
	await expect.poll(() => readFile(file, "utf8")).toContain("\tint sum;\n");
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(errors).toEqual([]);
	await app.close();
});

test("replace in files: one, all after asking, files with unsaved text left out, and undo", async () => {
	const folder = await tempDir("topluca");
	const read = (name: string) => readFile(join(folder, name), "utf8");
	await writeFile(join(folder, "A.java"), "class A { Fee fee; Fee other; }\n");
	await writeFile(join(folder, "b.md"), "# Fee\n\nThe Fee is here.\n");
	await writeFile(join(folder, "c.md"), "Unsaved Fee\n");
	const { app, page, errors } = await launch({
		args: [join(folder, "b.md"), join(folder, "c.md")],
	});
	await stubOpenDialog(app, [folder]);
	await clickMenu(app, "File", "Open Folder…");
	await page.locator("#editor p", { hasText: "Unsaved" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" text");
	await expect(page.locator(".save-status")).toHaveText("Unsaved");

	const asked = await recordMessageBoxes(app, 0);
	await clickMenu(app, "Edit", "Replace in Files…");
	const dialog = page.locator(".find-in-files");
	await dialog.getByLabel("Find in Files").first().fill("Fee");
	await dialog.locator('[data-toggle="matchCase"]').click();
	const summary = dialog.locator(".fif-summary");
	await expect(summary).toHaveText("5 matches in 3 files");
	await dialog.getByLabel("Replace with").fill("Price");
	await expect(dialog.locator(".fif-line ins").first()).toHaveText("Price");
	await shot(page, "dosyalarda-degistir");

	await dialog.getByLabel("Replace with").press("Enter");
	await expect.poll(() => read("A.java")).toBe("class A { Price fee; Fee other; }\n");
	await expect(summary).toHaveText("4 matches in 3 files");
	expect(await asked()).toEqual([]);

	await dialog.getByRole("button", { name: "Replace All" }).click();
	await expect(dialog.locator(".fif-done")).toContainText("4 matches replaced.");
	await expect(dialog.locator(".fif-done")).toContainText("“c.md” was left out");
	expect(await asked()).toEqual(["Replace 3 matches in 2 files?"]);
	expect(await read("A.java")).toBe("class A { Price fee; Price other; }\n");
	expect(await read("b.md")).toBe("# Price\n\nThe Price is here.\n");
	expect(await read("c.md")).toBe("Unsaved Fee\n");
	await shot(page, "dosyalarda-degisti");

	await dialog.getByRole("button", { name: "Undo" }).click();
	await expect(dialog.locator(".fif-done")).toContainText("2 files are as they were.");
	expect(await read("A.java")).toBe("class A { Fee fee; Fee other; }\n");
	expect(await read("b.md")).toBe("# Fee\n\nThe Fee is here.\n");
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await page.locator(".doc-tab", { hasText: "b" }).first().click();
	await expect(page.locator("#editor h1:visible")).toHaveText("Fee");
	expect(errors).toEqual([]);
	await recordMessageBoxes(app, 1);
	await app.close();
});
