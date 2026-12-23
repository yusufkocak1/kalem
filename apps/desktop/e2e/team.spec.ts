import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fakeClaude } from "./fake-claude.js";
import { fakeCopilot } from "./fake-copilot.js";
import { clickMenu, closeSettings, launch, openSettingsPage, tempDir } from "./launch.js";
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
	await openSettingsPage(page.locator(".settings-dialog"), "teams");
	const editor = page.locator(".settings-dialog .team-editor");
	await editor.scrollIntoViewIfNeeded();
	await expect(editor.locator(".team-row[data-role]")).toHaveCount(3);
	await editor.getByRole("button", { name: "Rol ekle" }).click();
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
	await playbook.getByRole("button", { name: "Adım ekle" }).click();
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

test("the live view draws the team at work: nodes light up, work flows and comes back, the result arrives", async () => {
	const folder = await tempDir("team-live");
	const doc = join(folder, "odeme.md");
	await writeFile(doc, "# Ödeme\n\nKullanıcı kartla öder.\n");
	const copilot = await fakeCopilot(
		folder,
		[
			[
				"## Your role: Takım şefi",
				"Ödeme akışı tasarlandı, güvenlik ve performans denetimi geçti, 5/5 kabul kriteri karşılanıyor.",
			],
			[
				"## Your role: QA uzmanı",
				`Test ettim.${result("done", "5/5 kabul kriteri karşılanıyor.")}`,
			],
			[
				"## Your role: Performans analisti",
				`Ölçtüm.${result("done", "p95 gecikme 180 ms, hedefin altında.")}`,
			],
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
		],
		false,
		1200,
	);
	const role = (id: string, name: string, mode: string): Record<string, string> => ({
		id,
		name,
		mode,
		binding: "",
		instructions: name,
	});
	const { page, app, errors } = await launch({
		args: [doc],
		settings: {
			language: "tr",
			assistant: true,
			assistantOrchestration: {
				classes: {},
				lead: "sef",
				roles: [
					role("sef", "Takım şefi", "ask"),
					role("mimar", "Mimar", "write"),
					role("guvenlik", "Güvenlik denetçisi", "review"),
					role("performans", "Performans analisti", "review"),
					role("qa", "QA uzmanı", "review"),
				],
				playbooks: [
					{
						id: "odeme",
						name: "Güvenli ödeme akışı",
						description: "Tasarım, paralel denetim, test.",
						nodes: [
							{ id: "tasarla", role: "mimar", task: "Ödeme akışını tasarla." },
							{
								id: "guvenlik",
								role: "guvenlik",
								task: "Tasarımı OWASP'a göre denetle.",
								onChanges: "tasarla",
							},
							{
								id: "performans",
								role: "performans",
								task: "Gecikme ve yük hedeflerini kontrol et.",
								after: ["tasarla"],
							},
							{
								id: "test",
								role: "qa",
								task: "Kabul kriterlerini test et.",
								after: ["guvenlik", "performans"],
							},
						],
						doneWhen: ["Denetimler temiz.", "Kabul kriterleri karşılanıyor."],
						maxLoops: 2,
						maxTokens: 0,
						approvePlan: false,
						strategy: "fixed",
					},
				],
			},
		},
		env: { KALEM_COPILOT: copilot.path, KALEM_CLAUDE: join(folder, "none") },
	});
	if (process.env.KALEM_SHOTS) {
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
	}
	const pane = page.locator(".assistant");
	await pane.getByRole("button", { name: "Bağlantı ayarları" }).click();
	await pane.locator(".assistant-settings").getByLabel("Hizmet").selectOption("copilot");
	await pane.locator(".assistant-settings").getByRole("button", { name: "Kaydet" }).click();
	await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9-copilot");
	await pane.locator(".assistant-mode").click();
	await pane.locator('.assistant-mode-item[data-mode="team:odeme"]').click();
	await pane.locator(".assistant-input").fill("Ödeme akışını tasarla, denetle ve test et");
	await pane.locator(".assistant-input").press("Enter");

	await pane.getByRole("button", { name: "Canlı izle" }).click();
	const live = page.locator(".team-live");
	await expect(live).toBeVisible();
	await expect(live.locator(".team-live-title")).toHaveText("Güvenli ödeme akışı");
	await expect(live.locator(".team-live-node")).toHaveCount(4);
	await expect(live.locator(".team-live-lead")).toContainText("Takım şefi");
	// The two checks run side by side after the design.
	await expect(live.locator(".team-live-node.running")).toHaveCount(2, { timeout: 15_000 });
	await shot(page, "team-live-running");
	await expect(live.locator('.team-live-node[data-node="tasarla"] .team-live-round')).toHaveText(
		"↺ 2",
		{ timeout: 20_000 },
	);
	await expect(live.locator(".team-live-edge.back.used")).toHaveCount(1);
	await shot(page, "team-live-back");
	await expect(live).toHaveClass(/finished/, { timeout: 30_000 });
	await expect(live.locator(".team-live-result")).toContainText("5/5 kabul kriteri");
	await expect(live.locator(".team-live-node.done")).toHaveCount(4);
	await shot(page, "team-live-done");
	await page.keyboard.press("Escape");
	await expect(live).toHaveCount(0);
	expect(errors).toEqual([]);
	await app.close();
});

