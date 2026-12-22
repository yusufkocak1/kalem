/**
 * One agent, one job, to its end, whatever answers it: a service's API,
 * Claude Code or the Copilot CLI. Kalem's tools reach it the way that
 * service takes them (the API's own tool calls, or Kalem's MCP server);
 * every call still goes through `run`, so the permission gate is the same
 * for all. The agent hands its work in with `submit_result`, or, where it
 * cannot call tools, in a fenced block.
 */
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import type { ClaudeEvent } from "../shared/claude.js";
import { claudeArgs, copilotArgs, withInstructions } from "../shared/claude.js";
import type { McpServer } from "../shared/mcp-servers.js";
import { claudeAllowed, claudeServers, copilotServers } from "../shared/mcp-servers.js";
import type { AgentResult } from "../shared/orchestration.js";
import {
	BLOCK_RESULT_RULE,
	parseResult,
	RESULT_STATUSES,
	resultInText,
	SUBMIT_RESULT,
} from "../shared/orchestration.js";
import type { Connection, ProviderId } from "../shared/providers.js";
import { PROVIDER_INFO } from "../shared/providers.js";
import type { ToolDefinition } from "../shared/tool-protocol.js";
import { blockResults, toolCalls } from "../shared/tool-protocol.js";
import type { McpRun } from "./assistant-mcp.js";
import { mcpToolName } from "./assistant-mcp.js";
import type { ToolResult } from "./assistant-tools.js";
import type { CliLaunch, CliProgram } from "./cli.js";
import { claudeOutput, runCli, textOutput } from "./cli.js";
import { askApi } from "./llm.js";

/** A service and model, ready to be asked. */
export interface AgentModel {
	readonly provider: ProviderId;
	readonly connection: Connection;
	readonly key: string | null;
}

export interface Usage {
	readonly input: number;
	readonly output: number;
	readonly cached: number;
}

export const NO_USAGE: Usage = { input: 0, output: 0, cached: 0 };

export const addUsage = (a: Usage, b: Usage): Usage => ({
	input: a.input + b.input,
	output: a.output + b.output,
	cached: a.cached + b.cached,
});

/** How an agent reaches its tools: the API's own calls, Kalem's MCP server, blocks in its reply, or none. */
export type AgentWay = "tools" | "mcp" | "block" | "none";

export interface AgentJob {
	readonly model: AgentModel;
	/** What it is told; given the way it reaches its tools, when that changes what it is told. */
	readonly system: string | ((way: AgentWay) => string);
	/** The MCP servers of the user's it may use besides Kalem's tools (a CLI only). */
	readonly servers?: readonly McpServer[];
	readonly question: string;
	readonly tools: readonly ToolDefinition[];
	run(name: string, input: unknown): Promise<ToolResult>;
	/** It hands its work in with `submit_result`; without, its reply is all it gives. */
	readonly wantsResult: boolean;
	/** Stopped from outside. */
	stopped(): boolean;
	onEvent(event: ClaudeEvent): void;
}

export interface AgentOutcome {
	readonly text: string;
	readonly result: AgentResult | null;
	readonly error: string | null;
	readonly usage: Usage;
}

/** What a runner needs of the app: the CLIs, Kalem's MCP server, the window. */
export interface RunnerDeps {
	launch(program: CliProgram): Promise<CliLaunch | null>;
	copilotUsesMcp(): Promise<boolean>;
	/** A Copilot that could not start the MCP servers: asked with blocks from now on. */
	noMcp?(path: string): void;
	/** Copilot's arguments that turn off the MCP servers Kalem did not choose (`keep` are chosen). */
	copilotIsolation(keep: readonly string[]): Promise<readonly string[]>;
	openTools(
		definitions: readonly ToolDefinition[],
		run: (name: string, input: unknown) => Promise<ToolResult>,
		servers?: {
			readonly claude: Record<string, unknown>;
			readonly copilot: Record<string, unknown>;
		},
	): Promise<McpRun | null>;
	readonly sender: WebContents;
	/** Where a CLI runs, and the other folders it may read. */
	readonly folder: string;
	readonly folders: readonly string[];
	/** More it may not use, as Claude Code's permission rules. */
	readonly denied: readonly string[];
	/** Extra environment for a CLI (Claude Code's MCP tool timeout). */
	readonly env: Readonly<Record<string, string>>;
	/** Whether Claude Code keeps no session of a worker's run. */
	noPersistence(): Promise<boolean>;
	/** A child process started; stopping the task kills it. */
	started(child: ChildProcess): void;
}

