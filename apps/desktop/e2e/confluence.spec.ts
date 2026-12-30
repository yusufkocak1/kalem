import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { PNG_1X1 } from "../src/main/sample-docx.test-helper.js";
import { parseDiagram } from "../src/shared/diagram.js";
import { readPngText } from "../src/shared/png-text.js";
import { fakeClaude } from "./fake-claude.js";
import { fakeConfluence, TOKEN } from "./fake-confluence.js";
import {
	clickMenu,
	launch,
	openSettingsPage,
	recordMessageBoxes,
	showPane,
	stubOpenDialog,
	stubSaveDialog,
	tempDir,
} from "./launch.js";
import { shot } from "./shots.js";

let cleanup: (() => void)[] = [];

/** The space box lists the spaces whose name or key has what is typed. */
async function chooseSpace(pane: Locator, typed: string, name: string): Promise<void> {
	const box = pane.locator(".confluence-pane-space");
	// One line tall: the pane's column must not stretch it.
	expect((await box.boundingBox())?.height).toBeLessThan(40);
	await box.fill(typed);
	await pane.getByRole("option", { name, exact: true }).click();
}
test.afterEach(() => {
	for (const close of cleanup) close();
	cleanup = [];
});

test("edits a Confluence page and saves it back as a new version", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, userData, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();

	const item = dialog.locator(".quick-open-item", { hasText: "Sprint Planı" });
	await expect(item).toContainText("Geliştirme");
	// The space box narrows its list as you type; "All spaces" is the empty box.
	const spaceBox = dialog.locator(".confluence-space");
	await spaceBox.fill("gel");
	await expect(dialog.getByRole("option", { name: "Geliştirme (DEV)" })).toBeVisible();
	await expect(dialog.locator(".combo-option")).toHaveCount(1);
	await spaceBox.press("Enter");
	await expect(spaceBox).toHaveValue("Geliştirme (DEV)");
	await expect(item).toBeVisible();
	await item.click();
	await expect(dialog).not.toBeVisible();

	await expect(page.locator("#editor h1").first()).toHaveText("Sprint Planı");
	// The attachment is fetched from Confluence through kalem-doc://confluence/.
	const image = page.locator("#editor img");
	await expect(image).toHaveAttribute("src", "logo.png");
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
	await expect(page.locator(".save-status")).toHaveText("Saved");

	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" eklendi");
	await expect(page.locator(".save-status")).toHaveText("Unsaved");

	// Every save asks first: saying no writes nothing.
	let asked = await recordMessageBoxes(app, 1);
	await page.locator('[data-command="save"]').click();
	await expect.poll(asked).toEqual(["Update the page on Confluence?"]);
	await expect(page.locator(".save-status")).toHaveText("Unsaved");
	expect(confluence.saves).toHaveLength(0);

	asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves).toHaveLength(1);
	expect(confluence.saves[0]?.version).toBe(2);
	expect(confluence.saves[0]?.storage).toContain("<p>Hedef eklendi</p>");
	expect(confluence.saves[0]?.storage).toContain('<ri:attachment ri:filename="logo.png" />');

	// Someone else saves in the meantime.
	confluence.page.version = 5;
	await page.keyboard.type(" tekrar");
	await page.locator('[data-command="save"]').click();
	const notice = page.locator(".notice", { hasText: "changed on Confluence" });
	await expect(notice).toBeVisible();
	expect(confluence.saves).toHaveLength(1);
	await notice.getByRole("button", { name: "Overwrite" }).click();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	// Overwriting was already a choice: no second question for it.
	expect(await asked()).toHaveLength(2);
	expect(confluence.saves[1]?.version).toBe(6);
	expect(confluence.saves[1]?.storage).toContain("Hedef eklendi tekrar");

	expect(confluence.auth.every((header) => header === `Bearer ${TOKEN}`)).toBe(true);
	// Without OS encryption (a CI box with no keyring) the token is never written.
	const encrypted = await app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable());
	const stored = await readFile(join(userData, "confluence.json"), "utf8").catch(() => null);
	expect(stored === null).toBe(!encrypted);
	expect(stored ?? "").not.toContain(TOKEN);
	expect(errors).toEqual([]);
	await app.close();
});

test("shows a page's changes as a diff, undoes one, and saves the rest from there", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, errors } = await launch({ settings: { confluenceReviewBeforeSave: true } });

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(page.locator("#editor h1").first()).toHaveText("Sprint Planı");

	// Nothing changed yet: no button for it.
	const button = page.locator(".ribbon-changes");
	await expect(button).toBeHidden();
	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" eklendi");
	await expect(button).toBeVisible();

	await button.click();
	const changes = page.locator("dialog.changes");
	await expect(changes).toBeVisible();
	await expect(changes.locator(".changes-title")).toHaveText("Changes to “Sprint Planı”");
	await expect(changes.locator(".changes-summary")).toHaveText(
		"1 line(s) added, 1 removed, in 1 place(s)",
	);
	await expect(changes.locator(".changes-row.remove .changes-text")).toHaveText("Hedef");
	await expect(changes.locator(".changes-row.add .changes-text")).toHaveText("Hedef eklendi");
	// The words that changed are marked within the line.
	await expect(changes.locator(".changes-row.add .changes-word")).toHaveText(" eklendi");
	// Side by side: the old line beside the new one.
	await changes.getByRole("button", { name: "Side by side" }).click();
	await expect(changes.locator(".changes-rows.split .changes-text.remove")).toHaveText("Hedef");
	await expect(changes.locator(".changes-rows.split .changes-text.add")).toHaveText(
		"Hedef eklendi",
	);

	// That change is undone on its own: the editor has the page's text again.
	await changes.getByRole("button", { name: "Undo this change" }).click();
	await expect(changes.locator(".changes-summary")).toHaveText(
		"No changes since the page was opened or last saved.",
	);
	await expect(page.locator("#editor p", { hasText: "Hedef" })).toHaveText("Hedef");
	await expect(page.locator(".save-status")).toHaveText("Saved");
	await changes.getByRole("button", { name: "Close", exact: true }).last().click();
	await expect(changes).toBeHidden();

	// Saving shows the changes first; saving from there asks nothing more.
	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" ikinci");
	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(changes).toBeVisible();
	expect(confluence.saves).toHaveLength(0);
	await changes.getByRole("button", { name: "Save to Confluence" }).click();
	await expect(changes).toBeHidden();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(await asked()).toEqual([]);
	expect(confluence.saves).toHaveLength(1);
	expect(confluence.saves[0]?.storage).toContain("<p>Hedef ikinci</p>");
	await expect(button).toBeHidden();
	expect(errors).toEqual([]);
	await app.close();
});

test("shows a page's history as a log: what each version changed, any two compared, an old one put back", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const mention = '<ac:link><ri:user ri:userkey="u1" /></ac:link>';
	const version = (number: number, by: string, message: string, storage: string) => ({
		number,
		by,
		message,
		storage,
		title: number === 1 ? "Sprint" : "Sprint Planı",
	});
	confluence.history.push(
		version(
			1,
			"Ali Demir",
			"İlk taslak",
			`<h1>Plan</h1><p>Hedef: giriş sayfası</p><p>Sorumlu: ${mention}</p>`,
		),
		version(
			2,
			"Ayşe Yılmaz",
			"Tarih eklendi",
			"<h1>Plan</h1><p>Hedef: ödeme sayfası</p><p>Tarih: 5 Ekim</p>",
		),
	);
	confluence.page.version = 3;
	confluence.page.storage =
		"<h1>Plan</h1><p>Hedef: ödeme sayfası</p><p>Tarih: 12 Ekim</p><p>Bütçe onaylandı</p>";
	const { app, page, errors } = await launch({ settings: { confluenceReviewBeforeSave: false } });

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(page.locator("#editor h1").first()).toHaveText("Plan");

	await page.locator(".ribbon-history").click();
	const history = page.locator("dialog.page-history");
	const versions = history.locator(".page-history-item");
	await expect(versions).toHaveCount(3);
	await expect(versions.nth(1)).toContainText("Tarih eklendi");
	await expect(versions.nth(1)).toContainText("Ayşe Yılmaz");

	// The newest first, with what it changed since the one before it.
	await expect(history.locator(".changes-columns")).toHaveText("v2 → v3");
	await expect(history.locator(".changes-row.remove .changes-word")).toHaveText("5");
	await expect(history.locator(".changes-row.add .changes-word").first()).toHaveText("12");
	await shot(page, "page-history");

	// Any two: with Ctrl, or from the boxes.
	await versions.nth(2).click({ modifiers: ["ControlOrMeta"] });
	await expect(history.locator(".changes-columns")).toHaveText("v1 → v3");
	await expect(history.locator(".changes-summary")).toContainText(
		"Title: “Sprint” → “Sprint Planı”",
	);
	await expect(history.locator(".changes-row.remove").last()).toContainText("Ayşe Balcı Polat");
	await history.getByRole("button", { name: "Side by side" }).click();
	await shot(page, "page-history-split");
	await history.getByLabel("New version").selectOption("2");
	await expect(history.locator(".changes-columns")).toContainText("v2");
	await expect(history.locator(".changes-rows")).not.toContainText("Bütçe");

	// The first version, as the page it was, back in the editor and saved with its mention whole.
	await versions.nth(2).click();
	await history.getByRole("button", { name: "Page", exact: true }).click();
	await expect(history.locator(".page-history-page h1")).toHaveText("Plan");
	await shot(page, "page-history-page");
	await history.getByRole("button", { name: "Put v1 in the editor" }).click();
	await expect(history).toBeHidden();
	await expect(page.locator("#editor p").first()).toHaveText("Hedef: giriş sayfası");
	expect(confluence.saves).toHaveLength(0);
	await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect.poll(() => confluence.saves.length).toBe(1);
	expect(confluence.saves[0]?.version).toBe(4);
	expect(confluence.saves[0]?.storage).toContain(`Sorumlu: ${mention}`);
	expect(errors).toEqual([]);
	await app.close();
});

