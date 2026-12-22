import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { ClaudeEvent } from "../shared/claude.js";
import type { McpServer } from "../shared/mcp-servers.js";

const { runs } = vi.hoisted(() => ({
	runs: [] as { args: readonly string[]; question: string; reply: string }[],
}));

vi.mock("electron", () => ({ net: { fetch: () => {} } }));
vi.mock("./llm.js", () => ({ askApi: async () => {} }));
vi.mock("./cli.js", () => ({
	claudeOutput: () => ({}),
	textOutput: () => ({}),
	runCli: async (
		_launch: unknown,
		_cwd: string,
		args: readonly string[],
		question: string,
		_output: unknown,
		send: (event: ClaudeEvent) => void,
	) => {
		const reply = question.includes('<result tool="propose_edit">')
			? 'Done.\n```kalem-result\n{"status":"done","summary":"Proposed."}\n```'
			: '```kalem-tool\n[{"tool":"propose_edit","input":{"path":"a.ts"}}]\n```';
		runs.push({ args, question, reply });
		send({ kind: "text", text: reply });
	},
}));

const { runAgent } = await import("./agent-runner.js");
type RunnerDeps = import("./agent-runner.js").RunnerDeps;

const serena: McpServer = {
	name: "serena",
	transport: "stdio",
	command: "uvx",
	args: ["serena"],
	env: {},
	url: "",
	headers: {},
	tools: [],
	purpose: "",
	preset: "",
	enabled: true,
	keepAlive: false,
};

function deps(copilotMcp: boolean, opened: unknown[]): RunnerDeps {
	return {
		launch: async () => ({ command: "x", prefix: [], path: "/bin/x" }),
		copilotUsesMcp: async () => copilotMcp,
		copilotIsolation: async () => [],
		openTools: async (_definitions, _run, servers) => {
			opened.push(servers);
			return { claude: "/tmp/claude.json", copilot: "/tmp/copilot.json", close: async () => {} };
		},
		sender: {} as WebContents,
		folder: "/tmp",
		folders: [],
		denied: [],
		env: {},
		noPersistence: async () => false,
		started: () => {},
	};
}

const job = (provider: "copilot" | "claude-code", ran: string[]) => ({
	model: { provider, connection: { baseUrl: "", model: "" }, key: null },
	system: (way: string) => `way=${way}`,
	servers: [serena],
	question: "Add it.",
	tools: [
		{
			name: "propose_edit",
			description: "",
			parameters: { type: "object" as const, properties: {}, required: [] },
		},
	],
	run: async (name: string) => {
		ran.push(name);
		return { text: "Proposed for the user.", isError: false };
	},
	wantsResult: true,
	stopped: () => false,
	onEvent: () => {},
});

describe("an agent on a CLI", () => {
	it("gives Claude Code the user's servers beside Kalem's tools", async () => {
		runs.length = 0;
		const opened: unknown[] = [];
		await runAgent(job("claude-code", []), deps(false, opened));
		expect(JSON.stringify(opened[0])).toContain("serena");
		expect(runs[0]?.args).toContain("mcp__serena");
	});

	it("runs the tools a Copilot without MCP writes in blocks, and goes on in the same session", async () => {
		runs.length = 0;
		const ran: string[] = [];
		const opened: unknown[] = [];
		const outcome = await runAgent(job("copilot", ran), deps(false, opened));
		expect(opened).toEqual([]);
		expect(runs[0]?.question).toContain("way=block");
		expect(ran).toEqual(["propose_edit"]);
		expect(runs).toHaveLength(2);
		const session = (args: readonly string[] | undefined) =>
			args?.[(args?.indexOf("--session-id") ?? 0) + 1];
		expect(session(runs[1]?.args)).toBe(session(runs[0]?.args));
		expect(runs[1]?.question).toContain("Proposed for the user.");
		expect(outcome.result).toMatchObject({ status: "done", summary: "Proposed." });
	});
});
