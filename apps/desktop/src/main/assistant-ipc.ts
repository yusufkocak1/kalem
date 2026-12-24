/**
 * The assistant's requests from the windows: which service it uses and how
 * that is set up, the kept chats, and the questions, sent to a CLI on this
 * computer (Claude Code, GitHub Copilot) or to a service's API. An API
 * keeps no conversation, so the messages of each chat are kept here and
 * sent again with every question.
 */

import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { app, dialog, ipcMain, net } from "electron";
import { assistantInstructions } from "../shared/assistant-prompt.js";
import type { AssistantStatus, Settings } from "../shared/bridge.js";
import { CHANNEL } from "../shared/bridge.js";
import { parseChat } from "../shared/chats.js";
import type { ClaudeEvent, PromptImage, ProposedEdit } from "../shared/claude.js";
import {
	claudeArgs,
	claudeInputLine,
	copilotArgs,
	copilotConfigServers,
	copilotIsolation,
	copilotTakesMcp,
	isPromptImageType,
	MAX_PROMPT_IMAGE_DATA,
	MAX_PROMPT_IMAGES,
	withContext,
	withInstructions,
} from "../shared/claude.js";
import type { LookupWay } from "../shared/confluence-tool.js";
import { confluenceRequests, MAX_ROUNDS } from "../shared/confluence-tool.js";
import { environmentPrompt, isVariableName, withEnvironment } from "../shared/environments.js";
import type { Lang, Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { jiraRequests } from "../shared/jira-tool.js";
import {
	claudeAllowed,
	claudeServers,
	copilotServers,
	parseMcpServer,
	projectFolder,
	withProject,
} from "../shared/mcp-servers.js";
import { MEMORY_GUIDE, memoryPrompt } from "../shared/memory.js";
import type { ModelOption } from "../shared/models.js";
import { claudeModelName, claudeModelOptions, copilotModelOptions } from "../shared/models.js";
import {
	autoModes,
	modeList,
	modeServers,
	modeToolsExcluded,
	requestedModes,
} from "../shared/modes.js";
import {
	isTeamChoice,
	leadOf,
	parseBinding,
	resolveBinding,
	resolvePlaybooks,
	resolveRoles,
	sampleNamesOf,
	teamOf,
} from "../shared/orchestration.js";
import { workContextPrompt } from "../shared/profiles.js";
import type { ChatMessage, ProviderId } from "../shared/providers.js";
import {
	checkBaseUrl,
	isCli,
	isProvider,
	modelsFromHelp,
	PROVIDER_INFO,
	providerLabel,
	SUGGESTED_MODELS,
} from "../shared/providers.js";
import { reviewPlan, summaryQuestion } from "../shared/review-plan.js";
import { MAX_STEER_TEXT, withSteering } from "../shared/steering.js";
import {
	FINAL_COMBINE_NOTE,
	FINAL_REST_NOTE,
	stepPlan,
	withEarlierSteps,
	withOnlySteps,
	workerNote,
} from "../shared/step-stages.js";
import type { ServiceUsage } from "../shared/usage.js";
import { openRouterUsageOf } from "../shared/usage.js";
import type { AgentModel, RunnerDeps } from "./agent-runner.js";
import { modelLabel, runAgent } from "./agent-runner.js";
import type { ChatStore } from "./assistant-chats.js";
import { ConfluenceLookups } from "./assistant-confluence.js";
import { JiraLookups } from "./assistant-jira.js";
import type { AssistantToolServer, McpRun } from "./assistant-mcp.js";
import { MCP_SERVER, mcpToolName } from "./assistant-mcp.js";
import { PermissionGate } from "./assistant-permissions.js";
import { Steering } from "./assistant-steering.js";
import type {
	Connections,
	DocumentSnapshot,
	ExtensionSettingsAccess,
	ToolContext,
	ToolResult,
} from "./assistant-tools.js";
import {
	allTools,
	approver,
	blockText,
	groupOfTool,
	policyIn,
	RendererCalls,
	runTool,
	toolsFor,
} from "./assistant-tools.js";
import type { KeptServers } from "./mcp-kept.js";
import { ModelCatalog } from "./model-catalog.js";
import { networkLog } from "./network-log.js";
import { ReviewRun, ReviewRuns } from "./review-run.js";
import type { SecretStore } from "./secret-store.js";
import { environmentNow } from "./secret-store.js";
import { StepRun } from "./step-run.js";
import { TaskRun, teamAgent } from "./task-run.js";
import "./assistant-app-tools.js";
import "./assistant-extension-tools.js";
import "./assistant-form-tools.js";
import "./assistant-wait-tools.js";
import "./assistant-memory-tools.js";
import "./assistant-analysis-tools.js";
import "./assistant-spec-tools.js";
import "./assistant-external-tools.js";
import "./assistant-jira-tools.js";
import "./assistant-jira-insight-tools.js";
import "./assistant-mode-tools.js";
import "./assistant-mode-edit-tools.js";
import "./assistant-team-tools.js";
import "./assistant-template-tools.js";
import "./assistant-confluence-tools.js";
import "./assistant-confluence-more-tools.js";
import "./assistant-confluence-attachment-tools.js";
import type { ToolDefinition } from "../shared/tool-protocol.js";
import { blockResults, parseApprovalAnswer, toolCalls } from "../shared/tool-protocol.js";
import { collectSources, MAX_SOURCES, SOURCE_BUDGET } from "./assistant-sources.js";
import type { AssistantStore } from "./assistant-store.js";
import type { CliInput, CliProgram } from "./cli.js";
import { claudeOutput, LocalCli, runCli, SearchLog, textOutput } from "./cli.js";
import { CliCatalog } from "./cli-catalog.js";
import { cliCommands } from "./cli-commands.js";
import { sameKey } from "./cli-find.js";
import type { ConfluenceClient } from "./confluence-client.js";
import type { JiraClient } from "./jira-client.js";
import { askApi, listModels } from "./llm.js";
import { findProgram, listMcpTools } from "./mcp-probe.js";
import type { SettingsStore } from "./settings.js";
import type { TemplateStore } from "./templates.js";
import { timeLimited } from "./time-limit.js";
import type { AppWindow } from "./windows.js";
import { errorMessage } from "./windows.js";
import type { EditOutcome, KeptEdit, ToolStep } from "./workspace-tools.js";
import {
	applyEdit,
	looksLikeToolText,
	WORKSPACE_INSTRUCTIONS,
	Workspace,
	type WorkspaceIndexes,
} from "./workspace-tools.js";

export interface AssistantIpcContext {
	readonly store: SettingsStore;
	/** The open folders' file lists and texts, shared with Find in Files. */
	readonly indexes: WorkspaceIndexes;
	readonly assistant: AssistantStore;
	readonly chats: ChatStore;
	strings(): Strings;
	senderOf(event: IpcMainInvokeEvent): AppWindow;
	/** The connected Confluence site, for the assistant's look-ups; `null` when there is none. */
	confluence(): Promise<ConfluenceClient | null>;
	/** The connected Jira, for the assistant's look-ups; `null` when there is none. */
	jira(): Promise<JiraClient | null>;
	/** Signing in to Jira and Confluence from the assistant's forms. */
	readonly connections: Connections;
	/** The installed extensions' settings. */
	readonly extensions?: ExtensionSettingsAccess;
	/** Kalem's tools for a CLI, as an MCP server. */
	readonly tools: AssistantToolServer;
	/** The assistant's MCP servers kept running between questions. */
	readonly kept: KeptServers;
	/** The environments' secrets. */
	readonly secrets: SecretStore;
	/** Changes settings as the menus do: every window follows. */
	changeSettings(patch: Partial<Settings>): void;
	changeLanguage(language: Lang | null): void;
	language(): Lang;
	/** The document templates, for the assistant to follow and check against. */
	readonly templates: TemplateStore;
}

/**
 * How long an answer may wait for the user, in ms: to allow a change, or to
 * do something themselves (`wait_for_user`: restarting a server may take a while).
 */
const APPROVAL_WAIT = 2 * 60 * 60 * 1000;

/** The active document as the window sent it; `null` when it is not shared. */
function sentDocument(raw: unknown): DocumentSnapshot | null {
	const { tabId, name, text, selection } = record(raw);
	if (typeof name !== "string" || typeof text !== "string") return null;
	return {
		tabId: typeof tabId === "string" ? tabId : null,
		name: name.slice(0, 500),
		text: text.slice(0, 2_000_000),
		selection: typeof selection === "string" ? selection.slice(0, 200_000) : "",
	};
}

/** How many past messages of a chat an API is sent again; older ones are dropped. */
const MAX_HISTORY = 40;
const MAX_HISTORY_TEXT = 100_000;

const record = (raw: unknown): Record<string, unknown> =>
	typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};

const programOf = (provider: ProviderId): CliProgram | null =>
	provider === "claude-code" ? "claude" : provider === "copilot" ? "copilot" : null;

async function isFolder(path: unknown): Promise<boolean> {
	if (typeof path !== "string" || path === "") return false;
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}

/** A chat's messages sent by the window: taking turns from a question, each cut to size. */
function sentHistory(raw: unknown): ChatMessage[] {
	const history: ChatMessage[] = [];
	for (const item of Array.isArray(raw) ? raw : []) {
		const { role, content } = record(item);
		const expected = history.length % 2 === 0 ? "user" : "assistant";
		if (role !== expected || typeof content !== "string") break;
		history.push({ role: expected, content: content.slice(0, MAX_HISTORY_TEXT) });
	}
	if (history.length % 2 === 1) history.pop();
	return history.slice(-MAX_HISTORY);
}