test("the pane's refresh pulls the open page: as it is when unedited, merged when edited", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	confluence.page.storage = "<h1>Sprint Planı</h1><p>Hedef</p><p>Son</p>";
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();
	await showPane(page, "confluence");
	const refresh = page.locator(".confluence-pane").getByRole("button", {
		name: "Refresh the list and pull the open page from Confluence",
	});

	// Nothing new on Confluence.
	await refresh.click();
	await expect(page.locator(".notice", { hasText: "up to date" })).toContainText("version 1");

	// Someone saves a newer version; the unedited tab takes it as it is.
	confluence.page.storage = "<h1>Sprint Planı</h1><p>Hedef geniş</p><p>Son</p>";
	confluence.page.version = 2;
	await refresh.click();
	await expect(page.locator("#editor p", { hasText: "Hedef geniş" })).toBeVisible();
	await expect(page.locator(".notice", { hasText: "was updated" })).toContainText("version 2");

	// With edits of its own, the newer version is merged with them.
	await page.locator("#editor p", { hasText: "Son" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" benim");
	confluence.page.storage = "<h1>Sprint Planı</h1><p>Hedef geniş ve net</p><p>Son</p>";
	confluence.page.version = 3;
	await refresh.click();
	const merge = page.locator("dialog.merge-dialog");
	await expect(merge).toBeVisible();
	await expect(merge.locator(".merge-conflict")).toHaveCount(0);
	await merge.getByRole("button", { name: "Apply to Document" }).click();
	await expect(merge).not.toBeVisible();
	await expect(page.locator("#editor p", { hasText: "Hedef geniş ve net" })).toBeVisible();
	await expect(page.locator("#editor p", { hasText: "Son benim" })).toBeVisible();
	expect(confluence.saves).toHaveLength(0);

	// Saved, the merge builds on the version it was pulled from.
	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	const changes = page.locator("dialog.changes");
	if (await changes.isVisible()) {
		await changes.getByRole("button", { name: "Save to Confluence" }).click();
	}
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves[0]?.version).toBe(4);
	expect(confluence.saves[0]?.storage).toBe(
		"<h1>Sprint Planı</h1><p>Hedef geniş ve net</p><p>Son benim</p>",
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("open pages are fetched on their own: taken in when unedited, marked when edited, red in a conflict", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const newer = (storage: string): void => {
		confluence.page.storage = storage;
		confluence.page.version += 1;
	};
	confluence.page.storage = "<h1>Sprint Planı</h1><p>Hedef</p><p>Son</p>";
	const { app, page, errors } = await launch();
	await page.clock.install();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();
	// The interval starts on the test's clock: turned off and on in Settings.
	const showSettings = async (): Promise<void> => {
		await clickMenu(app, "File", "Settings…");
		await openSettingsPage(page.locator(".settings-dialog"), "connections");
	};
	const tab = page.locator(".doc-tab", { hasText: "Sprint Planı" });
	const back = () => tab.click();
	const toggle = page.locator('[data-setting="confluenceFetch"]');
	const minutes = page.locator('[data-setting="confluenceFetchMinutes"]');
	await showSettings();
	await expect(toggle).toBeChecked();
	await expect(minutes).toHaveValue("10");
	await shot(page, "confluence-fetch-settings");
	await toggle.uncheck();
	await back();

	// Turned off, nothing is looked for.
	newer("<h1>Sprint Planı</h1><p>Hedef geniş</p><p>Son</p>");
	await page.clock.runFor("30:00");
	await expect(page.locator("#editor")).not.toContainText("geniş");
	await showSettings();
	await toggle.check();
	await minutes.fill("5");
	await minutes.press("Tab");
	await back();
	await expect(page.locator("#editor p", { hasText: "Hedef geniş" })).toBeVisible();
	await expect(page.locator(".notice", { hasText: "was updated" })).toContainText("version 2");
	await expect(page.locator(".save-status")).toHaveText("Saved");

	// While another document is shown, the tab says the page was updated, until it is looked at.
	await page.locator('[data-command="new-tab"]').click();
	newer("<h1>Sprint Planı</h1><p>Hedef geniş ve net</p><p>Son</p>");
	await page.clock.runFor("04:00");
	await expect(tab).not.toHaveAttribute("data-remote");
	await page.clock.runFor("01:30");
	await expect(tab).toHaveAttribute("data-remote", "updated");
	await expect(tab).not.toHaveAttribute("data-dirty");
	await back();
	await expect(tab).not.toHaveAttribute("data-remote");
	await expect(page.locator("#editor p", { hasText: "Hedef geniş ve net" })).toBeVisible();

	// The caret stays in its paragraph when another one is updated.
	await page.locator("#editor p", { hasText: "Son" }).click();
	await page.keyboard.press("End");
	newer("<h1>Sprint Planı</h1><p>Yeni bölüm</p><p>Hedef geniş ve net</p><p>Son</p>");
	await page.clock.runFor("05:00");
	await expect(page.locator("#editor p", { hasText: "Yeni bölüm" })).toBeVisible();
	await page.keyboard.type(" benim");
	await expect(page.locator("#editor p").last()).toHaveText("Son benim");

	// With edits the page is left alone: marked, and red once both changed the same paragraph.
	newer("<h1>Sprint Planı</h1><p>Yeni bölüm eklendi</p><p>Hedef geniş ve net</p><p>Son</p>");
	await page.clock.runFor("05:00");
	await expect(tab).toHaveAttribute("data-remote", "changed");
	await expect(page.locator("#editor")).not.toContainText("eklendi");
	await expect(page.locator('.notice[data-notice="remote"]')).toContainText("does not touch");
	newer(
		"<h1>Sprint Planı</h1><p>Yeni bölüm eklendi</p><p>Hedef geniş ve net</p><p>Son onların</p>",
	);
	await page.clock.runFor("05:00");
	await expect(tab).toHaveAttribute("data-remote", "conflict");
	const notice = page.locator('.notice[data-notice="remote"]');
	await expect(notice).toHaveAttribute("data-kind", "error");
	await shot(page, "confluence-fetch-conflict");

	// Merged from the notice, the mark goes.
	await notice.getByRole("button", { name: "Merge…" }).click();
	const merge = page.locator("dialog.merge-dialog");
	await expect(merge.locator(".merge-conflict")).toHaveCount(1);
	await merge.getByRole("button", { name: "Yours Everywhere" }).click();
	await merge.getByRole("button", { name: "Apply to Document" }).click();
	await expect(tab).not.toHaveAttribute("data-remote");
	await expect(notice).toHaveCount(0);
	await expect(page.locator("#editor p", { hasText: "Yeni bölüm eklendi" })).toBeVisible();
	await expect(page.locator("#editor p").last()).toHaveText("Son benim");
	expect(confluence.saves).toHaveLength(0);
	await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(confluence.saves[0]?.storage).toBe(
		"<h1>Sprint Planı</h1><p>Yeni bölüm eklendi</p><p>Hedef geniş ve net</p><p>Son benim</p>",
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("browses a space's page tree in the side pane and stars a page", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, userData, errors } = await launch();

	const pane = page.locator(".confluence-pane");
	// Without a connection there is no Confluence pane: it comes with the login.
	await expect(page.locator('.stripe-button[data-pane="confluence"]')).toHaveCount(0);
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");

	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");
	await expect(dialog).not.toBeVisible();

	// All spaces: each space is a branch.
	const spaceRow = pane.locator('[data-space="Geliştirme"]');
	await spaceRow.locator(".confluence-row-main").click();
	const root = pane.locator('[data-page="41"]');
	await expect(root).toHaveAttribute("aria-expanded", "false");
	await root.locator(".confluence-twisty").click();
	const child = pane.locator('[data-page="42"]');
	await expect(child).toContainText("Sprint Planı");
	// The server said it has no children: a leaf.
	await expect(child).not.toHaveAttribute("aria-expanded");

	// One space: its top-level pages are the roots; the choice is the default from now on.
	await chooseSpace(pane, "dev", "Geliştirme (DEV)");
	await expect(pane.locator(".confluence-page-item").first()).toHaveAttribute("data-page", "41");

	await child.locator(".confluence-row-main").click();
	await expect(page.locator("#editor h1").first()).toHaveText("Sprint Planı");
	await expect(child).toHaveAttribute("aria-current", "page");

	// Another page opens in a tab of its own; an open page is switched to, not opened twice.
	const tabs = page.locator(".doc-tab");
	await root.locator(".confluence-row-main").click();
	await expect(tabs).toHaveCount(2);
	await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
	await expect(page.locator("#editor p").first()).toHaveText("Hoş geldiniz");
	await child.locator(".confluence-row-main").click();
	await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
	await expect(tabs).toHaveCount(2);
	await expect(page.locator("#editor h1").first()).toHaveText("Sprint Planı");

	// Starring puts the page on top, in its own section.
	await child.getByRole("button", { name: "Add to favorites" }).click();
	await expect(pane.locator(".confluence-section").first()).toHaveText("Favorites");
	const favorite = pane.locator(".confluence-page-item").first();
	await expect(favorite).toHaveAttribute("data-page", "42");
	await expect(favorite.locator(".confluence-star")).toHaveAttribute("aria-pressed", "true");

	// Search replaces the tree with results.
	await pane.locator(".confluence-pane-search").fill("Sprint");
	await expect.poll(() => confluence.searches.at(-1)).toContain('title~"Sprint*"');
	await expect(pane.locator('[data-page="41"]')).toHaveCount(0);

	await expect
		.poll(async () => JSON.parse(await readFile(join(userData, "settings.json"), "utf8")))
		.toMatchObject({
			settings: {
				sidePane: "confluence",
				confluenceSpace: "DEV",
				confluenceFavorites: [{ site: confluence.site, id: "42", title: "Sprint Planı" }],
			},
		});

	// Unstarring from the favorites section takes it off.
	await favorite.locator(".confluence-star").click();
	await expect(pane.locator(".confluence-section")).toHaveCount(0);
	expect(errors).toEqual([]);
	await app.close();
});

test("searches inside pages with filters and more results, and finds the open page in the tree", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, errors } = await launch();

	const pane = page.locator(".confluence-pane");
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");
	await chooseSpace(pane, "dev", "Geliştirme (DEV)");

	// Contents: every word inside the pages, with the text around it and where each page is.
	await pane.getByRole("button", { name: "Contents" }).click();
	const search = pane.locator(".confluence-pane-search");
	await expect(search).toHaveAttribute("placeholder", /Words inside pages/);
	await expect(search).toHaveAttribute("title", /Search inside pages/);
	await search.fill("onay");
	await expect
		.poll(() => confluence.searches.at(-1))
		.toBe('type=page AND space="DEV" AND (text~"onay" OR text~"onay*")');
	const first = pane.locator('[data-page="42"]');
	await expect(first.locator(".confluence-excerpt")).toHaveText(
		"Sprint sonunda onay toplantısı & demo",
	);
	await expect(first.locator(".confluence-excerpt mark")).toHaveText("onay");
	await expect(first.locator(".confluence-page-path")).toHaveText("Ana Sayfa");
	await expect(pane.locator(".confluence-pane-message")).toHaveText("1 of 2 results");

	// More results come below the first ones.
	await pane.getByRole("button", { name: "Show more results" }).click();
	await expect(pane.locator(".confluence-result")).toHaveCount(2);
	await expect(pane.locator(".confluence-pane-message")).toHaveText("2 results");
	await expect(pane.getByRole("button", { name: "Show more results" })).toHaveCount(0);

	// Filters narrow the search; the button counts them.
	await pane.getByRole("button", { name: "Filters" }).click();
	await pane.getByRole("button", { name: "Past week" }).click();
	await pane.getByLabel("Only pages I worked on").check();
	await expect
		.poll(() => confluence.searches.at(-1))
		.toBe(
			'type=page AND space="DEV" AND (text~"onay" OR text~"onay*") AND lastmodified>=now("-1w") AND contributor=currentUser()',
		);
	await expect(pane.locator(".confluence-filter-count")).toHaveText("2");
	await pane.getByRole("button", { name: "Clear filters" }).click();
	await expect(pane.locator(".confluence-filter-count")).toHaveText("");

	// A result opens; the tree then finds it, opening the pages above it.
	await first.locator(".confluence-row-main").click();
	await expect(page.locator("#editor h1").first()).toHaveText("Sprint Planı");
	await search.fill("");
	await search.press("Enter");
	await pane.getByRole("button", { name: "Show the open page in the tree" }).click();
	const inTree = pane.locator('[data-page="42"]');
	await expect(inTree).toHaveAttribute("aria-current", "page");
	await expect(pane.locator('[data-page="41"]')).toHaveAttribute("aria-expanded", "true");
	await expect(inTree.locator(".confluence-row-main")).toBeFocused();

	// The arrow keys move through the tree: left goes up to the parent and closes it.
	await page.keyboard.press("ArrowLeft");
	await expect(pane.locator('[data-page="41"] .confluence-row-main')).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(pane.locator('[data-page="41"]')).toHaveAttribute("aria-expanded", "false");
	await page.keyboard.press("ArrowRight");
	await expect(pane.locator('[data-page="41"]')).toHaveAttribute("aria-expanded", "true");

	// Searching below a page of the tree.
	await pane.locator('[data-page="41"]').hover();
	await pane
		.locator('[data-page="41"]')
		.getByRole("button", { name: "Search in this page and the pages under it" })
		.click();
	await expect(pane.locator(".confluence-under")).toHaveText("Under “Ana Sayfa”");
	await search.fill("demo ");
	await expect
		.poll(() => confluence.searches.at(-1))
		.toBe('type=page AND space="DEV" AND ancestor=41 AND text~"demo"');
	expect(errors).toEqual([]);
	await app.close();
});

