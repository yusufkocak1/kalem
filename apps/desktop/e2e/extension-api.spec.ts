import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { installFolder } from "./extension-install.js";
import { fakeClaude } from "./fake-claude.js";
import { CONFLUENCE_TOKEN, fakeJira, fakeJiraConfluence, JIRA_TOKEN } from "./fake-jira.js";
import { launch, stubOpenDialog, tempDir } from "./launch.js";

const TOUR = join(import.meta.dirname, "fixtures", "api-tour");

test("an extension's pane reaches each part of window.kalem through its host", async () => {
	const server = createServer((_request, response) => {
		response.writeHead(200, { "Content-Type": "text/plain" });
		response.end("pong");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ping`;
	const folder = await tempDir("tour");
	const log = join(folder, "app.log");
	await writeFile(log, "first line\nsecond line\nthe last line\n");

	try {
		const { app, page, errors } = await launch();
		await page.setViewportSize({ width: 1300, height: 900 });
		const tour = await installFolder(app, page, TOUR, "tour", "Tour");
		const call = async (name: string, input = "") => {
			await tour.getByLabel("Input").fill(input);
			await tour.getByRole("button", { name, exact: true }).click();
			return tour.locator(`#out-${name}`);
		};

		await expect(await call("settings")).toHaveText("hello told:0");
		await page.evaluate(() =>
			(
				window as unknown as {
					kalem: { extensionSetSetting(id: string, key: string, value: unknown): Promise<void> };
				}
			).kalem.extensionSetSetting("kalem.api-tour", "greeting", "merhaba"),
		);
		await expect(await call("settings")).toHaveText("merhaba told:1");
		await expect(await call("storage")).toHaveText("1");
		await expect(await call("storage")).toHaveText("2");
		await expect(await call("fetch", url)).toHaveText("200 pong");
		await expect(await call("readRange", log)).toHaveText(
			"first line\nsecond line\nthe last line\n",
		);
		await expect(await call("spawn")).toHaveText("tour-ok (0)");

		await expect(await call("status")).toHaveText("set");
		const status = page.locator('.ext-status-item[data-extension="kalem.api-tour"]');
		await expect(status).toHaveText("Tour ✓");

		await expect(await call("post")).toHaveText("posted");
		await expect(tour.locator("#pushed")).toHaveText("from the host");

		const dock = page.locator(".tool-dock.dock-bottom");
		await dock.getByRole("button", { name: "Close" }).click();
		await expect(dock).toBeHidden();
		await status.click();
		await expect(dock.locator(".dock-title")).toHaveText("Tour");
		expect(errors).toEqual([]);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

test("an extension is told at once when the work profile or the open folders change", async () => {
	const root = await tempDir("tour-profiles");
	const one = join(root, "one");
	const two = join(root, "two");
	const three = join(root, "three");
	for (const folder of [one, two, three]) await mkdir(folder, { recursive: true });
	const userData = join(root, "user");
	await mkdir(userData, { recursive: true });
	await writeFile(
		join(userData, "settings.json"),
		JSON.stringify({
			settings: { language: "en", theme: "light", restoreSession: false, kalemCatalog: false },
			welcomed: true,
			workspaces: [one],
			activeProfile: "billing",
			profiles: [
				{ id: "billing", name: "Billing", color: "#2563eb", folders: [one], overrides: {} },
				{ id: "booking", name: "Booking", color: "#db2777", folders: [two], overrides: {} },
			],
		}),
	);
	const { app, page, errors } = await launch({ userData });
	await page.setViewportSize({ width: 1300, height: 900 });
	const tour = await installFolder(app, page, TOUR, "tour", "Tour");
	const workspace = async () => {
		await tour.getByRole("button", { name: "workspace", exact: true }).click();
		return tour.locator("#out-workspace");
	};
	const bridge = (id: string) =>
		page.evaluate(
			(profile) =>
				(window as unknown as { kalem: { switchProfile(id: string): void } }).kalem.switchProfile(
					profile,
				),
			id,
		);

	await expect(await workspace()).toHaveText("Billing 1 [Booking] told:");
	await bridge("booking");
	await expect(tour.locator("#pane-workspace")).toHaveText("Booking");
	await expect(await workspace()).toHaveText("Booking 1 [Billing] told:Booking");

	// A folder opened is a change too; a file appearing in one is not.
	await stubOpenDialog(app, [three]);
	await page.evaluate(() =>
		(window as unknown as { kalem: { openFolder(): Promise<void> } }).kalem.openFolder(),
	);
	await expect(await workspace()).toHaveText("Booking 2 [Billing] told:Booking,Booking");
	await writeFile(join(three, "new.md"), "# new\n");
	await page.waitForTimeout(1000);
	await expect(await workspace()).toHaveText("Booking 2 [Billing] told:Booking,Booking");
	expect(errors).toEqual([]);
	await app.close();
});

test("an extension links a Jira issue or a Confluence page the user picks, and opens it in Kalem", async () => {
	const jira = await fakeJira();
	const confluence = await fakeJiraConfluence(jira.site);
	try {
		const { app, page, errors } = await launch();
		await page.setViewportSize({ width: 1300, height: 900 });
		await app.evaluate(({ shell }) => {
			const opened: string[] = [];
			(globalThis as { opened?: string[] }).opened = opened;
			shell.openExternal = async (url: string) => void opened.push(url);
		});
		const tour = await installFolder(app, page, TOUR, "tour", "Tour");
		const press = (name: string) =>
			tour.getByRole("button", { name, exact: true }).click({ noWaitAfter: true });
		const out = (name: string) => tour.locator(`#out-${name}`);
		const picker = page.locator(".link-picker");
		const query = picker.getByRole("searchbox");
		const row = (text: string) => picker.locator(".quick-open-item", { hasText: text });

		// Connected to neither: a pasted address is taken as it is, and opens in the browser.
		await press("pickLink");
		await expect(picker).toContainText("Tour test");
		await expect(picker).toContainText("Neither Jira nor Confluence is connected");
		await query.fill("https://jira.acme.example/browse/ABC-7");
		await row("ABC-7").click();
		await expect(out("pickLink")).toHaveText(
			'{"kind":"jira","key":"ABC-7","title":"","url":"https://jira.acme.example/browse/ABC-7"}',
		);
		await press("openLink");
		await expect(out("openLink")).toHaveText("opened");
		await expect
			.poll(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened))
			.toEqual(["https://jira.acme.example/browse/ABC-7"]);

		await page.evaluate(
			async ([jiraSite, jiraToken, site, token]) => {
				const { kalem } = window as unknown as {
					kalem: Record<"jiraConnect" | "confluenceConnect", (login: unknown) => Promise<void>>;
				};
				await kalem.jiraConnect({ site: jiraSite, username: "", token: jiraToken });
				await kalem.confluenceConnect({ site, username: "", token });
			},
			[jira.site, JIRA_TOKEN, confluence.site, CONFLUENCE_TOKEN],
		);
		await press("pickLink");
		await expect(row("Sprint Planı")).toBeVisible();
		await query.fill("zaman");
		await row("Giriş zaman aşımı").click();
		await expect(picker).toBeHidden();
		await expect(out("pickLink")).toContainText('"key":"QR-1","title":"Giriş zaman aşımı"');
		await press("openLink");
		await expect(page.locator(".jira-dialog")).toContainText("Giriş zaman aşımı");
		await page.locator(".jira-dialog").getByRole("button", { name: "Close" }).first().click();

		await press("pickLink");
		await row("Sprint Planı").click();
		await expect(out("pickLink")).toContainText('"kind":"confluence","id":"42"');
		await press("openLink");
		await expect(page.locator("#editor h1")).toHaveText("Sprint Planı");

		await press("pickLink");
		await expect(row("Sprint Planı")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(out("pickLink")).toHaveText("null");
		expect(errors).toEqual([]);
		await app.close();
	} finally {
		await jira.close();
		await confluence.close();
	}
});

test("an extension's things are pointed to in the assistant, from its pane and with @", async () => {
	const claude = await fakeClaude(await tempDir("tour-claude"), "Done.");
	const { app, page, errors } = await launch({ env: { KALEM_CLAUDE: claude.path } });
	await page.setViewportSize({ width: 1400, height: 900 });
	const tour = await installFolder(app, page, TOUR, "tour", "Tour");
	const pane = page.locator(".assistant");
	const chips = pane.locator(".assistant-mention");
	const input = pane.locator(".assistant-input");

	await expect(pane).toBeHidden();
	await tour.getByLabel("Input").fill("Gamma suite");
	await tour.getByRole("button", { name: "reference", exact: true }).click();
	await expect(pane).toBeVisible();
	await expect(chips).toHaveText(["@ Gamma suite"]);
	await expect(input).toBeFocused();

	await input.pressSequentially("Why does @be");
	const offered = pane.locator(".assistant-mention-menu .assistant-command", {
		hasText: "Beta suite",
	});
	await expect(offered).toContainText("Tour · tests");
	await expect(pane.locator(".assistant-mention-menu")).not.toContainText("Alpha suite");
	await offered.click();
	await expect(input).toHaveValue("Why does ");
	await expect(chips).toHaveText(["@ Gamma suite", "@ Beta suite"]);
	await pane.getByRole("button", { name: "Remove Gamma suite from the question" }).click();
	await expect(chips).toHaveText(["@ Beta suite"]);

	await input.pressSequentially("fail?");
	await input.press("Enter");
	await expect(pane.locator(".assistant-user .assistant-notes")).toContainText("@ Beta suite");
	await expect
		.poll(async () => (await claude.calls())[0]?.prompt)
		.toContain(
			'<reference from="API Tour" name="Beta suite">\nThe text of Beta suite\n</reference>',
		);
	expect((await claude.calls())[0]?.prompt).toContain("Why does fail?");
	expect((await claude.calls())[0]?.prompt).not.toContain("Gamma");
	await expect(chips).toHaveCount(0);
	expect(errors).toEqual([]);
	await app.close();
});
