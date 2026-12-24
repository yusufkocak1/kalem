import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { codeEditor, expectCode } from "./code.js";
import { clickMenu, launch, stubOpenDialog, tempDir } from "./launch.js";
import { shot } from "./shots.js";

const USER = `package com.acme.model;

/** A user of the shop. */
public class User {
	private final String email;

	public User(String email) {
		this.email = email;
	}

	public String getEmail() {
		return email;
	}
}
`;
const APP = `package com.acme;

import com.acme.model.User;

public class App {
	// getEmail() is not called here
	public static void main(String[] args) {
		User user = new User("ali@example.com");
		System.out.println(user.getEmail());
	}
}
`;
const MAIL = `package com.acme;

import com.acme.model.User;

public class Mail {
	void send(User to) {
		post(to.getEmail(), 3);
	}
}
`;

async function openFolder(
	app: ElectronApplication,
	name: string,
	files: Record<string, string>,
): Promise<string> {
	const root = await tempDir(name);
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), text);
	}
	await stubOpenDialog(app, [root]);
	await clickMenu(app, "File", "Open Folder…");
	return root;
}

const openPath = (page: Page, path: string): Promise<unknown> =>
	page.evaluate(
		(file) =>
			(window as unknown as { kalem: { openPath(path: string): Promise<unknown> } }).kalem.openPath(
				file,
			),
		path,
	);

const activeTab = (page: Page) => page.locator('.doc-tab[aria-selected="true"]');
const word = (page: Page, line: string, text: string) =>
	codeEditor(page).locator(".cm-line", { hasText: line }).getByText(text, { exact: true }).first();

test("code is coloured, and its editor is loaded only when a code file is opened", async () => {
	const { app, page, errors } = await launch();
	const scripts: string[] = [];
	page.on("request", (request) => scripts.push(request.url()));
	const editorScripts = () => scripts.filter((url) => url.includes("/code-editor-")).length;
	const root = await openFolder(app, "code-colours", {
		"src/User.java": USER,
		"notlar.txt": "class değil\n",
		"sayfa.vue":
			'<template>\n\t<p :title="ad">{{ ad }}</p>\n</template>\n<script setup>\nconst ad = "Ali";\n</script>\n',
		"uzun.js": Array.from({ length: 20_000 }, (_, i) => `const n${i} = "${i}";`).join("\n"),
	});
	await openPath(page, join(root, "notlar.txt"));
	await expect(page.locator("#editor:visible .text-view-area")).toHaveValue("class değil\n");
	expect(editorScripts()).toBe(0);

	await openPath(page, join(root, "src", "User.java"));
	await expect(word(page, "public class", "class")).toHaveClass(/kalem-tok-keyword/);
	await expect(word(page, "A user of", "/** A user of the shop. */")).toHaveClass(
		/kalem-tok-comment/,
	);
	expect(editorScripts()).toBe(1);
	await shot(page, "code-java");
	const editor = await page.locator(".code-editor:visible").boundingBox();
	const desk = await page.locator(".desk:visible").boundingBox();
	const bottom = (box: typeof desk): number => (box?.y ?? 0) + (box?.height ?? 0);
	expect(Math.abs(bottom(editor) - bottom(desk))).toBeLessThanOrEqual(1);

	// Undo from the menu takes back what was typed; the file is saved as it is written.
	await codeEditor(page).click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.type("// ilk ");
	await expect(codeEditor(page).locator(".cm-line").first()).toHaveText(
		"// ilk package com.acme.model;",
	);
	await clickMenu(app, "Edit", "Undo");
	await expectCode(page, USER);
	await page.keyboard.type("// son ");
	await page.locator('[data-command="save"]').click();
	await expect.poll(() => readFile(join(root, "src", "User.java"), "utf8")).toBe(`// son ${USER}`);

	await openPath(page, join(root, "sayfa.vue"));
	await expect(word(page, "const ad", "const")).toHaveClass(/kalem-tok-keyword/);
	await shot(page, "code-vue");

	// Of a long file only the lines on screen are drawn.
	await openPath(page, join(root, "uzun.js"));
	await expect(word(page, "const n0 =", "const")).toHaveClass(/kalem-tok-keyword/);
	expect(await codeEditor(page).locator(".cm-line").count()).toBeLessThan(300);
	await page.keyboard.press("Control+End");
	await expect(word(page, "const n19999 =", "const")).toHaveClass(/kalem-tok-keyword/);
	expect(errors).toEqual([]);
	await app.close();
});

test("Ctrl+click goes to a name's declaration, lists its uses, and Alt+Left comes back", async () => {
	const { app, page, errors } = await launch();
	const root = await openFolder(app, "code-follow", {
		"src/com/acme/model/User.java": USER,
		"src/com/acme/App.java": APP,
		"src/com/acme/Mail.java": MAIL,
	});
	await openPath(page, join(root, "src", "com", "acme", "App.java"));
	const call = codeEditor(page).locator(".cm-line", { hasText: "println" });
	await expect(call.locator(".kalem-tok-function").last()).toHaveText("getEmail");

	// Held, Ctrl shows the name as a link; clicked, the method's own class opens at it.
	await page.keyboard.down("Control");
	await call.getByText("getEmail").hover();
	await expect(page.locator(".code-link")).toHaveText("getEmail");
	await call.getByText("getEmail").click();
	await page.keyboard.up("Control");
	await expect(activeTab(page)).toContainText("User.java");
	await expect(page.locator(".cm-activeLine:visible")).toContainText("public String getEmail()");

	// At its declaration: where it is used, to choose from. Not the comment, nor the imports.
	await word(page, "public String getEmail", "getEmail").click({
		modifiers: ["ControlOrMeta"],
	});
	const list = page.locator("dialog.symbol-list");
	await expect(list.locator(".fif-title")).toHaveText("Uses of “getEmail”");
	await expect(list.locator(".fif-item")).toHaveCount(2);
	await expect(list.locator(".fif-preview-code .is-current mark")).toHaveText("getEmail");
	await shot(page, "code-usages");
	await list.locator(".fif-item", { hasText: "Mail.java" }).click();
	await expect(list).toBeHidden();
	await expect(activeTab(page)).toContainText("Mail.java");
	await expect(page.locator(".cm-activeLine:visible")).toContainText("post(to.getEmail(), 3);");

	await page.keyboard.press("Alt+ArrowLeft");
	await expect(activeTab(page)).toContainText("User.java");
	await page.locator('#editor:visible .text-view-button[aria-label^="Back"]').click();
	await expect(activeTab(page)).toContainText("App.java");
	await expect(page.locator(".cm-activeLine:visible")).toContainText("println");
	await expect(codeEditor(page)).toBeFocused();
	await page.keyboard.press("Alt+ArrowRight");
	await expect(activeTab(page)).toContainText("User.java");

	// A library's method is not one of the folder's.
	await openPath(page, join(root, "src", "com", "acme", "App.java"));
	await call.getByText("println").click({ modifiers: ["ControlOrMeta"] });
	await expect(page.locator(".notice:visible")).toContainText(
		"“println” is not in the open folders",
	);
	expect(errors).toEqual([]);
	await app.close();
});
