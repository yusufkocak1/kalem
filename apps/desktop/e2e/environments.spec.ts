import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeClaude } from "./fake-claude.js";
import { clickMenu, launch, tempDir } from "./launch.js";
import { shot } from "./shots.js";

test.skip(process.platform === "win32", "The stand-in CLIs are Unix scripts.");

test("environments: said once in Settings, told to the model in every chat; a secret only by its name", async () => {
	const folder = await tempDir("environments");
	const doc = join(folder, "test.md");
	await writeFile(doc, "# Testler\n\nİptal akışı.\n");
	const claude = await fakeClaude(folder, "Tamam.");
	const { page, app, userData, errors } = await launch({
		args: [doc],
		settings: {
			language: "tr",
			assistant: true,
			assistantMcpServers: [
				{
					name: "playwright",
					transport: "stdio",
					command: "npx",
					args: ["-y", "@playwright/mcp@latest"],
					env: {},
					url: "",
					headers: {},
					tools: [],
					purpose: "",
					preset: "playwright",
					enabled: true,
					keepAlive: true,
				},
				{
					name: "github",
					transport: "stdio",
					command: "npx",
					args: ["-y", "github-mcp"],
					env: { GITHUB_TOKEN: "ghp_plaintextToken123" },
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
	await expect(page.locator(".status-environment")).toBeHidden();

	await clickMenu(app, "Dosya", "Ayarlar…");
	await page.locator('.settings-dialog [data-category="assistant"]').click();
	const editor = page.locator(".settings-dialog .environment-editor");
	await editor.scrollIntoViewIfNeeded();

	// A token left in plain text in an MCP server's settings is offered to be moved.
	await expect(editor.locator(".environment-plain")).toContainText("github: GITHUB_TOKEN");

	// Two environments: local without sign-in, test with a user and a password.
	await editor.getByRole("button", { name: "+ Ortam ekle" }).click();
	await editor.getByRole("button", { name: "+ Ortam ekle" }).click();
	const cards = editor.locator(".environment-card");
	await expect(cards).toHaveCount(2);
	const local = cards.nth(0);
	await local.getByRole("button", { name: "+ Değişken ekle" }).click();
	await local.getByLabel("BASE_URL değeri").fill("http://localhost:4200");
	await local.getByLabel("BASE_URL değeri").press("Tab");
	await local.getByRole("button", { name: "+ Değişken ekle" }).click();
	await local.locator(".environment-row").nth(1).getByLabel("Ad").fill("AUTH");
	await local.locator(".environment-row").nth(1).getByLabel("Ad").press("Tab");
	await local.getByLabel("AUTH değeri").fill("none");
	await local.getByLabel("AUTH değeri").press("Tab");

	const testCard = editor.locator(".environment-card").nth(1);
	await testCard.getByRole("button", { name: "+ Değişken ekle" }).click();
	await testCard.getByLabel("BASE_URL değeri").fill("https://test.siparis.example.com");
	await testCard.getByLabel("BASE_URL değeri").press("Tab");
	await testCard.getByRole("button", { name: "+ Değişken ekle" }).click();
	await testCard.locator(".environment-row").nth(1).getByLabel("Ad").fill("TEST_USER");
	await testCard.locator(".environment-row").nth(1).getByLabel("Ad").press("Tab");
	await testCard.getByLabel("TEST_USER değeri").fill("qa.otomasyon");
	await testCard.getByLabel("TEST_USER değeri").press("Tab");
	await testCard.getByRole("button", { name: "+ Sır ekle" }).click();
	const secret = testCard.locator('.environment-secret[data-secret="PASSWORD"]');
	await secret.getByLabel("Ad").fill("TEST_PASSWORD");
	await secret.getByLabel("Ad").press("Tab");
	const password = testCard.locator('.environment-secret[data-secret="TEST_PASSWORD"]');
	await password.getByLabel("playwright").check();
	await password.getByLabel("TEST_PASSWORD sırrının değeri").fill("Gizli-Sifre-42!");
	await password.getByRole("button", { name: "Sakla" }).click();
	await expect(password.locator(".environment-state")).toHaveText("saklandı");
	await expect(password.getByLabel("TEST_PASSWORD sırrının değeri")).toHaveValue("");

	// The plain token goes to a secret: the server gets ${secret:…} instead.
	await editor.getByRole("button", { name: "Sırra taşı" }).click();
	await expect(editor.locator(".environment-plain")).toHaveCount(0);
	await editor.getByLabel("Kullanılan ortam").selectOption({ label: "test" });
	await expect(page.locator(".status-environment select option:checked")).toHaveText("Ortam: test");
	// The section draws itself again once the keychain answers: scrolled to once it has.
	await expect(async () => {
		await editor.locator(".environment-card").nth(1).scrollIntoViewIfNeeded({ timeout: 1000 });
	}).toPass();
	await shot(page, "environments-settings");

	// Nothing secret is in the settings file.
	const stored = await readFile(join(userData, "settings.json"), "utf8");
	expect(stored).not.toContain("Gizli-Sifre-42!");
	expect(stored).not.toContain("ghp_plaintextToken123");
	expect(stored).toContain("${secret:GITHUB_TOKEN}");
	expect(stored).toContain("TEST_PASSWORD");

	// The status bar says which environment is in force, and changes it.
	await page.locator('.doc-tab[data-page="settings"] .doc-tab-close').click();
	const chip = page.locator(".status-environment select");
	await expect(chip).toHaveValue(/.+/);
	await expect(chip.locator("option:checked")).toHaveText("Ortam: test");
	await shot(page.locator(".statusbar"), "environments-status");

	// The model is told the environment: variables, and the secret by name only.
	await pane.locator(".assistant-input").fill("İptal akışını test et");
	await pane.locator(".assistant-input").press("Enter");
	await expect(pane.locator(".assistant-assistant").last()).toContainText("Tamam.");
	const [first] = await claude.calls();
	const system = first?.args[(first?.args.indexOf("--append-system-prompt") ?? 0) + 1] ?? "";
	expect(system).toContain("## Environment: test");
	expect(system).toContain("BASE_URL = https://test.siparis.example.com");
	expect(system).toContain("TEST_USER = qa.otomasyon");
	expect(system).toContain("{{secret:TEST_PASSWORD}} — for playwright");
	expect(JSON.stringify(first)).not.toContain("Gizli-Sifre-42!");

	// Switched to local: the next question is told local.
	await chip.selectOption({ label: "Ortam: local" });
	await pane.locator(".assistant-input").fill("Şimdi lokalde");
	await pane.locator(".assistant-input").press("Enter");
	await expect(pane.locator(".assistant-assistant")).toHaveCount(2);
	await expect(pane.locator(".assistant-assistant").last()).toContainText("Tamam.");
	const second = (await claude.calls()).at(-1);
	const local2 = second?.args[(second?.args.indexOf("--append-system-prompt") ?? 0) + 1] ?? "";
	expect(local2).toContain("## Environment: local");
	expect(local2).toContain("AUTH = none");
	expect(errors).toEqual([]);
	await app.close();
});