test("agents talk: one asks a teammate, and the conversation and each one's whole exchange can be read", async () => {
	const folder = await tempDir("team-talk");
	const doc = join(folder, "giris.md");
	await writeFile(doc, "# Giriş\n\nKullanıcı e-posta ile girer.\n");
	const claude = await fakeClaude(
		folder,
		[
			["asks you", "Yalnız Chrome ve Firefox; Safari bu sürümde yok."],
			["Sum the work up", "Giriş sayfası yazıldı ve Chrome ile Firefox için kodlandı."],
			["Kodla:", `Yaptım.${result("done", "Giriş sayfasını Chrome ve Firefox için yazdım.")}`],
			[
				"Analizi yaz:",
				`Yazdım.${result("done", "Analizi yazdım; KK-2 tarayıcı desteğini söylüyor.")}`,
			],
			["", "?"],
		],
		[
			{
				name: "ask_teammate",
				input: { role: "Analist", question: "KK-2'deki tarayıcı desteği hangi tarayıcılar?" },
				when: "Kodla:",
			},
		],
		{ delay: 1500 },
	);
	const role = (id: string, name: string, mode: string): Record<string, string> => ({
		id,
		name,
		mode,
		binding: "",
		instructions: `${name} olarak çalışırsın.`,
	});
	const { page, app, errors } = await launch({
		args: [doc],
		settings: {
			language: "tr",
			assistant: true,
			assistantOrchestration: {
				classes: {},
				lead: "sef",
				roles: [
					role("sef", "Takım şefi", "ask"),
					role("analist", "Analist", "write"),
					role("gelistirici", "Geliştirici", "code"),
				],
				playbooks: [
					{
						id: "giris",
						name: "Giriş sayfası",
						description: "Analiz, sonra kod.",
						nodes: [
							{ id: "analiz", role: "analist", task: "Analizi yaz: giriş sayfası." },
							{ id: "kod", role: "gelistirici", task: "Kodla: giriş sayfası." },
						],
						doneWhen: [],
						maxLoops: 1,
						maxTokens: 0,
						approvePlan: false,
						strategy: "fixed",
					},
				],
			},
		},
		env: { KALEM_CLAUDE: claude.path },
	});
	if (process.env.KALEM_SHOTS) {
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
	}
	const pane = page.locator(".assistant");
	await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9 (Claude Code)");
	await pane.locator(".assistant-mode").click();
	await pane.locator('.assistant-mode-item[data-mode="team:giris"]').click();
	await pane.locator(".assistant-input").fill("Giriş sayfasını yap");
	await pane.locator(".assistant-input").press("Enter");
	await pane.getByRole("button", { name: "Canlı izle" }).click();
	const live = page.locator(".team-live");

	// The question shows over the developer, drawn to the analyst.
	await expect(live.locator(".team-live-balloon.question")).toContainText("hangi tarayıcılar", {
		timeout: 20_000,
	});
	await shot(page, "team-talk-question");
	await expect(live).toHaveClass(/finished/, { timeout: 30_000 });

	await live.getByRole("tab", { name: /Yazışmalar/ }).click();
	const talk = live.locator(".team-live-side .team-live-talk");
	await expect(talk.locator(".team-live-bubble.question")).toContainText(
		"KK-2'deki tarayıcı desteği hangi tarayıcılar?",
	);
	await expect(talk.locator(".team-live-bubble.answer")).toContainText("Yalnız Chrome ve Firefox");
	await expect(talk.locator(".team-live-bubble.handoff")).toContainText("Analizi yazdım");
	await shot(page, "team-talk");

	// Each one's whole exchange: what it was asked and what it answered.
	await live.locator('.team-live-node[data-node="kod"]').click();
	const drawer = live.locator(".team-live-drawer");
	await expect(drawer).toBeVisible();
	await expect(drawer.locator("pre").first()).toContainText("Kodla: giriş sayfası.");
	await expect(drawer.locator("pre").first()).toContainText("Analizi yazdım; KK-2");
	await expect(drawer.locator("pre").nth(1)).toContainText(
		"Giriş sayfasını Chrome ve Firefox için yazdım.",
	);
	await shot(page, "team-talk-exchange");

	const calls = await claude.calls();
	const developer = calls.find((call) => call.prompt.includes("Kodla:"));
	expect(JSON.stringify(developer?.tools)).toContain("Analist answers:");
	await page.keyboard.press("Escape");
	await expect(drawer).toBeHidden();
	expect(errors).toEqual([]);
	await app.close();
});

