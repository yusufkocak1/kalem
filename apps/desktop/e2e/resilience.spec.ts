import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import type { AddressInfo, Socket } from "node:net";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import {
	clickMenu,
	launch,
	recordMessageBoxes,
	showPane,
	stubOpenDialog,
	stubSaveDialog,
	tempDir,
} from "./launch.js";
import { shot } from "./shots.js";

async function folderOf(files: Record<string, string>): Promise<string> {
	const folder = await tempDir("saglam");
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(folder, path)), { recursive: true });
		await writeFile(join(folder, path), text);
	}
	return folder;
}

async function openFolder(app: ElectronApplication, folder: string): Promise<void> {
	await stubOpenDialog(app, [folder]);
	await clickMenu(app, "File", "Open Folder…");
}

const row = (page: Page, name: string) =>
	page.locator(".files-item", { has: page.getByText(name, { exact: true }) });

test("files deep in a project are in the Files pane and in Quick Open", async () => {
	const file = "services/order/src/main/java/com/acme/order/domain/model/OrderLine.java";
	const folder = await folderOf({
		[file]: "class OrderLine {}\n",
		"oku.md": "# Oku\n",
		[`${"uzun-ad-".repeat(8)}.md`]: "# Uzun\n",
	});
	const { app, page, errors } = await launch({ args: [join(folder, "oku.md")] });
	await openFolder(app, folder);
	await showPane(page, "files");
	// A long name near the top is cut short, the tree does not scroll for it.
	const list = page.locator(".files-list");
	const scrolls = () => list.evaluate((el) => el.scrollWidth - el.clientWidth);
	await expect(row(page, `${"uzun-ad-".repeat(8)}.md`)).toBeVisible();
	expect(await scrolls()).toBe(0);
	for (const name of file.split("/").slice(0, -1)) await row(page, name).last().click();
	await expect(row(page, "OrderLine.java")).toBeVisible();
	// Its name can be scrolled to in a narrow pane.
	const name = page.locator(".files-name", { hasText: "OrderLine.java" });
	expect((await name.boundingBox())?.width).toBeGreaterThan(80);
	expect(await scrolls()).toBeGreaterThan(0);
	await name.scrollIntoViewIfNeeded();
	await shot(page, "derin-dosya");

	await clickMenu(app, "File", "Quick Open…");
	await page.keyboard.type("orderline");
	await expect(page.locator(".quick-open-item")).toHaveText([/OrderLine\.java/]);
	expect(errors).toEqual([]);
	await app.close();
});

test("a server that never answers is given up on, and says so", async () => {
	const open = new Set<Socket>();
	const server = createServer((socket) => open.add(socket.on("error", () => {})));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	const { app, page, errors } = await launch({ env: { KALEM_ANSWER_LIMIT: "1000" } });
	try {
		for (const [item, dialog] of [
			["Open from Confluence…", ".confluence-dialog"],
			["Jira…", ".jira-dialog"],
		] as const) {
			await clickMenu(app, "File", "Confluence & Jira", item);
			const box = page.locator(dialog);
			await box.locator('input[type="url"]').fill(`http://127.0.0.1:${port}`);
			await box.locator('input[type="password"]').fill("belirteç");
			await box.getByRole("button", { name: "Connect" }).click();
			await expect(box.locator(".confluence-error")).toContainText(
				`Could not connect: 127.0.0.1:${port} did not answer in time.`,
			);
			await expect(box.getByRole("button", { name: "Connect" })).toBeEnabled();
			await shot(page, `yanit-yok-${dialog.slice(1)}`);
			await page.keyboard.press("Escape");
			await expect(box).toBeHidden();
		}
		expect(errors).toEqual([]);
		await app.close();
	} finally {
		for (const socket of open) socket.destroy();
		server.close();
	}
});