test("lists a level that fails with an error 500 another way, retries it, and widens the pane", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, userData, errors } = await launch();

	const pane = page.locator(".confluence-pane");
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");
	await chooseSpace(pane, "dev", "Geliştirme (DEV)");
	const root = pane.locator('[data-page="41"]');

	// Every way of asking fails: the error says so, without its type, and offers to try again.
	confluence.failing.children = "all";
	await root.locator(".confluence-twisty").click();
	const failed = pane.locator(".confluence-tree-note.error");
	await expect(failed).toContainText("HTTP 500: Internal error");
	await expect(failed).not.toContainText("ConfluenceError");

	// The heavy request alone fails: the simpler one lists the level.
	confluence.failing.children = "expand";
	await failed.getByRole("button", { name: "Try again" }).click();
	await expect(pane.locator('[data-page="42"]')).toContainText("Sprint Planı");
	await expect(failed).toHaveCount(0);

	// Row actions float over the row only when it is pointed at: the title has the width.
	const title = pane.locator('[data-page="42"] .confluence-row-main');
	const row = pane.locator('[data-page="42"]');
	const [titleBox, rowBox] = [await title.boundingBox(), await row.boundingBox()];
	expect((titleBox?.x ?? 0) + (titleBox?.width ?? 0)).toBeGreaterThan(
		(rowBox?.x ?? 0) + (rowBox?.width ?? 0) - 10,
	);
	await expect(row.getByRole("button", { name: "Add child page" })).toBeHidden();
	await row.hover();
	await expect(row.getByRole("button", { name: "Add child page" })).toBeVisible();

	// The navigation pane is widened by dragging its edge, and keeps the width.
	const navigation = page.locator(".navigation");
	const edge = await page.locator(".navigation-resizer").boundingBox();
	const before = (await navigation.boundingBox())?.width ?? 0;
	expect(edge).not.toBeNull();
	if (edge !== null) {
		await page.mouse.move(edge.x + edge.width / 2, edge.y + 100);
		await page.mouse.down();
		await page.mouse.move(edge.x + 152, edge.y + 100, { steps: 5 });
		await page.mouse.up();
	}
	await expect
		.poll(async () => (await navigation.boundingBox())?.width ?? 0)
		.toBeGreaterThan(before + 100);
	await expect
		.poll(
			async () =>
				JSON.parse(await readFile(join(userData, "settings.json"), "utf8")).settings
					.navigationWidth,
		)
		.toBeGreaterThan(before + 100);
	// Double-clicking the edge brings the default back.
	await page.locator(".navigation-resizer").dblclick();
	await expect.poll(async () => Math.round((await navigation.boundingBox())?.width ?? 0)).toBe(248);
	expect(errors).toEqual([]);
	await app.close();
});

