/**
 * Kalem's own tools as the assistant sees them, whichever way it calls
 * them: what a tool may change (its risk), how the user is asked before it
 * does, and the `kalem-tool` blocks a CLI without MCP writes its calls in.
 * Pure: the main process runs the tools, the renderer shows the cards.
 */
import { fenceBlock } from "./jira-tool.js";
import type { FormField, FormValues } from "./tool-form.js";
import { parseFormValues } from "./tool-form.js";

/**
 * What a tool may change, and so how the user is asked:
 * - `read`: nothing; it runs without asking.
 * - `ui`: the app's look, panels and settings; asked, unless the user
 *   allowed that kind of change for the session or always.
 * - `document`: the open document; asked with what changes, can be undone.
 * - `external`: Jira or Confluence, on the server; asked every time.
 * - `command`: runs a command on this computer; asked every time.
 */
export type ToolRisk = "read" | "ui" | "document" | "external" | "command";

/**
 * How much the assistant may do without asking, whatever each change's way:
 * - `ask`: each change is asked about as its risk says;
 * - `edits`: changes to code and documents (the workspace's files, the open
 *   document) are made at once;
 * - `all`: everything is, commands in a terminal included. A form to fill
 *   in, a tool the user set to be asked about and adding an MCP server are
 *   still asked.
 */
export type ApprovalMode = "ask" | "edits" | "all";

export const APPROVAL_MODES: readonly ApprovalMode[] = ["ask", "edits", "all"];

/**
 * What the user set for one tool in Settings:
 * - `ask`: asked before every call, even one that only reads;
 * - `auto`: runs without asking, even one that changes Jira or Confluence
 *   (a form the user fills in is still shown);
 * - `off`: never offered to the model.
 * A tool the user set nothing for keeps its risk's way.
 */
export type ToolPolicy = "ask" | "auto" | "off";

export const TOOL_POLICIES: readonly ToolPolicy[] = ["ask", "auto", "off"];

/** The tools' settings from the settings file, made safe. */
export function parseToolPolicies(value: unknown): Record<string, ToolPolicy> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
	const policies: Record<string, ToolPolicy> = {};
	for (const [name, policy] of Object.entries(value).slice(0, 300)) {
		// A tool's name (an extension's may hold capitals and `-`), or a group's switch.
		if (
			!/^[A-Za-z][\w-]{0,63}$/.test(name) &&
			!/^group:(?:[a-z]+|extension:[a-z0-9][a-z0-9.-]{0,125})$/.test(name)
		)
			continue;
		if (typeof policy === "string" && (TOOL_POLICIES as readonly string[]).includes(policy))
			policies[name] = policy as ToolPolicy;
	}
	return policies;
}

/** How long an approval holds. */
export type ApprovalScope = "once" | "session" | "always";

export interface ToolDefinition {
	readonly name: string;
	readonly description: string;
	readonly parameters: {
		readonly type: "object";
		readonly properties: Record<string, unknown>;
		readonly required: readonly string[];
	};
}

/** What the user is shown before a tool changes something. */
export interface ApprovalRequest {
	readonly id: string;
	readonly chatId: string;
	readonly tool: string;
	readonly risk: Exclude<ToolRisk, "read">;
	/** The kind of change, as the permissions keep it (`settings/appearance`, a page of Settings; `document`, `jira`). */
	readonly permission: string;
	readonly title: string;
	/** What changes, a line each (`Theme: System → Dark`). */
	readonly lines: readonly string[];
	/** Text sent or written as it is (a comment, a page), shown in full. */
	readonly preview?: string;
	/** Items the user may pick from (issues to create); all picked at first. */
	readonly items?: readonly string[];
	/** Why the model wants it, in its own words. */
	readonly reason?: string;
	/** The ways the user may allow it beyond this once. */
	readonly scopes: readonly ApprovalScope[];
	/** Content read from Jira or Confluence came before it in this answer: it may have asked for it. */
	readonly afterExternal?: boolean;
	/**
	 * Fields the user fills in (a connection's address and token, settings):
	 * the card is a form, and sending it is the approval. Asked every time.
	 */
	readonly fields?: readonly FormField[];
	/** Why the last values sent did not work (the server refused the login). */
	readonly error?: string;
	/** The user set the tool to be asked about every time: nothing allowed before counts. */
	readonly everyTime?: boolean;
	/**
	 * Never allowed without asking, nor for later: a change that can run a
	 * program on this computer (an MCP server). Not even a tool set to run
	 * without asking skips it.
	 */
	readonly mustAsk?: boolean;
	/**
	 * The answer waits for the user to do something themselves (`lines` say
	 * what): a button for each way it went, and a box for their own words.
	 */
	readonly choices?: readonly string[];
	/** The team's agent that asks: its role, and the playbook step it works on. */
	readonly asker?: { readonly role: string; readonly node: string };
}

