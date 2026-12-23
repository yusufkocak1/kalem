import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { ClaudeEvent } from "../shared/claude.js";
import { stringsFor } from "../shared/i18n.js";
import type { AgentResult, Playbook } from "../shared/orchestration.js";
import {
	leadOf,
	parseOrchestration,
	resolvePlaybooks,
	resolveRoles,
	sampleTeam,
} from "../shared/orchestration.js";
import type { ApprovalAnswer } from "../shared/tool-protocol.js";
import type { AgentJob, AgentModel, AgentOutcome } from "./agent-runner.js";

vi.mock("electron", () => ({ ipcMain: { handle: () => {} } }));

/** What each agent answers, by its role in the system prompt. */
const { script, replies, managerReplies, questions, answers, uses } = vi.hoisted(() => ({
	script: [] as { role: string; model: string; result: AgentResult | null }[],
	replies: new Map<string, (AgentResult | null)[]>(),
	managerReplies: [] as string[],
	/** A question a role asks a teammate before it hands in, by the asking role. */
	questions: new Map<string, { role: string; question: string }>(),
	/** What each ask_teammate call returned. */
	answers: [] as string[],
	/** A tool a role uses before it hands in, by the role. */
	uses: new Map<string, string>(),
}));

vi.mock("./agent-runner.js", () => {
	const NO_USAGE = { input: 0, output: 0, cached: 0 };
	return {
		NO_USAGE,
		addUsage: (a: typeof NO_USAGE, b: typeof NO_USAGE) => ({
			input: a.input + b.input,
			output: a.output + b.output,
			cached: a.cached + b.cached,
		}),
		runAgent: async (job: AgentJob): Promise<AgentOutcome> => {
			const system = typeof job.system === "string" ? job.system : job.system("mcp");
			const role = /## Your role: (\w+)/.exec(system)?.[1] ?? "Manager";
			const usage = { input: 100, output: 10, cached: 0 };
			if (!job.wantsResult) {
				const text = managerReplies.shift() ?? "Summary.";
				job.onEvent({ kind: "text", text });
				return { text, result: null, error: null, usage };
			}
			const asking = questions.get(role);
			if (asking !== undefined) {
				questions.delete(role);
				answers.push((await job.run("ask_teammate", asking)).text);
			}
			const tool = uses.get(role);
			if (tool !== undefined) {
				uses.delete(role);
				job.onEvent({ kind: "text", text: "Let me " });
				job.onEvent({ kind: "text", text: "ask." });
				await job.run(tool, {});
			}
			const queued = replies.get(role) ?? [];
			const result =
				queued.length > 0
					? (queued.shift() as AgentResult | null)
					: ({
							status: "done",
							summary: `${role} did it`,
							artifacts: [],
							findings: [],
						} as AgentResult);
			script.push({ role, model: job.model.connection.model, result });
			job.onEvent({ kind: "step", tool: "document_read", detail: "§1" });
			return { text: "", result, error: result === null ? "failed" : null, usage };
		},
	};
});

const { TaskRun, teamAgent } = await import("./task-run.js");

function changes(summary: string): AgentResult {
	return {
		status: "needs_changes",
		summary,
		artifacts: [],
		findings: [
			{
				id: "x",
				severity: "high",
				kind: "missing",
				section: "",
				quote: "",
				problem: "Empty list not handled",
				suggestion: "",
				question: "",
			},
		],
	};
}

const codeTeam = (change: Partial<Playbook>): Playbook => ({
	...(sampleTeam().playbooks.find((each) => each.id === "code") as Playbook),
	...change,
});

const model = (provider: AgentModel["provider"], name: string): AgentModel => ({
	provider,
	connection: { baseUrl: "", model: name },
	key: "k",
});

function setup(options: {
	settings?: unknown;
	playbook: string;
	answers?: ApprovalAnswer[];
	used?: (name: string) => void;
}): {
	run: InstanceType<typeof TaskRun>;
	events: ClaudeEvent[];
	asked: string[];
} {
	script.length = 0;
	const events: ClaudeEvent[] = [];
	const asked: string[] = [];
	const answers = [...(options.answers ?? [])];
	const orchestration = parseOrchestration(options.settings ?? {});
	const roles = resolveRoles(orchestration);
	const run = new TaskRun({
		goal: "Add a login page",
		context: "",
		playbookId: options.playbook,
		playbooks: resolvePlaybooks(orchestration),
		roles,
		lead: leadOf(orchestration, null),
		classes: orchestration.classes,
		conversation: model("anthropic", "conversation-model"),
		connect: async (provider, name) => model(provider, name),
		label: (each) => `${each.provider} · ${each.connection.model}`,
		t: stringsFor("en"),
		lang: "en",
		roleTools: () => [],
		roleSystem: () => "Kalem.",
		run: async (name) => {
			options.used?.(name);
			return { text: "", isError: false };
		},
		approve: async (request) => {
			asked.push(request.title);
			return answers.shift() ?? { approved: true, scope: "once" };
		},
		deps: { sender: {} as WebContents } as never,
		forward: (event) => events.push(event),
		stopped: () => false,
	});
	return { run, events, asked };
}

