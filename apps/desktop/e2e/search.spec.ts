import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { clickMenu, launch, stubOpenDialog, tempDir } from "./launch.js";

const JAVA = [
	"package com.example.ticket;",
	"",
	"public class GetTicketDataOperation extends AbstractOperation {",
	"",
	"\t@Override",
	"\tpublic void execute() throws Exception {",
	"\t\tTicketItemDataBean bean = (TicketItemDataBean) getCommandLineDTO().get(TICKET_DATA);",
	"\t\ttry {",
	"\t\t\tif (!bean.isPNRTK() && !bean.isEtktNotFound()) {",
	"\t\t\t\tresolveTkPnrFromTrophy(bean);",
	"\t\t\t}",
	"\t\t} finally {",
	"\t\t\tclose();",
	"\t\t}",
	"\t}",
	"",
	"\tprivate void resolveTkPnrFromTrophy(TicketItemDataBean bean) {",
	"\t\tbean.setPnrNumber(lookup(bean.getEmdNumber()));",
	"\t}",
	"}",
	"",
].join("\n");

async function project(): Promise<string> {
	const root = await tempDir("search");
	const files: Record<string, string> = {
		"webapp/src/main/java/com/example/ticket/GetTicketDataOperation.java": JAVA,
		"webapp/src/main/java/com/example/fare/FareQuotationCommand.java":
			"public class FareQuotationCommand extends PnrModificationCommand {\n\tvoid quote() {}\n}\n",
		"webapp/src/main/java/com/example/fare/AvailabilityFareQuotationCommand.java":
			"public class AvailabilityFareQuotationCommand {}\n",
		"webapp/src/main/java/com/example/pay/PaymentValidationService.java":
			"public class PaymentValidationService { // resolveTkPnrFromTrophyCount\n}\n",
		"docs/kurulum.md":
			"# Kurulum\n\nUygulama nasıl kurulur.\n\n## Ödeme ayarları\n\nPaymentValidationService ayarları.\n",
	};
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), text);
	}
	return root;
}

test("Find in Files: options, preview and opening a match at its line", async () => {
	const root = await project();
	const { app, page, errors } = await launch({ settings: { theme: "dark" } });
	await stubOpenDialog(app, [root]);
	await clickMenu(app, "File", "Open Folder…");
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const bridge = (window as unknown as { kalem: { workspaceFiles(): Promise<unknown[]> } })
					.kalem;
				return (await bridge.workspaceFiles()).length;
			}),
		)
		.toBe(5);

	await clickMenu(app, "Edit", "Find in Files…");
	const dialog = page.locator("dialog.find-in-files");
	await expect(dialog).toBeVisible();
	await dialog.locator(".fif-input").fill("resolveTkPnrFromTrophy");
	await expect(dialog.locator(".fif-summary")).toHaveText("3 matches in 2 files");

	await dialog.locator('[data-toggle="wholeWords"]').click();
	await expect(dialog.locator(".fif-summary")).toHaveText("2 matches in 1 files");
	await expect(dialog.locator(".fif-item").first()).toContainText("GetTicketDataOperation.java");
	await expect(dialog.locator(".fif-code-line.is-current")).toContainText(
		"resolveTkPnrFromTrophy(bean);",
	);

	await page.keyboard.press("ArrowDown");
	await expect(dialog.locator(".fif-code-line.is-current .fif-gutter")).toHaveText("17");
	await page.screenshot({ path: "test-results/find-in-files.png" });

	await dialog.locator(".fif-input").fill("get\\w+Number");
	await page.keyboard.press("Alt+X");
	await expect(dialog.locator('[data-toggle="regex"]')).toHaveAttribute("aria-pressed", "true");
	await expect(dialog.locator(".fif-summary")).toHaveText("1 matches in 1 files");
	await expect(dialog.locator(".fif-item mark")).toHaveText("getEmdNumber");
	await page.keyboard.press("Alt+X");
	await expect(dialog.locator('[data-toggle="regex"]')).toHaveAttribute("aria-pressed", "false");
	await dialog.locator(".fif-input").fill("resolveTkPnrFromTrophy");
	await expect(dialog.locator(".fif-summary")).toHaveText("2 matches in 1 files");

	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect(dialog).toBeHidden();
	const selected = () =>
		page.evaluate(() => {
			const area = document.querySelector<HTMLTextAreaElement>(".desk:not([hidden]) textarea");
			if (area === null) return null;
			const before = area.value.slice(0, area.selectionStart);
			return {
				line: before.split("\n").length,
				text: area.value.slice(area.selectionStart, area.selectionEnd),
			};
		});
	await expect.poll(selected).toEqual({ line: 17, text: "resolveTkPnrFromTrophy" });
	expect(errors).toEqual([]);
	await app.close();
});

test("Search Everywhere: double Shift, fuzzy file names, tabs and text", async () => {
	const root = await project();
	const { app, page, errors } = await launch({ settings: { theme: "dark" } });
	await stubOpenDialog(app, [root]);
	await clickMenu(app, "File", "Open Folder…");
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const bridge = (window as unknown as { kalem: { workspaceFiles(): Promise<unknown[]> } })
					.kalem;
				return (await bridge.workspaceFiles()).length;
			}),
		)
		.toBe(5);

	await page.locator("body").click();
	await page.keyboard.press("Shift");
	await page.keyboard.press("Shift");
	const dialog = page.locator("dialog.search-everywhere");
	await expect(dialog).toBeVisible();
	await expect(dialog.locator('.se-tab[aria-selected="true"]')).toHaveText("All");

	await dialog.locator(".palette-input").fill("fqc");
	const first = dialog.locator(".palette-item").first();
	await expect(first).toContainText("FareQuotationCommand.java");
	await expect(first.locator("mark")).toHaveText(["F", "Q", "C"]);

	await dialog.locator(".palette-input").fill("payment");
	await expect(dialog.locator(".palette-section")).toHaveText(["Files", "Text"]);
	await expect(dialog.locator(".se-text").first()).toContainText("PaymentValidationService");
	await page.screenshot({ path: "test-results/search-everywhere.png" });

	await page.keyboard.press("Tab");
	await expect(dialog.locator('.se-tab[aria-selected="true"]')).toHaveText("Files");
	await page.keyboard.press("Tab");
	await expect(dialog.locator('.se-tab[aria-selected="true"]')).toHaveText("Headings");
	await dialog.locator(".palette-input").fill("ödeme");
	await expect(dialog.locator(".palette-item").first()).toContainText("Ödeme ayarları");

	await page.keyboard.press("Shift");
	await page.keyboard.press("Shift");
	await expect(dialog.locator('.se-tab[aria-selected="true"]')).toHaveText("All");

	await dialog.locator(".palette-input").fill("gtdo");
	await expect(dialog.locator(".palette-item").first()).toContainText(
		"GetTicketDataOperation.java",
	);
	await page.keyboard.press("Enter");
	await expect(dialog).toBeHidden();
	await expect(
		page.locator(".doc-tab.is-active, .doc-tab[aria-selected='true']").first(),
	).toContainText("GetTicketDataOperation.java");
	expect(errors).toEqual([]);
	await app.close();
});
