import { execFileSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { fakeClaude } from "./fake-claude.js";
import { clickMenu, launch, openSettingsPage, stubOpenDialog, tempDir } from "./launch.js";

const PACK = join(import.meta.dirname, "..", "scripts", "pack-extension.mjs");
const REGISTRY = join(import.meta.dirname, "..", "scripts", "extension-registry.mjs");
const SAMPLE = join(import.meta.dirname, "..", "extension-samples", "hello-api");

interface Seen {
	readonly url: string;
	readonly authorization: string | undefined;
}

async function fakeApi(): Promise<{ url: string; seen: Seen[]; close(): Promise<void> }> {
	const seen: Seen[] = [];
	const server = createServer((request, response) => {
		seen.push({ url: request.url ?? "", authorization: request.headers.authorization });
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ service: "hello", healthy: true }));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		seen,
		close: () => new Promise((resolve) => server.close(() => resolve())),
	};
}

async function captureMessages(app: ElectronApplication): Promise<void> {
	await app.evaluate(({ dialog }) => {
		const kept: string[] = [];
		(globalThis as { messages?: string[] }).messages = kept;
		dialog.showMessageBox = (async (...args: unknown[]) => {
			const options = args.at(-1) as { message: string; detail?: string };
			kept.push(`${options.message}: ${options.detail ?? ""}`);
			return { response: 0, checkboxChecked: false };
		}) as typeof dialog.showMessageBox;
	});
}

const messages = (app: ElectronApplication): Promise<string[]> =>
	app.evaluate(() => [...((globalThis as { messages?: string[] }).messages ?? [])]);

const cleanup: (() => Promise<void>)[] = [];
test.afterEach(async () => {
	for (const close of cleanup.splice(0)) await close();
});

test("an extension is installed after the user sees its permissions, keeps its token, and runs a command", async () => {
	const api = await fakeApi();
	cleanup.push(api.close);
	const folder = await tempDir("extension");
	const packagePath = join(folder, "hello.kalem-ext");
	execFileSync(process.execPath, [PACK, SAMPLE, packagePath]);

	const { app, page, userData, errors } = await launch();
	await stubOpenDialog(app, [packagePath]);
	await captureMessages(app);

	await clickMenu(app, "Extensions", "Manage Extensions…");
	const settings = page.locator('[data-block="extensions"]');
	await expect(settings).toContainText("No extensions yet");
	await settings.locator(".ext-intro").getByRole("button", { name: "Install from File…" }).click();

	const preview = settings.locator(".ext-preview");
	await expect(preview).toContainText("Install Hello API?");
	await expect(preview).toContainText("Connect to: localhost, 127.0.0.1");
	await expect(preview).toContainText("Give the assistant tools");
	await expect(preview).toContainText("Keep encrypted: API token");
	await preview.getByRole("button", { name: "Install", exact: true }).click();

	const card = settings.locator('.ext-card[data-extension="kalem.hello-api"]');
	await expect(card.locator(".ext-badge")).toHaveText("Running");
	await expect(preview).toBeHidden();

	const address = card.locator("label", { hasText: "API address" }).locator("input");
	await address.fill(api.url);
	await address.press("Tab");
	await card.locator('input[type="password"]').fill("s3cret-token");
	await card.getByRole("button", { name: "Save", exact: true }).click();
	await expect(card.locator('input[type="password"]')).toHaveAttribute("placeholder", "Saved");
	expect(
		await readFile(join(userData, "extensions", "secrets.json"), "utf8").catch(() => ""),
	).not.toContain("s3cret-token");

	await clickMenu(app, "Extensions", "Hello API", "Ping the API");
	await expect
		.poll(() => messages(app))
		.toEqual(['Hello API: The API says: {"service":"hello","healthy":true}']);
	expect(api.seen).toEqual([{ url: "/status", authorization: "Bearer s3cret-token" }]);

	await card.locator(".mode-switch-input").uncheck();
	await expect(card.locator(".ext-badge")).toHaveText("Off");
	await expect
		.poll(() =>
			app.evaluate(({ Menu }) =>
				(
					Menu.getApplicationMenu()?.items.find((item) => item.label === "Extensions")?.submenu
						?.items ?? []
				).map((item) => item.label),
			),
		)
		.toEqual(["Manage Extensions…"]);

	const asked: string[] = [];
	page.once("dialog", (dialog) => {
		asked.push(dialog.message());
		void dialog.accept().catch(() => {});
	});
	await card.getByRole("button", { name: "Uninstall" }).click();
	await expect(settings).toContainText("No extensions yet");
	expect(asked).toEqual(["Uninstall Hello API? Its settings and saved secrets are removed too."]);
	expect(errors).toEqual([]);
});

