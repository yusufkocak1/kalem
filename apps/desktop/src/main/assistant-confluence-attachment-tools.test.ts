import { describe, expect, it, vi } from "vitest";
import { stringsFor } from "../shared/i18n.js";

vi.mock("electron", () => ({ ipcMain: { handle: () => {} } }));

const { runTool } = await import("./assistant-tools.js");
await import("./assistant-confluence-tools.js");
await import("./assistant-confluence-more-tools.js");
const { applyTextEdits } = await import("./assistant-confluence-attachment-tools.js");
type ToolContext = import("./assistant-tools.js").ToolContext;
type ApprovalRequest = import("../shared/tool-protocol.js").ApprovalRequest;

function fakeConfluence() {
	const uploads: { page: string; name: string; type: string; text: string }[] = [];
	const deleted: string[] = [];
	const client = {
		site: "https://wiki.example.com",
		cloud: false,
		page: async (id: string) => ({
			page: { id, title: "Plan", webUrl: `https://wiki.example.com/pages/${id}` },
			storage: "",
		}),
		attachments: async () => [
			{
				id: "7",
				name: "notlar.md",
				size: 20,
				mediaType: "text/markdown",
				modified: null,
				author: "",
				version: 3,
			},
			{
				id: "8",
				name: "rapor.pdf",
				size: 100,
				mediaType: "application/pdf",
				modified: null,
				author: "",
				version: 1,
			},
		],
		attachment: async () => new Response("# Notlar\nOnay 2 gün.\n"),
		async attach(page: string, name: string, type: string, bytes: Uint8Array) {
			uploads.push({ page, name, type, text: new TextDecoder().decode(bytes) });
		},
		async deleteAttachment(id: string) {
			deleted.push(id);
		},
	};
	return { client, uploads, deleted };
}

function context(confluence: unknown, approved = true) {
	const asked: Omit<ApprovalRequest, "id" | "chatId" | "scopes">[] = [];
	const ctx = {
		chatId: "c",
		t: stringsFor("en"),
		excluded: new Set<string>(),
		settings: () => ({ assistantToolPolicies: {} }),
		confluence: null,
		jira: null,
		jiraClient: null,
		confluenceClient: confluence,
		connections: null,
		workspace: null,
		templates: null,
		document: null,
		step: () => {},
		emit: () => {},
		approve: async (request: Omit<ApprovalRequest, "id" | "chatId" | "scopes">) => {
			asked.push(request);
			return { approved, scope: "once" };
		},
		readExternal: false,
	} as unknown as ToolContext;
	return { ctx, asked };
}

describe("applyTextEdits", () => {
	it("applies edits in order and refuses missing or repeated text", () => {
		expect(applyTextEdits("a b c", [{ oldText: "b", newText: "B" }])).toBe("a B c");
		expect(applyTextEdits("a b", [{ oldText: "x", newText: "y" }])).toEqual({
			error: "Edit 1: old_text was not found in the file.",
		});
		expect(applyTextEdits("a a", [{ oldText: "a", newText: "b" }])).toHaveProperty("error");
	});
});

describe("confluence_upload_attachment", () => {
	it("attaches text the model wrote after asking", async () => {
		const { client, uploads } = fakeConfluence();
		const { ctx, asked } = context(client);
		const result = await runTool(
			"confluence_upload_attachment",
			{ page_id: "42", name: "veri.csv", content: "a,b\n1,2" },
			ctx,
		);
		expect(asked[0]?.title).toBe("Attach “veri.csv” to the Confluence page “Plan”");
		expect(uploads).toEqual([{ page: "42", name: "veri.csv", type: "text/csv", text: "a,b\n1,2" }]);
		expect(result.text).toContain('Attached "veri.csv"');
	});

	it("does not overwrite an attachment unless asked to", async () => {
		const { client, uploads } = fakeConfluence();
		const { ctx } = context(client);
		const refused = await runTool(
			"confluence_upload_attachment",
			{ page_id: "42", name: "notlar.md", content: "x" },
			ctx,
		);
		expect(refused.text).toContain("replace");
		expect(uploads).toHaveLength(0);
		await runTool(
			"confluence_upload_attachment",
			{ page_id: "42", name: "notlar.md", content: "x", replace: true },
			ctx,
		);
		expect(uploads[0]?.type).toBe("text/markdown");
	});

	it("sends nothing when the user says no", async () => {
		const { client, uploads } = fakeConfluence();
		const { ctx } = context(client, false);
		const result = await runTool(
			"confluence_upload_attachment",
			{ page_id: "42", name: "a.txt", content: "x" },
			ctx,
		);
		expect(result.text).toContain("did not allow");
		expect(uploads).toHaveLength(0);
	});
});

describe("confluence_edit_attachment", () => {
	it("uploads the edited text as a new version, showing the diff", async () => {
		const { client, uploads } = fakeConfluence();
		const { ctx, asked } = context(client);
		const result = await runTool(
			"confluence_edit_attachment",
			{ page_id: "42", name: "notlar", edits: [{ old_text: "2 gün", new_text: "1 gün" }] },
			ctx,
		);
		expect(asked[0]?.preview).toContain("-Onay 2 gün.");
		expect(asked[0]?.preview).toContain("+Onay 1 gün.");
		expect(uploads[0]).toEqual({
			page: "42",
			name: "notlar.md",
			type: "text/markdown",
			text: "# Notlar\nOnay 1 gün.\n",
		});
		expect(result.text).toContain("version 4");
	});

	it("refuses a binary attachment", async () => {
		const { client, uploads } = fakeConfluence();
		const { ctx } = context(client);
		const result = await runTool(
			"confluence_edit_attachment",
			{ page_id: "42", name: "rapor.pdf", content: "x" },
			ctx,
		);
		expect(result.text).toContain("not a text file");
		expect(uploads).toHaveLength(0);
	});
});

describe("confluence_delete_attachment", () => {
	it("deletes the named attachment after asking", async () => {
		const { client, deleted } = fakeConfluence();
		const { ctx, asked } = context(client);
		await runTool("confluence_delete_attachment", { page_id: "42", name: "rapor.pdf" }, ctx);
		expect(asked[0]?.title).toBe("Delete “rapor.pdf” from the Confluence page “Plan”");
		expect(deleted).toEqual(["8"]);
	});
});
