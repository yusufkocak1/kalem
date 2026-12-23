/**
 * What a team's agent does as it does it: the words it writes, the tools it
 * uses, what its commands print and the files it changes. The main process
 * sends it a piece at a time; the live view keeps it as a log per run.
 */
import type { ClaudeEvent, ProposedEdit } from "./claude.js";
import { isTerminalTool, lineDiff } from "./claude.js";

export type TeamActivity =
	| { readonly kind: "text"; readonly text: string }
	| {
			readonly kind: "step";
			readonly tool: string;
			readonly detail: string;
			readonly id?: string;
			readonly command?: string;
			readonly reason?: string;
	  }
	| {
			readonly kind: "output";
			readonly id: string;
			readonly output: string;
			readonly failed: boolean;
			readonly code?: number | null;
	  }
	| {
			readonly kind: "edit";
			readonly path: string;
			readonly summary: string;
			readonly added: number;
			readonly removed: number;
	  }
	| { readonly kind: "changed"; readonly label: string };

/** The row of the lead, which is not a step of the playbook. */
export const LEAD_ROW = -1;

/** Characters of a command's output the live view shows. */
const MAX_OUTPUT = 4000;

export function editActivity(edit: ProposedEdit): TeamActivity {
	const lines = lineDiff(edit.oldText, edit.newText);
	return {
		kind: "edit",
		path: edit.path,
		summary: edit.summary,
		added: lines.filter((line) => line.kind === "+").length,
		removed: lines.filter((line) => line.kind === "-").length,
	};
}

/** An agent's event as the live view shows it; `null` for one it does not. */
export function activityOf(event: ClaudeEvent): TeamActivity | null {
	switch (event.kind) {
		case "text":
		case "step":
			return event;
		case "step-output": {
			const { output } = event;
			return {
				kind: "output",
				id: event.id,
				output: output.length > MAX_OUTPUT ? `…${output.slice(-MAX_OUTPUT)}` : output,
				failed: event.failed,
				...(event.code === undefined ? {} : { code: event.code }),
			};
		}
		case "edit":
			return editActivity(event.edit);
		case "changed":
			return { kind: "changed", label: event.label };
		default:
			return null;
	}
}

export interface ActivityEntry {
	readonly at: number;
	readonly kind: "text" | "step" | "edit" | "changed";
	/** What was written so far, of a text. */
	text: string;
	readonly activity: TeamActivity;
	output?: { readonly text: string; readonly failed: boolean; readonly code?: number | null };
}

export interface ActivityLog {
	readonly entries: ActivityEntry[];
	readonly counts: { read: number; command: number; edit: number; tools: number };
	/** The files it changed. */
	readonly files: Set<string>;
}

export const newActivityLog = (): ActivityLog => ({
	entries: [],
	counts: { read: 0, command: 0, edit: 0, tools: 0 },
	files: new Set(),
});

const MAX_ENTRIES = 500;
const MAX_TEXT = 12_000;

export type StepKind = "read" | "search" | "command" | "edit" | "ask" | "web" | "plan" | "tool";

const STEP_KINDS: readonly (readonly [StepKind, RegExp])[] = [
	["ask", /^(ask_form|app_form|ask_teammate|wait_for_user|AskUserQuestion)$/],
	["command", /^(Bash|run_command)$/],
	["web", /^(WebFetch|WebSearch)$/],
	["plan", /^(TodoWrite|plan_update|submit_result)$/],
	[
		"edit",
		/^(Edit|Write|MultiEdit)$|(^|_)(edit|write|create|update|replace|insert|delete|set|add)(_|$)/,
	],
	["search", /^(Grep|Glob|LS)$|(^|_)(search|find|list)(_|$)/],
	["read", /^Read$|(^|_)(read|get|outline)(_|$)/],
];

/** A tool's own name, without the server it came through. */
export const toolName = (tool: string): string => tool.replace(/^mcp__.+?__/, "");

/** What sort of thing a tool does, for its icon and the counts. */
export function stepKind(tool: string): StepKind {
	const name = toolName(tool);
	return STEP_KINDS.find(([, pattern]) => pattern.test(name))?.[0] ?? "tool";
}

/** Adds a piece to a run's log: text goes on with the text before it, an output to its command. */
export function addActivity(log: ActivityLog, at: number, activity: TeamActivity): void {
	const last = log.entries.at(-1);
	if (activity.kind === "text") {
		if (last?.kind === "text") last.text = `${last.text}${activity.text}`.slice(-MAX_TEXT);
		else if (activity.text.trim() !== "")
			log.entries.push({ at, kind: "text", text: activity.text, activity });
	} else if (activity.kind === "output") {
		const run = log.entries
			.filter((entry) => entry.activity.kind === "step" && entry.activity.id === activity.id)
			.at(-1);
		if (run !== undefined)
			run.output = {
				text: activity.output,
				failed: activity.failed,
				...(activity.code === undefined ? {} : { code: activity.code }),
			};
	} else {
		log.entries.push({ at, kind: activity.kind, text: "", activity });
		if (activity.kind === "edit") {
			log.counts.edit += 1;
			log.files.add(activity.path);
		} else if (activity.kind === "step") {
			log.counts.tools += 1;
			const kind = stepKind(activity.tool);
			if (isTerminalTool(activity.tool)) log.counts.command += 1;
			else if (kind === "read" || kind === "search") log.counts.read += 1;
		}
	}
	if (log.entries.length > MAX_ENTRIES) log.entries.splice(0, log.entries.length - MAX_ENTRIES);
}

/** What an agent wrote, without the blocks that are for Kalem (tool calls, the result it hands in). */
export const spokenText = (text: string): string =>
	text.replace(/^ {0,3}(`{3,})kalem-[^\n]*(?:\n[\s\S]*?(?:\n {0,3}\1|$)|$)/gm, "").trim();

/** The last sentence or two of a text, on one line. */
export function lastWords(text: string, max = 160): string {
	const line = spokenText(text)
		.split(/\n+/)
		.map((each) => each.replace(/^[#>\-*\s]+|[*`_]+/g, "").trim())
		.filter((each) => each !== "")
		.at(-1);
	if (line === undefined) return "";
	return line.length > max ? `…${line.slice(-max)}` : line;
}