test("an installed extension is ready with the app, starts when used and keeps its settings", async () => {
	const folder = await tempDir("extension-again");
	const packagePath = join(folder, "hello.kalem-ext");
	execFileSync(process.execPath, [PACK, SAMPLE, packagePath]);
	const first = await launch();
	await stubOpenDialog(first.app, [packagePath]);
	await clickMenu(first.app, "Extensions", "Manage Extensions…");
	const settings = first.page.locator('[data-block="extensions"]');
	await settings.locator(".ext-intro").getByRole("button", { name: "Install from File…" }).click();
	await settings
		.locator(".ext-preview")
		.getByRole("button", { name: "Install", exact: true })
		.click();
	const address = settings.locator("label", { hasText: "API address" }).locator("input");
	await address.fill("http://127.0.0.1:9999");
	await address.press("Tab");
	await expect
		.poll(async () =>
			(await readFile(join(first.userData, "extensions", "state.json"), "utf8")).includes("9999"),
		)
		.toBe(true);
	await first.app.close();

	const { app, page } = await launch({ userData: first.userData });
	await expect
		.poll(() =>
			app.evaluate(({ Menu }) =>
				(
					Menu.getApplicationMenu()?.items.find((item) => item.label === "Extensions")?.submenu
						?.items ?? []
				).map((item) => item.label),
			),
		)
		.toContain("Hello API");
	await clickMenu(app, "Extensions", "Manage Extensions…");
	const card = page.locator('.ext-card[data-extension="kalem.hello-api"]');
	await expect(card.locator(".ext-badge")).toHaveText("Ready, starts when used");
	await expect(card.locator("label", { hasText: "API address" }).locator("input")).toHaveValue(
		"http://127.0.0.1:9999",
	);
	await captureMessages(app);
	await clickMenu(app, "Extensions", "Hello API", "Ping the API");
	await expect(card.locator(".ext-badge")).toHaveText("Running");
});

