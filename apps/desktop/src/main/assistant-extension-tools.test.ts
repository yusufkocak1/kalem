import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { CHANNEL, DEFAULT_SETTINGS } from "../shared/bridge.js";
import { stringsFor } from "../shared/i18n.js";
import { modeExcluded } from "../shared/modes.js";
import type { ApprovalAnswer, ApprovalRequest } from "../shared/tool-protocol.js";

vi.mock("electron", () => ({ ipcMain: { handle: () => {} } }));

const { PermissionGate } = await import("./assistant-permissions.js");
const { approver, runTool, toolsFor } = await import("./assistant-tools.js");
await import("./assistant-extension-tools.js");
type ToolContext = import("./assistant-tools.js").ToolContext;
type ExtensionSettingsInfo = import("./assistant-tools.js").ExtensionSettingsInfo;

function terminal(values: Record<string, string | number | boolean> = {}): ExtensionSettingsInfo {
	return {
		id: "kalem.terminal",
		name: "Terminal",
		enabled: true,
		settings: [
			{ key: "shell", type: "string", title: "Shell", description: "", default: "" },
			{ key: "fontSize", type: "number", title: "Font size", description: "", default: 13 },
			{
				key: "mode",
				type: "string",
				title: "How the terminal is made",
				description: "",
				default: "auto",
				values: [
					{ value: "auto", title: "Automatic" },
					{ value: "pty", title: "Real terminal (python3)" },
					{ value: "pipe", title: "Line by line" },
				],
			},
		],
		values: { shell: "", fontSize: 13, mode: "auto", ...values },
	};
}

function context(answer: ApprovalAnswer, extensions: ExtensionSettingsInfo[] | null) {
	const asked: ApprovalRequest[] = [];
	const window = Object.assign(new EventEmitter(), {
		isDestroyed: () => false,
		send(channel: string, request: ApprovalRequest) {
			if (channel !== CHANNEL.assistantApproval) return;
			asked.push(request);
			queueMicrotask(() => gate.answer(request.id, answer));
		},
	}) as unknown as WebContents;
	let always: readonly string[] = [];
	const gate = new PermissionGate({ always: () => always, setAlways: (list) => (always = list) });
	const changed: [string, string, unknown][] = [];
	const ctx: ToolContext = {
		chatId: "chat-1",
		sender: window,
		t: stringsFor("en"),
		excluded: modeExcluded("ask"),
		settings: () => DEFAULT_SETTINGS,
		changeSettings: () => {},
		changeLanguage: () => {},
		confluence: null,
		jira: null,
		confluenceClient: null,
		jiraClient: null,
		connections: null,
		extensions:
			extensions === null
				? null
				: {
						list: async () => extensions,
						async set(id, key, value) {
							changed.push([id, key, value]);
						},
					},
		workspace: null,
		templates: null,
		document: null,
		step: () => {},
		emit: () => {},
		approve: (request) => approve(request),
		renderer: async () => ({ ok: true, text: "" }),
		readExternal: false,
	};
	const approve = approver(gate, window, "chat-1", () => ctx.readExternal);
	return { ctx, asked, changed };
}

const allow: ApprovalAnswer = { approved: true, scope: "once" };

describe("the assistant's extension settings tools", () => {
	it("finds the terminal's font size by the user's words", async () => {
		const { ctx } = context(allow, [terminal({ fontSize: 15 })]);
		const found = await runTool("extension_settings_find", { query: "terminal font size" }, ctx);
		expect(found.text).toContain('- kalem.terminal "Terminal":');
		expect(found.text).toContain('- fontSize: "Font size" = 15; default 13; a number');
		expect(found.text).not.toContain("shell");
	});

	it("changes a setting once allowed, by the extension's name too", async () => {
		const { ctx, asked, changed } = context(allow, [terminal()]);
		const set = await runTool(
			"extension_settings_set",
			{ extension: "Terminal", changes: [{ key: "fontSize", value: "16" }] },
			ctx,
		);
		expect(set.text).toBe("Changed: Terminal › Font size: 13 → 16.");
		expect(changed).toEqual([["kalem.terminal", "fontSize", 16]]);
		expect(asked[0]).toMatchObject({ permission: "settings/extensions", risk: "ui" });
	});

	it("changes nothing refused or of the wrong kind", async () => {
		const refused = context({ approved: false, scope: "once" }, [terminal()]);
		const answer = await runTool(
			"extension_settings_set",
			{
				extension: "kalem.terminal",
				changes: [
					{ key: "fontSize", value: 18 },
					{ key: "nope", value: 1 },
				],
			},
			refused.ctx,
		);
		expect(answer.text).toContain("The user did not allow");
		expect(answer.text).toContain("nope: no such setting");
		expect(refused.changed).toEqual([]);

		const wrong = context(allow, [terminal()]);
		const bad = await runTool(
			"extension_settings_set",
			{ extension: "kalem.terminal", changes: [{ key: "fontSize", value: "big" }] },
			wrong.ctx,
		);
		expect(bad.text).toContain('fontSize: "big" is not what it takes (a number)');
		expect(wrong.asked).toEqual([]);
	});

	it("lists a setting's choices, takes one by its value or its title, and refuses another", async () => {
		const { ctx, changed } = context(allow, [terminal()]);
		const found = await runTool("extension_settings_find", { query: "terminal made" }, ctx);
		expect(found.text).toContain(
			'- mode: "How the terminal is made" = "auto"; default "auto"; one of: "auto" (Automatic), "pty" (Real terminal (python3)), "pipe" (Line by line)',
		);
		const set = await runTool(
			"extension_settings_set",
			{ extension: "kalem.terminal", changes: [{ key: "mode", value: "line by line" }] },
			ctx,
		);
		expect(set.text).toBe('Changed: Terminal › How the terminal is made: "auto" → "pipe".');
		const bad = await runTool(
			"extension_settings_set",
			{ extension: "kalem.terminal", changes: [{ key: "mode", value: "ssh" }] },
			ctx,
		);
		expect(bad.text).toContain('mode: "ssh" is not what it takes (one of: "auto"');
		expect(changed).toEqual([["kalem.terminal", "mode", "pipe"]]);
	});

	it("is not offered where there are no extensions", () => {
		const names = toolsFor(context(allow, null).ctx).map((tool) => tool.definition.name);
		expect(names).not.toContain("extension_settings_set");
	});
});