test("adds a child page from the tree and opens it", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, errors } = await launch();

	const pane = page.locator(".confluence-pane");
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");

	await chooseSpace(pane, "dev", "Geliştirme (DEV)");
	const root = pane.locator('[data-page="41"]');
	await root.hover();
	await root.getByRole("button", { name: "Add child page" }).click();
	const title = pane.getByRole("textbox", { name: "Page title" });
	await expect(title).toBeFocused();
	// Escape gives up without a request.
	await title.press("Escape");
	await expect(title).toHaveCount(0);

	await root.hover();
	await root.getByRole("button", { name: "Add child page" }).click();
	await title.fill("Toplantı Notları");
	await title.press("Enter");

	await expect(page.locator(".doc-tab", { hasText: "Toplantı Notları" })).toBeVisible();
	const added = pane.locator('[data-page="43"]');
	await expect(added).toContainText("Toplantı Notları");
	await expect(added).toHaveAttribute("aria-current", "page");
	expect(confluence.created[0]?.body).toMatchObject({
		type: "page",
		title: "Toplantı Notları",
		space: { key: "DEV" },
		ancestors: [{ id: "41" }],
	});
	expect(errors).toEqual([]);
	await app.close();
});

test("copies a tree page's id and address from its menu, and moves pages by menu and by dragging", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, errors } = await launch();

	const pane = page.locator(".confluence-pane");
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");
	await chooseSpace(pane, "dev", "Geliştirme (DEV)");

	// A second child of page 41, to move around.
	const root = pane.locator('[data-page="41"]');
	await root.hover();
	await root.getByRole("button", { name: "Add child page" }).click();
	const title = pane.getByRole("textbox", { name: "Page title" });
	await title.fill("Notlar");
	await title.press("Enter");
	const sprint = pane.locator('[data-page="42"]');
	const notes = pane.locator('[data-page="43"]');
	await expect(notes).toContainText("Notlar");

	const menu = pane.locator(".confluence-popup");
	const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
	await sprint.locator(".confluence-row-main").click({ button: "right" });
	await menu.getByRole("menuitem", { name: "Copy page ID" }).click();
	await expect.poll(clipboard).toBe("42");
	await sprint.locator(".confluence-row-main").click({ button: "right" });
	await menu.getByRole("menuitem", { name: "Copy page URL" }).click();
	await expect.poll(clipboard).toBe(`${confluence.site}/pages/viewpage.action?pageId=42`);

	// Move…: a page id or address typed in, the page goes under it.
	await notes.locator(".confluence-row-main").click({ button: "right" });
	await menu.getByRole("menuitem", { name: "Move…" }).click();
	const target = menu.getByRole("textbox", { name: "Target page ID or URL, then Enter" });
	await target.fill(`${confluence.site}/pages/viewpage.action?pageId=42`);
	await target.press("Enter");
	await expect
		.poll(() => confluence.moves)
		.toEqual([{ id: "43", position: "append", target: "42" }]);

	// Cut, then placed from the menu of another page.
	await notes.locator(".confluence-row-main").click({ button: "right" });
	await menu.getByRole("menuitem", { name: "Cut (to move it under another page)" }).click();
	await expect(notes).toHaveClass(/cut/);
	await sprint.locator(".confluence-row-main").click({ button: "right" });
	await menu.getByRole("menuitem", { name: "Move “Notlar” before this page" }).click();
	await expect
		.poll(() => confluence.moves.at(-1))
		.toEqual({
			id: "43",
			position: "before",
			target: "42",
		});
	await expect(notes).not.toHaveClass(/cut/);

	// Dragged onto the middle of a row: under it, once the user agrees.
	page.once("dialog", (asked) => void asked.accept());
	await notes.dragTo(sprint);
	await expect
		.poll(() => confluence.moves.at(-1))
		.toEqual({
			id: "43",
			position: "append",
			target: "42",
		});
	// A page is not dropped on itself or below itself.
	await root.dragTo(sprint);
	expect(confluence.moves).toHaveLength(3);
	expect(errors).toEqual([]);
	await app.close();
});

test("saves an edit without rewriting the parts that were not edited", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const table =
		'<table><tbody><tr><th>Ad</th><th>Not</th></tr><tr><td colspan="2" style="background-color: #fffae6;"><p>birleşik</p></td></tr></tbody></table>';
	const jira =
		'<ac:structured-macro ac:name="jira"><ac:parameter ac:name="key">ABC-12</ac:parameter></ac:structured-macro>';
	confluence.page.storage = `<h1>Sprint Planı</h1>${table}${jira}<p>Hedef</p>`;
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();

	// The macro is a locked box, not text to edit.
	const box = page.locator("#editor pre[data-confluence-locked]");
	await expect(box).toHaveAttribute("data-confluence-locked", "🔒 jira — edit it in Confluence");
	await expect(box).toHaveAttribute("contenteditable", "false");
	// The merged cells are in a part nobody has edited yet: a notice, no loss yet.
	await expect(page.locator(".notice", { hasText: "Parts you do not edit" })).toBeVisible();

	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" eklendi");
	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");

	// Only the save question, no loss dialog: the edited paragraph lost nothing.
	// The table and the macro went back byte for byte.
	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves).toHaveLength(1);
	expect(confluence.saves[0]?.storage).toBe(
		`<h1>Sprint Planı</h1>${table}${jira}<p>Hedef eklendi</p>`,
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("repairs links an earlier version wrapped in themselves, and keeps them whole over saves", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const irops = "https://intra.example.com/bookingWS/IropsService";
	const pay = "https://lan.example.com/commonpay";
	const once = `${irops}](${irops})`;
	const twice = `${pay}\\](${pay})](${pay}](${pay}))`;
	confluence.page.storage = `<h1>Servisler</h1><p>IROPS: [<a href="${once}">${once}</a> adresi</p><p>Ödeme: [[<a href="${twice}">${twice}</a> olarak değişir</p><p>Hedef</p>`;
	const repaired = `<h1>Servisler</h1><p>IROPS: <a href="${irops}">${irops}</a> adresi</p><p>Ödeme: <a href="${pay}">${pay}</a> olarak değişir</p>`;
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();

	const links = page.locator("#editor a");
	await expect(links).toHaveText([irops, pay]);
	await expect(links.nth(0)).toHaveAttribute("href", irops);
	await expect(links.nth(1)).toHaveAttribute("href", pay);
	await expect(page.locator("#editor p").first()).toHaveText(`IROPS: ${irops} adresi`);
	// Nothing was edited: the page is written only when it is asked for.
	await expect(page.locator(".save-status")).toHaveText("Saved");
	const notice = page.locator(".notice", { hasText: "Repaired 2 link(s)" });
	await shot(page, "links-repaired");
	const asked = await recordMessageBoxes(app, 0);
	await notice.getByRole("button", { name: "Save" }).click();
	await expect.poll(() => confluence.saves.length).toBe(1);
	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves[0]?.storage).toBe(`${repaired}<p>Hedef</p>`);
	await expect(notice).toHaveCount(0);

	// The paragraph with the link is edited and saved, twice.
	for (const [i, word] of [" bir", " iki"].entries()) {
		await page
			.locator("#editor p")
			.first()
			.click({ position: { x: 5, y: 5 } });
		await page.keyboard.press("End");
		await page.keyboard.type(word);
		await page.locator('[data-command="save"]').click();
		await expect.poll(() => confluence.saves.length).toBe(i + 2);
		await expect(page.locator(".save-status")).toHaveText("Saved");
	}
	expect(confluence.saves[2]?.storage).toBe(
		`${repaired.replace(" adresi", " adresi bir iki")}<p>Hedef</p>`,
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("merges a page someone else saved meanwhile a block at a time, deciding the one conflict", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const table =
		'<table><tbody><tr><td colspan="2" style="background-color: #fffae6;"><p>birleşik</p></td></tr></tbody></table>';
	confluence.page.storage = `<h1>Sprint Planı</h1><p>Hedef</p>${table}<p>Kapsam</p><p>Son</p>`;
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();

	// The user edits two paragraphs.
	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" net");
	await page.locator("#editor p", { hasText: "Son" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" benim");

	// Meanwhile someone changes the table, another paragraph and the same last one.
	const theirTable = table.replace("birleşik", "güncel");
	confluence.page.storage = `<h1>Sprint Planı</h1><p>Hedef</p>${theirTable}<p>Kapsam geniş</p><p>Son onların</p>`;
	confluence.page.version = 4;

	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	const changes = page.locator("dialog.changes");
	if (await changes.isVisible()) {
		await changes.getByRole("button", { name: "Save to Confluence" }).click();
	}
	const notice = page.locator(".notice", { hasText: "changed on Confluence" });
	await expect(notice).toBeVisible();
	expect(confluence.saves).toHaveLength(0);
	await notice.getByRole("button", { name: "Merge…" }).click();

	const merge = page.locator("dialog.merge-dialog");
	await expect(merge).toBeVisible();
	await expect(merge.locator(".changes-summary")).toContainText(
		"1 change(s) of yours and 2 made on Confluence merged on their own.",
	);
	await expect(merge.locator(".merge-conflict")).toHaveCount(1);
	await expect(merge.locator(".merge-option.yours .merge-text")).toHaveText("Son benim");
	await expect(merge.locator(".merge-option.theirs .merge-text")).toHaveText("Son onların");
	await expect(merge.locator(".merge-option.yours mark")).toHaveText("benim");
	// Nothing is written until the conflict is decided.
	await expect(merge.getByRole("button", { name: "Merge and Save" })).toBeDisabled();
	await expect(merge.locator(".merge-status")).toHaveText("1 conflict(s) left to decide.");
	await merge.getByText("Keep both (yours first)").click();
	await merge.getByRole("button", { name: "Merge and Save" }).click();

	await expect(merge).not.toBeVisible();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	// Only the first save asked; the merge was seen and decided, so saving it asks nothing more.
	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves).toHaveLength(1);
	expect(confluence.saves[0]?.version).toBe(5);
	// Their table goes back as their XML, byte for byte; only the edited blocks are converted.
	expect(confluence.saves[0]?.storage).toBe(
		`<h1>Sprint Planı</h1><p>Hedef net</p>${theirTable}<p>Kapsam geniş</p><p>Son benim</p><p>Son onların</p>`,
	);
	await expect(page.locator("#editor p", { hasText: "Kapsam geniş" })).toBeVisible();

	// Writing goes on in the document; the merge is one edit: undo brings the user's own text back.
	await expect
		.poll(() => page.evaluate(() => document.activeElement?.closest("#editor") !== null))
		.toBe(true);
	await page.keyboard.press("Control+z");
	await expect(page.locator("#editor p", { hasText: "Kapsam geniş" })).toHaveCount(0);
	await expect(page.locator("#editor p", { hasText: "Son benim" })).toBeVisible();
	expect(errors).toEqual([]);
	await app.close();
});