/** The pictures sent by the window that a service takes; the others are dropped. */
function sentImages(raw: unknown): PromptImage[] {
	const images: PromptImage[] = [];
	for (const item of Array.isArray(raw) ? raw : []) {
		const { label, mediaType, data } = record(item);
		if (
			typeof label !== "string" ||
			!isPromptImageType(mediaType) ||
			typeof data !== "string" ||
			data === "" ||
			data.length > MAX_PROMPT_IMAGE_DATA ||
			!/^[A-Za-z0-9+/]+={0,2}$/.test(data)
		) {
			continue;
		}
		images.push({ label: label.slice(0, 500), mediaType, data });
		if (images.length === MAX_PROMPT_IMAGES) break;
	}
	return images;
}

/** The files and folders sent by the window: absolute paths, at most `MAX_SOURCES`. */
function sentSources(raw: unknown): string[] {
	const paths = (Array.isArray(raw) ? raw : []).filter(
		(path): path is string => typeof path === "string" && path.length <= 4096 && isAbsolute(path),
	);
	return [...new Set(paths)].slice(0, MAX_SOURCES);
}

/** Characters of the files read for one answer that the chat keeps for the next questions. */
const MAX_REMEMBERED_READS = 40_000;

/**
 * The files read while answering, as the next questions see them: the
 * latest read of each file first, up to a limit, so a follow-up question
 * does not need them read again.
 */
export function rememberReads(reads: readonly string[]): string {
	const kept: string[] = [];
	const seen = new Set<string>();
	let room = MAX_REMEMBERED_READS;
	for (const read of [...reads].reverse()) {
		// The first line names the file and the lines: `path (lines 1-400 of 900)`.
		const head = read.split("\n", 1)[0] ?? "";
		if (seen.has(head) || !/ \(lines \d+-\d+ of \d+\)$/.test(head)) continue;
		seen.add(head);
		if (read.length > room) continue;
		room -= read.length;
		kept.push(read);
	}
	if (kept.length === 0) return "";
	return `<workspace-reads>\nWhat you read from the workspace to answer this, kept so you need not read it again:\n${kept.reverse().join("\n\n")}\n</workspace-reads>`;
}

/** What a CLI, which searches and reads with its own tools, is told about a workspace. */
const CLI_WORKSPACE_INSTRUCTIONS =
	"The user gave you a workspace: the folders below. Their files are NOT in the message. When the question needs them, search and read them with your own tools, only as much as the answer needs. When you name code, give its path and line.";

/** The `<workspace>` block: what the folders hold, never their files. */
async function workspaceBlock(workspace: Workspace | null, cli: boolean): Promise<string> {
	if (workspace === null) return "";
	return `<workspace>\n${cli ? CLI_WORKSPACE_INSTRUCTIONS : WORKSPACE_INSTRUCTIONS}\n${await workspace.overview()}\n</workspace>`;
}

/** The question with the chat's sources before it; the same sources again are only named. */
function withSources(sources: string, sent: string | undefined, prompt: string): string {
	if (sources === "") return prompt;
	if (sent === sources) {
		return withContext(
			"<files-unchanged>The sources are as I sent them above.</files-unchanged>",
			prompt,
		);
	}
	return withContext(sources, prompt);
}

/** What the rest of the app can ask the assistant directly, outside a chat. */
export interface AssistantService {
	/**
	 * One answer to one question from the service in use (a CLI or an API),
	 * with no chat around it and no tools; rejects with why it could not.
	 */
	complete(system: string, prompt: string, sender: WebContents): Promise<string>;
}