export const SUBMIT_RESULT_TOOL: ToolDefinition = {
	name: SUBMIT_RESULT,
	description:
		"Hand your work in to the team, once, at the end: whether it is done, needs changes or is blocked, a short summary, what you produced, and the problems you found.",
	parameters: {
		type: "object",
		properties: {
			status: { type: "string", enum: [...RESULT_STATUSES] },
			summary: { type: "string", description: "What you did or found, in a few sentences." },
			artifacts: {
				type: "array",
				items: { type: "string" },
				description: "What you produced: document sections, files changed, issues.",
			},
			findings: {
				type: "array",
				items: {
					type: "object",
					properties: {
						severity: { type: "string", enum: ["high", "medium", "low"] },
						section: { type: "string" },
						problem: { type: "string" },
						suggestion: { type: "string" },
					},
					required: ["problem"],
				},
			},
			question: { type: "string", description: "What you need from the user, when blocked." },
		},
		required: ["status", "summary"],
	},
};

const systemOf = (job: AgentJob, way: AgentWay): string =>
	typeof job.system === "string" ? job.system : job.system(way);

const programOf = (provider: ProviderId): CliProgram | null =>
	provider === "claude-code" ? "claude" : provider === "copilot" ? "copilot" : null;

/** The service's name and model, as a card shows who did the work. */
export function modelLabel(model: AgentModel, names: (provider: ProviderId) => string): string {
	return model.connection.model === ""
		? names(model.provider)
		: `${names(model.provider)} · ${model.connection.model}`;
}

/** Runs one job to its end; never rejects. */
export async function runAgent(job: AgentJob, deps: RunnerDeps): Promise<AgentOutcome> {
	let submitted: AgentResult | null = null;
	const run = async (name: string, input: unknown): Promise<ToolResult> => {
		if (name !== SUBMIT_RESULT) return job.run(name, input);
		const parsed = parseResult(input);
		if (parsed === null)
			return { text: "The result needs a status and a summary: call it again.", isError: true };
		submitted = parsed;
		return { text: "Your result was handed in. Stop here.", isError: false };
	};
	const definitions = job.wantsResult ? [...job.tools, SUBMIT_RESULT_TOOL] : job.tools;
	const program = programOf(job.model.provider);
	const outcome =
		program === null
			? await runApi(job, definitions, run)
			: await runCliAgent(program, job, definitions, run, deps);
	const result: AgentResult | null =
		submitted ?? (job.wantsResult ? resultInText(outcome.text) : null);
	return { ...outcome, result };
}

type PartialOutcome = Omit<AgentOutcome, "result">;

async function runApi(
	job: AgentJob,
	definitions: readonly ToolDefinition[],
	run: (name: string, input: unknown) => Promise<ToolResult>,
): Promise<PartialOutcome> {
	const info = PROVIDER_INFO[job.model.provider];
	if (job.model.connection.model === "" || (info.needsKey && job.model.key === null)) {
		return {
			text: "",
			error: `${info.name ?? job.model.provider} is not set up.`,
			usage: NO_USAGE,
		};
	}
	const controller = new AbortController();
	const timer = setInterval(() => {
		if (job.stopped()) controller.abort();
	}, 250);
	let text = "";
	let usage = NO_USAGE;
	try {
		await askApi({
			provider: info,
			connection: job.model.connection,
			key: job.model.key,
			system: systemOf(job, "tools"),
			messages: [{ role: "user", content: job.question }],
			signal: controller.signal,
			text: (chunk) => {
				text += chunk;
				job.onEvent({ kind: "text", text: chunk });
			},
			usage: (cost) => {
				usage = addUsage(usage, cost);
				job.onEvent({ kind: "usage", ...cost });
			},
			...(definitions.length === 0
				? {}
				: {
						tools: {
							definitions,
							run: async (name, input) => {
								const result = await run(name, input);
								job.onEvent({ kind: "step", tool: name, detail: stepDetail(input) });
								return result.images === undefined
									? result.text
									: { text: result.text, images: result.images };
							},
						},
					}),
		});
		return { text, error: null, usage };
	} catch (error) {
		return {
			text,
			error: controller.signal.aborted ? "stopped" : errorText(error),
			usage,
		};
	} finally {
		clearInterval(timer);
	}
}

/** Rounds of tool calls written in blocks one job may take; the last must answer. */
const MAX_BLOCK_ROUNDS = 12;