test("keeps mentions and inline macros in a paragraph that is edited", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const mention = '<ac:link><ri:user ri:userkey="u1" /></ac:link>';
	const status =
		'<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">TAMAM</ac:parameter></ac:structured-macro>';
	confluence.page.storage = `<h1>Sprint Planı</h1><p>Sorumlu ${mention}, durum ${status}</p>`;
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();

	const atoms = page.locator('#editor a[href^="#confluence-keep-"]');
	await expect(atoms).toHaveText(["@Ayşe Balcı Polat", "TAMAM"]);
	// What they are shows in a card when pointed at, not in a tooltip.
	await expect(atoms.first()).not.toHaveAttribute("title");
	// Nothing in this page is lost by editing it.
	await expect(page.locator(".notice")).toHaveCount(0);

	await page.locator("#editor p").first().click();
	await page.keyboard.press("Home");
	await page.keyboard.type("Yeni ");
	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");

	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves[0]?.storage).toBe(
		`<h1>Sprint Planı</h1><p>Yeni Sorumlu ${mention}, durum ${status}</p>`,
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("mentions a person with @ and adds a Jira issue from the / menu, inside a line", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	confluence.page.storage = "<h1>Sprint Planı</h1><p>Hedef</p>";
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();

	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" için @ay");
	const picker = page.locator(".atom-picker");
	await expect(picker).toBeVisible();
	await expect(picker.locator(".kalem-slash-item")).toHaveText(["@Ayşe Balcı Polatayse"]);
	await page.keyboard.press("Enter");
	await expect(picker).toBeHidden();
	const mention = page.locator('#editor a[href^="#confluence-keep-mention-"]');
	await expect(mention).toHaveText("@Ayşe Balcı Polat");

	// The / menu's item opens the issue box in the line instead of changing the block.
	await page.keyboard.type("ve /jira");
	await page.keyboard.press("Enter");
	await expect(picker).toBeVisible();
	await page.keyboard.type("abc-7");
	await expect(picker.locator(".kalem-slash-item")).toHaveText(["◆ABC-7"]);
	await page.keyboard.press("Enter");
	await expect(page.locator('#editor a[href^="#confluence-keep-jira-"]')).toHaveText("ABC-7");
	await page.keyboard.type("bitti");
	await expect(page.locator("#editor p").first()).toHaveText(
		"Hedef için @Ayşe Balcı Polat ve ABC-7 bitti",
	);

	// The changes read as the page does, not as the links the atoms are kept in.
	await page.locator(".ribbon-changes").click();
	const changes = page.locator("dialog.changes");
	await expect(changes.locator(".changes-row.add .changes-text")).toHaveText(
		"Hedef için @Ayşe Balcı Polat ve ABC-7 bitti",
	);
	await changes.getByRole("button", { name: "Close", exact: true }).last().click();

	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves[0]?.storage).toBe(
		'<h1>Sprint Planı</h1><p>Hedef için <ac:link><ri:user ri:userkey="u1" /></ac:link> ve <ac:structured-macro ac:name="jira" ac:schema-version="1"><ac:parameter ac:name="server">Şirket Jira</ac:parameter><ac:parameter ac:name="serverId">j1</ac:parameter><ac:parameter ac:name="key">ABC-7</ac:parameter></ac:structured-macro> bitti</p>',
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("shows what a kept atom is when pointed at, and opens it with a click", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const mention = '<ac:link><ri:user ri:userkey="u1" /></ac:link>';
	const jira =
		'<ac:structured-macro ac:name="jira"><ac:parameter ac:name="server">System JIRA</ac:parameter><ac:parameter ac:name="serverId">j1</ac:parameter><ac:parameter ac:name="key">QR-48077</ac:parameter></ac:structured-macro>';
	const pageLink = '<ac:link><ri:page ri:content-title="Ana Sayfa" /></ac:link>';
	const toc =
		'<ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro>';
	confluence.page.storage = `<h1>Sprint Planı</h1><p>Sorumlu ${mention}, kayıt ${jira}, bkz. ${pageLink} ${toc} <a href="https://example.com/doc">belge</a></p>`;
	const { app, page, errors } = await launch();
	// Links opened in the browser are written down instead.
	await app.evaluate(({ shell }) => {
		const opened: string[] = [];
		(globalThis as { opened?: string[] }).opened = opened;
		shell.openExternal = async (url: string) => {
			opened.push(url);
		};
	});
	const opened = () => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []);

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();

	const atoms = page.locator('#editor a[href^="#confluence-keep-"]');
	await expect(atoms).toHaveText(["@Ayşe Balcı Polat", "QR-48077", "Ana Sayfa", "⟨toc⟩"]);
	const card = page.locator(".link-card");

	// A Jira issue: its server, and its address found among the application links.
	await atoms.nth(1).hover();
	await expect(card.locator(".link-card-kind")).toHaveText("Jira issue");
	await expect(card.locator(".link-card-title")).toHaveText("QR-48077");
	await expect(card.locator(".link-card-subtitle")).toHaveText("System JIRA");
	await expect(card.locator(".link-card-url")).toHaveText(
		"https://jira.example.com/browse/QR-48077",
	);
	await card.getByRole("button", { name: "Open in Browser" }).click();
	await expect(card).toBeHidden();
	await expect.poll(opened).toEqual(["https://jira.example.com/browse/QR-48077"]);

	// A mention: the person's name and profile, asked of the server.
	await page.mouse.move(0, 0);
	await atoms.nth(0).hover();
	await expect(card.locator(".link-card-title")).toHaveText("Ayşe Balcı Polat");
	await expect(card.locator(".link-card-subtitle")).toHaveText("ayse");

	// A click opens the atom in the browser at once.
	await page.mouse.move(0, 0);
	await atoms.nth(0).click();
	await expect
		.poll(opened)
		.toEqual(["https://jira.example.com/browse/QR-48077", `${confluence.site}/display/~ayse`]);

	// A macro that shows only in Confluence: its settings, and the page there.
	await page.mouse.move(0, 0);
	await atoms.nth(3).hover();
	await expect(card.locator(".link-card-kind")).toHaveText("Confluence macro: toc");
	await expect(card.locator(".link-card-fields")).toHaveText("maxLevel3");

	// A linked page also opens in a tab of Kalem.
	await page.mouse.move(0, 0);
	await atoms.nth(2).hover();
	await expect(card.locator(".link-card-kind")).toHaveText("Confluence page");
	await expect(card.locator(".link-card-url")).toHaveText(
		`${confluence.site}/display/DEV/Ana+Sayfa`,
	);
	await card.getByRole("button", { name: "Open in Kalem" }).click();
	await expect(page.locator(".doc-tab", { hasText: "Ana Sayfa" })).toBeVisible();
	await expect(page.locator("#editor p").first()).toHaveText("Hoş geldiniz");

	// An ordinary link: its address, opened from the card.
	await page.locator(".doc-tab", { hasText: "Sprint Planı" }).click();
	await page.locator('#editor a[href="https://example.com/doc"]').hover();
	await expect(card.locator(".link-card-kind")).toHaveText("Link");
	await expect(card.locator(".link-card-url")).toHaveText("https://example.com/doc");
	await card.getByRole("button", { name: "Open in Browser" }).click();
	await expect.poll(async () => (await opened()).at(-1)).toBe("https://example.com/doc");
	expect(errors).toEqual([]);
	await app.close();
});

