import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeCopilot } from "./fake-copilot.js";
import { closeSettings, launch, tempDir } from "./launch.js";
import { shot } from "./shots.js";

test.skip(process.platform === "win32", "The stand-in CLIs are Unix scripts.");

const result = (status: string, summary: string, problem?: string): string =>
	[
		"",
		"```kalem-result",
		JSON.stringify({
			status,
			summary,
			...(problem === undefined ? {} : { findings: [{ severity: "high", problem }] }),
		}),
		"```",
	].join("\n");

test("roles and playbooks are the user's: one is added in Settings, put in a playbook, and the team runs it", async () => {
	const folder = await tempDir("team-own");
	const doc = join(folder, "odeme.md");
	await writeFile(doc, "# Ödeme\n\nKullanıcı kartla öder.\n");
	const copilot = await fakeCopilot(folder, [
		["## Your role: Takım şefi", "Özet: tasarım güvenli, kabul kriterleri test edildi."],
		["## Your role: QA uzmanı", `Test ettim.${result("done", "5/5 kabul kriteri karşılanıyor.")}`],
		["Round 2", `Düzelttim.${result("done", "Kart verisini maskeleyen katmanı ekledim.")}`],
		[
			"maskeleyen katmanı ekledim",
			`Denetledim.${result("done", "Kart verisi artık loglarda görünmüyor.")}`,
		],
		[
			"## Your role: Güvenlik denetçisi",
			`Bir açık var.${result("needs_changes", "Kart numarası loglara yazılıyor.", "Kart numarası maskelenmeden loglanıyor")}`,
		],
		["## Your role: Mimar", `Tasarladım.${result("done", "Ödeme akışının mimarisini yazdım.")}`],
		["", "?"],
	]);
	const { page, app, errors } = await launch({
		args: [doc],
		settings: {
			language: "tr",
			assistant: true,
			assistantOrchestration: {
				classes: {},
				lead: "sef",
				roles: [
					{
						id: "sef",
						name: "Takım şefi",
						mode: "ask",
						binding: "",
						instructions: "Ekibi yönetirsin.",
					},
					{
						id: "mimar",
						name: "Mimar",
						mode: "write",
						binding: "",
						instructions: "Çözümün mimarisini tasarlarsın.",
					},
					{
						id: "guvenlik",
						name: "Güvenlik denetçisi",
						mode: "review",
						binding: "",
						instructions: "Tasarımı OWASP'a göre denetlersin.",
					},
				],
				playbooks: [
					{
						id: "guvenli-tasarim",
						name: "Güvenli tasarım",
						description: "Mimar tasarlar, güvenlik denetçisi denetler.",
						nodes: [
							{ id: "tasarla", role: "mimar", task: "Ödeme akışını tasarla." },
							{
								id: "denetle",
								role: "guvenlik",
								task: "Tasarımı denetle.",
								onChanges: "tasarla",
							},
						],
						doneWhen: ["Güvenlik denetimi temiz."],
						maxLoops: 2,
						maxTokens: 0,
						approvePlan: true,
						strategy: "fixed",
					},
				],
			},
		},
		env: { KALEM_COPILOT: copilot.path, KALEM_CLAUDE: join(folder, "none") },
	});
	if (process.env.KALEM_SHOTS) {
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 980));
	}
	const pane = page.locator(".assistant");
	await pane.getByRole("button", { name: "Bağlantı ayarları" }).click();
	await pane.locator(".assistant-settings").getByLabel("Hizmet").selectOption("copilot");
	await pane.locator(".assistant-settings").getByRole("button", { name: "Kaydet" }).click();
	await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9-copilot");

	// Settings: a role of the user's, added and named there.
	await pane.locator(".assistant-mode").click();
	await pane.locator(".assistant-mode-customize").click();
	const editor = page.locator(".settings-dialog .team-editor");
	await editor.scrollIntoViewIfNeeded();
	await expect(editor.locator(".team-row[data-role]")).toHaveCount(3);
	await editor.getByRole("button", { name: "+ Rol ekle" }).click();
	const added = editor.locator('.team-row[data-role="yeni-rol"]');
	await added.getByLabel("Ad", { exact: true }).fill("QA uzmanı");
	await added.getByLabel("Ad", { exact: true }).press("Tab");
	const qa = editor.locator('.team-row[data-role="yeni-rol"]');
	await expect(qa.locator("strong")).toHaveText("QA uzmanı");
	await qa
		.getByLabel("Ne yapar (modele bu söylenir)")
		.fill("Kabul kriterlerini tek tek test edersin.");
	await qa.getByLabel("Ne yapar (modele bu söylenir)").press("Tab");

	// …and put at the end of the playbook.
	const playbook = editor.locator('.team-row[data-playbook="guvenli-tasarim"]');
	await playbook.locator("summary").click();
	await playbook.getByRole("button", { name: "+ Adım ekle" }).click();
	const step = playbook.locator(".team-node").nth(2);
	await step.getByLabel("Kim").selectOption("yeni-rol");
	await step.getByLabel("Ne yapacak").fill("Kabul kriterlerini test et.");
	await step.getByLabel("Ne yapacak").press("Tab");
	await expect(playbook.locator("summary .team-chain")).toHaveText(
		"Mimar → Güvenlik denetçisi ↺ Mimar → QA uzmanı",
	);
	await editor.locator(".team-row[data-role]").first().scrollIntoViewIfNeeded();
	await shot(page, "team-settings-roles");
	await playbook.scrollIntoViewIfNeeded();
	await shot(page, "team-settings-playbook");
	await closeSettings(page);

	// The team runs it: the security check sends the design back once.
	await pane.locator(".assistant-mode").click();
	await expect(pane.locator(".assistant-mode-item[data-mode^='team:']")).toHaveCount(2);
	await pane
		.locator('.assistant-mode-item[data-mode="team:guvenli-tasarim"]')
		.scrollIntoViewIfNeeded();
	await shot(page, "team-picker");
	await pane.locator('.assistant-mode-item[data-mode="team:guvenli-tasarim"]').click();
	await pane.locator(".assistant-input").fill("Ödeme akışını tasarla ve test et");
	await pane.locator(".assistant-input").press("Enter");
	const card = pane.locator(".assistant-approval");
	await expect(card).toContainText("Takım başlasın mı: Güvenli tasarım?");
	await expect(card).toContainText("QA uzmanı");
	await shot(page, "team-plan");
	await card.getByRole("button", { name: "Uygula" }).click();

	const reply = pane.locator(".assistant-assistant").last();
	await expect(reply.locator(".assistant-markdown").last()).toContainText("Özet: tasarım güvenli", {
		timeout: 30_000,
	});
	const rows = reply.locator(".assistant-check");
	await expect(rows).toHaveCount(5);
	await expect(rows.nth(1)).toContainText("düzeltme lazım");
	await expect(rows.nth(2)).toContainText("Mimar ↺2");
	await expect(rows.nth(4)).toContainText("QA uzmanı");
	await reply.locator(".assistant-checks summary").click();
	await reply.locator(".assistant-checks").scrollIntoViewIfNeeded();
	await shot(page, "team-board");
	expect(errors).toEqual([]);
	await app.close();
});
