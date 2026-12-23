import { describe, expect, it } from "vitest";
import {
	activityOf,
	addActivity,
	lastWords,
	newActivityLog,
	spokenText,
	stepKind,
} from "./team-activity.js";

describe("a team agent's activity", () => {
	it("joins what it writes, and starts anew after a tool", () => {
		const log = newActivityLog();
		addActivity(log, 1, { kind: "text", text: "I read " });
		addActivity(log, 2, { kind: "text", text: "the page." });
		addActivity(log, 3, { kind: "step", tool: "Read", detail: "a.md" });
		addActivity(log, 4, { kind: "text", text: "Done." });
		expect(log.entries.map((entry) => entry.text)).toEqual(["I read the page.", "", "Done."]);
		expect(log.counts).toEqual({ read: 1, command: 0, edit: 0, tools: 1 });
	});

	it("puts a command's output on the command that printed it", () => {
		const log = newActivityLog();
		addActivity(log, 1, { kind: "step", tool: "Bash", detail: "ls", id: "a", command: "ls" });
		addActivity(log, 2, { kind: "step", tool: "Bash", detail: "pwd", id: "b", command: "pwd" });
		addActivity(log, 3, { kind: "output", id: "a", output: "x", failed: true, code: 2 });
		expect(log.entries[0]?.output).toEqual({ text: "x", failed: true, code: 2 });
		expect(log.entries[1]?.output).toBeUndefined();
		expect(log.counts.command).toBe(2);
	});

	it("keeps the log to a size", () => {
		const log = newActivityLog();
		for (let i = 0; i < 700; i++)
			addActivity(log, i, { kind: "step", tool: "Read", detail: String(i) });
		expect(log.entries).toHaveLength(500);
		expect(log.counts.read).toBe(700);
	});

	it("counts the lines a change adds and removes", () => {
		expect(
			activityOf({
				kind: "edit",
				edit: { id: "1", path: "a.ts", summary: "s", oldText: "a\nb", newText: "a\nc\nd" },
			}),
		).toEqual({ kind: "edit", path: "a.ts", summary: "s", added: 2, removed: 1 });
		expect(activityOf({ kind: "done" })).toBeNull();
	});

	it("knows what a tool does, whichever server it came through", () => {
		expect(stepKind("mcp__kalem__ask_form")).toBe("ask");
		expect(stepKind("mcp__serena__find_symbol")).toBe("search");
		expect(stepKind("mcp__kalem__jira_get_issue")).toBe("read");
		expect(stepKind("mcp__kalem__run_command")).toBe("command");
		expect(stepKind("propose_edit")).toBe("edit");
		expect(stepKind("soap_call")).toBe("tool");
	});

	it("leaves out the blocks that are for Kalem, a half-written one too", () => {
		expect(spokenText('Looking.\n\n```kalem-tool\n[{"tool":"x"}]\n```\nThen.')).toBe(
			"Looking.\n\n\nThen.",
		);
		expect(spokenText('Done.\n```kalem-result\n{"status"')).toBe("Done.");
		expect(lastWords("# Plan\n\n- **First** the page")).toBe("First the page");
	});
});