test("the assistant searches Confluence and reads pages to answer, with a local CLI", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const folder = await tempDir("assistant-confluence");
	const lookUp = [
		"Bakıyorum.",
		"",
		"```kalem-confluence",
		JSON.stringify([{ search: "onay", mode: "content" }, { read: "42" }]),
		"```",
	].join("\n");
	const answer = `Onay toplantısı sprint sonunda yapılır. Kaynak: [Sprint Planı](${confluence.site}/pages/viewpage.action?pageId=42)`;
	const claude = await fakeClaude(folder, [
		["<confluence-results>", answer],
		["", lookUp],
	]);
	const { app, page, errors } = await launch({
		settings: { assistant: true },
		env: { KALEM_CLAUDE: claude.path },
	});

	// Connected to Confluence; its pane comes with the connection.
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");

	const assistant = page.locator(".assistant");
	await expect(assistant.locator(".assistant-subtitle")).toHaveText("9.9.9 (Claude Code)");
	const input = assistant.locator(".assistant-input");
	await input.fill("Onay toplantısı ne zaman? Confluence'tan bul");
	await input.press("Enter");

	// The look-ups show as steps; the answer cites the page.
	const reply = assistant.locator(".assistant-assistant").last();
	await expect(reply.locator(".assistant-markdown").last()).toContainText(
		"Onay toplantısı sprint sonunda yapılır.",
	);
	await expect(reply.locator('.assistant-markdown a[href*="pageId=42"]')).toHaveText(
		"Sprint Planı",
	);
	await expect(reply).not.toContainText("kalem-confluence");
	await expect(reply.locator(".assistant-steps li")).toHaveText([
		"Searched Confluence for “onay”",
		"Read the Confluence page “Sprint Planı”",
	]);

	// Kalem ran the requests and sent what they found back in the same conversation.
	const calls = await claude.calls();
	expect(calls).toHaveLength(2);
	expect(calls[0]?.args.join(" ")).toContain(`connected to the Confluence site ${confluence.site}`);
	expect(confluence.searches).toContain('type=page AND (text~"onay" OR text~"onay*")');
	const results = calls[1]?.prompt ?? "";
	expect(calls[1]?.args).toEqual(expect.arrayContaining(["--resume", "sess-1"]));
	expect(results).toContain('Search (inside pages) for "onay": 2 pages');
	expect(results).toContain("1. Sprint Planı (page id 42)");
	expect(results).toContain("text: Sprint sonunda «onay» toplantısı & demo");
	expect(results).toContain('Page "Sprint Planı" (page id 42, space DEV)');
	expect(results).toContain("Hedef");
	expect(errors).toEqual([]);
	await app.close();
});

test("Claude Code searches Confluence with Kalem's own tools, through its MCP server", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const folder = await tempDir("assistant-confluence-mcp");
	const answer = `Onay toplantısı sprint sonunda yapılır. Kaynak: [Sprint Planı](${confluence.site}/pages/viewpage.action?pageId=42)`;
	const claude = await fakeClaude(folder, answer, [
		{ name: "confluence_search", input: { query: "onay" } },
		{ name: "confluence_read_page", input: { page_id: "42" } },
	]);
	const { app, page, errors } = await launch({
		settings: { assistant: true },
		env: { KALEM_CLAUDE: claude.path },
	});

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");

	const assistant = page.locator(".assistant");
	await expect(assistant.locator(".assistant-subtitle")).toHaveText("9.9.9 (Claude Code)");
	const input = assistant.locator(".assistant-input");
	await input.fill("Test için gds pnr nasıl bulurum? Confluence'tan ara");
	await input.press("Enter");

	const reply = assistant.locator(".assistant-assistant").last();
	await expect(reply.locator(".assistant-markdown").last()).toContainText(
		"Onay toplantısı sprint sonunda yapılır.",
	);
	await expect(reply.locator(".assistant-steps li")).toHaveText([
		"Searched Confluence for “onay”",
		"Read the Confluence page “42”",
	]);

	// One run: the CLI called Kalem's tools itself, allowed without asking, and they reached the site.
	const calls = await claude.calls();
	expect(calls).toHaveLength(1);
	const args = calls[0]?.args ?? [];
	expect(args).toEqual(
		expect.arrayContaining([
			"--mcp-config",
			"--allowedTools",
			"mcp__kalem__confluence_search",
			"mcp__kalem__confluence_read_page",
		]),
	);
	// Its own WebFetch may not go to the site: only Kalem's tools reach it.
	expect(args).toContain(`WebFetch(domain:${new URL(confluence.site).hostname})`);
	const system = args[args.indexOf("--append-system-prompt") + 1] ?? "";
	expect(system).toContain("`mcp__kalem__confluence_search`");
	expect(system).toContain("Do not use WebFetch");
	const [search, read] = calls[0]?.tools ?? [];
	expect(search?.allowed).toBe(true);
	expect(search?.text).toContain("1. Sprint Planı (page id 42)");
	expect(search?.text).toContain("text: Sprint sonunda «onay» toplantısı & demo");
	expect(read?.text).toContain('Page "Sprint Planı" (page id 42, space DEV)');
	expect(read?.text).toContain("Hedef");
	expect(confluence.searches).toContain('type=page AND (text~"onay" OR text~"onay*")');
	expect(errors).toEqual([]);
	await app.close();
});

test("edits a column of a page layout and keeps the layout", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const layout =
		'<ac:layout><ac:layout-section ac:type="two_equal"><ac:layout-cell><p>Sol sütun</p></ac:layout-cell><ac:layout-cell><p>Hedef</p></ac:layout-cell></ac:layout-section></ac:layout>';
	confluence.page.storage = `<h1>Sprint Planı</h1>${layout}`;
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await dialog.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(dialog).not.toBeVisible();

	const markers = page.locator('#editor pre[data-confluence-kind="layout"]');
	await expect(markers).toHaveCount(3);
	await expect(markers.nth(1)).toHaveAttribute(
		"data-confluence-locked",
		"▥ Section 1 · column 2 of 2",
	);
	await expect(markers.nth(2)).toHaveAttribute("data-confluence-locked", "▥ End of columns");
	// A layout is no longer something saving would lose.
	await expect(page.locator(".notice")).toHaveCount(0);

	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" eklendi");
	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");

	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves[0]?.storage).toBe(
		`<h1>Sprint Planı</h1>${layout.replace("<p>Hedef</p>", "<p>Hedef eklendi</p>")}`,
	);
	expect(errors).toEqual([]);
	await app.close();
});

