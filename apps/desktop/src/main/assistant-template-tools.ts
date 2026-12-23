/**
 * The tools that let the assistant keep the user's document templates when
 * asked ("make a template of this", "add a Risks section to our analysis
 * template"): save a new one, change one, delete one. The user sees what is
 * written before it is, every time: these are files, some of them the team's.
 */
import { format } from "../shared/i18n.js";
import { foldSearch } from "../shared/settings-schema.js";
import type { TemplateInfo } from "../shared/templates.js";
import { renamed } from "../shared/templates.js";
import { diffPreview } from "./assistant-confluence-attachment-tools.js";
import type { KalemTool, ToolContext } from "./assistant-tools.js";
import { registerTools } from "./assistant-tools.js";
import type { TemplateStore } from "./templates.js";

const text = (input: Record<string, unknown>, key: string): string =>
	typeof input[key] === "string" ? (input[key] as string) : "";

/** The template named exactly, by id or name: a change is never made to one that only looks like it. */
async function exact(
	ctx: ToolContext,
	wanted: string,
): Promise<{ found: TemplateInfo | undefined; all: readonly TemplateInfo[] }> {
	const all = await (ctx.templates as TemplateStore).list();
	const found =
		all.find((each) => each.id === wanted.trim()) ??
		all.find((each) => foldSearch(each.name.trim()) === foldSearch(wanted.trim()));
	return { found, all };
}

const missing = (wanted: string, all: readonly TemplateInfo[]): string =>
	`There is no template "${wanted}". Templates: ${all.map((each) => each.name).join(", ")}.`;

const failure = (error: unknown): string =>
	`It did not work: ${error instanceof Error ? error.message : String(error)}`;

async function allowed(
	ctx: ToolContext,
	tool: string,
	title: string,
	path: string | null,
	preview: string,
	reason: string,
): Promise<boolean> {
	const answer = await ctx.approve({
		tool,
		risk: "document",
		permission: "templates",
		title,
		lines: path === null ? [] : [path],
		...(preview === "" ? {} : { preview }),
		everyTime: true,
		...(reason === "" ? {} : { reason: reason.slice(0, 300) }),
	});
	return answer.approved;
}

const REFUSED = "The user did not allow it: nothing changed. Do not try again unless they ask.";

const TOOLS: readonly KalemTool[] = [
	{
		definition: {
			name: "template_save",
			description:
				"Keeps a document template, or changes one: give `template` (id or name) to change it, or leave it out to make one with `name` and `markdown`. Read a template with analysis_template before changing it and give its whole new Markdown. Headings in its front matter's `required` list must be in documents made from it; <!-- guide: … --> comments say how to fill a section. The user sees it first, every time. The built-in templates cannot be changed: save a copy under a new name.",
			parameters: {
				type: "object",
				properties: {
					template: { type: "string", description: "To change one: its id or name." },
					name: { type: "string" },
					markdown: { type: "string", description: "The whole template." },
					where: {
						type: "string",
						enum: ["personal", "workspace"],
						description:
							"For a new one: the user's own (personal), or the team's, in the open folder.",
					},
					reason: { type: "string", description: "Why, in a few words, in the user's language." },
				},
				required: [],
			},
		},
		risk: "document",
		available: (ctx) => ctx.templates !== null,
		async run(input, ctx) {
			const store = ctx.templates as TemplateStore;
			const wanted = text(input, "template");
			const name = text(input, "name").trim().slice(0, 120);
			const markdown = text(input, "markdown");
			const reason = text(input, "reason").trim();
			const { found, all } = await exact(ctx, wanted);
			if (wanted.trim() !== "" && found === undefined) return missing(wanted, all);
			const taken =
				name === ""
					? undefined
					: all.find((each) => foldSearch(each.name.trim()) === foldSearch(name.trim()));
			if (taken !== undefined && taken.id !== found?.id)
				return `There is a template "${taken.name}" already: change it with template "${taken.id}", or give another name.`;
			try {
				if (found === undefined) {
					if (name === "" || markdown.trim() === "")
						return "Give the new template a name and its markdown.";
					const where = input.where === "workspace" ? "workspace" : "personal";
					const body = renamed(markdown, name);
					if (
						!(await allowed(
							ctx,
							"template_save",
							format(ctx.t.approvalTemplateAdd, name),
							null,
							diffPreview("", body),
							reason,
						))
					)
						return REFUSED;
					const saved = await store.save(where, name, body);
					ctx.step({ tool: "template_save", detail: saved.name });
					return `Saved the template "${saved.name}" (id ${saved.id}).`;
				}
				if (found.path === null)
					return "A built-in template cannot be changed: save a copy of it under a new name (leave out template).";
				const before = (await store.read(found.id)).text;
				const body = renamed(markdown.trim() === "" ? before : markdown, name || found.name);
				if (body === before) return "Nothing to change: the template is already so.";
				if (
					!(await allowed(
						ctx,
						"template_save",
						format(ctx.t.approvalTemplateChange, found.name),
						found.path,
						diffPreview(before, body),
						reason,
					))
				)
					return REFUSED;
				if ((await store.read(found.id)).text !== before)
					return "The template was changed meanwhile: read it again with analysis_template, then change it.";
				const saved = await store.write(found.id, body);
				ctx.step({ tool: "template_save", detail: saved.name });
				return `Changed the template "${saved.name}".`;
			} catch (error) {
				return failure(error);
			}
		},
	},
	{
		definition: {
			name: "template_delete",
			description:
				"Deletes a document template's file, by id or name; the user is asked every time. The built-in templates cannot be deleted.",
			parameters: {
				type: "object",
				properties: {
					template: { type: "string" },
					reason: { type: "string", description: "Why, in a few words, in the user's language." },
				},
				required: ["template"],
			},
		},
		risk: "document",
		available: (ctx) => ctx.templates !== null,
		async run(input, ctx) {
			const wanted = text(input, "template");
			const { found, all } = await exact(ctx, wanted);
			if (found === undefined) return missing(wanted, all);
			if (found.path === null) return "A built-in template cannot be deleted.";
			const title = format(ctx.t.approvalTemplateDelete, found.name);
			if (
				!(await allowed(
					ctx,
					"template_delete",
					title,
					found.path,
					"",
					text(input, "reason").trim(),
				))
			)
				return REFUSED;
			try {
				await (ctx.templates as TemplateStore).remove(found.id);
			} catch (error) {
				return failure(error);
			}
			ctx.step({ tool: "template_delete", detail: found.name });
			return `Deleted the template "${found.name}".`;
		},
	},
];

registerTools(TOOLS);
