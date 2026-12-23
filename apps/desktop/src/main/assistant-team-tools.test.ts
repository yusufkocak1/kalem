import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { Settings } from "../shared/bridge.js";
import { DEFAULT_SETTINGS } from "../shared/bridge.js";
import { stringsFor } from "../shared/i18n.js";
import { resolvePlaybooks, teamOfSettings } from "../shared/orchestration.js";
import type { ApprovalRequest } from "../shared/tool-protocol.js";
import { TemplateStore } from "./templates.js";

vi.mock("electron", () => ({ ipcMain: { handle: () => {} } }));

const { runTool } = await import("./assistant-tools.js");
await import("./assistant-team-tools.js");
await import("./assistant-template-tools.js");
type ToolContext = import("./assistant-tools.js").ToolContext;

function context(options: { approved?: boolean; templates?: TemplateStore } = {}) {
	let settings: Settings = DEFAULT_SETTINGS;
	const asked: Omit<ApprovalRequest, "id" | "chatId" | "scopes">[] = [];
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
		templates: options.templates ?? null,
		document: null,
		step: () => {},
		emit: () => {},
		approve: async (request) => {
			asked.push(request);
			return { approved: options.approved !== false, scope: "once" };
		},
		renderer: async () => ({ ok: true, text: "" }),
		readExternal: false,
	};
	const run = async (name: string, input: Record<string, unknown>) =>
		(await runTool(name, input, ctx)).text;
	const team = () => teamOfSettings(settings.assistantOrchestration);
	const flow = (id: string) => team().playbooks.find((each) => each.id === id);
	return { run, asked, team, flow, settings: () => settings };
}

describe("the assistant's team, changed by the assistant", () => {
	it("is listed as it is in force, the sample team too", async () => {
		const { run } = context();
		const list = await run("team_list", {});
		expect(list).toContain('- analysis ("Analysis team"): Analyst → Reviewer ↺ Analyst');
		expect(list).toContain("2. review, role reviewer:");
		expect(list).toContain('- tester ("Tester"): mode review; model class:fast');
	});

	it("gets a step in a flow, keeping the other steps, flows and roles", async () => {
		const { run, asked, team, flow } = context();
		const before = team();
		const done = await run("team_flow_save", {
			flow: "Code team",
			steps: [
				{ id: "develop" },
				{ role: "Reviewer", task: "Check it for security holes.", back_to: 1 },
				{ id: "test" },
			],
		});
		expect(done).toContain("Done: Change the playbook Code team");
		expect(asked[0]?.lines).toEqual([
			"− Developer → Tester ↺ Developer",
			"+ Developer → Reviewer ↺ Developer → Tester ↺ Developer",
			"+ Reviewer: Check it for security holes.",
		]);
		expect(flow("code")?.nodes).toEqual([
			{ id: "develop", role: "developer", task: "Implement what the user asked for." },
			{
				id: "step-2",
				role: "reviewer",
				task: "Check it for security holes.",
				onChanges: "develop",
			},
			{
				id: "test",
				role: "tester",
				task: "Check the changes against what the user asked for.",
				onChanges: "develop",
			},
		]);
		expect(team().roles).toEqual(before.roles);
		expect(team().lead).toBe(before.lead);
		expect(team().playbooks.filter((each) => each.id !== "code")).toEqual(
			before.playbooks.filter((each) => each.id !== "code"),
		);
	});

	it("gets a new role and a flow that uses it", async () => {
		const { run, flow, settings } = context();
		await run("team_role_save", {
			name: "Security",
			instructions: "You look for holes.",
			mode: "review",
			model: "class:strong",
		});
		const done = await run("team_flow_save", {
			name: "Güvenlik akışı",
			steps: [
				{ role: "Developer", task: "Write it." },
				{ role: "security", task: "Check it.", back_to: "1" },
				{ role: "tester", task: "Test it.", parallel: true },
			],
			approve_plan: false,
		});
		expect(done).toContain("Its id is guvenlik-akisi");
		expect(flow("guvenlik-akisi")).toMatchObject({
			approvePlan: false,
			nodes: [
				{ id: "step-1", role: "developer" },
				{ id: "step-2", role: "security", onChanges: "step-1" },
				{ id: "step-3", role: "tester", after: ["step-1"] },
			],
		});
		expect(resolvePlaybooks(settings().assistantOrchestration).map((each) => each.id)).toContain(
			"guvenlik-akisi",
		);
	});

	it("says what is wrong instead of keeping a flow that cannot run", async () => {
		const { run, asked, settings } = context();
		expect(
			await run("team_flow_save", {
				flow: "code",
				steps: [
					{ role: "nobody", task: "x" },
					{ role: "tester", task: "y", back_to: 5 },
				],
			}),
		).toMatch(/Not changed: step 1: no role "nobody".*step 2: back_to "5" is not a step before it/);
		expect(await run("team_flow_save", { flow: "none" })).toContain('There is no playbook "none"');
		expect(await run("team_flow_save", { name: "code TEAM", steps: [] })).toContain("already");
		expect(await run("team_role_save", { role: "tester", model: "quick" })).toContain(
			'"quick" is not a model',
		);
		expect(asked).toEqual([]);
		expect(settings()).toEqual(DEFAULT_SETTINGS);
	});

	it("loses a role or a flow, changes its lead and models, and stays when the user refuses", async () => {
		const { run, asked, team, settings } = context();
		expect(await run("team_delete", { kind: "role", name: "Tester" })).toContain("Code team");
		expect(asked[0]?.lines[0]).toContain("Used in: Analysis to code, Code team, Review board");
		await run("team_delete", { kind: "flow", name: "review-board" });
		await run("team_configure", {
			lead: "Analyst",
			classes: { fast: "anthropic/claude-haiku-5-5" },
		});
		expect(team().roles.map((role) => role.id)).not.toContain("tester");
		expect(team().playbooks.map((each) => each.id)).toEqual([
			"analysis",
			"analysis-to-code",
			"code",
		]);
		expect(team().lead).toBe("analyst");
		expect(settings().assistantOrchestration.classes).toEqual({
			fast: "anthropic/claude-haiku-5-5",
		});
		const refused = context({ approved: false });
		await refused.run("team_delete", { kind: "flow", name: "code" });
		expect(refused.settings()).toEqual(DEFAULT_SETTINGS);
	});
});