test("manages the attachments of a page", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, errors } = await launch();
	const folder = await tempDir("kalem-attachments-");
	const report = join(folder, "rapor.pdf");
	await writeFile(report, "%PDF-1.4 rapor");

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const connect = page.locator(".confluence-dialog");
	await connect.locator('input[type="url"]').fill(confluence.site);
	await connect.locator('input[type="password"]').fill(TOKEN);
	await connect.getByRole("button", { name: "Connect" }).click();
	await connect.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await expect(page.locator("#editor h1").first()).toHaveText("Sprint Planı");

	await clickMenu(app, "File", "Confluence & Jira", "Confluence Attachments…");
	const dialog = page.locator(".attachments");
	await expect(dialog.locator(".attachments-title")).toHaveText("Attachments of “Sprint Planı”");
	const logo = dialog.locator('[data-name="logo.png"]');
	// The page shows the image: it is marked, with a preview and who uploaded it.
	await expect(logo.locator(".attachments-used")).toHaveText("On the page");
	await expect(logo.locator(".attachments-meta")).toContainText("Ayşe Yılmaz");
	await expect
		.poll(() => logo.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBe(1);

	// Upload a file; the same name again is kept under a free name.
	await stubOpenDialog(app, [report]);
	await dialog.getByRole("button", { name: "Upload Files…" }).click();
	const pdf = dialog.locator('[data-name="rapor.pdf"]');
	await expect(pdf).toContainText("version 1");
	await expect(pdf.locator(".attachments-used")).toHaveCount(0);
	expect(confluence.attachments.at(-1)).toMatchObject({ type: "application/pdf" });
	let asked = await recordMessageBoxes(app, 1);
	await dialog.getByRole("button", { name: "Upload Files…" }).click();
	await expect(dialog.locator('[data-name="rapor-2.pdf"]')).toBeVisible();
	expect(await asked()).toEqual(["“rapor.pdf” is already attached to this page."]);

	// Download a copy, and open one with the system's app.
	const saved = join(folder, "kopya.pdf");
	await stubSaveDialog(app, saved);
	await pdf.getByRole("button", { name: "Download…" }).click();
	await expect(dialog.locator(".attachments-message")).toHaveText(`Saved to ${saved}`);
	expect(await readFile(saved, "utf8")).toBe("%PDF-1.4 rapor");
	await app.evaluate(({ shell }) => {
		shell.openPath = async (path: string) => {
			(globalThis as { opened?: string }).opened = path;
			return "";
		};
	});
	await pdf.getByRole("button", { name: "Open" }).click();
	const opened = () => app.evaluate(() => (globalThis as { opened?: string }).opened ?? "");
	await expect.poll(opened).toMatch(/rapor\.pdf$/);
	expect(await readFile(await opened(), "utf8")).toBe("%PDF-1.4 rapor");

	// Delete asks first.
	asked = await recordMessageBoxes(app, 0);
	await dialog.locator('[data-name="rapor-2.pdf"]').getByRole("button", { name: "Delete" }).click();
	await expect(dialog.locator('[data-name="rapor-2.pdf"]')).toHaveCount(0);
	expect(await asked()).toEqual(["Delete “rapor-2.pdf” from the page?"]);
	expect(confluence.attachments.map((item) => item.name)).toEqual(["logo.png", "rapor.pdf"]);

	// Insert links it in the page, which saves it as an attachment link.
	await dialog.getByRole("button", { name: "Close" }).click();
	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");
	await clickMenu(app, "File", "Confluence & Jira", "Confluence Attachments…");
	await pdf.getByRole("button", { name: "Insert" }).click();
	await expect(dialog).not.toBeVisible();
	await expect(page.locator("#editor a", { hasText: "rapor.pdf" })).toBeVisible();
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(confluence.saves[0]?.storage).toContain(
		'<ac:link><ri:attachment ri:filename="rapor.pdf" /><ac:link-body>rapor.pdf</ac:link-body></ac:link>',
	);

	await clickMenu(app, "File", "Confluence & Jira", "Confluence Attachments…");
	await expect(pdf.locator(".attachments-used")).toHaveText("On the page");
	await dialog.getByRole("button", { name: "Close" }).click();

	// Attach File on a Confluence page uploads to the page too.
	const notes = join(folder, "notlar.txt");
	await writeFile(notes, "not");
	await stubOpenDialog(app, [notes]);
	await clickMenu(app, "Insert", "Attach File…");
	await expect(page.locator("#editor a", { hasText: "notlar.txt" })).toBeVisible();
	expect(confluence.attachments.map((item) => item.name)).toContain("notlar.txt");
	expect(errors).toEqual([]);
	await app.close();
});

test("opens an attachment from its link in the page", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	confluence.page.storage =
		'<p>Loglar:</p><p><ac:link><ri:attachment ri:filename="Troya Logları.txt" /><ac:link-body>Troya Logları.txt</ac:link-body></ac:link></p>';
	confluence.attachments.push({
		id: "att2",
		name: "Troya Logları.txt",
		type: "text/plain",
		version: 1,
		bytes: Buffer.from("log satırı"),
	});
	const { app, page, errors } = await launch();
	const folder = await tempDir("kalem-attachment-link-");

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const connect = page.locator(".confluence-dialog");
	await connect.locator('input[type="url"]').fill(confluence.site);
	await connect.locator('input[type="password"]').fill(TOKEN);
	await connect.getByRole("button", { name: "Connect" }).click();
	await connect.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	const link = page.locator("#editor a", { hasText: "Troya Logları.txt" });
	await expect(link).toBeVisible();

	// Hovering the link offers the attachment.
	const card = page.locator(".attachment-card");
	await link.hover();
	await expect(card).toBeVisible();
	await expect(card.locator(".attachment-card-name")).toHaveText("Troya Logları.txt");
	const saved = join(folder, "log.txt");
	await stubSaveDialog(app, saved);
	await card.getByRole("button", { name: "Download…" }).click();
	await expect(card).toBeHidden();
	await expect(page.locator(".notice", { hasText: `Saved to ${saved}` })).toBeVisible();
	expect(await readFile(saved, "utf8")).toBe("log satırı");

	// Attachments… opens the dialog on that file.
	await page.locator("#editor p", { hasText: "Loglar:" }).hover();
	await expect(card).toBeHidden();
	await link.hover();
	await card.getByRole("button", { name: "Attachments…" }).click();
	const dialog = page.locator(".attachments");
	await expect(dialog.locator(".attachments-filter")).toHaveValue("Troya Logları.txt");
	await expect(dialog.locator(".attachments-item")).toHaveCount(1);
	await dialog.getByRole("button", { name: "Close" }).click();

	// Ctrl+click opens it in the system's app.
	await app.evaluate(({ shell }) => {
		shell.openPath = async (path: string) => {
			(globalThis as { opened?: string }).opened = path;
			return "";
		};
	});
	await link.click({ modifiers: ["Control"] });
	const opened = () => app.evaluate(() => (globalThis as { opened?: string }).opened ?? "");
	await expect.poll(opened).toMatch(/Troya Logları\.txt$/);
	expect(await readFile(await opened(), "utf8")).toBe("log satırı");
	expect(errors).toEqual([]);
	await app.close();
});

test("draws a diagram on a Confluence page as an attachment", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, errors } = await launch();

	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const connect = page.locator(".confluence-dialog");
	await connect.locator('input[type="url"]').fill(confluence.site);
	await connect.locator('input[type="password"]').fill(TOKEN);
	await connect.getByRole("button", { name: "Connect" }).click();
	await connect.locator(".quick-open-item", { hasText: "Sprint Planı" }).click();
	await page.locator("#editor p", { hasText: "Hedef" }).click();
	await page.keyboard.press("End");

	const editor = page.locator(".diagram-editor");
	await clickMenu(app, "Insert", "Diagram…");
	await editor.locator('[data-shape="terminal"]').click();
	await editor.getByRole("textbox", { name: "Diagram name" }).fill("Akış");
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();

	// Two attachments: the picture and its JSON.
	const uploaded = () => confluence.attachments.find((item) => item.name === "Akış.diagram.png");
	const data = () => confluence.attachments.find((item) => item.name === "Akış.diagram.json");
	expect(uploaded()).toMatchObject({ type: "image/png", version: 1 });
	expect(data()).toMatchObject({ type: "application/json", version: 1 });
	expect(readPngText(new Uint8Array(uploaded()?.bytes ?? []), "kalem-diagram")).not.toBeNull();
	const nodes = () => parseDiagram(data()?.bytes.toString("utf8") ?? "")?.nodes.length;
	expect(nodes()).toBe(1);
	const image = page.locator('#editor img[alt="Akış"]');
	await expect(image).toHaveAttribute("src", "Akış.diagram.png");
	await expect
		.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBeGreaterThan(100);

	const asked = await recordMessageBoxes(app, 0);
	await page.locator('[data-command="save"]').click();
	await expect(page.locator(".save-status")).toHaveText("Saved");
	expect(await asked()).toEqual(["Update the page on Confluence?"]);
	expect(confluence.saves[0]?.storage).toContain(
		'<p>Hedef</p><p><ac:image ac:alt="Akış"><ri:attachment ri:filename="Akış.diagram.png" /></ac:image></p>',
	);

	// Editing it again uploads a new version of the same attachment.
	await image.dblclick();
	await expect(editor).toBeVisible();
	await expect(editor.locator(".kd-node")).toHaveCount(1);
	await editor.locator('[data-shape="process"]').click();
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();
	expect(uploaded()?.version).toBe(2);
	expect(data()?.version).toBe(2);
	expect(nodes()).toBe(2);

	// And again: every edit is a new version.
	await expect(image).toHaveAttribute("src", "Akış.diagram.png");
	await image.dblclick();
	await expect(editor).toBeVisible();
	await editor.locator('[data-shape="decision"]').click();
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();
	expect(uploaded()?.version).toBe(3);
	expect(nodes()).toBe(3);
	expect(errors).toEqual([]);
	await app.close();
});