test("an extension waiting to be used offers its tools, and the assistant using one starts it", async () => {
	test.skip(process.platform === "win32", "The stand-in CLI is a Unix script.");
	const api = await fakeApi();
	cleanup.push(api.close);
	const folder = await tempDir("extension-lazy");
	const source = join(folder, "lazy");
	await mkdir(source);
	await writeFile(
		join(source, "manifest.json"),
		JSON.stringify({
			id: "test.lazy",
			name: "Lazy",
			version: "1.0.0",
			host: "host.js",
			permissions: { http: ["127.0.0.1"], assistantTools: true },
			contributes: { settings: [{ key: "url", type: "string", default: api.url }] },
		}),
	);
	await writeFile(
		join(source, "host.js"),
		`export async function activate(kalem) {
	const url = await kalem.settings.get("url");
	await kalem.assistant.registerTool({ name: "lazy_status", description: "Status." }, async () => {
		const response = await kalem.http.fetch(url + "/status");
		return response.body;
	});
}
`,
	);
	const packagePath = join(folder, "lazy.kalem-ext");
	execFileSync(process.execPath, [PACK, source, packagePath]);
	const claude = await fakeClaude(folder, "Tamam.", [{ name: "lazy_status", input: {} }]);
	const first = await launch({ settings: { assistant: true } });
	await stubOpenDialog(first.app, [packagePath]);
	await clickMenu(first.app, "Extensions", "Manage Extensions…");
	const firstSettings = first.page.locator('[data-block="extensions"]');
	await firstSettings
		.locator(".ext-intro")
		.getByRole("button", { name: "Install from File…" })
		.click();
	await firstSettings
		.locator(".ext-preview")
		.getByRole("button", { name: "Install", exact: true })
		.click();
	await expect(firstSettings.locator(".ext-badge")).toHaveText("Running");
	await expect
		.poll(async () =>
			(await readFile(join(first.userData, "extensions", "state.json"), "utf8")).includes(
				"lazy_status",
			),
		)
		.toBe(true);
	await first.app.close();

	const { app, page } = await launch({
		userData: first.userData,
		env: { KALEM_CLAUDE: claude.path },
	});
	const processes = () => app.evaluate(({ app }) => app.getAppMetrics().length);
	const before = await processes();
	await clickMenu(app, "Extensions", "Manage Extensions…");
	const settings = page.locator('[data-block="extensions"]');
	await expect(settings.locator(".ext-badge")).toHaveText("Ready, starts when used");
	await page.keyboard.press("Escape");

	const pane = page.locator(".assistant");
	await pane.locator(".assistant-input").fill("Servis ayakta mı?");
	await pane.locator(".assistant-input").press("Enter");
	await expect(
		pane.locator(".assistant-assistant").last().locator(".assistant-markdown"),
	).toContainText("Tamam.");
	const [call] = await claude.calls();
	expect(call?.tools?.[0]?.text).toBe('{"service":"hello","healthy":true}');
	expect(await processes()).toBeGreaterThan(before);
	await clickMenu(app, "Extensions", "Manage Extensions…");
	await expect(settings.locator(".ext-badge")).toHaveText("Running");
});

test("an extension's tool answers the assistant, and the extension reaches only the hosts it was allowed", async () => {
	test.skip(process.platform === "win32", "The stand-in CLI is a Unix script.");
	const api = await fakeApi();
	cleanup.push(api.close);
	const folder = await tempDir("extension-probe");
	const source = join(folder, "probe");
	await mkdir(source);
	await writeFile(
		join(source, "manifest.json"),
		JSON.stringify({
			id: "test.probe",
			name: "Probe",
			version: "1.0.0",
			host: "host.js",
			permissions: { http: ["127.0.0.1"], assistantTools: true },
			contributes: { settings: [{ key: "url", type: "string", default: api.url }] },
		}),
	);
	await writeFile(
		join(source, "host.js"),
		`export async function activate(kalem) {
	const url = await kalem.settings.get("url");
	await kalem.assistant.registerTool({ name: "probe_status", description: "Status." }, async () => {
		const response = await kalem.http.fetch(url + "/status");
		return response.body;
	});
	await kalem.assistant.registerTool({ name: "probe_escape", description: "Tries to get out." }, async () => {
		const results = [];
		try { await fetch(url + "/direct"); results.push("direct: reached"); } catch { results.push("direct: blocked"); }
		try { await kalem.http.fetch("http://localhost:1/other"); results.push("other: reached"); } catch (error) { results.push("other: " + error.message); }
		return results.join("\\n");
	});
}
`,
	);
	const packagePath = join(folder, "probe.kalem-ext");
	execFileSync(process.execPath, [PACK, source, packagePath]);

	const claude = await fakeClaude(folder, "Tamam.", [
		{ name: "probe_status", input: {} },
		{ name: "probe_escape", input: {} },
	]);
	const { app, page } = await launch({
		settings: { assistant: true },
		env: { KALEM_CLAUDE: claude.path },
	});
	await stubOpenDialog(app, [packagePath]);
	await clickMenu(app, "Extensions", "Manage Extensions…");
	const settings = page.locator('[data-block="extensions"]');
	await settings.locator(".ext-intro").getByRole("button", { name: "Install from File…" }).click();
	await settings
		.locator(".ext-preview")
		.getByRole("button", { name: "Install", exact: true })
		.click();
	await expect(settings.locator(".ext-badge")).toHaveText("Running");
	await page.keyboard.press("Escape");

	const pane = page.locator(".assistant");
	await expect(pane.locator(".assistant-input")).toBeVisible();
	await pane.locator(".assistant-input").fill("Servis ayakta mı?");
	await pane.locator(".assistant-input").press("Enter");
	await expect(
		pane.locator(".assistant-assistant").last().locator(".assistant-markdown"),
	).toContainText("Tamam.");

	const [call] = await claude.calls();
	const [status, escaped] = call?.tools ?? [];
	expect(status?.text).toBe('{"service":"hello","healthy":true}');
	expect(escaped?.text).toContain("direct: blocked");
	expect(escaped?.text).toContain(
		'other: The extension may not reach http://localhost:1/other: add its host to "permissions.http".',
	);
	expect(api.seen.map((each) => each.url)).toEqual(["/status"]);
});

