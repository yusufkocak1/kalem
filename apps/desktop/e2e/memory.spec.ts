import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeClaude } from "./fake-claude.js";
import {
	clickMenu,
	launch,
	openSettingsPage,
	stubMessageBox,
	stubOpenDialog,
	stubSaveDialog,
	tempDir,
} from "./launch.js";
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
	await openSettingsPage(page.locator(".settings-dialog"), "memory");
	const editor = page.locator(".settings-dialog .memory-editor");
	await editor.scrollIntoViewIfNeeded();

	// The old work context goes into a card, always told in full.
	await editor.getByRole("button", { name: "Karta taşı", exact: true }).click();
	const moved = editor.locator('.memory-card[data-card="work-context"]');
	await expect(moved.getByLabel("Kart başlığı")).toHaveValue("Çalışma bağlamı");
	await expect(moved).toHaveAttribute("data-pinned", "");

	// A new card for the tests, pinned; a password written in it is refused.
	await editor.getByRole("button", { name: "Kart ekle", exact: true }).click();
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

test("memory learns: /hatirla keeps a note, the assistant proposes one, a password becomes a secret, and memory is shared", async () => {
	const folder = await tempDir("memory-learn");
	const doc = join(folder, "test.md");
	await writeFile(doc, "# Testler\n");
	const claude = await fakeClaude(
		folder,
		[
			["Şifre de", "Şifreyi sır olarak sakladım."],
			["", "Not edildi."],
		],
		[
			{
				name: "memory_propose",
				input: {
					title: "Test ortamı",
					text: "UI testleri https://test.siparis.example.com adresinde koşulur.",
					servers: ["playwright"],
					reason: "İki kez söylediniz",
				},
				when: "adresinde koşuyoruz",
			},
			{
				name: "memory_propose",
				input: { title: "Giriş", text: "Kullanıcı qa.user, şifre: Gizli-42!" },
				when: "Şifre de",
			},
		],
	);
	const { page, app, userData, errors } = await launch({
		args: [doc],
		settings: {
			language: "tr",
			assistant: true,
			assistantMcpServers: [
				{
					name: "playwright",
					transport: "stdio",
					command: "node",
					args: ["-e", ""],
					env: {},
					url: "",
					headers: {},
					tools: [],
					purpose: "",
					preset: "",
					enabled: false,
					keepAlive: false,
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

	// The user says it themselves: kept at once.
	await pane
		.locator(".assistant-input")
		.fill("/hatirla Servis adları her zaman kebab-case yazılır.");
	await pane.locator(".assistant-input").press("Enter");
	await expect(
		page.getByText("Hatırlayacağım: Servis adları her zaman kebab-case yazılır."),
	).toBeVisible();

	// The assistant proposes one: kept once the user says so.
	await pane
		.locator(".assistant-input")
		.fill("Testleri test.siparis.example.com adresinde koşuyoruz, bunu tekrar söylüyorum");
	await pane.locator(".assistant-input").press("Enter");
	const card = pane.locator(".assistant-approval").last();
	await expect(card).toContainText("Bunu hatırlayayım mı? Test ortamı");
	await expect(card).toContainText("Nerede: playwright");
	await shot(page, "memory-propose");
	await card.getByRole("button", { name: "Uygula" }).click();
	await expect(pane.locator(".assistant-assistant").last()).toContainText("Not edildi.");

	// A password is not kept as a note: it is typed on a form, and kept as a secret.
	await pane.locator(".assistant-input").fill("Şifre de Gizli-42!, onu da hatırla");
	await pane.locator(".assistant-input").press("Enter");
	const form = pane.locator(".assistant-approval").last();
	await expect(form).toContainText("Bu not olarak değil, sır olarak saklansın mı?");
	await form.getByLabel("Ad").fill("TEST_PASSWORD");
	await form.getByLabel("Değer").fill("Gizli-42!");
	await shot(page, "memory-secret-form");
	await form.getByRole("button", { name: "Kaydet" }).click();
	await expect(pane.locator(".assistant-assistant").last()).toContainText(
		"Şifreyi sır olarak sakladım.",
	);

	const stored = await readFile(join(userData, "settings.json"), "utf8");
	expect(stored).toContain("Servis adları her zaman kebab-case yazılır.");
	expect(stored).toContain("UI testleri https://test.siparis.example.com adresinde koşulur.");
	expect(stored).toContain("TEST_PASSWORD");
	expect(stored).not.toContain("Gizli-42!");
	const calls = await claude.calls();
	const secretCall = calls.find((call) => call.prompt.includes("Şifre de"));
	expect(JSON.stringify(secretCall?.tools)).toContain("{{secret:TEST_PASSWORD}}");
	expect(JSON.stringify(secretCall?.tools)).not.toContain("Kept as the user's note");

	// Shared with the environments: the secret goes by name only.
	const shared = join(folder, "kalem-memory.json");
	await stubSaveDialog(app, shared);
	await clickMenu(app, "Dosya", "Ayarlar…");
	await openSettingsPage(page.locator(".settings-dialog"), "memory");
	const editor = page.locator(".settings-dialog .memory-editor");
	await editor.scrollIntoViewIfNeeded();
	await editor.getByLabel("Ortamlarla birlikte", { exact: false }).check();
	await editor.getByRole("button", { name: "Paylaş…" }).click();
	await expect(editor.locator(".memory-share p")).toContainText("kalem-memory.json");
	const file = await readFile(shared, "utf8");
	expect(file).toContain('"kalem": "kalem-memory"');
	expect(file).toContain("TEST_PASSWORD");
	expect(file).not.toContain("Gizli-42!");
	await shot(page, "memory-share");

	// A teammate's file comes in: what is new is added, nothing removed.
	const teammate = join(folder, "ekip.json");
	await writeFile(
		teammate,
		JSON.stringify({
			kalem: "kalem-memory",
			version: 1,
			cards: [{ id: "deploy", title: "Yayın", text: "Yayın her cuma 16:00'da." }],
			environments: [],
		}),
	);
	await stubOpenDialog(app, [teammate]);
	await stubMessageBox(app, 0);
	await editor.getByRole("button", { name: "Paylaşılan dosyayı al…" }).click();
	await expect(editor.locator(".memory-share p")).toContainText(
		"Alındı: 1 eklendi, 0 güncellendi.",
	);
	await expect(editor.locator(".memory-card")).toHaveCount(3);
	expect(errors).toEqual([]);
	await app.close();
});