/** A tool's answer as text for a block: pictures cannot go that way. */
const blockText = (result: ToolResult): string =>
	(result.images?.length ?? 0) === 0
		? result.text
		: `${result.text}\n\n[${result.images?.length} picture(s) came with this, but they cannot be shown to you this way.]`;

async function runCliAgent(
	program: CliProgram,
	job: AgentJob,
	definitions: readonly ToolDefinition[],
	run: (name: string, input: unknown) => Promise<ToolResult>,
	deps: RunnerDeps,
): Promise<PartialOutcome> {
	const launch = await deps.launch(program);
	if (launch === null) {
		return {
			text: "",
			error: program === "claude" ? "Claude Code was not found." : "Copilot CLI was not found.",
			usage: NO_USAGE,
		};
	}
	const servers = (job.servers ?? []).filter((server) => server.enabled);
	const needsMcp = definitions.length > 0 || servers.length > 0;
	let viaMcp = needsMcp && (program === "claude" || (await deps.copilotUsesMcp()));
	let usage = NO_USAGE;
	let text = "";
	for (;;) {
		const mcp = viaMcp
			? await deps
					.openTools(
						definitions,
						run,
						servers.length === 0
							? undefined
							: { claude: claudeServers(servers), copilot: copilotServers(servers) },
					)
					.catch(() => null)
			: null;
		const way =
			mcp !== null ? "mcp" : definitions.length > 0 && program === "copilot" ? "block" : "none";
		const base = systemOf(job, way);
		const system = job.wantsResult && way !== "mcp" ? `${base}\n\n${BLOCK_RESULT_RULE}` : base;
		const session = randomUUID();
		let error: string | null = null;
		let question = program === "claude" ? job.question : withInstructions(system, job.question);
		try {
			for (let round = 0; ; round++) {
				let said = "";
				const args =
					program === "claude"
						? [
								...claudeArgs({
									sessionId: null,
									systemPrompt: system,
									model: job.model.connection.model,
									folders: deps.folders,
									...(mcp === null
										? {}
										: {
												mcp: {
													config: mcp.claude,
													tools: [
														...definitions.map((tool) => mcpToolName(tool.name)),
														...claudeAllowed(servers),
													],
												},
												denied: deps.denied,
											}),
								}),
								...((await deps.noPersistence()) ? ["--no-session-persistence"] : []),
							]
						: copilotArgs({
								sessionId: session,
								model: job.model.connection.model,
								folders: deps.folders,
								isolation: await deps.copilotIsolation(servers.map((server) => server.name)),
								...(mcp === null ? {} : { mcpConfig: mcp.copilot }),
							});
				await runCli(
					launch,
					deps.folder,
					args,
					question,
					program === "claude" ? claudeOutput() : textOutput(),
					(event) => {
						if (event.kind === "text") said += event.text;
						else if (event.kind === "error") error = event.message;
						else if (event.kind === "usage") usage = addUsage(usage, event);
						if (event.kind !== "session" && event.kind !== "done") job.onEvent(event);
					},
					deps.sender,
					(child) => {
						deps.started(child);
						if (job.stopped()) child.kill();
					},
					program === "claude" ? deps.env : {},
				);
				text += said;
				if (way !== "block" || error !== null || job.stopped() || round >= MAX_BLOCK_ROUNDS) break;
				// The tools it wrote in blocks are run, and their results go back in the same session.
				const calls = toolCalls(said);
				if (calls.length === 0) break;
				const results: { tool: string; text: string }[] = [];
				for (const call of calls) {
					if (job.stopped()) break;
					results.push({ tool: call.tool, text: blockText(await run(call.tool, call.input)) });
				}
				text += "\n\n";
				question =
					round + 1 >= MAX_BLOCK_ROUNDS
						? `${blockResults(results)}\n\nThis was the last round of tools: hand your work in now.`
						: blockResults(results);
			}
		} finally {
			await mcp?.close();
		}
		// A Copilot that cannot start the MCP servers fails at once: it is asked again with blocks.
		if (program === "copilot" && way === "mcp" && error !== null && text === "" && !job.stopped()) {
			deps.noMcp?.(launch.path);
			viaMcp = false;
			continue;
		}
		return { text, error: job.stopped() ? "stopped" : error, usage };
	}
}

function stepDetail(input: unknown): string {
	if (typeof input !== "object" || input === null) return "";
	const values = Object.values(input as Record<string, unknown>).filter(
		(value) => typeof value === "string",
	) as string[];
	return (values[0] ?? "").slice(0, 120);
}

const errorText = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);