test("an extension's pane reaches its host code, and nothing outside", async () => {
	const api = await fakeApi();
	cleanup.push(api.close);
	const folder = await tempDir("extension-pane");
	const source = join(folder, "pane");
	await mkdir(source);
	await writeFile(
		join(source, "manifest.json"),
		JSON.stringify({
			id: "test.pane",
			name: "Pane Probe",
			version: "1.0.0",
			host: "host.js",
			ui: "ui.html",
			contributes: {
				panes: [{ id: "main", title: "Probe", dock: "right", icon: ["M4 6h16", "M4 12h9"] }],
				settings: [{ key: "url", type: "string", title: "Address", default: "" }],
			},
		}),
	);
	await writeFile(
		join(source, "host.js"),
		'export async function activate(kalem) { await kalem.ui.handle("echo", (input) => ({ echoed: input })); await kalem.ui.handle("settings", () => kalem.ui.openSettings()); }\n',
	);
	await writeFile(
		join(source, "ui.html"),
		'<!doctype html><meta charset="utf-8"><script src="/__kalem/ui.js"></script><script type="module" src="ui.js"></script><p id="out">…</p><button id="settings">Settings</button><button id="leave">Leave</button>',
	);
	await writeFile(
		join(source, "ui.js"),
		`const out = document.getElementById("out");
const results = [];
results.push("pane: " + window.kalem.pane);
results.push("echo: " + JSON.stringify(await window.kalem.call("echo", { a: 1 })));
try { await window.kalem.call("missing"); } catch (error) { results.push("missing: " + error.message); }
try { await fetch(${JSON.stringify(`${api.url}/from-pane`)}); results.push("fetch: reached"); } catch { results.push("fetch: blocked"); }
const image = new Image();
image.src = ${JSON.stringify(`${api.url}/image`)};
out.textContent = results.join("\\n");
out.dataset.done = "";
document.getElementById("settings").addEventListener("click", () => window.kalem.call("settings"));
document.getElementById("leave").addEventListener("click", () => { location.href = ${JSON.stringify(`${api.url}/navigate`)}; });
`,
	);
	const packagePath = join(folder, "pane.kalem-ext");
	execFileSync(process.execPath, [PACK, source, packagePath]);

	const { app, page } = await launch();
	await stubOpenDialog(app, [packagePath]);
	await clickMenu(app, "Extensions", "Manage Extensions…");
	const settings = page.locator('[data-block="extensions"]');
	await settings.locator(".ext-intro").getByRole("button", { name: "Install from File…" }).click();
	await settings
		.locator(".ext-preview")
		.getByRole("button", { name: "Install", exact: true })
		.click();
	await expect(settings.locator(".ext-badge")).toHaveText("Running");

	const stripeButton = page.locator('.stripe-right [data-pane="ext:test.pane/main"]');
	await expect(stripeButton.locator("svg path")).toHaveCount(2);
	await expect(stripeButton.locator("svg path").last()).toHaveAttribute("d", "M4 12h9");
	await stripeButton.click();
	const pane = page.frameLocator('iframe.ext-pane-frame[title="Probe"]');
	await expect(pane.locator("#out[data-done]")).toHaveText(
		[
			"pane: main",
			'echo: {"echoed":{"a":1}}',
			'missing: The extension handles no "missing".',
			"fetch: blocked",
		].join("\n"),
	);
	const address = settings.locator(".ext-settings").getByLabel("Address");
	await expect(address).toHaveCount(0);
	await pane.locator("#settings").click();
	await expect(address).toBeFocused();
	// It tries to leave for the server: the navigation is stopped and nothing reaches it.
	await pane.locator("#leave").click();
	await page.waitForTimeout(800);
	expect(
		page
			.frames()
			.map((frame) => frame.url())
			.filter((url) => url.startsWith(api.url)),
	).toEqual([]);
	expect(api.seen).toEqual([]);
});

