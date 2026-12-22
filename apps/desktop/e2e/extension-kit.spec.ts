import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { installFolder } from "./extension-install.js";
import { launch } from "./launch.js";

const TOUR = join(import.meta.dirname, "fixtures", "api-tour");

test("the kit's buttons, badges and methods can be read in both themes, also on a chosen row", async () => {
	const { app, page, errors } = await launch();
	const tour = await installFolder(app, page, TOUR, "tour", "Tour");
	await tour.locator("body").evaluate((body) => {
		const samples = [
			...["go", "primary", "stop"].map((kind) => `<button class="k-button ${kind}">Run</button>`),
			...["ok", "warn", "error", "info"].map((kind) => `<span class="k-badge ${kind}">12</span>`),
			...["GET", "POST", "PUT", "PATCH", "DELETE"].map(
				(method) => `<span class="k-method" data-method="${method}">${method}</span>`,
			),
		].join("");
		const row = (chosen: boolean) =>
			`<div class="k-list-item" aria-selected="${chosen}">${samples}</div>`;
		body.innerHTML = `<div id="samples">${row(false)}${row(true)}</div>`;
	});
	for (const theme of ["light", "dark"] as const) {
		await app.evaluate(({ nativeTheme }, source) => {
			nativeTheme.themeSource = source;
		}, theme);
		await expect(tour.locator("html")).toHaveAttribute("data-theme", theme);
		const unreadable = () =>
			tour.locator("#samples .k-list-item > *").evaluateAll((nodes) => {
				const canvas = document.createElement("canvas");
				canvas.width = canvas.height = 1;
				const context = canvas.getContext("2d", {
					willReadFrequently: true,
				}) as CanvasRenderingContext2D;
				const luminance = (colors: string[]) => {
					for (const color of colors) {
						context.fillStyle = color;
						context.fillRect(0, 0, 1, 1);
					}
					const [r = 0, g = 0, b = 0] = [...context.getImageData(0, 0, 1, 1).data].map((value) =>
						value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4,
					);
					return 0.2126 * r + 0.7152 * g + 0.0722 * b;
				};
				return nodes.flatMap((node) => {
					const behind: string[] = [];
					for (let at: Element | null = node; at; at = at.parentElement)
						behind.unshift(getComputedStyle(at).backgroundColor);
					const [a, b] = [
						luminance(behind),
						luminance([...behind, getComputedStyle(node).color]),
					] as const;
					const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
					return ratio < 4.5 ? [`${node.className} ${node.textContent} ${ratio.toFixed(2)}`] : [];
				});
			});
		await expect.poll(unreadable, { message: theme }).toEqual([]);
	}
	expect(errors).toEqual([]);
	await app.close();
});

test("tabs that do not fit scroll without a bar over them", async () => {
	const { app, page } = await launch();
	const tour = await installFolder(app, page, TOUR, "tour", "Tour");
	await tour.locator("body").evaluate((body) => {
		const tab = `<button class="k-tab" aria-selected="true">Messages</button>`;
		body.innerHTML = `<div class="k-tabs" style="width: 200px">${tab.repeat(6)}</div>`;
	});
	const room = await tour.locator(".k-tabs").evaluate((tabs) => ({
		wider: tabs.scrollWidth > tabs.clientWidth,
		bars: (tabs as HTMLElement).offsetHeight - tabs.clientHeight,
		side: (tabs as HTMLElement).offsetWidth - tabs.clientWidth,
	}));
	expect(room).toEqual({ wider: true, bars: 1, side: 0 });
	await app.close();
});