test("what the agents ask is answered in the live view, and what was typed stays while the others work", async () => {
	const folder = await tempDir("team-ask");
	const doc = join(folder, "yayin.md");
	await writeFile(doc, "# Yayın\n\nYeni sürüm çıkar.\n");
	const field = (name: string, label: string): Record<string, unknown> => ({
		name,
		label,
		type: "text",
		required: true,
	});
	const claude = await fakeClaude(
		folder,
		[
			["Sum the work up", "Sürüm hazır: ortam ve notlar tamam."],
			["Ortamı kur:", `Kurdum.${result("done", "Test ortamını kurdum.")}`],
			["Notları yaz:", `Yazdım.${result("done", "Sürüm notlarını yazdım.")}`],
			["", "?"],
		],
		[
			{
				name: "ask_form",
				input: { title: "Ortam bilgisi", fields: [field("host", "Sunucu adı")] },
				when: "Ortamı kur:",
			},
			{
				name: "ask_form",
				input: { title: "Sürüm bilgisi", fields: [field("version", "Sürüm numarası")] },
				when: "Notları yaz:",
			},
		],
	);
	const role = (id: string, name: string, mode: string): Record<string, string> => ({
		id,
		name,
		mode,
		binding: "",
		instructions: `${name} olarak çalışırsın.`,
	});
	const { page, app, errors } = await launch({
		args: [doc],
		settings: {
			language: "tr",
			assistant: true,
			assistantOrchestration: {
				classes: {},
				lead: "sef",
				roles: [
					role("sef", "Takım şefi", "ask"),
					role("altyapi", "Altyapıcı", "write"),
					role("yazar", "Yazar", "write"),
				],
				playbooks: [
					{
						id: "yayin",
						name: "Yayın",
						description: "Ortam ve notlar yan yana.",
						nodes: [
							{ id: "ortam", role: "altyapi", task: "Ortamı kur: test sunucusu.", after: [] },
							{ id: "notlar", role: "yazar", task: "Notları yaz: yeni sürüm.", after: [] },
						],
						doneWhen: [],
						maxLoops: 1,
						maxTokens: 0,
						approvePlan: false,
						strategy: "fixed",
					},
				],
			},
		},
		env: { KALEM_CLAUDE: claude.path },
	});
	if (process.env.KALEM_SHOTS) {
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1500, 900));
	}
	const pane = page.locator(".assistant");
	await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9 (Claude Code)");
	await pane.locator(".assistant-mode").click();
	await pane.locator('.assistant-mode-item[data-mode="team:yayin"]').click();
	await pane.locator(".assistant-input").fill("Sürümü çıkar");
	await pane.locator(".assistant-input").press("Enter");

	// Half an answer in the chat, before the live view is opened.
	await pane.getByLabel("Sürüm numarası").fill("3.5");
	await expect(pane.getByLabel("Sunucu adı")).toBeVisible();
	await pane.getByRole("button", { name: "Canlı izle" }).click();
	const live = page.locator(".team-live");
	const questions = live.locator(".team-live-question");
	await expect(questions).toHaveCount(2);
	await expect(live.locator(".team-live-node.asking")).toHaveCount(2);
	// They asked before doing anything: only their questions show, no empty cards of their work.
	await expect(live.locator(".team-live-card[data-run]")).toHaveCount(0);

	await live.getByLabel("Sürüm numarası").fill("3.59");
	await shot(page, "team-ask");
	const first = questions.filter({ hasText: "Ortam bilgisi" });
	await first.getByLabel("Sunucu adı").fill("test-1");
	await first.getByLabel("Sunucu adı").press("Enter");
	await expect(live.locator('.team-live-node[data-node="ortam"]')).toHaveClass(/done/);
	await expect(questions).toHaveCount(1);
	await expect(live.getByLabel("Sürüm numarası")).toHaveValue("3.59");
	await shot(page, "team-ask-one-left");

	// Escape leaves the field first, then the view; the chat kept its own half-written answer.
	await live.getByLabel("Sürüm numarası").focus();
	await page.keyboard.press("Escape");
	await expect(live).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(live).toHaveCount(0);
	await expect(pane.getByLabel("Sunucu adı")).toHaveCount(0);
	await expect(pane.getByLabel("Sürüm numarası")).toHaveValue("3.5");

	await pane.getByRole("button", { name: "Canlı izle" }).click();
	await live.getByLabel("Sürüm numarası").fill("3.59");
	await live.getByLabel("Sürüm numarası").press("Enter");
	await expect(live).toHaveClass(/finished/, { timeout: 30_000 });
	await expect(live.locator(".team-live-dock")).toBeHidden();
	await expect(live.locator(".team-live-feed")).toContainText("Sürüm numarası: 3.59");
	await expect(live.locator(".team-live-feed")).toContainText("Formla sana soruyor");
	await live.locator('.team-live-node[data-node="ortam"]').click();
	await expect(live.locator(".team-live-drawer .team-live-stream")).toContainText("Kurdum.");
	await shot(page, "team-ask-done");
	const said = JSON.stringify((await claude.calls()).map((call) => call.tools));
	expect(said).toContain("test-1");
	expect(said).toContain("3.59");
	expect(errors).toEqual([]);
	await app.close();
});

