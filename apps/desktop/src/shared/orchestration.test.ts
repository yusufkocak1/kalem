import { describe, expect, it } from "vitest";
import {
	BUILTIN_PLAYBOOKS,
	decisionIn,
	Flow,
	formatBinding,
	nodeQuestion,
	type Playbook,
	parseBinding,
	parseOrchestration,
	parseResult,
	resolveBinding,
	resolvePlaybooks,
	resolveRoles,
	resultOf,
	withRole,
} from "./orchestration.js";

const playbook = (id: string): Playbook => {
	const found = BUILTIN_PLAYBOOKS.find((each) => each.id === id);
	if (found === undefined) throw new Error(id);
	return found;
};

const done = { status: "done" as const, summary: "ok", artifacts: [], findings: [] };
const changes = {
	status: "needs_changes" as const,
	summary: "one problem",
	artifacts: [],
	findings: [],
};

describe("bindings", () => {
	it("reads and writes the three kinds", () => {
		expect(parseBinding("")).toEqual({ kind: "inherit" });
		expect(parseBinding("class:fast")).toEqual({ kind: "class", modelClass: "fast" });
		expect(parseBinding("openrouter/openai/gpt-4.1")).toEqual({
			kind: "provider",
			provider: "openrouter",
			model: "openai/gpt-4.1",
		});
		expect(parseBinding("class:huge")).toEqual({ kind: "inherit" });
		expect(parseBinding("nowhere/model")).toEqual({ kind: "inherit" });
		expect(formatBinding(parseBinding("copilot/gpt-5"))).toBe("copilot/gpt-5");
	});

	it("resolves a class through the user's map, and a loop to the conversation's model", () => {
		expect(resolveBinding(parseBinding("class:code"), { code: "copilot/gpt-5" })).toEqual({
			provider: "copilot",
			model: "gpt-5",
		});
		expect(resolveBinding(parseBinding("class:fast"), {})).toBeNull();
		expect(resolveBinding({ kind: "inherit" }, {})).toBeNull();
	});
});

describe("settings", () => {
	it("drops what is not valid", () => {
		const parsed = parseOrchestration({
			classes: { strong: "anthropic/claude-opus-5-5", weird: "x/y", fast: "class:strong" },
			roles: [{ id: "tester", binding: "class:local" }, { id: "Bad Id" }, { id: "tester" }],
			playbooks: [
				{ id: "auto" },
				{
					id: "mine",
					name: "Mine",
					nodes: [
						{ id: "a", role: "analyst", task: "Write" },
						{ id: "b", role: "tester", task: "Check", onChanges: "a" },
						{ id: "c", role: "tester", task: "Check", onChanges: "z" },
					],
				},
			],
		});
		expect(parsed.classes).toEqual({ strong: "anthropic/claude-opus-5-5" });
		expect(parsed.roles).toEqual([{ id: "tester", binding: "class:local" }]);
		expect(parsed.playbooks).toHaveLength(1);
		expect(parsed.playbooks[0]?.nodes?.[2]).toEqual({ id: "c", role: "tester", task: "Check" });
	});

	it("applies the user's changes to Kalem's roles and keeps playbooks whose roles exist", () => {
		const settings = withRole(parseOrchestration({}), { id: "reviewer", enabled: false });
		const roles = resolveRoles(settings);
		expect(roles.some((role) => role.id === "reviewer")).toBe(false);
		const playbooks = resolvePlaybooks(settings, roles).map((each) => each.id);
		expect(playbooks).toEqual(["code"]);
		const changed = resolveRoles(withRole(settings, { id: "tester", binding: "ollama/qwen" }));
		expect(changed.find((role) => role.id === "tester")?.binding).toEqual({
			kind: "provider",
			provider: "ollama",
			model: "qwen",
		});
	});

	it("drops a change that changes nothing", () => {
		const settings = withRole(parseOrchestration({ roles: [{ id: "tester", binding: "" }] }), {
			id: "tester",
		});
		expect(settings.roles).toEqual([]);
	});
});

