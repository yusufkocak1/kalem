/**
 * The assistant's Confluence attachment writes: a file uploaded to a page
 * (text it writes or a workspace file), a text attachment edited in place
 * as its new version, and an attachment deleted. Each is asked every time.
 */
import type { ConfluenceAttachment } from "../shared/bridge.js";
import { format } from "../shared/i18n.js";
import { attachmentKind, looksLikeText, sizeText } from "../shared/jira-attachment-text.js";
import { diffText } from "../shared/text-diff.js";
import { findConfluenceAttachment } from "./assistant-confluence-more-tools.js";
import { pageIdOf } from "./assistant-confluence-tools.js";
import type { KalemTool, ToolContext } from "./assistant-tools.js";
import { registerTools } from "./assistant-tools.js";
import { downloadBytes, MAX_ATTACHMENT_BYTES } from "./attachment-reading.js";
import { localFileName, MAX_UPLOAD_MB, mediaTypeOf } from "./confluence-attachments.js";
import type { ConfluenceClient } from "./confluence-client.js";
import type { Workspace } from "./workspace-tools.js";

const REFUSED = "The user did not allow it: nothing was sent. Do not try again unless they ask.";

const NO_PAGE = "Give a page id (or the page's address).";

const MAX_PREVIEW = 6000;

const text = (input: Record<string, unknown>, key: string): string =>
	typeof input[key] === "string" ? (input[key] as string).trim() : "";

const clientOf = (ctx: ToolContext): ConfluenceClient => ctx.confluenceClient as ConfluenceClient;

const connected = (ctx: ToolContext): boolean => ctx.confluenceClient !== null;

const clip = (value: string): string =>
	value.length > MAX_PREVIEW ? `${value.slice(0, MAX_PREVIEW)}\n…` : value;

export interface TextEdit {
	readonly oldText: string;
	readonly newText: string;
}

export function editsOf(raw: unknown): TextEdit[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((item) => {
		if (typeof item !== "object" || item === null) return [];
		const { old_text: oldText, new_text: newText } = item as Record<string, unknown>;
		return typeof oldText === "string" && oldText !== "" && typeof newText === "string"
			? [{ oldText, newText }]
			: [];
	});
}

/** The text with every edit applied in order; why not when one does not occur exactly once. */
export function applyTextEdits(
	source: string,
	edits: readonly TextEdit[],
): string | { error: string } {
	let result = source;
	for (const [index, edit] of edits.entries()) {
		const at = result.indexOf(edit.oldText);
		if (at === -1) return { error: `Edit ${index + 1}: old_text was not found in the file.` };
		if (result.indexOf(edit.oldText, at + 1) !== -1) {
			return {
				error: `Edit ${index + 1}: old_text occurs more than once; include more of the text around it.`,
			};
		}
		result = result.slice(0, at) + edit.newText + result.slice(at + edit.oldText.length);
	}
	return result;
}

/** A change as the approval card shows it. */
export function diffPreview(before: string, after: string): string {
	const diff = diffText(before, after, 2);
	return clip(
		diff.hunks
			.map((hunk) =>
				[
					`@@ ${hunk.heading === "" ? "" : `${hunk.heading} `}@@`,
					...hunk.rows.map((row) => `${row.kind}${row.text}`),
				].join("\n"),
			)
			.join("\n"),
	);
}

const isEditable = (file: ConfluenceAttachment): boolean =>
	attachmentKind(file.name, file.mediaType) === "text";