test("a developer on a Copilot without MCP proposes a change in blocks, and the tester is shown it before it is applied", async () => {
	const folder = await tempDir("team-code");
	await mkdir(join(folder, "src"), { recursive: true });
	await writeFile(join(folder, "src", "Main.java"), "class Main {}\n");
	const block = [
		"Değiştiriyorum.",
		"",
		"```kalem-tool",
		JSON.stringify([
			{
				tool: "propose_edit",
				input: {
					path: "src/Main.java",
					old_text: "class Main {}",
					new_text: "class Main {\n\tint x;\n}",
					summary: "Bir alan ekler",
				},
			},
		]),
		"```",
	].join("\n");
	const copilot = await fakeCopilot(folder, [
		[
			'<result tool="propose_edit">',
			`Önerdim.${result("done", "Main.java'ya x alanını ekledim.")}`,
		],
		["## Your role: Testçi", `Diff'e baktım.${result("done", "Kriter karşılanıyor.")}`],
		["## Your role: Geliştirici", block],
		["", "?"],
	]);
	const userData = await tempDir("profile");
	await writeFile(
		join(userData, "settings.json"),
		JSON.stringify({
			settings: {
				language: "en",
				theme: "light",
				assistant: true,
				assistantOrchestration: {
					classes: {},
					lead: null,
					roles: [
						{
							id: "dev",
							name: "Geliştirici",
							mode: "code",
							binding: "",
							instructions: "Kod yazarsın.",
						},
						{
							id: "qa",
							name: "Testçi",
							mode: "review",
							binding: "",
							instructions: "Test edersin.",
						},
					],
					playbooks: [
						{
							id: "kod",
							name: "Kod",
							description: "",
							nodes: [
								{ id: "yaz", role: "dev", task: "Main'e x alanını ekle." },
								{ id: "test", role: "qa", task: "Değişikliği kontrol et.", onChanges: "yaz" },
							],
							doneWhen: [],
							maxLoops: 1,
							maxTokens: 0,
							approvePlan: false,
							strategy: "fixed",
						},
					],
				},
			},
			welcomed: true,
			profilesOffered: true,
			workspaces: [folder],
		}),
	);
	const { page, app, errors } = await launch({
		userData,
		env: { KALEM_COPILOT: copilot.path, KALEM_CLAUDE: join(folder, "none") },
	});
	const pane = page.locator(".assistant");
	await pane.getByRole("button", { name: "Connection settings" }).click();
	await pane.locator(".assistant-settings").getByLabel("Service").selectOption("copilot");
	await pane.locator(".assistant-settings").getByRole("button", { name: "Save" }).click();
	await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9-copilot");
	await pane.locator(".assistant-mode").click();
	await pane.locator('.assistant-mode-item[data-mode="team:kod"]').click();
	await pane.locator(".assistant-input").fill("x alanını ekleyin");
	await pane.locator(".assistant-input").press("Enter");

	const reply = pane.locator(".assistant-assistant").last();
	await expect(reply.locator(".assistant-check")).toHaveCount(2, { timeout: 20_000 });
	await expect(reply.locator(".assistant-check").nth(1)).toContainText("Kriter karşılanıyor.", {
		timeout: 20_000,
	});
	// The change is proposed in the chat, for the user to apply.
	await expect(pane.locator(".assistant-edit").first()).toContainText("Main.java");

	const calls = await copilot.calls();
	const developer = calls.find((call) => call.prompt.includes("## Your role: Geliştirici"));
	expect(developer?.args).not.toContain("--additional-mcp-config");
	expect(developer?.prompt).toContain("```kalem-tool");
	const tester = calls.find((call) => call.prompt.includes("## Your role: Testçi"));
	expect(tester?.prompt).toContain("## Changes proposed so far in this task");
	expect(tester?.prompt).toContain("src/Main.java (waiting for the user)");
	expect(tester?.prompt).toContain("+\tint x;");
	expect(errors).toEqual([]);
	await app.close();
});

