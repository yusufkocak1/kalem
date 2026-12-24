import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/** The code editor's text box of the shown tab, once it has taken the plain one's place. */
export function codeEditor(page: Page): Locator {
	return page.locator("#editor:visible .code-text");
}

/** What a short code file's editor holds; a long one draws only the lines on screen. */
export async function expectCode(page: Page, text: string): Promise<void> {
	await expect(codeEditor(page).locator(".cm-line")).toHaveText(text.split("\n"), {
		useInnerText: false,
	});
}