export function registerAssistantIpc(ctx: AssistantIpcContext): AssistantService {
	/** When this computer's folders were last gone through for each CLI. */
	const searches = new SearchLog(join(app.getPath("userData"), "cli-search.json"));
	const pathSetting = (program: CliProgram, path: string): Partial<Settings> =>
		program === "claude" ? { claudePath: path } : { copilotPath: path };
	const cli = (program: CliProgram): LocalCli =>
		new LocalCli(program, {
			configured: () =>
				program === "claude" ? ctx.store.settings.claudePath : ctx.store.settings.copilotPath,
			remember: (path) => ctx.store.updateSettings(pathSetting(program, path)),
			searches,
		});
	const clis: Record<CliProgram, LocalCli> = { claude: cli("claude"), copilot: cli("copilot") };
	/** Each search for a CLI; shared, so a second request does not find it missing half-way. */
	const locating = new Map<CliProgram, Promise<unknown>>();
	const locate = (program: CliProgram, again = false): Promise<unknown> => {
		let search = locating.get(program);
		if (search === undefined || again) {
			search = clis[program].locate();
			locating.set(program, search);
		}
		return search;
	};
	// The servers kept running stop with the app.
	app.on("will-quit", () => ctx.kept.stopAll());
	/** Running questions by window and chat; each can be stopped. */
	const running = new Map<string, () => void>();
	/** What the user adds to each running question, by window and chat. */
	const steerings = new Map<string, Steering>();
	/** The latest reviews run side by side: a check that failed can be run again. */
	const reviews = new ReviewRuns();
	/** The folder each CLI conversation ran in. */
	const folders = new Map<string, string>();
	/** Each API conversation's messages. */
	const histories = new Map<string, ChatMessage[]>();
	/** The sources each CLI conversation was last sent, so unchanged ones are not sent again. */
	const sentFiles = new Map<string, string>();
	const { indexes } = ctx;
	/** The models Claude Code's aliases answered with, and the GitHub account's Copilot models. */
	/** What the CLIs say the account has: its models, Claude Code's commands. */
	const cliCatalog = new CliCatalog();
	const accountFetch = timeLimited(
		networkLog.trace("assistant", (url: string, init?: RequestInit) => net.fetch(url, init)),
		30_000,
	);
	const catalog = new ModelCatalog(
		join(app.getPath("userData"), "assistant-models.json"),
		accountFetch,
	);
	/** Changes the models proposed in this run, until they are applied. */
	const proposals = new Map<string, KeptEdit>();
	/** The user's say over what the tools change. */
	const gate = new PermissionGate({
		always: () => ctx.store.settings.assistantPermissions,
		setAlways: (permissions) => ctx.changeSettings({ assistantPermissions: permissions }),
		toolPolicy: (tool) =>
			policyIn(ctx.store.settings.assistantToolPolicies, tool.replace(/^mcp__kalem__/, "")),
		approvalMode: () => ctx.store.settings.assistantApprovals,
	});
	/** Tool calls the windows run. */
	const rendererCalls = new RendererCalls();
	/** The Copilot CLIs that could not start Kalem's MCP server, by path. */
	const noMcp = new Set<string>();
	/** The flags that keep Copilot to the MCP servers Kalem chose. */
	const copilotIsolationArgs = async (keep: readonly string[]): Promise<string[]> => {
		const home = process.env.XDG_CONFIG_HOME ?? homedir();
		const config = await readFile(join(home, ".copilot", "mcp-config.json"), "utf8").catch(
			() => "",
		);
		return copilotIsolation(await clis.copilot.help(), copilotConfigServers(config), keep);
	};
	const copilotUsesMcp = async (): Promise<boolean> => {
		const choice = ctx.store.settings.copilotTools;
		if (choice === "block") return false;
		if (choice === "mcp") return true;
		await locate("copilot");
		const launch = clis.copilot.launch;
		return launch !== null && !noMcp.has(launch.path) && copilotTakesMcp(await clis.copilot.help());
	};

	ipcMain.handle(CHANNEL.assistantApprove, (_event, id: unknown, answer: unknown) => {
		if (typeof id === "string") gate.answer(id, parseApprovalAnswer(answer));
	});
	ipcMain.handle(CHANNEL.assistantToolResult, (_event, id: unknown, answer: unknown) => {
		if (typeof id === "string") rendererCalls.answer(id, answer);
	});
	ipcMain.handle(CHANNEL.assistantForgetPermissions, () => gate.forgetSession());
	ipcMain.handle(CHANNEL.environmentSecrets, async (_event, environment: unknown) => ({
		names: typeof environment === "string" ? await ctx.secrets.names(environment) : [],
		encrypted: ctx.secrets.encrypted,
	}));
	ipcMain.handle(
		CHANNEL.environmentSetSecret,
		async (_event, environment: unknown, name: unknown, value: unknown) => {
			if (typeof environment !== "string" || !isVariableName(name))
				throw new Error("Invalid secret");
			if (value !== null && typeof value !== "string") throw new Error("Invalid secret");
			await ctx.secrets.set(environment, name, value === null ? null : value.slice(0, 20_000));
		},
	);
	ipcMain.handle(CHANNEL.environmentForget, async (_event, environment: unknown) => {
		if (typeof environment === "string") await ctx.secrets.forget(environment);
	});

	// Where a proposed change's file is, so the window can open it and review the change there.
	ipcMain.handle(CHANNEL.assistantEditPath, (_event, id: unknown) =>
		typeof id === "string" ? (proposals.get(id)?.absolute ?? null) : null,
	);

	ipcMain.handle(CHANNEL.assistantApplyEdit, async (_event, id: unknown) => {
		const kept = typeof id === "string" ? proposals.get(id) : undefined;
		if (kept === undefined) throw new Error(ctx.strings().assistantEditGone);
		await applyEdit(kept);
		proposals.delete(kept.id);
		// A new file is in the next search's list at once.
		indexes.forget(kept.absolute);
	});

	const status = async (refresh = false): Promise<AssistantStatus> => {
		const t = ctx.strings();
		const { provider, connection, key } = await ctx.assistant.active();
		const program = programOf(provider);
		if (program !== null) {
			await locate(program, refresh);
			const found = clis[program].status();
			if (!found.found) {
				return {
					provider,
					model: connection.model,
					ready: false,
					label: t.assistantNotFound,
					detail: "",
					missing: "cli",
					offered: clis[program].offered(),
				};
			}
			const label =
				connection.model === "" ? found.version : `${found.version} · ${connection.model}`;
			return {
				provider,
				model: connection.model,
				ready: true,
				label,
				detail: found.path,
				missing: null,
			};
		}
		const info = PROVIDER_INFO[provider];
		const ready =
			connection.baseUrl !== "" && connection.model !== "" && (!info.needsKey || key !== null);
		return {
			provider,
			model: connection.model,
			ready,
			label: ready ? `${providerLabel(t, provider)} · ${connection.model}` : t.assistantNotSetUp,
			detail: connection.baseUrl,
			missing: ready ? null : "setup",
		};
	};

	ipcMain.handle(CHANNEL.assistantStatus, (_event, refresh: unknown) => status(refresh === true));

	ipcMain.handle(CHANNEL.assistantConfig, () => ctx.assistant.config());

	ipcMain.handle(CHANNEL.assistantConfigure, async (_event, raw: unknown) => {
		const update = record(raw);
		if (!isProvider(update.provider)) throw new Error("Unknown service");
		const provider = update.provider;
		const info = PROVIDER_INFO[provider];
		const model = typeof update.model === "string" ? update.model.trim().slice(0, 200) : "";
		const baseUrl =
			isCli(info) || typeof update.baseUrl !== "string" || update.baseUrl.trim() === ""
				? info.baseUrl
				: checkBaseUrl(update.baseUrl);
		const key =
			update.key === null ? null : typeof update.key === "string" ? update.key.trim() : undefined;
		await ctx.assistant.update(provider, { baseUrl, model }, key);
		return status(isCli(info));
	});

	ipcMain.handle(CHANNEL.assistantSetModel, async (_event, model: unknown) => {
		if (typeof model !== "string") throw new Error("Invalid model");
		await ctx.assistant.setModel(model.trim().slice(0, 200));
		return status();
	});

	ipcMain.handle(CHANNEL.assistantToolCatalog, () =>
		allTools().map((tool) => ({
			name: tool.definition.name,
			risk: tool.risk,
			group: groupOfTool(tool.definition.name),
			...(tool.extension === undefined ? {} : { groupName: tool.extension.name }),
			// Its first sentence says what it does, without the extension's name before it.
			description:
				tool.definition.description.replace(/^\[[^\]]*\]\s*/, "").split(/(?<=\.)\s/)[0] ?? "",
		})),
	);

	ipcMain.handle(CHANNEL.assistantModels, async (_event, raw: unknown): Promise<ModelOption[]> => {
		const request = record(raw);
		if (!isProvider(request.provider)) return [];
		const provider = request.provider;
		const program = programOf(provider);
		const quick = request.quick === true;
		if (program === "claude") {
			await locate(program);
			// The models the account may use, as Claude Code itself says.
			const launch = clis[program].launch;
			const account = launch === null || quick ? null : await cliCatalog.claude(launch);
			if (account !== null && account.models.length > 0) return [...account.models];
			// An older Claude Code says none: its aliases, named by what each answered with last;
			// Anthropic's list when a key for it is kept; and what its help names.
			const anthropicKey = await ctx.assistant.key("anthropic").catch(() => null);
			const anthropic =
				anthropicKey === null
					? []
					: await listModels(
							PROVIDER_INFO.anthropic,
							{ baseUrl: PROVIDER_INFO.anthropic.baseUrl, model: "" },
							anthropicKey,
						)
							.then((ids) => ids.map((id) => ({ id, label: claudeModelName(id) })))
							.catch(() => []);
			return claudeModelOptions(
				SUGGESTED_MODELS[provider] ?? [],
				await catalog.learned(),
				anthropic,
				modelsFromHelp(await clis[program].help()),
			);
		}
		if (program === "copilot") {
			await locate(program);
			// The account's models, as the CLI itself says; else as VS Code lists them.
			const launch = clis[program].launch;
			const own = launch === null || quick ? [] : await cliCatalog.copilot(launch);
			return copilotModelOptions(
				modelsFromHelp(await clis[program].help()),
				own.length > 0 ? own : await catalog.copilotModels(),
			);
		}
		const info = PROVIDER_INFO[provider];
		// Without an address, the one the user set for the service.
		const baseUrl = checkBaseUrl(
			typeof request.baseUrl === "string" && request.baseUrl.trim() !== ""
				? request.baseUrl
				: (await ctx.assistant.config()).connections[provider].baseUrl || info.baseUrl,
		);
		const key =
			typeof request.key === "string" && request.key.trim() !== ""
				? request.key.trim()
				: await ctx.assistant.key(provider);
		const ids = await listModels(info, { baseUrl, model: "" }, key);
		// Anthropic's ids are named as people say them; the others' ids are their names.
		return ids.map((id) => ({
			id,
			label: info.protocol === "anthropic" ? `${claudeModelName(id)} (${id})` : id,
		}));
	});

	ipcMain.handle(
		CHANNEL.assistantUsage,
		async (_event, raw: unknown): Promise<ServiceUsage | null> => {
			const request = record(raw);
			if (!isProvider(request.provider)) return null;
			const provider = request.provider;
			const fresh = request.fresh === true;
			const program = programOf(provider);
			if (program === "claude") {
				await locate(program);
				const launch = clis[program].launch;
				return launch === null ? null : cliCatalog.claudeUsage(launch, fresh);
			}
			if (program === "copilot") {
				await locate(program);
				const launch = clis[program].launch;
				const own =
					launch === null ? null : await cliCatalog.copilotUsage(launch, fresh).catch(() => null);
				return own ?? catalog.copilotUsage();
			}
			if (provider === "openrouter") {
				const key =
					typeof request.key === "string" && request.key.trim() !== ""
						? request.key.trim()
						: await ctx.assistant.key(provider);
				if (key === null) return null;
				const answer = await accountFetch("https://openrouter.ai/api/v1/key", {
					headers: { authorization: `Bearer ${key}` },
				});
				if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
				return openRouterUsageOf(await answer.json());
			}
			return null;
		},
	);

	/** Uses the program at a path the user gave (a file, or a folder it is in); says so when it is not one. */
	const usePath = async (win: AppWindow, program: CliProgram, path: string): Promise<void> => {
		const t = ctx.strings();
		await locate(program);
		if (isAbsolute(path) && (await clis[program].check(path))) {
			ctx.store.updateSettings(pathSetting(program, clis[program].launch?.path ?? path));
			return;
		}
		await dialog.showMessageBox(win.window, {
			type: "warning",
			message: program === "claude" ? t.claudeLocateFailed : t.copilotLocateFailed,
			detail: path,
		});
	};

	ipcMain.handle(CHANNEL.assistantLocate, async (event) => {
		const win = ctx.senderOf(event);
		const t = ctx.strings();
		const program = programOf((await ctx.assistant.active()).provider);
		if (program === null) return status();
		const result = await dialog.showOpenDialog(win.window, {
			title: program === "claude" ? t.claudeLocateTitle : t.copilotLocateTitle,
			properties: ["openFile", "dontAddToRecent"],
			...(process.platform === "win32"
				? { filters: [{ name: program, extensions: ["exe", "cmd"] }] }
				: {}),
		});
		const path = result.filePaths[0];
		if (!result.canceled && path !== undefined) await usePath(win, program, path);
		return status();
	});

	// A path typed or pasted: the file dialog cannot reach a drive that a company's policy hides.
	ipcMain.handle(CHANNEL.assistantUsePath, async (event, raw: unknown) => {
		const win = ctx.senderOf(event);
		const t = ctx.strings();
		const program = programOf((await ctx.assistant.active()).provider);
		const path =
			typeof raw === "string"
				? raw
						.trim()
						.replace(/^"(.*)"$/, "$1")
						.slice(0, 4096)
				: "";
		if (program === null || path === "") return status();
		// The path came from the page, not from a dialog of the system's: the user says it is theirs.
		const answer = await dialog.showMessageBox(win.window, {
			type: "question",
			message: program === "claude" ? t.claudeUseAsk : t.copilotUseAsk,
			detail: path,
			buttons: [t.assistantUse, t.cancel],
			defaultId: 0,
			cancelId: 1,
		});
		if (answer.response === 0) await usePath(win, program, path);
		return status();
	});

	// Goes through this computer's folders; what it finds is offered, and started when the user picks it.
	ipcMain.handle(CHANNEL.assistantSearch, async () => {
		const program = programOf((await ctx.assistant.active()).provider);
		if (program === null) return status();
		const search = clis[program].search();
		locating.set(program, search);
		await search;
		return status();
	});

	ipcMain.handle(CHANNEL.assistantUseFound, async (event, path: unknown) => {
		const win = ctx.senderOf(event);
		const t = ctx.strings();
		const program = programOf((await ctx.assistant.active()).provider);
		if (program === null || typeof path !== "string") return status();
		await locate(program);
		// Only a file the search itself offered: the page cannot name another.
		if (!(await clis[program].use(path))) {
			await dialog.showMessageBox(win.window, {
				type: "warning",
				message: program === "claude" ? t.claudeLocateFailed : t.copilotLocateFailed,
				detail: path,
			});
		}
		return status();
	});

	ipcMain.handle(CHANNEL.assistantSearchReport, async () => {
		const program = programOf((await ctx.assistant.active()).provider);
		if (program === null) return "";
		await locate(program);
		return `Kalem ${app.getVersion()}\n${clis[program].report()}`;
	});

	ipcMain.handle(CHANNEL.assistantPickSources, async (event, kind: unknown) => {
		const win = ctx.senderOf(event);
		const t = ctx.strings();
		const folder = kind === "folder";
		const result = await dialog.showOpenDialog(win.window, {
			title: folder ? t.assistantAddFolderTitle : t.assistantAddFilesTitle,
			properties: [folder ? "openDirectory" : "openFile", "multiSelections", "dontAddToRecent"],
		});
		return result.canceled ? [] : result.filePaths;
	});

	ipcMain.handle(CHANNEL.assistantChats, () => ctx.chats.list());
	ipcMain.handle(CHANNEL.assistantChat, (_event, id: unknown) =>
		typeof id === "string" ? ctx.chats.get(id) : null,
	);
	ipcMain.handle(CHANNEL.assistantSaveChat, async (_event, raw: unknown) => {
		const chat = parseChat(raw);
		if (chat === null) throw new Error("Invalid chat");
		await ctx.chats.put(chat);
	});
	ipcMain.handle(CHANNEL.assistantDeleteChat, async (_event, id: unknown) => {
		if (typeof id === "string") await ctx.chats.delete(id);
	});

	/** One question, answered to its end; what the user adds while it runs comes through `steering`. */
	const answer = async (
		event: IpcMainInvokeEvent,
		raw: unknown,
		steering: Steering,
	): Promise<void> => {
		const win = ctx.senderOf(event);
		const request = record(raw);
		const { chatId, prompt } = request;
		if (typeof chatId !== "string" || typeof prompt !== "string" || prompt.trim() === "") {
			throw new Error("Invalid question");
		}
		// With the whole document in it, for a model that cannot read it with the tools.
		const fullPrompt =
			typeof request.fullPrompt === "string" && request.fullPrompt.trim() !== ""
				? request.fullPrompt
				: prompt;
		const sessionId =
			typeof request.sessionId === "string" && /^[\w-]{1,100}$/.test(request.sessionId)
				? request.sessionId
				: null;
		// A review, or a mode's steps, a CLI may run by workers: the question as each worker is asked it.
		const reviewPrompt =
			typeof request.reviewPrompt === "string" && request.reviewPrompt.trim() !== ""
				? request.reviewPrompt
				: null;
		const images = sentImages(request.images);
		const sources = sentSources(request.sources);
		const sender = event.sender;
		const runKey = `${sender.id}:${chatId}`;
		running.get(runKey)?.();
		const t = ctx.strings();
		const { provider, connection, key } = await ctx.assistant.active();
		const forward = (assistantEvent: ClaudeEvent): void => {
			if (!sender.isDestroyed()) sender.send(CHANNEL.assistantEvent, chatId, assistantEvent);
		};
		/** What the user added that the answer takes in now; the window is told it was. */
		const takeSteering = (): string[] => {
			const taken = steering.take();
			if (taken.length > 0) forward({ kind: "steered", messages: taken });
			return taken.map((message) => message.text);
		};

		const program = programOf(provider);
		// The connected Confluence site and Jira: the model searches and reads them on its own.
		const [confluenceClient, jiraClient] = await Promise.all([
			ctx.confluence().catch(() => null),
			ctx.jira().catch(() => null),
		]);
		const lookups = confluenceClient === null ? null : new ConfluenceLookups(confluenceClient);
		const jiraLookups = jiraClient === null ? null : new JiraLookups(jiraClient);
		const step = (done: ToolStep): void => forward({ kind: "step", ...done });
		// Folders are a workspace: the question says what they hold, and the model reads what it needs.
		const collected = await collectSources(sources, {
			budget: program === null ? SOURCE_BUDGET.api : SOURCE_BUDGET.cli,
			listOnly: program !== null,
			workspace: true,
		});
		/** The changes proposed in this answer, as they stand: a team's later roles are shown them. */
		const proposedEdits: ProposedEdit[] = [];
		const noteEdit = (edit: ProposedEdit): void => {
			const at = proposedEdits.findIndex((each) => each.id === edit.id);
			teamAgent.getStore()?.edited(edit);
			if (at === -1) proposedEdits.push(edit);
			else proposedEdits[at] = edit;
		};
		const workspace =
			collected.roots.length === 0
				? null
				: new Workspace(collected.roots, indexes, async (proposed): Promise<EditOutcome> => {
						const { absolute: _absolute, ...shown } = proposed;
						// The user lets code changes be written unasked: written now, the card says so.
						// A tool the user set to be asked about is still left for them to apply.
						const policy = ctx.store.settings.assistantToolPolicies.propose_edit;
						if (ctx.store.settings.assistantApprovals !== "ask" && policy !== "ask") {
							try {
								await applyEdit(proposed);
								indexes.forget(proposed.absolute);
								noteEdit({ ...shown, applied: true });
								forward({ kind: "edit", edit: { ...shown, applied: true } });
								return { kind: "applied" };
							} catch (error) {
								const text = errorMessage(error);
								// Left for the user, with what went wrong.
								proposals.set(proposed.id, proposed);
								noteEdit({ ...shown, failed: text });
								forward({ kind: "edit", edit: { ...shown, failed: text } });
								return { kind: "failed", text };
							}
						}
						proposals.set(proposed.id, proposed);
						noteEdit(shown);
						forward({ kind: "edit", edit: shown });
						return { kind: "proposed" };
					});
		// The mode: one of Kalem's, as the user shaped it, or one the user made (its tools and MCP servers).
		const modeSettings = ctx.store.settings.assistantModes;
		const customModes = ctx.store.settings.assistantCustomModes;
		// One mode, or the several the automatic choice found the question asks for.
		const askedModes = requestedModes(request);
		// On automatic the model may change modes itself: what every mode that is on
		// can reach (tools, MCP servers) goes with the question, whichever was chosen.
		const choices = request.auto === true ? autoModes(modeSettings, customModes) : [];
		const reach =
			choices.length === 0
				? askedModes
				: [...modeList(askedModes), ...choices.map((choice) => choice.id)];
		// The user's code folder for `${project}` (Serena's): a folder added to the question,
		// else one open in the Files pane, else the active document's.
		const activeTab = typeof request.tabId === "string" ? win.tabs.get(request.tabId) : undefined;
		// Those kept running are started once, and the CLI is given a stand-in that reaches them.
		ctx.kept.retain(ctx.store.settings.assistantMcpServers);
		const offHere = new Set(ctx.store.settings.assistantMcpOff);
		// The environment in force: its variables and secrets' names go to the model, the values to servers.
		const environment = await environmentNow(ctx.store.settings, ctx.secrets);
		const baseContext = [
			workContextPrompt(ctx.store.activeProfile?.name ?? null, ctx.store.settings),
			environmentPrompt(environment.environment),
		]
			.filter((part) => part !== "")
			.join("\n\n");
		const servers = await ctx.kept.bridge(
			withEnvironment(
				withProject(
					modeServers(
						reach,
						modeSettings,
						customModes,
						ctx.store.settings.assistantMcpServers.filter((server) => !offHere.has(server.name)),
					),
					projectFolder(
						// The Files pane's folders go with every question: one added besides them was picked for it.
						collected.roots.find(
							(root) =>
								!ctx.store.state.workspaces.some(
									(open) =>
										sameKey(resolve(open), process.platform) ===
										sameKey(resolve(root), process.platform),
								),
						),
						ctx.store.state.workspaces[0],
						activeTab !== undefined && activeTab.path !== null && activeTab.remote === null
							? dirname(activeTab.path)
							: null,
					),
				),
				environment.environment,
				environment.values,
			),
		); // The user's memory cards for this question: by its modes and the servers it uses.
		const serversInUse = servers.filter((server) => server.enabled).map((server) => server.name);
		const contextWith = (memory: string): string =>
			[baseContext, memory, MEMORY_GUIDE].filter((part) => part !== "").join("\n\n");
		const workContext = contextWith(
			memoryPrompt(ctx.store.settings.assistantMemory, {
				modes: modeList(askedModes).filter((each): each is string => typeof each === "string"),
				servers: serversInUse,
			}),
		);

		// The document template picked for this question, whatever the mode: the model works by it.
		const pickedTemplate =
			typeof request.template === "string" && request.template !== ""
				? await ctx.templates
						.find(request.template)
						.then((info) => (info === null ? null : ctx.templates.read(info.id)))
						.catch(() => null)
				: null;
		const templateGiven =
			pickedTemplate === null
				? null
				: { name: pickedTemplate.info.name, text: pickedTemplate.text };
		const modeExcluded = modeToolsExcluded(
			reach,
			modeSettings,
			customModes,
			allTools().map((tool) => tool.definition.name),
		);
		// What a tool sends the chat; after a review run side by side, findings join its one list.
		let emit = forward;
		const tools: ToolContext = {
			chatId,
			sender,
			t,
			excluded:
				program === null
					? modeExcluded
					: new Set([...modeExcluded, "list_files", "search", "read_file"]),
			auto: choices.length > 0,
			settings: () => ctx.store.settings,
			changeSettings: ctx.changeSettings,
			changeLanguage: ctx.changeLanguage,
			confluence: lookups,
			jira: jiraLookups,
			confluenceClient,
			jiraClient,
			connections: ctx.connections,
			extensions: ctx.extensions ?? null,
			workspace,
			templates: ctx.templates,
			template: pickedTemplate?.info.id ?? null,
			document: sentDocument(request.document),
			// Claude Code's own stream says which tools it called: the steps are not said twice.
			step: program === "claude" ? () => {} : step,
			emit: (emitted) => emit(emitted),
			approve: (asked) => approve(asked),
			renderer: (name, input) => rendererCalls.call(sender, chatId, name, input),
			readExternal: false,
			findings: [],
			keepSecret: async (name, value, server) => {
				const settings = ctx.store.settings;
				const now =
					settings.assistantEnvironments.find(
						(each) => each.id === settings.assistantEnvironment,
					) ?? null;
				const target = now ?? {
					id: `env-${randomUUID().slice(0, 8)}`,
					name: t.envDefaultName,
					variables: {},
					secrets: [],
				};
				const kept = target.secrets.find((each) => each.name === name);
				const secrets = [
					...target.secrets.filter((each) => each.name !== name),
					{
						name,
						allowedFor: [
							...new Set([...(kept?.allowedFor ?? []), ...(server === null ? [] : [server])]),
						],
					},
				];
				const changed = { ...target, secrets };
				await ctx.secrets.set(target.id, name, value);
				ctx.changeSettings({
					assistantEnvironments:
						now === null
							? [...settings.assistantEnvironments, changed]
							: settings.assistantEnvironments.map((each) =>
									each.id === target.id ? changed : each,
								),
					assistantEnvironment: target.id,
				});
				return target.name;
			},
		};
		const askUser = approver(gate, sender, chatId, () => tools.readExternal);
		const approve: typeof askUser = (asked) => {
			const agent = teamAgent.getStore();
			return askUser(
				agent === undefined ? asked : { ...asked, asker: { role: agent.role, node: agent.node } },
			);
		};
		const offered = toolsFor(tools);
		const definitions = offered.map((tool) => tool.definition);
		const call = (name: string, input: unknown): Promise<ToolResult> => runTool(name, input, tools);

		// Agents of a team or of a step with a model of its own: any service, in one process each.
		const agentFolder =
			activeTab !== undefined && activeTab.path !== null && activeTab.remote === null
				? dirname(activeTab.path)
				: homedir();
		const agentChildren = new Set<ChildProcess>();
		const agentDeps = (stoppedNow: () => boolean): RunnerDeps => ({
			launch: async (cliProgram) => {
				await locate(cliProgram);
				return clis[cliProgram].launch;
			},
			copilotUsesMcp,
			noMcp: (path) => noMcp.add(path),
			copilotIsolation: (keep) => copilotIsolationArgs([MCP_SERVER, ...keep]),
			openTools: (agentTools, run, extra) => ctx.tools.open(() => agentTools, run, extra),
			sender,
			folder: agentFolder,
			folders: collected.folders,
			denied: [],
			env: { MCP_TOOL_TIMEOUT: String(APPROVAL_WAIT) },
			noPersistence: async () => (await clis.claude.help()).includes("--no-session-persistence"),
			started: (child) => {
				agentChildren.add(child);
				child.once("close", () => agentChildren.delete(child));
				if (stoppedNow()) child.kill();
			},
		});
		const orchestration = ctx.store.settings.assistantOrchestration;
		const conversationModel: AgentModel = { provider, connection, key };
		const modelFor = async (binding: string): Promise<AgentModel> => {
			const target = resolveBinding(parseBinding(binding), orchestration.classes);
			return target === null
				? conversationModel
				: ctx.assistant.connectionOf(target.provider, target.model);
		};
		const labelOf = (model: AgentModel): string => modelLabel(model, (id) => providerLabel(t, id));
		/** Runs a step with a model of its own; what it does goes to `sendTo`, as a worker's. */
		const runBound = async (
			stepRun: { readonly model: string; readonly id: string },
			stepSystem: (api: boolean) => string,
			question: string,
			stepTools: readonly ToolDefinition[],
			run: (name: string, input: unknown) => Promise<ToolResult>,
			sendTo: (event: ClaudeEvent) => void,
			stoppedNow: () => boolean,
		): Promise<void> => {
			const model = await modelFor(stepRun.model);
			sendTo({ kind: "model", model: labelOf(model) });
			const outcome = await runAgent(
				{
					model,
					system: stepSystem(programOf(model.provider) === null),
					question,
					tools: stepTools,
					run,
					wantsResult: false,
					stopped: stoppedNow,
					onEvent: (event) => {
						if (event.kind !== "model") sendTo(event);
					},
				},
				agentDeps(stoppedNow),
			);
			if (outcome.error !== null && outcome.text === "")
				sendTo({ kind: "error", message: outcome.error });
		};

		/** What a step's worker is told: the mode cut down to its step. */
		const boundInstructions = (
			step: { readonly id: string },
			parallel: boolean,
			stepTools: readonly ToolDefinition[],
			api: boolean,
		): string => {
			const cut = withOnlySteps(
				askedModes,
				new Set([step.id]),
				workerNote(parallel),
				modeSettings,
				customModes,
			);
			return assistantInstructions(t, {
				way: api ? "tools" : "mcp",
				confluence: lookups?.site ?? null,
				jira: jiraLookups?.site ?? null,
				tools: stepTools,
				mode: askedModes,
				modes: cut.modes,
				custom: cut.custom,
				workContext,
				document: tools.document,
				template: templateGiven,
			});
		};

		// A team's task: the playbook's roles, each by its own model, instead of one answer.
		if (isTeamChoice(request.mode)) {
			let teamStopped = false;
			const stopTeam = (): void => {
				teamStopped = true;
				gate.cancel(sender, chatId);
				for (const child of agentChildren) child.kill();
			};
			running.set(runKey, stopTeam);
			const isTeamStopped = (): boolean => teamStopped || sender.isDestroyed();
			const names = sampleNamesOf(t);
			const roles = resolveRoles(orchestration, names);
			const allNames = allTools().map((tool) => tool.definition.name);
			const overviewText = await workspaceBlock(workspace, false);
			const goal =
				typeof request.goal === "string" && request.goal.trim() !== "" ? request.goal : prompt;
			const context = [overviewText, collected.text, goal === prompt ? "" : prompt]
				.filter((part) => part !== "")
				.join("\n\n");
			try {
				await new TaskRun({
					goal,
					context,
					playbookId: teamOf(request.mode),
					playbooks: resolvePlaybooks(orchestration, names),
					roles,
					lead: leadOf(orchestration, null, names),
					classes: orchestration.classes,
					conversation: conversationModel,
					connect: (agentProvider, model) => ctx.assistant.connectionOf(agentProvider, model),
					label: labelOf,
					t,
					lang: ctx.language(),
					roleTools: (role) =>
						toolsFor({
							...tools,
							excluded: new Set([
								...modeToolsExcluded(role.mode, modeSettings, customModes, allNames),
								"plan_update",
								"use_mode",
							]),
							auto: false,
						}).map((tool) => tool.definition),
					roleServers: async (role) =>
						ctx.kept.bridge(
							withEnvironment(
								withProject(
									modeServers(
										role.mode,
										modeSettings,
										customModes,
										ctx.store.settings.assistantMcpServers.filter(
											(server) => !offHere.has(server.name),
										),
									),
									projectFolder(
										collected.roots[0],
										ctx.store.state.workspaces[0],
										activeTab !== undefined && activeTab.path !== null && activeTab.remote === null
											? dirname(activeTab.path)
											: null,
									),
								),
								environment.environment,
								environment.values,
							),
						),
					edits: () => proposedEdits,
					warnings: [...(workspace === null ? [t.teamNoCodeFolder] : [])],
					roleSystem: (role, roleTools, way) =>
						assistantInstructions(t, {
							way: way === "none" ? "mcp" : way,
							confluence: lookups?.site ?? null,
							jira: jiraLookups?.site ?? null,
							tools: roleTools,
							mode: role.mode,
							modes: modeSettings,
							custom: customModes,
							workContext: contextWith(
								memoryPrompt(ctx.store.settings.assistantMemory, {
									modes: [role.mode],
									servers: serversInUse,
									role: role.name,
								}),
							),
							document: tools.document,
							template: templateGiven,
						}),
					run: call,
					approve: (asked) => approve(asked),
					deps: agentDeps(isTeamStopped),
					forward,
					stopped: isTeamStopped,
				}).run();
				forward({ kind: "done" });
			} catch (error) {
				forward({ kind: "error", message: errorMessage(error) });
			} finally {
				running.delete(runKey);
			}
			return;
		}

		// Claude Code gets the tools from Kalem's MCP server; Copilot too when it takes one,
		// else it writes them in blocks; an API calls them as its own tools.
		// The mode may use MCP servers of the user's, even with none of Kalem's tools.
		const ownServers = servers.some((server) => server.enabled);
		const needsMcp = definitions.length > 0 || ownServers;
		const copilotMcp = program === "copilot" && needsMcp && (await copilotUsesMcp());
		const mcpRun =
			(program === "claude" || copilotMcp) && needsMcp
				? await ctx.tools
						.open(
							() => definitions,
							call,
							ownServers
								? { claude: claudeServers(servers), copilot: copilotServers(servers) }
								: undefined,
						)
						.catch(() => null)
				: null;
		let way: LookupWay = program === null ? "tools" : mcpRun === null ? "block" : "mcp";
		// The modes the answer is given in: a review run by reviewers leaves it only the summary,
		// a mode's steps run by workers only what they left.
		let answerModes = modeSettings;
		let answerCustom = customModes;
		const instructionsFor = (lookupWay: LookupWay): string =>
			assistantInstructions(t, {
				way: lookupWay,
				confluence: lookups?.site ?? null,
				jira: jiraLookups?.site ?? null,
				tools: definitions,
				mode: askedModes,
				modes: answerModes,
				custom: answerCustom,
				autoModes: choices,
				document: tools.document,
				workContext,
				template: templateGiven,
				// The servers are told of only when the CLI is connected to them.
				servers: mcpRun === null ? [] : servers,
			});
		let system = instructionsFor(way);
		// The sites cannot be fetched without the user's sign-in: Kalem's tools reach them, WebFetch does not.
		const denied =
			mcpRun === null
				? []
				: [
						...new Set(
							[lookups?.site, jiraLookups?.site]
								.filter((site): site is string => site !== undefined)
								.map((site) => new URL(site).hostname),
						),
					].map((host) => `WebFetch(domain:${host})`);
		const overview = await workspaceBlock(workspace, program !== null);
		const files = {
			...collected,
			text: [overview, collected.text].filter((part) => part !== "").join("\n\n"),
		};
		if (program !== null) {
			const sent = sessionId === null ? undefined : sentFiles.get(sessionId);
			let asked = withSources(files.text, sent, prompt);
			const tab = typeof request.tabId === "string" ? win.tabs.get(request.tabId) : undefined;
			// A CLI keeps a conversation with the folder it ran in, and resumes it
			// only from there; a new one runs next to the active document.
			const remembered =
				sessionId === null
					? undefined
					: (folders.get(sessionId) ??
						((await isFolder(request.folder)) ? (request.folder as string) : undefined));
			const folder =
				remembered ??
				(tab !== undefined && tab.path !== null && tab.remote === null
					? dirname(tab.path)
					: homedir());
			const send = (cliEvent: ClaudeEvent): void => {
				// The model an alias answered with names it in the model picker from now on.
				if (cliEvent.kind === "model")
					void catalog.learn(connection.model, cliEvent.model).catch(() => {});
				if (cliEvent.kind === "session") {
					folders.set(cliEvent.id, folder);
					sentFiles.set(cliEvent.id, files.text);
					forward({ ...cliEvent, folder });
				} else forward(cliEvent);
			};
			await locate(program);
			const launch = clis[program].launch;
			if (launch === null) {
				await mcpRun?.close();
				send({
					kind: "error",
					message: program === "claude" ? t.claudeNotFound : t.copilotNotFound,
				});
				return;
			}
			// Kalem's tools, and the servers of the user's mode, are called without asking.
			const mcpTools = [
				...definitions.map((tool) => mcpToolName(tool.name)),
				...claudeAllowed(servers),
			];
			// An answer may wait for the user to allow a change: Claude Code waits for the tool as long.
			const env = program === "claude" ? { MCP_TOOL_TIMEOUT: String(APPROVAL_WAIT) } : {};
			let copilotSession = sessionId ?? randomUUID();
			const isolation =
				program === "copilot"
					? await copilotIsolationArgs([
							MCP_SERVER,
							...(ownServers ? Object.keys(copilotServers(servers)) : []),
						])
					: [];
			const argsFor = (conversation: string | null, jsonInput = false): string[] =>
				program === "claude"
					? claudeArgs({
							sessionId: conversation,
							systemPrompt: system,
							model: connection.model,
							jsonInput,
							folders: files.folders,
							...(mcpRun === null
								? {}
								: { mcp: { config: mcpRun.claude, tools: mcpTools }, denied }),
						})
					: copilotArgs({
							sessionId: conversation ?? copilotSession,
							model: connection.model,
							folders: files.folders,
							isolation,
							...(way === "mcp" && mcpRun !== null ? { mcpConfig: mcpRun.copilot } : {}),
						});
			let stopped = false;
			const children = new Set<ChildProcess>();
			const stopAll = (): void => {
				stopped = true;
				gate.cancel(sender, chatId);
				for (const child of children) child.kill();
			};
			const isStopped = (): boolean => stopped || sender.isDestroyed();
			/** Runs a worker (a reviewer, or a step's) to its end: a CLI of its own, kept nowhere. */
			const askWorker = async (
				workerSystem: string,
				workerQuestion: string,
				run: McpRun | null,
				workerTools: readonly string[],
				sendTo: (event: ClaudeEvent) => void,
				workerStopped: () => boolean,
				withServers = false,
			): Promise<void> => {
				const persist =
					program === "claude" && (await clis.claude.help()).includes("--no-session-persistence")
						? ["--no-session-persistence"]
						: [];
				const jsonInput = program === "claude" && images.length > 0;
				await runCli(
					launch,
					folder,
					program === "claude"
						? [
								...claudeArgs({
									sessionId: null,
									systemPrompt: workerSystem,
									model: connection.model,
									jsonInput,
									folders: files.folders,
									...(run === null
										? {}
										: {
												mcp: {
													config: run.claude,
													tools: [
														...workerTools.map(mcpToolName),
														...(withServers ? claudeAllowed(servers) : []),
													],
												},
												denied,
											}),
								}),
								...persist,
							]
						: copilotArgs({
								sessionId: randomUUID(),
								model: connection.model,
								folders: files.folders,
								...(run === null ? {} : { mcpConfig: run.copilot }),
							}),
					program === "claude"
						? jsonInput
							? claudeInputLine(workerQuestion, images)
							: workerQuestion
						: withInstructions(workerSystem, workerQuestion),
					program === "claude" ? claudeOutput() : textOutput(),
					(cliEvent) => {
						if (cliEvent.kind === "model")
							void catalog.learn(connection.model, cliEvent.model).catch(() => {});
						sendTo(cliEvent);
					},
					sender,
					(child) => {
						children.add(child);
						child.once("close", () => children.delete(child));
						if (workerStopped()) child.kill();
					},
					env,
				);
			};
			// A review's checks, each by a reviewer of its own, stage by stage; the answer then sums up.
			const plan =
				askedModes === "review" &&
				reviewPrompt !== null &&
				tools.document !== null &&
				mcpRun !== null &&
				way === "mcp"
					? reviewPlan(modeSettings, { hasWorkspace: workspace !== null })
					: null;
			if (plan !== null) {
				running.set(runKey, stopAll);
				const review = new ReviewRun({
					plan,
					t,
					tools,
					sender,
					open: (definitions, run) => ctx.tools.open(() => definitions, run),
					forward,
					instructions: (modes, reviewerTools) =>
						assistantInstructions(t, {
							way: "mcp",
							confluence: lookups?.site ?? null,
							jira: jiraLookups?.site ?? null,
							tools: reviewerTools,
							mode: "review",
							modes,
							workContext,
							custom: customModes,
							document: tools.document,
							template: templateGiven,
						}),
					question: withSources(files.text, undefined, reviewPrompt ?? asked),
					ask: (system, question, run, reviewerTools, send, workerStopped) =>
						askWorker(system, question, run, reviewerTools, send, workerStopped),
				});
				reviews.add(review);
				const reviewed = await review.run(isStopped);
				if (stopped) {
					await mcpRun?.close();
					running.delete(runKey);
					send({ kind: "done" });
					return;
				}
				// Reviewers that could not run (an older CLI, say) leave the review to the answer, as before.
				if (reviewed !== null) {
					asked = summaryQuestion(asked, {
						findings: review.merger.all,
						checks: reviewed.checks,
						failed: reviewed.failed,
						hasSummary: plan.hasSummary,
					});
					// A finding the answer reports all the same is not listed twice.
					emit = (emitted) => {
						if (emitted.kind !== "findings") return forward(emitted);
						// The rules ran already: what they found is in the list.
						const added = review.merger.add(
							emitted.findings.filter((finding) => finding.rule !== true),
						);
						if (added.length > 0) forward({ kind: "findings", findings: added, review: review.id });
					};
					answerModes = plan.summary;
					system = instructionsFor(way);
				}
			}
			// A mode's steps by workers: one by one, the parallel ones at once; the answer does the rest.
			const steps =
				plan === null &&
				typeof askedModes === "string" &&
				reviewPrompt !== null &&
				(way === "mcp" || !needsMcp)
					? stepPlan(askedModes, modeSettings, customModes)
					: null;
			if (steps !== null) {
				running.set(runKey, stopAll);
				const workerServers = ownServers
					? { claude: claudeServers(servers), copilot: copilotServers(servers) }
					: undefined;
				const stepRun = new StepRun({
					plan: steps,
					t,
					tools,
					forward,
					open: (workerTools, run) =>
						workerTools.length === 0 && !ownServers
							? Promise.resolve(null)
							: ctx.tools.open(() => workerTools, run, workerServers),
					instructions: (step, parallel, workerTools) => {
						const cut = withOnlySteps(
							askedModes,
							new Set([step.id]),
							workerNote(parallel),
							modeSettings,
							customModes,
						);
						return assistantInstructions(t, {
							way: "mcp",
							confluence: lookups?.site ?? null,
							jira: jiraLookups?.site ?? null,
							tools: workerTools,
							mode: askedModes,
							modes: cut.modes,
							custom: cut.custom,
							workContext,
							document: tools.document,
							template: templateGiven,
							servers: ownServers ? servers : [],
						});
					},
					question: withSources(files.text, undefined, reviewPrompt ?? asked),
					runBound: async (step, parallel, question, stepTools, run, sendTo, workerStopped) => {
						await runBound(
							step,
							(api) => boundInstructions(step, parallel, stepTools, api),
							question,
							stepTools,
							run,
							sendTo,
							workerStopped,
						);
						return true;
					},
					ask: (workerSystem, workerQuestion, run, workerTools, sendTo, workerStopped) =>
						askWorker(
							workerSystem,
							workerQuestion,
							run,
							workerTools,
							sendTo,
							workerStopped,
							ownServers,
						),
				});
				const done = await stepRun.run(isStopped);
				if (stopped) {
					await mcpRun?.close();
					running.delete(runKey);
					send({ kind: "done" });
					return;
				}
				// Workers that could not run leave every step to the answer, as before.
				if (done !== null) {
					asked = withEarlierSteps(asked, done.results);
					const cut = withOnlySteps(
						askedModes,
						done.left,
						done.left.size === 0 ? FINAL_COMBINE_NOTE : FINAL_REST_NOTE,
						modeSettings,
						customModes,
					);
					answerModes = cut.modes;
					answerCustom = cut.custom;
					system = instructionsFor(way);
				}
			}
			let args: string[];
			// Claude Code's input stays open while it answers: what the user adds goes to it as it
			// comes, as a message of its own, and the CLI takes it in at its next step. The question
			// then goes as a JSON line; a command of Claude Code's ("/compact") goes as typed.
			const streamInput = program === "claude" && !prompt.trimStart().startsWith("/");
			// Copilot reads its question at once: what the user added before it started goes with it.
			if (program === "copilot") asked = withSteering(asked, takeSteering());
			let question = asked;
			if (program === "claude") {
				// Pictures need the question as a JSON line too.
				const jsonInput = streamInput || images.length > 0;
				args = argsFor(sessionId, jsonInput);
				if (jsonInput) question = claudeInputLine(asked, images);
			} else {
				// The Copilot CLI reads no pictures: the question names them only.
				// Copilot takes the conversation's id from us, and its instructions with the first question.
				if (sessionId === null) question = withInstructions(system, asked);
				send({ kind: "session", id: copilotSession });
				args = argsFor(copilotSession);
			}
			// Rounds of look-ups and tool calls written in blocks: the reply's requests
			// are run and their results sent back in the same conversation, until it answers.
			let conversation = program === "copilot" ? copilotSession : sessionId;
			running.set(runKey, () => {
				stopped = true;
				gate.cancel(sender, chatId);
			});
			/** Claude Code's open input, while it can still take a message in this turn. */
			let writeInput: ((line: string) => void) | null = null;
			let endInput: (() => void) | null = null;
			const passOn = (): void => {
				const write = writeInput;
				if (write === null) return;
				for (const text of takeSteering()) write(claudeInputLine(text, []));
			};
			/** The turn has ended: what comes later is asked once the answer is done. */
			const closeInput = (): void => {
				writeInput = null;
				endInput?.();
				endInput = null;
			};
			const input: CliInput | undefined = streamInput
				? {
						opened: (write, end) => {
							writeInput = write;
							endInput = end;
							passOn();
						},
					}
				: undefined;
			if (streamInput) steering.listen(passOn);
			try {
				for (let round = 0; ; round++) {
					let said = "";
					let ended: "done" | "error" | null = null;
					let held: ClaudeEvent | null = null;
					// A Copilot that cannot start Kalem's MCP server fails at once: it is asked again with blocks.
					const trying = program === "copilot" && way === "mcp" && round === 0;
					const output = program === "claude" ? claudeOutput() : textOutput();
					await runCli(
						launch,
						folder,
						args,
						question,
						output,
						(cliEvent) => {
							if (cliEvent.kind === "session") conversation = cliEvent.id;
							if (cliEvent.kind === "text") said += cliEvent.text;
							// The answer is done only when no look-ups are left.
							if (cliEvent.kind === "done") {
								ended = "done";
								closeInput();
								return;
							}
							if (cliEvent.kind === "error") {
								ended = "error";
								closeInput();
								if (trying) {
									held = cliEvent;
									return;
								}
							}
							send(cliEvent);
						},
						sender,
						(child) => {
							running.set(runKey, () => {
								stopped = true;
								gate.cancel(sender, chatId);
								child.kill();
							});
						},
						env,
						input,
					);
					closeInput();
					if (trying && ended === "error" && said === "" && !stopped) {
						noMcp.add(launch.path);
						await mcpRun?.close();
						way = "block";
						system = instructionsFor(way);
						copilotSession = randomUUID();
						conversation = copilotSession;
						send({ kind: "session", id: copilotSession });
						question = withInstructions(system, asked);
						args = argsFor(copilotSession);
						round = -1;
						continue;
					}
					if (held !== null) send(held);
					const requests = lookups === null ? [] : confluenceRequests(said);
					const jiraAsked = jiraLookups === null ? [] : jiraRequests(said);
					const blockCalls = way === "block" ? toolCalls(said) : [];
					if (
						ended !== "done" ||
						stopped ||
						requests.length + jiraAsked.length + blockCalls.length === 0 ||
						conversation === null ||
						round >= MAX_ROUNDS ||
						sender.isDestroyed()
					) {
						if (ended === "done") send({ kind: "done" });
						break;
					}
					const found: string[] = [];
					// The look-ups in blocks are Kalem's tools too: off, or asked about, as the user set them.
					const refused: string[] = [];
					const lookupAllowed = async (tool: string, detail: string): Promise<boolean> => {
						const policy = policyIn(ctx.store.settings.assistantToolPolicies, tool);
						if (policy === "off") {
							refused.push(`The user turned ${tool} off in Settings: ${detail} was not looked up.`);
							return false;
						}
						if (policy !== "ask") return true;
						const answer = await approve({
							tool,
							risk: "external",
							permission: `tool:${tool}`,
							title: format(t.approvalUseTool, tool),
							lines: [detail],
							everyTime: true,
						});
						if (!answer.approved) refused.push(`The user did not allow ${tool}: ${detail}.`);
						return answer.approved;
					};
					const confluenceAllowed: typeof requests = [];
					for (const lookup of requests) {
						const tool = lookup.kind === "search" ? "confluence_search" : "confluence_read_page";
						const detail = lookup.kind === "search" ? lookup.query : `page ${lookup.id}`;
						if (await lookupAllowed(tool, detail)) confluenceAllowed.push(lookup);
					}
					const jiraAllowed: typeof jiraAsked = [];
					for (const lookup of jiraAsked) {
						const tool = lookup.kind === "search" ? "jira_search" : "jira_get_issue";
						const detail = lookup.kind === "search" ? lookup.jql : lookup.key;
						if (await lookupAllowed(tool, detail)) jiraAllowed.push(lookup);
					}
					if (refused.length > 0) found.push(refused.join("\n"));
					if (confluenceAllowed.length > 0) {
						tools.readExternal = true;
						found.push(await (lookups as ConfluenceLookups).runAll(confluenceAllowed, step));
					}
					if (jiraAllowed.length > 0) {
						tools.readExternal = true;
						found.push(await (jiraLookups as JiraLookups).runAll(jiraAllowed, step));
					}
					if (blockCalls.length > 0) {
						const results: { tool: string; text: string }[] = [];
						for (const blockCall of blockCalls) {
							if (stopped) break;
							results.push({
								tool: blockCall.tool,
								text: blockText(await call(blockCall.tool, blockCall.input)),
							});
						}
						found.push(blockResults(results));
					}
					const results = found.join("\n\n");
					if (stopped) {
						send({ kind: "done" });
						break;
					}
					// The last round may not look up more.
					question =
						round + 1 >= MAX_ROUNDS
							? `${results}\n\nThis was the last look-up: answer now with what you found.`
							: results;
					send({ kind: "text", text: "\n\n" });
					// What the user added meanwhile goes with the results (Claude Code reads it from its input).
					if (streamInput) question = claudeInputLine(question, []);
					else question = withSteering(question, takeSteering());
					args = argsFor(conversation, streamInput);
				}
			} finally {
				steering.listen(null);
				closeInput();
				await mcpRun?.close();
				running.delete(runKey);
			}
			return;
		}

		const info = PROVIDER_INFO[provider];
		if (connection.model === "" || (info.needsKey && key === null)) {
			forward({ kind: "error", message: t.assistantNotSetUp });
			return;
		}
		// A chat this run has not seen (kept from an earlier run) brings its messages along.
		const known = sessionId === null ? undefined : histories.get(sessionId);
		const id = sessionId ?? randomUUID();
		const before = known ?? (sessionId === null ? [] : sentHistory(request.history));
		forward({ kind: "session", id });
		// A mode whose steps have models of their own: workers do them, the answer puts them together.
		let apiPrompt = prompt;
		const apiSteps =
			reviewPrompt !== null && typeof askedModes === "string"
				? stepPlan(askedModes, modeSettings, customModes)
				: null;
		if (apiSteps !== null) {
			let stepsStopped = false;
			running.set(runKey, () => {
				stepsStopped = true;
				gate.cancel(sender, chatId);
				for (const child of agentChildren) child.kill();
			});
			const isStepsStopped = (): boolean => stepsStopped || sender.isDestroyed();
			const stepRun = new StepRun({
				plan: apiSteps,
				t,
				tools,
				forward,
				open: () => Promise.resolve(null),
				instructions: (step, parallel, stepTools) =>
					boundInstructions(step, parallel, stepTools, true),
				question: withSources(files.text, undefined, reviewPrompt ?? prompt),
				runBound: async (step, parallel, question, stepTools, run, sendTo, workerStopped) => {
					await runBound(
						step,
						(api) => boundInstructions(step, parallel, stepTools, api),
						question,
						stepTools,
						run,
						sendTo,
						workerStopped,
					);
					return true;
				},
				ask: async (workerSystem, workerQuestion, _run, _tools, sendTo, workerStopped) => {
					const outcome = await runAgent(
						{
							model: conversationModel,
							system: workerSystem,
							question: workerQuestion,
							tools: [],
							run: (name, input) => call(name, input),
							wantsResult: false,
							stopped: workerStopped,
							onEvent: sendTo,
						},
						agentDeps(workerStopped),
					);
					if (outcome.error !== null && outcome.text === "")
						sendTo({ kind: "error", message: outcome.error });
				},
			});
			const done = await stepRun.run(isStepsStopped);
			if (stepsStopped) {
				running.delete(runKey);
				forward({ kind: "done" });
				return;
			}
			if (done !== null) {
				apiPrompt = withEarlierSteps(prompt, done.results);
				const cut = withOnlySteps(
					askedModes,
					done.left,
					done.left.size === 0 ? FINAL_COMBINE_NOTE : FINAL_REST_NOTE,
					modeSettings,
					customModes,
				);
				answerModes = cut.modes;
				answerCustom = cut.custom;
				system = instructionsFor(way);
			}
		}
		// An API sees the sources again only while a kept message still carries them.
		const seen = files.text !== "" && before.some(({ content }) => content.startsWith(files.text));
		// What the user added before the answer started goes with the question.
		const early = takeSteering();
		const messages: ChatMessage[] = [
			...before,
			{
				role: "user",
				content: withSteering(
					withSources(files.text, seen ? files.text : undefined, apiPrompt),
					early,
				),
			},
		];
		/** What the user added while it answered, taken in after a round of tools. */
		const steered: string[] = [];
		const controller = new AbortController();
		running.set(runKey, () => {
			controller.abort();
			gate.cancel(sender, chatId);
		});
		const stop = (): void => controller.abort();
		sender.once("destroyed", stop);
		let reply = "";
		let looked = false;
		/** The files read for this answer: kept with the question, so the next one need not read them again. */
		const reads: string[] = [];
		const ask = (
			asked: readonly ChatMessage[],
			withTools: boolean,
			instructions: string,
		): Promise<void> =>
			askApi({
				provider: info,
				connection,
				key,
				system: instructions,
				messages: asked,
				images,
				signal: controller.signal,
				text: (chunk) => {
					reply += chunk;
					forward({ kind: "text", text: chunk });
				},
				usage: (cost) => forward({ kind: "usage", ...cost }),
				steer: () => {
					const taken = takeSteering();
					steered.push(...taken);
					return taken;
				},
				...(definitions.length === 0 || !withTools
					? {}
					: {
							tools: {
								definitions,
								run: async (name, input) => {
									looked = true;
									const result = await call(name, input);
									if (name === "read_file") reads.push(result.text);
									return result.images === undefined
										? result.text
										: { text: result.text, images: result.images };
								},
							},
						}),
			});
		try {
			try {
				await ask(messages, true, system);
				// It answered by writing a tool call out: it cannot use them.
				if (definitions.length > 0 && !looked && looksLikeToolText(reply)) {
					reply = "";
					forward({ kind: "reset" });
					throw new Error("Tools are not called");
				}
			} catch (error) {
				// A model that cannot call tools is sent the folders' text and the whole document
				// instead, as before; without them it is asked again without tools.
				if (definitions.length === 0 || reply !== "" || looked || controller.signal.aborted) {
					throw error;
				}
				const inlined =
					workspace === null
						? files
						: await collectSources(sources, { budget: SOURCE_BUDGET.api, listOnly: false });
				messages[messages.length - 1] = {
					role: "user",
					content: withSteering(
						withSources(inlined.text, seen ? inlined.text : undefined, fullPrompt),
						early,
					),
				};
				await ask(
					messages,
					false,
					assistantInstructions(t, {
						way: "none",
						mode: askedModes,
						modes: ctx.store.settings.assistantModes,
						custom: ctx.store.settings.assistantCustomModes,
						workContext,
						template: templateGiven,
					}),
				);
			}
			forward({ kind: "done" });
		} catch (error) {
			forward({ kind: "error", message: errorMessage(error) });
		} finally {
			sender.removeListener("destroyed", stop);
			running.delete(runKey);
		}
		// What was said stays, a stopped reply as far as it got; a question without
		// an answer is left out, so the messages keep taking turns.
		// What the user added while it answered stays with the question, so the next one knows of it.
		const last = messages.at(-1) as ChatMessage;
		const asked = { ...last, content: withSteering(last.content, steered) };
		const remembered = rememberReads(reads);
		const answered: ChatMessage[] =
			reply === ""
				? before
				: [
						...messages.slice(0, -1),
						remembered === "" ? asked : { ...asked, content: `${asked.content}\n\n${remembered}` },
						{ role: "assistant", content: reply },
					];
		histories.set(id, answered.slice(-MAX_HISTORY));
	};

	ipcMain.handle(CHANNEL.assistantAsk, async (event, raw: unknown) => {
		// Taken before the question starts, so a message added at once finds it.
		const runKey = `${event.sender.id}:${String(record(raw).chatId)}`;
		const steering = new Steering();
		steerings.get(runKey)?.close();
		steerings.set(runKey, steering);
		try {
			await answer(event, raw, steering);
		} finally {
			steering.close();
			if (steerings.get(runKey) === steering) steerings.delete(runKey);
		}
	});

	// A message added to the answer running in a chat, and one taken back before it was taken in.
	ipcMain.handle(
		CHANNEL.assistantSteer,
		(event, chatId: unknown, id: unknown, text: unknown): boolean => {
			if (typeof chatId !== "string" || typeof id !== "string" || typeof text !== "string") {
				return false;
			}
			const said = text.trim().slice(0, MAX_STEER_TEXT);
			if (said === "" || !/^[\w-]{1,100}$/.test(id)) return false;
			return steerings.get(`${event.sender.id}:${chatId}`)?.add({ id, text: said }) ?? false;
		},
	);
	ipcMain.handle(CHANNEL.assistantUnsteer, (event, chatId: unknown, id: unknown): boolean => {
		if (typeof chatId !== "string" || typeof id !== "string") return false;
		return steerings.get(`${event.sender.id}:${chatId}`)?.withdraw(id) ?? false;
	});

	// A check of a review run side by side that failed, run again on its own.
	ipcMain.handle(CHANNEL.assistantRetryCheck, async (event, id: unknown, index: unknown) => {
		const review = reviews.get(id, event.sender);
		if (review === null || typeof index !== "number" || !Number.isInteger(index)) return;
		await review.retry(index, () => event.sender.isDestroyed());
	});

	ipcMain.handle(CHANNEL.assistantStop, (event, chatId: unknown) => {
		if (typeof chatId !== "string") return;
		const runKey = `${event.sender.id}:${chatId}`;
		running.get(runKey)?.();
		running.delete(runKey);
	});

	const service: AssistantService = {
		async complete(system, prompt, sender) {
			const t = ctx.strings();
			const { provider, connection, key } = await ctx.assistant.active();
			const program = programOf(provider);
			let reply = "";
			let failure: string | null = null;
			if (program !== null) {
				await locate(program);
				const launch = clis[program].launch;
				if (launch === null) {
					throw new Error(program === "claude" ? t.claudeNotFound : t.copilotNotFound);
				}
				const args =
					program === "claude"
						? claudeArgs({ sessionId: null, systemPrompt: system, model: connection.model })
						: copilotArgs({
								sessionId: randomUUID(),
								model: connection.model,
								folders: [],
								isolation: await copilotIsolationArgs([]),
							});
				const question = program === "claude" ? prompt : withInstructions(system, prompt);
				const output = program === "claude" ? claudeOutput() : textOutput();
				await runCli(
					launch,
					homedir(),
					args,
					question,
					output,
					(event) => {
						if (event.kind === "text") reply += event.text;
						else if (event.kind === "error") failure = event.message;
					},
					sender,
					() => {},
				);
			} else {
				const info = PROVIDER_INFO[provider];
				if (connection.model === "" || (info.needsKey && key === null)) {
					throw new Error(t.assistantNotSetUp);
				}
				await askApi({
					provider: info,
					connection,
					key,
					system,
					messages: [{ role: "user", content: prompt }],
					signal: new AbortController().signal,
					text: (chunk) => {
						reply += chunk;
					},
				});
			}
			if (failure !== null) throw new Error(failure);
			if (reply.trim() === "") throw new Error(t.assistantNotSetUp);
			return reply;
		},
	};

	/**
	 * Compacts an API chat: the messages so far become a summary the next
	 * questions carry instead. A CLI keeps and compacts its own conversation.
	 */
	ipcMain.handle(CHANNEL.assistantCliCommands, async (_event, raw: unknown) => {
		const folders = (Array.isArray(raw) ? raw : [])
			.filter((folder): folder is string => typeof folder === "string" && folder !== "")
			.slice(0, 20);
		const checked = (
			await Promise.all(folders.map(async (folder) => ((await isFolder(folder)) ? folder : null)))
		).filter((folder): folder is string => folder !== null);
		const found = await cliCommands(checked);
		// Claude Code's own list has the plugins it loaded, wherever they are: what the files did not show joins.
		await locate("claude");
		const launch = clis.claude.launch;
		// Its answer takes a few seconds the first time: the menu does not wait for it longer than this.
		const listed =
			launch === null
				? []
				: await Promise.race([
						cliCatalog.claude(launch).then((account) => account.commands),
						new Promise<never[]>((resolve) => setTimeout(() => resolve([]), 4000)),
					]);
		const known = new Set(found.map((command) => command.name));
		return [
			...found,
			...listed
				.filter((command) => !known.has(command.name))
				.map((command) => ({
					...command,
					source: command.name.includes(":") ? (command.name.split(":")[0] ?? "") : "user",
				})),
		];
	});

	ipcMain.handle(CHANNEL.mcpListTools, async (_event, raw: unknown) => {
		const parsed = parseMcpServer(raw);
		if (parsed === null) return { ok: false, error: ctx.strings().mcpToolsInvalid };
		// `${project}` is the first folder open in the Files pane while its tools are listed.
		const [server] = withProject([parsed], projectFolder(ctx.store.state.workspaces[0]));
		if (server === undefined) return { ok: false, error: ctx.strings().mcpToolsNoProject };
		return listMcpTools(server);
	});

	ipcMain.handle(CHANNEL.mcpFindCommand, (_event, command: unknown) =>
		typeof command === "string" ? findProgram(command.slice(0, 1000)) : null,
	);

	ipcMain.handle(
		CHANNEL.assistantCompact,
		async (event, sessionId: unknown): Promise<"done" | "cli" | "none"> => {
			if (programOf((await ctx.assistant.active()).provider) !== null) return "cli";
			const history = typeof sessionId === "string" ? histories.get(sessionId) : undefined;
			if (history === undefined || history.length < 2) return "none";
			const t = ctx.strings();
			const said = history
				.map(({ role, content }) => `<${role}>\n${content}\n</${role}>`)
				.join("\n\n");
			const summary = await service.complete(
				"You keep the memory of a conversation between a user and Kalem's assistant.",
				`${said}\n\n${t.assistantCompactPrompt}`,
				event.sender,
			);
			histories.set(sessionId as string, [
				{
					role: "user",
					content: `<conversation-summary>\n${summary.trim()}\n</conversation-summary>\nThis is where we are.`,
				},
				{ role: "assistant", content: "Understood; I will go on from there." },
			]);
			return "done";
		},
	);

	return service;
}