test("the assistant adds a role and puts it in one of the sample team's flows, as Settings then shows", async () => {
	const folder = await tempDir("team-tools");
	const claude = await fakeClaude(folder, "Kod takımına güvenlik kontrolü ekledim.", [
		{ name: "team_list", input: {} },
		{
			name: "team_role_save",
			input: { name: "Güvenlikçi", instructions: "Güvenlik açığı ararsın.", mode: "review" },
		},
		{
			name: "team_flow_save",
			input: {
				flow: "code",
				steps: [
					{ id: "develop" },
					{ role: "Güvenlikçi", task: "Değişiklikleri güvenlik için denetle.", back_to: "develop" },
					{ id: "test" },
				],
				reason: "güvenlik kontrolü için",
			},
		},
	]);
	const { page, app, errors } = await launch({
		settings: { language: "tr", assistant: true },
		env: { KALEM_CLAUDE: claude.path },
	});
	const pane = page.locator(".assistant");
	await expect(pane.locator(".assistant-subtitle")).toHaveText("9.9.9 (Claude Code)");
	await pane.locator(".assistant-input").fill("Kod takımına güvenlik kontrolü ekle");
	await pane.locator(".assistant-input").press("Enter");

	const cards = pane.locator(".assistant-approval");
	await expect(cards.first()).toContainText("Güvenlikçi rolünü ekle");
	await cards.first().locator(".assistant-approval-scope").selectOption("once");
	await cards.first().getByRole("button", { name: "Uygula" }).click();
	await expect(cards.nth(1)).toContainText("Kod takımı akışını değiştir");
	await expect(cards.nth(1)).toContainText(
		"Geliştirici → Güvenlikçi ↺ Geliştirici → Testçi ↺ Geliştirici",
	);
	await shot(page, "team-tools-approval");
	await cards.nth(1).getByRole("button", { name: "Uygula" }).click();
	const reply = pane.locator(".assistant-assistant").last();
	await expect(reply.locator(".assistant-markdown")).toContainText("güvenlik kontrolü ekledim");
	const [call] = await claude.calls();
	expect(call?.tools?.[0]?.text).toContain("Geliştirici → Testçi ↺ Geliştirici");

	await clickMenu(app, "Dosya", "Ayarlar…");
	await openSettingsPage(page.locator(".settings-dialog"), "teams");
	const editor = page.locator(".settings-dialog .team-editor");
	await expect(editor.locator('.team-row[data-playbook="code"] summary .team-chain')).toHaveText(
		"Geliştirici → Güvenlikçi ↺ Geliştirici → Testçi ↺ Geliştirici",
	);
	await expect(editor.locator(".team-row[data-playbook]")).toHaveCount(4);
	await expect(editor.locator(".team-row[data-role]")).toHaveCount(6);
	await shot(page, "team-tools-settings");
	expect(errors).toEqual([]);
	await app.close();
});