describe("results", () => {
	it("reads a tool's input and a fenced block", () => {
		expect(
			parseResult({
				status: "needs_changes",
				summary: "x",
				findings: [{ severity: "high", message: "No error case" }],
			})?.findings[0]?.problem,
		).toBe("No error case");
		expect(parseResult({ status: "maybe", summary: "x" })).toBeNull();
		const reply =
			'Text\n```kalem-result\n{"status": "blocked", "summary": "need access", "question": "Which repo?"}\n```';
		expect(resultOf(reply)).toMatchObject({ status: "blocked", question: "Which repo?" });
		expect(resultOf("Just text")).toMatchObject({ status: "done", summary: "Just text" });
	});

	it("reads the manager's decision", () => {
		expect(decisionIn('ok\n```kalem-decision\n{"sendBack": null, "note": "minor"}\n```')).toEqual({
			sendBack: null,
			note: "minor",
		});
		expect(decisionIn('```kalem-decision\n{"playbook": "code", "note": ""}\n```')?.playbook).toBe(
			"code",
		);
		expect(decisionIn("no block")).toBeNull();
	});
});

describe("flow", () => {
	it("runs nodes in order and finishes", () => {
		const flow = new Flow(playbook("code"));
		expect(flow.next()).toEqual({ kind: "run", nodes: ["develop"] });
		flow.start("develop");
		expect(flow.finish("develop", done)).toEqual({ kind: "run", nodes: ["test"] });
		flow.start("test");
		expect(flow.finish("test", done)).toEqual({ kind: "done" });
	});

	it("sends work back and stops at the loop limit", () => {
		const flow = new Flow({ ...playbook("code"), maxLoops: 1 });
		flow.start("develop");
		flow.finish("develop", done);
		flow.start("test");
		expect(flow.finish("test", changes)).toEqual({ kind: "run", nodes: ["develop"] });
		expect(flow.runs.get("test")?.status).toBe("waiting");
		flow.start("develop");
		flow.finish("develop", done);
		flow.start("test");
		expect(flow.runs.get("test")?.round).toBe(2);
		expect(flow.finish("test", changes)).toEqual({
			kind: "ask-user",
			reason: "loops",
			node: "test",
		});
		flow.allowMore();
		flow.reopen("develop");
		expect(flow.next()).toEqual({ kind: "run", nodes: ["develop"] });
	});

	it("lets the manager accept changes, and asks the user when a node is blocked", () => {
		const flow = new Flow(playbook("code"));
		flow.start("develop");
		flow.finish("develop", done);
		flow.start("test");
		expect(flow.finish("test", changes, null)).toEqual({ kind: "done" });
		const other = new Flow(playbook("code"));
		other.start("develop");
		expect(other.finish("develop", { ...done, status: "blocked" })).toEqual({
			kind: "ask-user",
			reason: "blocked",
			node: "develop",
		});
	});

	it("runs side by side the nodes that wait for nothing", () => {
		const flow = new Flow(playbook("review-board"));
		expect(flow.next()).toEqual({ kind: "run", nodes: ["review", "testability"] });
		flow.start("review");
		flow.start("testability");
		expect(flow.finish("review", done)).toEqual({ kind: "run", nodes: [] });
		expect(flow.finish("testability", done)).toEqual({ kind: "done" });
	});

	it("reopens everything after the node the work goes back to", () => {
		const flow = new Flow(playbook("analysis-to-code"));
		for (const id of ["write", "review", "develop"]) {
			flow.start(id);
			flow.finish(id, done);
		}
		flow.start("test");
		expect(flow.finish("test", changes, "write")).toEqual({ kind: "run", nodes: ["write"] });
		expect([...flow.runs.values()].map((run) => run.status)).toEqual([
			"waiting",
			"waiting",
			"waiting",
			"waiting",
		]);
	});

	it("tells a node what came back in a later round", () => {
		const question = nodeQuestion({
			goal: "Add login",
			node: playbook("code").nodes[0] as Playbook["nodes"][number],
			round: 2,
			earlier: [{ role: "Tester", result: changes }],
			feedback: {
				...changes,
				findings:
					parseResult({
						status: "needs_changes",
						summary: "s",
						findings: [{ problem: "Empty list" }],
					})?.findings ?? [],
			},
		});
		expect(question).toContain("Round 2");
		expect(question).toContain("Empty list");
		expect(question).toContain("### Tester (needs_changes)");
	});
});