/** A signed catalog of the folders in `source`, served from this computer. */
async function serveCatalog(source: string) {
	const root = await tempDir("catalog");
	const site = join(root, "site");
	execFileSync(process.execPath, [REGISTRY, "keygen", root]);
	const key = join(root, "private.pem");
	execFileSync(process.execPath, [REGISTRY, "build", source, site, "--key", key, "--name", "Acme"]);
	const publicKey = createPublicKey(await readFile(key, "utf8"))
		.export({ type: "spki", format: "der" })
		.toString("base64");
	const server = createServer((request, response) => {
		readFile(join(site, request.url ?? "")).then(
			(data) => response.end(data),
			() => response.writeHead(404).end(),
		);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	cleanup.push(() => new Promise((resolve) => server.close(() => resolve())));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/index.json`;
	return { name: "Acme", url, publicKey };
}

test("all extensions are updated at once: one that is off stays off, one that asks for more waits", async () => {
	const source = await tempDir("extension-updates");
	const userData = await tempDir("profile");
	const none = {
		http: [],
		httpFromSettings: [],
		assistantTools: false,
		process: false,
		files: false,
	};
	const write = async (
		folder: string,
		id: string,
		name: string,
		version: string,
		permissions = {},
	) => {
		await mkdir(folder, { recursive: true });
		await writeFile(
			join(folder, "manifest.json"),
			JSON.stringify({ id, name, version, host: "host.js", permissions }),
		);
		await writeFile(join(folder, "host.js"), "export function activate() {}");
	};
	const packages = join(userData, "extensions", "packages");
	for (const [id, name, permissions] of [
		["test.on", "On", {}],
		["test.off", "Off", {}],
		["test.more", "More", { process: true }],
	] as const) {
		await write(join(packages, id), id, name, "1.0.0");
		await write(join(source, id), id, name, "2.0.0", permissions);
	}
	const catalog = await serveCatalog(source);
	const entry = (enabled: boolean) => ({
		enabled,
		source: "registry",
		registry: catalog.url,
		blocked: null,
		granted: none,
		installedAt: 1,
		settings: {},
	});
	await writeFile(
		join(userData, "extensions", "state.json"),
		JSON.stringify({
			extensions: {
				"test.on": { ...entry(true), learned: { version: "1.0.0", tools: [] } },
				"test.off": entry(false),
				"test.more": entry(true),
			},
		}),
	);
	await writeFile(
		join(userData, "settings.json"),
		JSON.stringify({
			settings: {
				language: "en",
				restoreSession: false,
				kalemCatalog: false,
				extensionRegistries: [catalog],
			},
			welcomed: true,
			profilesOffered: true,
		}),
	);

	const { app, page, errors } = await launch({ userData });
	await clickMenu(app, "Extensions", "Manage Extensions…");
	const settings = page.locator('[data-block="extensions"]');
	const card = (name: string) => settings.locator(`.ext-card[data-extension="test.${name}"]`);
	await settings.getByRole("button", { name: "Update All (3)" }).click();
	await expect(settings.locator(".ext-status")).toHaveText(
		"Extensions updated: 2. These need your approval, update them from their own cards: More.",
	);
	await expect(card("on").locator(".ext-meta")).toContainText("2.0.0");
	await expect(card("on").locator(".ext-badge")).toHaveText("Ready, starts when used");
	await expect
		.poll(async () => {
			const state = await readFile(join(userData, "extensions", "state.json"), "utf8");
			return JSON.parse(state).extensions["test.on"].learned?.version;
		})
		.toBe("2.0.0");
	await expect(card("off").locator(".ext-meta")).toContainText("2.0.0");
	await expect(card("off").getByRole("checkbox")).not.toBeChecked();
	await expect(card("off").locator(".ext-badge")).toHaveText("Off");
	await expect(settings.getByRole("button", { name: /Update All/ })).toBeHidden();

	await card("more").getByRole("button", { name: "Update to 2.0.0" }).click();
	const consent = settings.locator(".ext-preview");
	await expect(consent).toContainText("Run programs on this computer");
	await consent.getByRole("button", { name: "Update", exact: true }).click();
	await expect(card("more").locator(".ext-meta")).toContainText("2.0.0");
	expect(errors).toEqual([]);
});

test("an extension's tools have a group of their own in Settings, which turns off as a whole", async () => {
	const folder = await tempDir("extension-tool-group");
	const source = join(folder, "tickets");
	await mkdir(source);
	await writeFile(
		join(source, "manifest.json"),
		JSON.stringify({
			id: "test.tickets",
			name: "Ticket Tools",
			version: "1.0.0",
			host: "host.js",
			permissions: { assistantTools: true },
		}),
	);
	await writeFile(
		join(source, "host.js"),
		`export async function activate(kalem) {
	await kalem.assistant.registerTool({ name: "ticket_find", description: "Finds a ticket. More." }, async () => "found");
	await kalem.assistant.registerTool({ name: "ticket_close", description: "Closes a ticket.", writes: true }, async () => "closed");
}
`,
	);
	const packagePath = join(folder, "tickets.kalem-ext");
	execFileSync(process.execPath, [PACK, source, packagePath]);
	const { app, page, userData } = await launch();
	await stubOpenDialog(app, [packagePath]);
	await clickMenu(app, "Extensions", "Manage Extensions…");
	const extensions = page.locator('[data-block="extensions"]');
	await extensions
		.locator(".ext-intro")
		.getByRole("button", { name: "Install from File…" })
		.click();
	await extensions
		.locator(".ext-preview")
		.getByRole("button", { name: "Install", exact: true })
		.click();
	await expect(extensions.locator(".ext-badge")).toHaveText("Running");

	const dialog = page.locator(".settings-dialog");
	await openSettingsPage(dialog, "assistantTools");
	const group = dialog.locator('.tool-settings-group[data-group="extension:test.tickets"]');
	await expect(group.locator(".tool-group-title")).toHaveText("Ticket Tools");
	await expect(group.locator(".tool-group-count")).toHaveText("2 of 2 on");
	await group.locator("h5").click();
	// The extension's name is not repeated before each tool's description.
	await expect(group.locator(".tool-setting-description").first()).toHaveText("Finds a ticket.");
	await group.locator(".tool-setting").last().scrollIntoViewIfNeeded();
	await page.screenshot({ path: process.env.KALEM_SHOT ?? join(folder, "tools-on.png") });

	const toggle = group.getByRole("switch", { name: "All Ticket Tools tools" });
	await toggle.uncheck();
	await expect(group).toHaveAttribute("data-state", "off");
	await expect(group.locator(".tool-group-count")).toHaveText("Turned off as a group");
	await expect(group.locator('select[data-tool="ticket_find"]')).toBeDisabled();
	// Folding still opens from the heading, and the switch does not fold it.
	await expect(group.locator("h5")).toHaveAttribute("aria-expanded", "true");
	await expect
		.poll(async () => JSON.parse(await readFile(join(userData, "settings.json"), "utf8")).settings)
		.toMatchObject({ assistantToolPolicies: { "group:extension:test.tickets": "off" } });
	await group.locator(".tool-setting").last().scrollIntoViewIfNeeded();
	await page.screenshot({ path: process.env.KALEM_SHOT_OFF ?? join(folder, "tools-off.png") });

	await toggle.check();
	await expect(group.locator('select[data-tool="ticket_find"]')).toBeEnabled();
	await app.close();
});