test("puts favorites in groups: from a menu or by dragging, renamed, closed and taken apart", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const { app, page, userData, errors } = await launch({
		settings: {
			sidePane: "confluence",
			navigation: true,
			confluenceFavorites: [
				{ site: confluence.site, id: "41", title: "Ana Sayfa" },
				{ site: confluence.site, id: "42", title: "Sprint Planı" },
			],
		},
	});
	const pane = page.locator(".confluence-pane");
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const dialog = page.locator(".confluence-dialog");
	await dialog.locator('input[type="url"]').fill(confluence.site);
	await dialog.locator('input[type="password"]').fill(TOKEN);
	await dialog.getByRole("button", { name: "Connect" }).click();
	await expect(dialog.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");
	await showPane(page, "confluence");

	const favorite = (id: string) => pane.locator(`[data-page="${id}"][draggable="true"]`);
	const group = (name: string) => pane.locator(`[data-group="${name}"]`);
	await expect(favorite("41")).toHaveAttribute("aria-level", "1");

	// A new group from a favorite's menu.
	await favorite("42").hover();
	await favorite("42").getByRole("button", { name: "Put in a group…" }).click();
	const popup = pane.locator(".confluence-popup");
	await expect(popup.locator(".confluence-popup-item")).toHaveText(["✓ No group"]);
	await popup.locator("input").fill("Sprintler");
	await popup.locator("input").press("Enter");
	await expect(group("Sprintler")).toContainText("1 pages");
	await expect(favorite("42")).toHaveAttribute("aria-level", "2");

	// Dragged onto the group, another joins it.
	await favorite("41").dragTo(group("Sprintler"));
	await expect(group("Sprintler")).toContainText("2 pages");
	await expect(favorite("41")).toHaveAttribute("aria-level", "2");
	await page.screenshot({ path: "test-results/confluence-groups.png" });

	// Closed, its pages are hidden; renamed, it stays closed.
	await group("Sprintler").locator(".confluence-row-main").click();
	await expect(group("Sprintler")).toHaveAttribute("aria-expanded", "false");
	await expect(favorite("41")).toHaveCount(0);
	await group("Sprintler").hover();
	await group("Sprintler").getByRole("button", { name: "Rename the group" }).click();
	await popup.locator("input").fill("Planlama");
	await popup.locator("input").press("Enter");
	await expect(group("Planlama")).toHaveAttribute("aria-expanded", "false");
	await group("Planlama").locator(".confluence-row-main").click();

	// Dropped on the Favorites heading, a page leaves its group.
	await favorite("42").dragTo(pane.locator(".confluence-section").first());
	await expect(favorite("42")).toHaveAttribute("aria-level", "1");
	await expect(group("Planlama")).toContainText("1 pages");
	await expect
		.poll(async () => JSON.parse(await readFile(join(userData, "settings.json"), "utf8")))
		.toMatchObject({
			settings: {
				confluenceFavorites: [
					{ site: confluence.site, id: "41", title: "Ana Sayfa", group: "Planlama" },
					{ site: confluence.site, id: "42", title: "Sprint Planı" },
				],
			},
		});

	// Taken apart, its pages stay in the favorites.
	await group("Planlama").hover();
	await group("Planlama").getByRole("button", { name: "Take the group apart" }).click();
	await expect(pane.locator("[data-group]")).toHaveCount(0);
	await expect(favorite("41")).toHaveAttribute("aria-level", "1");
	expect(errors).toEqual([]);
	await app.close();
});

test("publishes a local Markdown file as a new page where the user chooses, with its pictures", async () => {
	const confluence = await fakeConfluence();
	cleanup.push(confluence.close);
	const folder = await tempDir("publish");
	const { mkdir } = await import("node:fs/promises");
	await mkdir(join(folder, "images"));
	await writeFile(join(folder, "images", "akis.png"), PNG_1X1);
	const doc = join(folder, "analiz.md");
	await writeFile(
		doc,
		"# Koltuk Seçimi Analizi\n\nAkış:\n\n![akış](images/akis.png)\n\n![kayıp](images/yok.png)\n",
	);
	const { app, page, errors } = await launch({ args: [doc] });
	await expect(page.locator(".doc-tab", { hasText: "analiz" })).toBeVisible();

	// Connected first, as the dialog asks.
	await clickMenu(app, "File", "Confluence & Jira", "Open from Confluence…");
	const login = page.locator(".confluence-dialog");
	await login.locator('input[type="url"]').fill(confluence.site);
	await login.locator('input[type="password"]').fill(TOKEN);
	await login.getByRole("button", { name: "Connect" }).click();
	await expect(login.locator(".quick-open-item")).toHaveCount(1);
	await page.keyboard.press("Escape");

	// The button is at the ribbon's right end once Confluence is connected, on any of its tabs.
	await page.locator(".doc-tab", { hasText: "analiz" }).click();
	await page.locator(".ribbon-publish").click();
	const dialog = page.locator(".publish-dialog");
	await expect(dialog).toBeVisible();
	// The opening heading is the title, and is not repeated on the page.
	await expect(dialog.locator(".publish-field input").first()).toHaveValue("Koltuk Seçimi Analizi");
	await expect(dialog.locator(".publish-check").first()).toBeVisible();
	await expect(dialog.locator(".publish-files")).toHaveText(
		"2 pictures and files of the document go with it as attachments.",
	);
	await expect(dialog.locator(".publish-space input")).toHaveValue("Geliştirme (DEV)");
	// The space's tree: the page goes under a page opened in it.
	await expect(dialog.locator(".publish-where")).toHaveText("The new page goes to: Geliştirme");
	await dialog.locator('.publish-node-label[data-page="41"]').click();
	await expect(dialog.locator(".publish-where")).toHaveText(
		"The new page goes to: Geliştirme › Ana Sayfa",
	);
	await dialog.getByRole("button", { name: "Publish", exact: true }).click();

	await expect(dialog.locator(".publish-done-title")).toHaveText(
		"Published: Koltuk Seçimi Analizi",
	);
	await expect(dialog.locator(".publish-files")).toHaveText("1 pictures and files attached.");
	await expect(dialog.locator(".publish-status")).toHaveText(
		"These could not be read and are missing on the page: images/yok.png",
	);
	const made = confluence.created[0];
	expect(made?.body).toMatchObject({
		type: "page",
		title: "Koltuk Seçimi Analizi",
		space: { key: "DEV" },
		ancestors: [{ id: "41" }],
	});
	expect(made?.files?.map((file) => file.name)).toEqual(["akis.png"]);
	expect(made?.storage).toContain('<ri:attachment ri:filename="akis.png" />');
	expect(made?.storage).toContain("<p>Akış:</p>");
	expect(made?.storage).not.toContain("<h1>");
	// The new page opens in Kalem.
	await dialog.locator(".dialog-foot").getByRole("button", { name: "Close" }).click();
	await expect(dialog).toBeHidden();
	await expect(page.locator(".doc-tab", { hasText: "Koltuk Seçimi Analizi" })).toBeVisible();
	// The missing picture, and the new page's attachment the fake does not serve, are not found.
	expect(errors.filter((error) => !error.includes("404"))).toEqual([]);
	await app.close();
});
