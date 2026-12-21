import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeClaude } from "./fake-claude.js";
import { clickMenu, launch, tempDir } from "./launch.js";
import { shot } from "./shots.js";

test.skip(process.platform === "win32", "The stand-in CLIs are Unix scripts.");

test("memory cards: kept in Settings, told by scope, read when needed; a password is refused", async () => {
	const folder = await tempDir("memory");
	const doc = join(folder, "test.md");
	await writeFile(doc, "# Testler\n\nİptal akışı.\n");
	const claude = await fakeClaude(folder, "Tamam.", [
		{ name: "memory_read", input: { id: "review-rules" } },
	]);
	const { page, app, userData, errors } = await launch({
		args: [doc],
		settings: {
			language: "tr",
			assistant: true,
			assistantContext: "Sürüm her cuma çıkar.",
			assistantMemory: [
				{
					id: "review-rules",
					title: "İnceleme kuralları",
					text: "Her kabul kriterinde ölçülebilir bir sayı olmalı.",
					scope: { modes: ["ask", "review"] },
				},
			],
		},
		env: { KALEM_CLAUDE: claude.path },
	});
	if (process.env.KALEM_SHOTS) {
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 980));
	}
	const pane = page.locator(".assistant");
	await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9 (Claude Code)");

	await clickMenu(app, "Dosya", "Ayarlar…");
	await page.locator('.settings-dialog [data-category="assistant"]').click();
	const editor = page.locator(".settings-dialog .memory-editor");
	await editor.scrollIntoViewIfNeeded();

	// The old work context goes into a card, always told in full.
	await editor.getByRole("button", { name: "Karta taşı", exact: true }).click();
	const moved = editor.locator('.memory-card[data-card="work-context"]');
	await expect(moved.getByLabel("Kart başlığı")).toHaveValue("Çalışma bağlamı");
	await expect(moved).toHaveAttribute("data-pinned", "");

	// A new card for the tests, pinned; a password written in it is refused.
	await editor.getByRole("button", { name: "+ Kart ekle", exact: true }).click();
	const card = editor.locator(".memory-card").last();
	await card.getByLabel("Kart başlığı").fill("UI testleri");
	await card.getByLabel("Kart başlığı").press("Tab");
	await card.getByLabel("Hatırlanacak olan").fill("Test kullanıcısı qa.user, şifre: Gizli-42!");
	await card.getByLabel("Hatırlanacak olan").press("Tab");
	await expect(card.locator(".memory-refused")).toContainText("Kaydedilmedi");
	await card
		.getByLabel("Hatırlanacak olan")
		.fill("Testleri ortamın BASE_URL adresinde koş; AUTH=none ise giriş ekranı yoktur.");
	await card.getByLabel("Hatırlanacak olan").press("Tab");
	await expect(editor.locator(".memory-refused")).toHaveCount(0);
	const testsCard = editor.locator(".memory-card").last();
	await testsCard.getByLabel("Her zaman tam metnini söyle", { exact: false }).check();
	await testsCard.locator(".memory-where summary").click();
	await testsCard.locator(".memory-chip", { hasText: "Sor" }).locator("input").check();
	await expect(editor.locator(".memory-card").last().locator(".memory-where-now")).toHaveText(
		"Sor",
	);
	await editor.locator(".memory-card").last().scrollIntoViewIfNeeded();
	await shot(page, "memory-settings");

	const stored = await readFile(join(userData, "settings.json"), "utf8");
	expect(stored).not.toContain("Gizli-42!");
	expect(stored).toContain("UI testleri");
	await page.locator('.doc-tab[data-page="settings"] .doc-tab-close').click();

	// A question in "Sor": the pinned cards in full, the review rules by title, read with memory_read.
	await pane.locator(".assistant-mode").click();
	await pane.locator('.assistant-mode-item[data-mode="ask"]').click();
	await pane.locator(".assistant-input").fill("İptal akışını nasıl test edelim?");
	await pane.locator(".assistant-input").press("Enter");
	await expect(pane.locator(".assistant-assistant").last()).toContainText("Tamam.");
	const [first] = await claude.calls();
	const system = first?.args[(first?.args.indexOf("--append-system-prompt") ?? 0) + 1] ?? "";
	expect(system).toContain("## What the user asked you to remember");
	expect(system).toContain("### UI testleri\nTestleri ortamın BASE_URL adresinde koş");
	expect(system).toContain("### Çalışma bağlamı\nSürüm her cuma çıkar.");
	expect(system).toContain("- review-rules: İnceleme kuralları");
	expect(system).not.toContain("Her kabul kriterinde ölçülebilir");
	expect(JSON.stringify(first?.tools)).toContain(
		"Her kabul kriterinde ölçülebilir bir sayı olmalı.",
	);
	expect(errors).toEqual([]);
	await app.close();
});