test("links follow a renamed file: on disk, in an open tab and in unsaved text", async () => {
	const folder = await folderOf({
		"b.md": "# B\n",
		"alt/kapali.md": "* bir [b](../b.md#iki)\n",
		"acik.md": "Açık [b](b.md)\n",
		"yazilan.md": "Yazılan [b](b.md)\n",
		"ilgisiz.md": "b.md yalnızca yazıda\n",
	});
	const { app, page, errors } = await launch({
		args: ["b.md", "acik.md", "yazilan.md"].map((name) => join(folder, name)),
	});
	await openFolder(app, folder);
	await page.locator("#editor p", { hasText: "Yazılan" }).click();
	await page.keyboard.press("End");
	await page.keyboard.type(" kaydedilmedi");
	await expect(page.locator(".save-status")).toHaveText("Unsaved");

	const asked = await recordMessageBoxes(app, 0);
	await showPane(page, "files");
	await row(page, "b.md").click();
	// The click brings its tab; the keys stay with the tree.
	await expect(page.locator(".doc-tab[aria-selected=true]")).toContainText("b");
	await page.keyboard.press("F2");
	await page.locator(".files-rename").fill("yeni ad.md");
	await page.keyboard.press("Enter");
	await expect
		.poll(asked)
		.toEqual(["3 documents link to “b.md”. Change their links to the new name?"]);

	const read = (name: string) => readFile(join(folder, name), "utf8");
	await expect.poll(() => read("alt/kapali.md")).toBe("* bir [b](../yeni%20ad.md#iki)\n");
	await expect.poll(() => read("acik.md")).toBe("Açık [b](yeni%20ad.md)\n");
	expect(await read("ilgisiz.md")).toBe("b.md yalnızca yazıda\n");
	// Its text is not saved yet: the tab has the new link, the file waits for the save.
	expect(await read("yazilan.md")).toBe("Yazılan [b](b.md)\n");
	const tab = (name: string) => page.locator(".doc-tab", { hasText: name });
	await tab("yazilan").click();
	await expect(page.locator("#editor a")).toHaveAttribute("href", /yeni%20ad\.md$/);
	await clickMenu(app, "File", "Save");
	await expect.poll(() => read("yazilan.md")).toBe("Yazılan [b](yeni%20ad.md) kaydedilmedi\n");
	await tab("acik").click();
	await expect(page.locator("#editor a")).toHaveAttribute("href", /yeni%20ad\.md$/);
	await expect(page.locator(".save-status")).not.toHaveText("Unsaved");
	expect(errors).toEqual([]);
	await app.close();
});

test("damaged files of the app are set aside and told of; the settings go back to their last good copy", async () => {
	const folder = await folderOf({ "a.md": "# A\n" });
	const first = await launch({ args: [join(folder, "a.md")], settings: { theme: "dark" } });
	await first.app.close();
	const settings = join(first.userData, "settings.json");
	await writeFile(settings, '{"settings": {"theme": "da');

	const { app, page, userData, errors } = await launch({ userData: first.userData });
	expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");
	const names = await readdir(userData);
	const broken = names.find((name) => name.startsWith("settings.json.broken-"));
	expect(await readFile(join(userData, broken as string), "utf8")).toBe(
		'{"settings": {"theme": "da',
	);

	// The chats are read when the assistant opens.
	const asked = await recordMessageBoxes(app, 0);
	await writeFile(join(userData, "local-notes.json"), "\0\0\0");
	await stubOpenDialog(app, [join(folder, "a.md")]);
	await clickMenu(app, "File", "Open…");
	await expect(page.locator("#editor h1")).toHaveText("A");
	await expect.poll(asked).toContain("Some of Kalem's own files could not be read");
	expect(errors).toEqual([]);
	await app.close();
});

