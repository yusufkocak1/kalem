import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { Settings } from "../shared/bridge.js";
import { DEFAULT_SETTINGS } from "../shared/bridge.js";
import { stringsFor } from "../shared/i18n.js";
import { parseMemoryCards } from "../shared/memory.js";
import type { ApprovalAnswer, ApprovalRequest } from "../shared/tool-protocol.js";

vi.mock("electron", () => ({ ipcMain: { handle: () => {} } }));

const { runTool } = await import("./assistant-tools.js");
await import("./assistant-memory-tools.js");
type ToolContext = import("./assistant-tools.js").ToolContext;

function context(answer: ApprovalAnswer, start: Partial<Settings> = {}) {
	let settings: Settings = { ...DEFAULT_SETTINGS, ...start };
	const asked: Omit<ApprovalRequest, "id" | "chatId" | "scopes">[] = [];
	const kept: { name: string; value: string; server: string | null }[] = [];
	const ctx: ToolContext = {
		chatId: "chat-1",
		sender: {} as WebContents,
		t: stringsFor("en"),
		excluded: new Set(),
		settings: () => settings,
		changeSettings: (patch) => {
			settings = { ...settings, ...patch };
		},
		changeLanguage: () => {},
		confluence: null,
		jira: null,
		confluenceClient: null,
		jiraClient: null,
		connections: null,
		workspace: null,
		templates: null,
		document: null,
		step: () => {},
		emit: () => {},
		approve: async (request) => {
			asked.push(request);
			return answer;
		},
		renderer: async () => ({ ok: true, text: "" }),
		readExternal: false,
		keepSecret: async (name, value, server) => {
			kept.push({ name, value, server });
			return "test";
		},
	};
	return { ctx, asked, kept, settings: () => settings };
}

describe("memory tools", () => {
	it("keeps a proposed card once the user says so", async () => {
		const { ctx, asked, settings } = context({ approved: true, scope: "once" });
		const result = await runTool(
			"memory_propose",
			{
				title: "UI tests",
				text: "Run them at BASE_URL; AUTH=none means no sign-in.",
				servers: ["playwright"],
			},
			ctx,
		);
		expect(asked[0]?.title).toBe("Remember this? UI tests");
		expect(asked[0]?.lines).toEqual([
			"Run them at BASE_URL; AUTH=none means no sign-in.",
			"Where: playwright",
		]);
		expect(result.text).toMatch(/^Kept as the user's note note-/);
		expect(settings().assistantMemory).toMatchObject([
			{ title: "UI tests", scope: { modes: [], servers: ["playwright"], roles: [] } },
		]);
	});

	it("keeps nothing when the user says no", async () => {
		const { ctx, settings } = context({ approved: false, scope: "once" });
		const result = await runTool("memory_propose", { title: "x", text: "y" }, ctx);
		expect(result.text).toContain("did not want it");
		expect(settings().assistantMemory).toEqual([]);
	});

	it("offers to keep a secret as one, on a form, and never as a card", async () => {
		const { ctx, asked, kept, settings } = context(
			{
				approved: true,
				scope: "once",
				values: { name: "TEST_PASSWORD", value: "Gizli-42!", server: "playwright" },
			},
			{
				assistantMcpServers: [
					{ ...DEFAULT_SETTINGS.assistantMcpServers[0], name: "playwright" } as never,
				],
			},
		);
		const result = await runTool(
			"memory_propose",
			{ title: "Test login", text: "user qa.user, password: Gizli-42!" },
			ctx,
		);
		expect(asked[0]?.fields?.map((field) => field.name)).toEqual(["name", "value", "server"]);
		expect(kept).toEqual([{ name: "TEST_PASSWORD", value: "Gizli-42!", server: "playwright" }]);
		expect(result.text).toContain("{{secret:TEST_PASSWORD}}");
		expect(result.text).not.toContain("Gizli");
		expect(settings().assistantMemory).toEqual([]);
	});

	it("reads a card by its id", async () => {
		const { ctx } = context(
			{ approved: true, scope: "once" },
			{ assistantMemory: parseMemoryCards([{ id: "naming", title: "Names", text: "kebab-case" }]) },
		);
		expect((await runTool("memory_read", { id: "naming" }, ctx)).text).toBe("Names\n\nkebab-case");
	});
});