describe("document templates, kept by the assistant", () => {
	const store = async () =>
		new TemplateStore({
			folder: await mkdtemp(join(tmpdir(), "kalem-templates-")),
			workspaces: () => [],
			language: () => "en",
		});

	it("are saved, changed in their own file and deleted, each shown first", async () => {
		const templates = await store();
		const { run, asked } = context({ templates });
		await run("template_save", { name: "Report", markdown: "# {title}\n\n## Risks\n" });
		const saved = await templates.find("Report");
		expect(await readFile(saved?.path ?? "", "utf8")).toContain("## Risks");
		await run("template_save", { template: "report", markdown: "# {title}\n\n## Costs\n" });
		expect(asked[1]?.preview).toContain("-## Risks");
		expect(asked[1]?.preview).toContain("+## Costs");
		const changed = await templates.find("Report");
		expect(changed?.path).toBe(saved?.path);
		expect(await readFile(changed?.path ?? "", "utf8")).toContain("## Costs");
		await run("template_delete", { template: "Report" });
		expect((await templates.list()).filter((each) => each.path !== null)).toEqual([]);
		expect(asked.every((request) => request.everyTime === true)).toBe(true);
	});

	it("are not touched by a name that only looks like theirs, nor when refused", async () => {
		const templates = await store();
		const saved = await templates.save("personal", "Weekly report", "# x\n");
		await writeFile(saved.path as string, "# x\n");
		const { run, asked } = context({ templates, approved: false });
		expect(await run("template_delete", { template: "report" })).toContain("There is no template");
		expect(asked).toEqual([]);
		await run("template_delete", { template: saved.id });
		expect(await readFile(saved.path as string, "utf8")).toBe("# x\n");
		const [builtin] = (await templates.list()).filter((each) => each.path === null);
		expect(await run("template_delete", { template: builtin?.id })).toContain("cannot be deleted");
	});
});