/** A window with a file and unsaved text whose draft is written. */
async function withUnsavedText() {
	const folder = await folderOf({ "a.md": "# A\n\nİlk satır.\n" });
	const launched = await launch({ args: [join(folder, "a.md")] });
	const { page, userData } = launched;
	await page.locator(".doc-tab-new").click();
	await expect(page.locator(".doc-tab")).toHaveCount(2);
	await page.locator("#editor").click();
	await page.keyboard.type("Kaydedilmemiş yazı");
	const drafts = join(userData, "drafts");
	await expect
		.poll(async () => {
			const names = await readdir(drafts).catch(() => []);
			const texts = await Promise.all(
				names.map((name) => readFile(join(drafts, name), "utf8").catch(() => "")),
			);
			return texts.join("\n");
		})
		.toContain("Kaydedilmemiş yazı");
	return launched;
}

async function expectBack(page: Page): Promise<void> {
	await expect(page.locator("#editor")).toContainText("Kaydedilmemiş yazı");
	await expect(page.locator(".doc-tab")).toHaveCount(2);
	await page.locator(".doc-tab").first().click();
	await expect(page.locator("#editor")).toContainText("İlk satır.");
}

test("a crashed window offers its tabs again, unsaved text too", async () => {
	const { app } = await withUnsavedText();
	const asked = await recordMessageBoxes(app, 0);
	const next = app.waitForEvent("window");
	await app.evaluate(({ BrowserWindow }) => {
		BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer();
	});
	const page = await next;
	expect(await asked()).toEqual(["This window stopped unexpectedly"]);
	await expectBack(page);
	expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
	// "Don't Save", for the unsaved tab.
	await recordMessageBoxes(app, 1);
	await app.close();
});

test("a window that hangs can be waited for or opened again", async () => {
	const { app, page } = await withUnsavedText();
	const hang = () =>
		app.evaluate(({ BrowserWindow }) => {
			const window = BrowserWindow.getAllWindows()[0];
			window?.emit("unresponsive");
		});
	const waited = await recordMessageBoxes(app, 1);
	await hang();
	await expect.poll(waited).toEqual(["Kalem is not responding"]);
	await expect(page.locator("#editor")).toContainText("Kaydedilmemiş yazı");
	await app.evaluate(({ BrowserWindow }) => {
		BrowserWindow.getAllWindows()[0]?.emit("responsive");
	});

	await recordMessageBoxes(app, 0);
	const next = app.waitForEvent("window");
	await hang();
	await expectBack(await next);
	await recordMessageBoxes(app, 1);
	await app.close();
});

test("Report a Problem saves the log and what Kalem runs on, without logins", async () => {
	const folder = await tempDir("rapor");
	const { app, page, userData } = await launch();
	await page.evaluate(() => console.error("Olmadı: https://ada:gizli@x.test/a?token=abc123"));
	await app.evaluate(({ dialog, shell }) => {
		const seen: string[] = [];
		(globalThis as { seen?: string[] }).seen = seen;
		dialog.showMessageBox = (async (...args: unknown[]) => {
			seen.push((args.at(-1) as { message: string }).message);
			return { response: 0, checkboxChecked: false };
		}) as typeof dialog.showMessageBox;
		shell.openExternal = async (url) => void seen.push(url);
		shell.showItemInFolder = (path) => void seen.push(path);
	});
	const file = join(folder, "rapor.txt");
	await stubSaveDialog(app, file);
	await clickMenu(app, "Help", "Report a Problem…");
	await expect
		.poll(() => app.evaluate(() => (globalThis as { seen?: string[] }).seen))
		.toEqual([
			"Report a problem",
			"The report is saved",
			"https://github.com/yusufkocak1/kalem/issues/new",
			file,
		]);
	const report = await readFile(file, "utf8");
	expect(report).toMatch(/^Kalem \d+\.\d+\.\d+ · Electron /);
	expect(report).toContain('language: "en"');
	expect(report).toMatch(/error Olmadı: https:\/\/••••••@x\.test\/a\?token=•••••• \(/);
	expect(report).not.toMatch(/gizli|abc123/);
	expect(await readFile(join(userData, "logs", "kalem.log"), "utf8")).toContain("info Kalem ");
	await app.close();
});
