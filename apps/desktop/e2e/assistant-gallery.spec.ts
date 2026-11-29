import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeClaude, REPLY } from "./fake-claude.js";
import { launch, tempDir } from "./launch.js";
import { shot } from "./shots.js";

test.skip(process.platform === "win32", "The stand-in CLIs are Unix scripts.");

const themes = ["light", "dark"] as const;

for (const theme of themes) {
	test(`gallery: chat, ${theme}`, async () => {
		const folder = await tempDir("gallery-chat");
		const doc = join(folder, "analiz.md");
		await writeFile(
			doc,
			"# Sipariş İptali\n\n## Amaç ve Kapsam\n\nİptal hızlı yapılmalı.\n\n## Kabul Kriterleri\n\nKullanıcı iptal eder.\n",
		);
		const claude = await fakeClaude(
			folder,
			[
				[
					"Tablo",
					"## Özet\n\nBelgede **iki** açık nokta var:\n\n1. İptal süresi ölçülemez.\n2. Kargodaki sipariş belirsiz.\n\n| Kriter | Durum |\n|---|---|\n| Süre | Eksik |\n| Kapsam | Var |\n\n```js\nconst limit = 2000;\n```\n\n> Önerim: süreyi saniyeyle yaz.",
				],
				["", REPLY],
			],
			[{ name: "settings_find", input: { query: "tema" } }],
		);
		const { app, page } = await launch({
			args: [doc],
			settings: { assistant: true, theme },
			env: { KALEM_CLAUDE: claude.path },
		});
		await page.setViewportSize({ width: 1280, height: 860 });
		const pane = page.locator(".assistant");
		await expect(pane.locator(".assistant-empty")).toBeVisible();
		await page.waitForTimeout(400);
		await shot(pane, `${theme}-01-empty`);
		await pane.locator(".assistant-mode").click();
		await page.waitForTimeout(200);
		await shot(page, `${theme}-02-mode-picker`);
		await page.keyboard.press("Escape");
		const input = pane.locator(".assistant-input");
		await input.fill("Tablo ile özetle");
		await input.press("Enter");
		await expect(pane.locator(".assistant-assistant .assistant-markdown").first()).toBeVisible();
		await input.fill("Onay sürecini çiz");
		await input.press("Enter");
		await expect(pane.locator(".assistant-assistant")).toHaveCount(2);
		await expect(pane.locator(".assistant-diagram img")).toBeVisible();
		await page.waitForTimeout(400);
		await shot(pane, `${theme}-03-conversation`);
		await pane.locator(".assistant-log").evaluate((log) => {
			log.scrollTop = 0;
		});
		await shot(pane, `${theme}-04-conversation-top`);
		await pane.getByRole("button", { name: "Add files or folders to the chat" }).click();
		await page.waitForTimeout(200);
		await shot(pane, `${theme}-05-add-menu`);
		await page.keyboard.press("Escape");
		await input.fill("/");
		await page.waitForTimeout(300);
		await shot(pane, `${theme}-06-slash`);
		await input.fill("");
		await pane.getByRole("button", { name: "Connection settings" }).click();
		await page.waitForTimeout(300);
		await shot(pane, `${theme}-07-connection`);
		await shot(page, `${theme}-00-window`);
		await app.close();
	});

	test(`gallery: review, ${theme}`, async () => {
		const folder = await tempDir("gallery-review");
		const doc = join(folder, "iptal.md");
		await writeFile(
			doc,
			"# Sipariş İptali\n\n## Amaç ve Kapsam\n\nİptal hızlı yapılmalı.\n\n## Fonksiyonel Gereksinimler\n\n### FR-01: İptal\n\nKullanıcı iptal eder.\n",
		);
		const claude = await fakeClaude(folder, "İnceleme bitti: 2 sorun önemli.", [
			{ name: "analysis_lint", input: {} },
			{
				name: "report_findings",
				input: {
					findings: [
						{
							severity: "high",
							kind: "ambiguity",
							section: "Amaç ve Kapsam",
							quote: "İptal hızlı yapılmalı.",
							problem: "Ölçülemez.",
							suggestion: "İptal 2 saniye içinde onaylanmalı.",
						},
						{
							severity: "medium",
							kind: "missing",
							section: "FR-01: İptal",
							quote: "",
							problem: "Kargodaki sipariş belirsiz.",
							question: "Kargodaki sipariş iptal edilebilir mi?",
						},
					],
				},
			},
		]);
		const { app, page } = await launch({
			args: [doc],
			settings: { assistant: true, theme },
			env: { KALEM_CLAUDE: claude.path },
		});
		await page.setViewportSize({ width: 1280, height: 860 });
		const pane = page.locator(".assistant");
		await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9 (Claude Code)");
		await pane.locator(".assistant-mode").click();
		await pane.locator('.assistant-mode-item[data-mode="review"]').click();
		await pane.locator(".assistant-input").fill("İncele");
		await pane.locator(".assistant-input").press("Enter");
		await expect(pane.locator('.assistant-review [data-finding="F-01"]')).toBeVisible();
		await page.waitForTimeout(400);
		await shot(pane, `${theme}-10-review`);
		await shot(page, `${theme}-11-review-window`);
		await app.close();
	});

	test(`gallery: approvals, ${theme}`, async () => {
		const folder = await tempDir("gallery-approval");
		const claude = await fakeClaude(folder, "Koyu temaya geçtim.", [
			{ name: "settings_find", input: { query: "koyu tema" } },
			{
				name: "settings_set",
				input: { changes: [{ key: "theme", value: "dark" }], reason: "koyu tema" },
			},
			{ name: "pane_move", input: { pane: "files", place: "bottom" } },
		]);
		const { app, page } = await launch({
			settings: { assistant: true, theme },
			env: { KALEM_CLAUDE: claude.path },
		});
		await page.setViewportSize({ width: 1280, height: 860 });
		const pane = page.locator(".assistant");
		await pane.locator(".assistant-input").fill("Koyu temaya geç, dosyaları alta al");
		await pane.locator(".assistant-input").press("Enter");
		const card = pane.locator(".assistant-approval").first();
		await expect(card).toContainText(/Change/);
		await page.waitForTimeout(400);
		await shot(pane, `${theme}-20-approval`);
		await card.getByRole("button", { name: "Allow" }).click();
		const second = pane.locator(".assistant-approval:has(.assistant-approval-actions)");
		if (theme === "light") await second.getByRole("button", { name: "Deny" }).click();
		await expect(pane.locator(".assistant-assistant .assistant-markdown").last()).toContainText(
			"Koyu",
		);
		await page.waitForTimeout(400);
		await shot(pane, `${theme}-21-approval-done`);
		await app.close();
	});
}
