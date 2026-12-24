import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
	clickMenu,
	launch,
	recordMessageBoxes,
	showPane,
	stubOpenDialog,
	tempDir,
} from "./launch.js";
import { shot } from "./shots.js";

test("a file dragged to another folder in the tree moves there, its links and pictures with it", async () => {
	const folder = await tempDir("tasi");
	await mkdir(join(folder, "docs", "eski"), { recursive: true });
	await mkdir(join(folder, "plan.assets"));
	await writeFile(join(folder, "docs", "eski", "not.md"), "Not\n");
	await writeFile(join(folder, "plan.assets", "x.txt"), "x");
	await writeFile(join(folder, "plan.md"), "Plan [oku](oku.md) [ek](plan.assets/x.txt)\n");
	await writeFile(join(folder, "oku.md"), "Oku [plan](plan.md)\n");
	const { app, page, errors } = await launch({
		args: [join(folder, "plan.md"), join(folder, "oku.md")],
	});
	await stubOpenDialog(app, [folder]);
	await clickMenu(app, "File", "Open Folder…");
	await showPane(page, "files");
	const row = (name: string) =>
		page.locator(".files-item", { has: page.getByText(name, { exact: true }) });
	await expect(row("docs")).toBeVisible();

	const asked = await recordMessageBoxes(app, 0);
	// Held over the closed folder, it opens; the file goes into the one inside it.
	const from = await row("plan.md").boundingBox();
	const over = await row("docs").boundingBox();
	if (from === null || over === null) throw new Error("no rows");
	await page.mouse.move(from.x + 60, from.y + 12);
	await page.mouse.down();
	await page.mouse.move(over.x + 60, over.y + 16, { steps: 4 });
	await page.mouse.move(over.x + 62, over.y + 12);
	await expect(row("docs")).toHaveClass(/is-drop/);
	await expect(row("eski")).toBeVisible();
	const inner = await row("eski").boundingBox();
	if (inner === null) throw new Error("no row");
	await page.mouse.move(inner.x + 60, inner.y + 12, { steps: 3 });
	await expect(row("eski")).toHaveClass(/is-drop/);
	await shot(page, "surukle");
	await page.mouse.up();

	const at = (...parts: string[]) => join(folder, "docs", "eski", ...parts);
	await expect.poll(() => readdir(at()).then((names) => names.sort())).toContain("plan.md");
	expect(await asked()).toEqual(["Move “plan.md” to “docs/eski”?"]);
	await expect
		.poll(() => readFile(at("plan.md"), "utf8"))
		.toBe("Plan [oku](../../oku.md) [ek](plan.assets/x.txt)\n");
	await expect
		.poll(() => readFile(join(folder, "oku.md"), "utf8"))
		.toBe("Oku [plan](docs/eski/plan.md)\n");
	expect(await readFile(at("plan.assets", "x.txt"), "utf8")).toBe("x");
	await expect(row("plan.md")).toHaveClass(/selected/);

	// Its tab goes on saving to the new place.
	await page.locator(".doc-tab", { hasText: "plan" }).click();
	await page.locator("#editor p:visible", { hasText: "Plan" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" sonra");
	await clickMenu(app, "File", "Save");
	await expect.poll(() => readFile(at("plan.md"), "utf8")).toContain("sonra");
	expect(errors).toEqual([]);
	await app.close();
});