const TOOLS: readonly KalemTool[] = [
	{
		definition: {
			name: "confluence_upload_attachment",
			description:
				"Attaches a file to a Confluence page: either `content` (text you write: Markdown, CSV, JSON, XML, a draw.io or PlantUML source…) under `name`, or `path`, a file of the user's workspace (any type, pictures and documents too). A name the page already has is refused unless `replace` is true: then it becomes that attachment's new version. The user is asked every time.",
			parameters: {
				type: "object",
				properties: {
					page_id: { type: "string", description: "The page id (or its address)." },
					name: {
						type: "string",
						description: "The attachment's file name; with `path`, the file's own name by default.",
					},
					content: { type: "string", description: "The file's text." },
					path: { type: "string", description: "A file of the workspace to upload." },
					replace: {
						type: "boolean",
						description: "Upload as a new version of the page's attachment of the same name.",
					},
				},
				required: ["page_id"],
			},
		},
		risk: "external",
		available: connected,
		async run(input, ctx) {
			const id = pageIdOf(input);
			if (id === null) return NO_PAGE;
			const path = text(input, "path");
			const content = typeof input.content === "string" ? input.content : null;
			if ((path === "") === (content === null)) return "Give either `content` or `path`, not both.";
			let bytes: Uint8Array;
			let name = text(input, "name");
			if (path !== "") {
				if (ctx.workspace === null)
					return "No workspace is open: give the file's text as `content`.";
				const file = await (ctx.workspace as Workspace).fileBytes(
					path,
					MAX_UPLOAD_MB * 1024 * 1024,
				);
				if (typeof file === "string") return file;
				bytes = file.bytes;
				if (name === "") name = file.name;
			} else {
				if (name === "") return "Give the attachment's file name.";
				bytes = new TextEncoder().encode(content as string);
			}
			name = localFileName(name);
			const confluence = clientOf(ctx);
			const [page, files] = await Promise.all([confluence.page(id), confluence.attachments(id)]);
			const existing = files.find((file) => file.name === name);
			if (existing !== undefined && input.replace !== true) {
				return `Page ${id} already has an attachment named "${name}". Set replace to true to upload a new version of it, or choose another name.`;
			}
			const type = existing?.mediaType || mediaTypeOf(name);
			const answer = await ctx.approve({
				tool: "confluence_upload_attachment",
				risk: "external",
				permission: "confluence",
				title: format(
					existing === undefined
						? ctx.t.approvalConfluenceAttach
						: ctx.t.approvalConfluenceAttachVersion,
					page.page.title,
					name,
				),
				lines: [page.page.webUrl, `${type}, ${sizeText(bytes.length)}`],
				...(content !== null || looksLikeText(bytes)
					? { preview: clip(content ?? new TextDecoder().decode(bytes.slice(0, MAX_PREVIEW))) }
					: {}),
			});
			if (!answer.approved) return REFUSED;
			await confluence.attach(id, name, type, bytes);
			ctx.step({ tool: "confluence_upload_attachment", detail: `${page.page.title} · ${name}` });
			return `${existing === undefined ? "Attached" : "Uploaded a new version of"} "${name}" (${sizeText(bytes.length)}) ${existing === undefined ? "to" : "on"} "${page.page.title}" (${page.page.webUrl}).`;
		},
	},
	{
		definition: {
			name: "confluence_edit_attachment",
			description:
				"Edits a text attachment of a Confluence page (txt, md, csv, json, xml, yaml, code, a draw.io or PlantUML source…) and uploads the result as its new version. Give `edits`, each `old_text` occurring exactly once and replaced by `new_text` in order, or `content` to replace the whole text. Read it first with confluence_get_attachment. The user sees the change and is asked every time.",
			parameters: {
				type: "object",
				properties: {
					page_id: { type: "string", description: "The page id (or its address)." },
					name: { type: "string", description: "The attachment's file name (or id)." },
					edits: {
						type: "array",
						items: {
							type: "object",
							properties: {
								old_text: { type: "string" },
								new_text: { type: "string" },
							},
							required: ["old_text", "new_text"],
						},
					},
					content: { type: "string", description: "The whole new text, in place of `edits`." },
				},
				required: ["page_id", "name"],
			},
		},
		risk: "external",
		available: connected,
		async run(input, ctx) {
			const id = pageIdOf(input);
			if (id === null) return NO_PAGE;
			const edits = editsOf(input.edits);
			const content = typeof input.content === "string" ? input.content : null;
			if ((edits.length === 0) === (content === null)) return "Give either `edits` or `content`.";
			ctx.readExternal = true;
			const confluence = clientOf(ctx);
			const [page, files] = await Promise.all([confluence.page(id), confluence.attachments(id)]);
			const file = findConfluenceAttachment(files, text(input, "name"));
			if (typeof file === "string") return file;
			if (!isEditable(file)) {
				return `${file.name} is not a text file: it cannot be edited here. Upload a new version with confluence_upload_attachment and a workspace file.`;
			}
			if (file.size !== null && file.size > MAX_ATTACHMENT_BYTES)
				return `${file.name} is too large to edit here.`;
			const response = await confluence.attachment(id, file.name);
			if (response === null) return `${file.name} could not be downloaded.`;
			const bytes = await downloadBytes(response, file.name, sizeText);
			if (typeof bytes === "string") return bytes;
			const before = new TextDecoder("utf-8").decode(bytes);
			const bom = before.startsWith("\uFEFF") ? "\uFEFF" : "";
			const source = before.slice(bom.length);
			const after = content ?? applyTextEdits(source, edits);
			if (typeof after !== "string") return `${after.error} Nothing was changed.`;
			if (after === source) return `The edits leave ${file.name} as it is: nothing was uploaded.`;
			const answer = await ctx.approve({
				tool: "confluence_edit_attachment",
				risk: "external",
				permission: "confluence",
				title: format(ctx.t.approvalConfluenceAttachVersion, page.page.title, file.name),
				lines: [page.page.webUrl],
				preview: diffPreview(source, after),
			});
			if (!answer.approved) return REFUSED;
			await confluence.attach(
				id,
				file.name,
				file.mediaType || mediaTypeOf(file.name),
				new TextEncoder().encode(bom + after),
			);
			ctx.step({ tool: "confluence_edit_attachment", detail: `${page.page.title} · ${file.name}` });
			return `Uploaded the edited "${file.name}" as version ${file.version + 1} on "${page.page.title}".`;
		},
	},
	{
		definition: {
			name: "confluence_delete_attachment",
			description:
				"Deletes an attachment of a Confluence page (to the space's trash, from where an admin can restore it). The user is asked every time.",
			parameters: {
				type: "object",
				properties: {
					page_id: { type: "string", description: "The page id (or its address)." },
					name: { type: "string", description: "The attachment's file name (or id)." },
				},
				required: ["page_id", "name"],
			},
		},
		risk: "external",
		available: connected,
		async run(input, ctx) {
			const id = pageIdOf(input);
			if (id === null) return NO_PAGE;
			const confluence = clientOf(ctx);
			const [page, files] = await Promise.all([confluence.page(id), confluence.attachments(id)]);
			const file = findConfluenceAttachment(files, text(input, "name"));
			if (typeof file === "string") return file;
			const answer = await ctx.approve({
				tool: "confluence_delete_attachment",
				risk: "external",
				permission: "confluence",
				title: format(ctx.t.approvalConfluenceAttachDelete, page.page.title, file.name),
				lines: [
					page.page.webUrl,
					[file.mediaType, sizeText(file.size)].filter((part) => part !== "").join(", "),
				],
			});
			if (!answer.approved) return REFUSED;
			await confluence.deleteAttachment(file.id);
			ctx.step({
				tool: "confluence_delete_attachment",
				detail: `${page.page.title} · ${file.name}`,
			});
			return `Deleted "${file.name}" from "${page.page.title}".`;
		},
	},
];

registerTools(TOOLS);