describe("TaskRun", () => {
	it("runs each role with its own model and sums up", async () => {
		const { run, events, asked } = setup({
			playbook: "code",
			settings: {
				classes: { code: "copilot/gpt-5", fast: "anthropic/claude-haiku-5-5" },
			},
		});
		await run.run();
		expect(asked).toEqual(["Start the team: Code team?"]);
		expect(script.map(({ role, model: used }) => `${role}:${used}`)).toEqual([
			"Developer:gpt-5",
			"Tester:claude-haiku-5-5",
		]);
		const board = events.filter((event) => event.kind === "checks").at(-1);
		expect(board).toMatchObject({ team: true });
		if (board?.kind === "checks") {
			expect(board.checks.map((check) => [check.title, check.agent, check.verdict])).toEqual([
				["Developer", "copilot · gpt-5", "done"],
				["Tester", "anthropic · claude-haiku-5-5", "done"],
			]);
		}
		const text = events.flatMap((event) => (event.kind === "text" ? [event.text] : [])).join("");
		expect(text).toContain("Summary.");
		expect(text).toContain("| Developer |");
	});

	it("sends the tester's findings back to the developer, then asks at the loop limit", async () => {
		replies.set("Tester", [changes("KK-3 fails"), changes("still fails")]);
		const { run, events, asked } = setup({
			playbook: "code",
			settings: { playbooks: [codeTeam({ maxLoops: 1, approvePlan: false })] },
			answers: [{ approved: true, scope: "once", choice: 1 }],
		});
		await run.run();
		expect(script.map(({ role }) => role)).toEqual(["Developer", "Tester", "Developer", "Tester"]);
		expect(asked).toEqual(["Tester still asks for changes"]);
		expect(events.some((event) => event.kind === "findings")).toBe(true);
	});

	it("stops when the plan is not approved", async () => {
		const { run, events } = setup({
			playbook: "code",
			answers: [{ approved: false, scope: "once" }],
		});
		await run.run();
		expect(script).toEqual([]);
		expect(events.some((event) => event.kind === "text" && /not approved/.test(event.text))).toBe(
			true,
		);
	});

	it("lets the manager pick the playbook, and accept minor findings in a managed one", async () => {
		managerReplies.push(
			'Fits.\n```kalem-decision\n{"playbook": "code", "note": ""}\n```',
			'Minor.\n```kalem-decision\n{"sendBack": null, "note": "ok"}\n```',
		);
		replies.set("Tester", [changes("cosmetic")]);
		const { run, events } = setup({
			playbook: "auto",
			settings: { playbooks: [codeTeam({ strategy: "managed", approvePlan: false })] },
		});
		await run.run();
		expect(script.map(({ role }) => role)).toEqual(["Developer", "Tester"]);
		const text = events.flatMap((event) => (event.kind === "text" ? [event.text] : [])).join("");
		expect(text).toContain("**Team:** Code team.");
		expect(text).toContain("the work is accepted");
	});

	it("asks the user when a role cannot do its part, and skips it when told", async () => {
		replies.set("Developer", [null, null]);
		const { run, asked } = setup({
			playbook: "code",
			settings: {
				classes: { code: "copilot/gpt-5" },
				playbooks: [codeTeam({ approvePlan: false })],
			},
			answers: [{ approved: true, scope: "once", choice: 1 }],
		});
		await run.run();
		expect(asked).toEqual(["Developer cannot go on"]);
		expect(script.map(({ role, model: used }) => `${role}:${used}`)).toEqual([
			"Developer:gpt-5",
			"Developer:conversation-model",
			"Tester:conversation-model",
		]);
	});

	it("lets an agent ask a teammate, and shows the hand-offs and the talk", async () => {
		questions.set("Developer", { role: "Tester", question: "Which browsers count?" });
		managerReplies.push("Chrome and Firefox.");
		answers.length = 0;
		const { run, events } = setup({
			playbook: "code",
			settings: { playbooks: [codeTeam({ approvePlan: false })] },
		});
		await run.run();
		expect(answers).toEqual(["Tester answers:\nChrome and Firefox."]);
		const talk = events.flatMap((event) =>
			event.kind === "team-message"
				? [`${event.message.kind}:${event.message.from}>${event.message.to}`]
				: [],
		);
		expect(talk).toEqual([
			"task:>Developer",
			"question:Developer>Tester",
			"answer:Tester>Developer",
			"handoff:Developer>Tester",
			"lead:Manager>",
		]);
		const transcripts = events.filter((event) => event.kind === "team-transcript");
		expect(transcripts.at(-1)).toMatchObject({ index: 1 });
	});

	it("tells what each agent does as it does it, and which one a tool is used for", async () => {
		uses.set("Developer", "ask_form");
		const askers: unknown[] = [];
		const { run, events } = setup({
			playbook: "code",
			used: (name) => {
				const agent = teamAgent.getStore();
				askers.push([name, agent?.role]);
				agent?.edited({ id: "e", path: "a.ts", summary: "s", oldText: "a", newText: "a\nb" });
			},
		});
		await run.run();
		expect(askers).toEqual([["ask_form", "Developer"]]);
		const activity = events.flatMap((event) => (event.kind === "team-activity" ? [event] : []));
		const edit = activity.find((event) => event.activity.kind === "edit");
		expect(edit?.activity).toMatchObject({ path: "a.ts", added: 1, removed: 0 });
		const own = activity.filter((event) => event.index === edit?.index);
		expect(own.map((event) => event.activity.kind)).toEqual(["text", "edit", "step"]);
		expect(own[0]?.activity).toEqual({ kind: "text", text: "Let me ask." });
		// The lead's words come too, on a row of its own.
		expect(activity.some((event) => event.index === -1)).toBe(true);
	});

	it("names the teammates when the one asked for is not on the team", async () => {
		answers.length = 0;
		const { run } = setup({
			playbook: "code",
			settings: { playbooks: [codeTeam({ approvePlan: false })] },
		});
		questions.set("Developer", { role: "Nobody", question: "?" });
		await run.run();
		expect(answers[0]).toContain("Ask one of: Manager, Analyst, Reviewer, Tester");
	});
});