export interface ApprovalAnswer {
	readonly approved: boolean;
	readonly scope: ApprovalScope;
	/** The items picked, by index; all of them when missing. */
	readonly selected?: readonly number[];
	/** What the user typed into the form's fields; never shown to the model as it is. */
	readonly values?: FormValues;
	/** A card with choices: the one the user picked, by index. */
	readonly choice?: number;
	/** A card with choices: what the user wrote instead of picking one. */
	readonly text?: string;
}

export const DENIED: ApprovalAnswer = { approved: false, scope: "once" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** An answer from the renderer, made safe. */
export function parseApprovalAnswer(raw: unknown): ApprovalAnswer {
	if (!isRecord(raw) || raw.approved !== true) return DENIED;
	const scope: ApprovalScope =
		raw.scope === "session" || raw.scope === "always" ? raw.scope : "once";
	const selected = Array.isArray(raw.selected)
		? raw.selected.filter((n): n is number => Number.isInteger(n) && n >= 0).slice(0, 500)
		: undefined;
	const values = parseFormValues(raw.values);
	const choice =
		typeof raw.choice === "number" && Number.isInteger(raw.choice) && raw.choice >= 0
			? Math.min(raw.choice, 20)
			: undefined;
	const text = typeof raw.text === "string" ? raw.text.trim().slice(0, 4000) : "";
	return {
		approved: true,
		scope,
		...(selected === undefined ? {} : { selected }),
		...(values === undefined ? {} : { values }),
		...(choice === undefined ? {} : { choice }),
		...(text === "" ? {} : { text }),
	};
}

/** The scopes a kind of change may be allowed for: anything online, and a command, is asked every time. */
export function scopesFor(risk: Exclude<ToolRisk, "read">): ApprovalScope[] {
	return risk === "external" || risk === "command" ? ["once"] : ["once", "session", "always"];
}

/** Whether the approval mode lets a change of this risk run without asking. */
export function approvedByMode(mode: ApprovalMode, risk: Exclude<ToolRisk, "read">): boolean {
	return mode === "all" || (mode === "edits" && risk === "document");
}

// --- Calls written in a block ------------------------------------------------------

/** The code fence language of a CLI's tool calls, when it cannot call Kalem's tools itself. */
export const TOOL_FENCE = "kalem-tool";

/** Calls one round may make in blocks. */
export const MAX_BLOCK_CALLS = 8;

export interface BlockCall {
	readonly tool: string;
	readonly input: Record<string, unknown>;
}

/** The calls in a reply's `kalem-tool` blocks: `{ "tool": …, "input": {…} }`, or an array of them. */
export function toolCalls(reply: string): BlockCall[] {
	const calls: BlockCall[] = [];
	for (const match of reply.matchAll(fenceBlock(TOOL_FENCE))) {
		let data: unknown;
		try {
			data = JSON.parse(match[2] ?? "");
		} catch {
			continue;
		}
		for (const item of Array.isArray(data) ? data : [data]) {
			if (!isRecord(item)) continue;
			const tool =
				typeof item.tool === "string" ? item.tool : typeof item.name === "string" ? item.name : "";
			if (tool === "") continue;
			const input = isRecord(item.input)
				? item.input
				: isRecord(item.arguments)
					? item.arguments
					: {};
			calls.push({ tool, input });
		}
	}
	return calls.slice(0, MAX_BLOCK_CALLS);
}

/** A reply without its `kalem-tool` blocks: what the user is shown of it. */
export function withoutToolCalls(reply: string): string {
	return reply.replace(fenceBlock(TOOL_FENCE), "").replace(/\n{3,}/g, "\n\n");
}

/** One tool, as a CLI that writes blocks is told about it: its name, what it does, its inputs. */
function blockLine(tool: ToolDefinition): string {
	const required = new Set(tool.parameters.required);
	const inputs = Object.keys(tool.parameters.properties)
		.map((name) => (required.has(name) ? name : `${name}?`))
		.join(", ");
	return `- ${tool.name}(${inputs}): ${tool.description.split(/(?<=\.)\s/)[0]}`;
}

/** What a CLI that cannot call Kalem's tools is told: how to write the calls, and the tools. */
export function blockInstructions(tools: readonly ToolDefinition[]): string {
	return `## Kalem's tools
You cannot call Kalem's tools directly. To use them, reply with ONLY a \`${TOOL_FENCE}\` code block holding a JSON array of calls, and nothing else:

\`\`\`${TOOL_FENCE}
[{ "tool": "settings_find", "input": { "query": "dark theme" } }]
\`\`\`

Kalem runs them (asking the user first when they change something) and sends you the results in <tool-results>; then call more, or answer. At most ${MAX_BLOCK_CALLS} calls a round. The tools (inputs with ? are optional):
${tools.map(blockLine).join("\n")}`;
}

/** The results of a round of block calls, as the next question. */
export function blockResults(results: readonly { tool: string; text: string }[]): string {
	return `<tool-results>\n${results
		.map(({ tool, text }) => `<result tool="${tool}">\n${text}\n</result>`)
		.join("\n")}\n</tool-results>`;
}
