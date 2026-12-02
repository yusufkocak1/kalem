/**
 * The installed extensions' settings for the assistant: find them by words
 * ("terminal font size") and change them, the user asked first. A change
 * reaches the extension's panes at once, as one made in Settings does.
 */
import type { ExtensionSetting, SettingValue } from "../shared/extensions.js";
import { pagePermission } from "../shared/settings-pages.js";
import { foldSearch } from "../shared/settings-schema.js";
import type { ExtensionSettingsInfo, KalemTool } from "./assistant-tools.js";
import { registerTools } from "./assistant-tools.js";

const text = (input: Record<string, unknown>, key: string): string =>
	typeof input[key] === "string" ? (input[key] as string) : "";

const shown = (value: unknown): string => JSON.stringify(value) ?? "null";

/** What a setting takes, as the model reads it. */
function takes(setting: ExtensionSetting): string {
	if (setting.values !== undefined && setting.values.length > 0)
		return `one of: ${setting.values.map((choice) => (choice.title === choice.value ? shown(choice.value) : `${shown(choice.value)} (${choice.title})`)).join(", ")}`;
	return setting.type === "number"
		? "a number"
		: setting.type === "boolean"
			? "true or false"
			: "text";
}

function settingLine(extension: ExtensionSettingsInfo, setting: ExtensionSetting): string {
	const value = extension.values[setting.key] ?? setting.default;
	const about = setting.description === "" ? "" : ` (${setting.description})`;
	return `  - ${setting.key}: "${setting.title}"${about} = ${shown(value)}; default ${shown(setting.default)}; ${takes(setting)}`;
}

function extensionBlock(
	extension: ExtensionSettingsInfo,
	settings: readonly ExtensionSetting[],
): string {
	const state = extension.enabled ? "" : " [turned off]";
	return [
		`- ${extension.id} "${extension.name}"${state}:`,
		...settings.map((setting) => settingLine(extension, setting)),
	].join("\n");
}

/** How well words name an extension's setting: 0 when one of them is nowhere. */
function score(
	words: readonly string[],
	extension: ExtensionSettingsInfo,
	setting: ExtensionSetting,
): number {
	const own = foldSearch(`${setting.key} ${setting.title} ${setting.description}`);
	const of = foldSearch(`${extension.id} ${extension.name}`);
	let total = 0;
	for (const word of words) {
		if (own.includes(word)) total += 2;
		else if (of.includes(word)) total += 1;
		else return 0;
	}
	return total;
}

/** The value meant for a setting, as given or as text ("16", "true"); `null` when it takes no such value. */
export function settingValue(setting: ExtensionSetting, raw: unknown): SettingValue | null {
	if (setting.type === "number") {
		const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
		return typeof value === "number" && Number.isFinite(value) ? value : null;
	}
	if (setting.type === "boolean") {
		if (typeof raw === "boolean") return raw;
		return raw === "true" ? true : raw === "false" ? false : null;
	}
	if (setting.values !== undefined && setting.values.length > 0) {
		const folded = foldSearch(String(raw));
		const choice =
			setting.values.find((known) => known.value === raw) ??
			setting.values.find(
				(known) => foldSearch(known.value) === folded || foldSearch(known.title) === folded,
			);
		return choice?.value ?? null;
	}
	if (typeof raw === "string") return raw.slice(0, 2000);
	return typeof raw === "number" || typeof raw === "boolean" ? String(raw) : null;
}

export function findExtension(
	extensions: readonly ExtensionSettingsInfo[],
	name: string,
): ExtensionSettingsInfo | undefined {
	const folded = foldSearch(name);
	return (
		extensions.find((extension) => extension.id === name) ??
		extensions.find(
			(extension) =>
				foldSearch(extension.name) === folded ||
				foldSearch(extension.id.split(".").pop() ?? "") === folded,
		)
	);
}

const TOOLS: readonly KalemTool[] = [
	{
		definition: {
			name: "extension_settings_find",
			description:
				'Finds the installed extensions\' settings by words ("terminal font size", "jenkins url"): each extension\'s id and each setting\'s key, title, current value, default and what it takes. Empty words list them all. Change them with extension_settings_set.',
			parameters: {
				type: "object",
				properties: { query: { type: "string" } },
				required: [],
			},
		},
		risk: "read",
		available: (ctx) => ctx.extensions != null,
		async run(input, ctx) {
			if (ctx.extensions == null) return "No extensions here.";
			const query = text(input, "query");
			ctx.step({ tool: "extension_settings_find", detail: query });
			const extensions = await ctx.extensions.list();
			const words = foldSearch(query)
				.split(/\s+/)
				.filter((word) => word !== "");
			const blocks: { score: number; text: string }[] = [];
			for (const extension of extensions) {
				const scored = extension.settings
					.map((setting) => ({
						setting,
						score: words.length === 0 ? 1 : score(words, extension, setting),
					}))
					.filter((found) => found.score > 0)
					.sort((a, b) => b.score - a.score);
				if (scored.length === 0) continue;
				blocks.push({
					score: scored[0]?.score ?? 0,
					text: extensionBlock(
						extension,
						scored.map((found) => found.setting),
					),
				});
			}
			if (blocks.length === 0) {
				const withSettings = extensions.filter((extension) => extension.settings.length > 0);
				return withSettings.length === 0
					? "No installed extension has settings."
					: `No extension setting matches "${query}". Extensions with settings: ${withSettings.map((extension) => `${extension.id} "${extension.name}"`).join(", ")}.`;
			}
			return blocks
				.sort((a, b) => b.score - a.score)
				.map((block) => block.text)
				.join("\n");
		},
	},
	{
		definition: {
			name: "extension_settings_set",
			description:
				"Changes an installed extension's settings (the terminal's font size, a server address…); the user is asked first. Give the extension's id and each setting's key (from extension_settings_find) with its new value. The extension sees the change at once.",
			parameters: {
				type: "object",
				properties: {
					extension: { type: "string", description: "The extension's id, e.g. kalem.terminal." },
					changes: {
						type: "array",
						items: {
							type: "object",
							properties: { key: { type: "string" }, value: {} },
							required: ["key", "value"],
						},
					},
					reason: { type: "string", description: "Why, in a few words, in the user's language." },
				},
				required: ["extension", "changes"],
			},
		},
		risk: "ui",
		available: (ctx) => ctx.extensions != null,
		async run(input, ctx) {
			if (ctx.extensions == null) return "No extensions here.";
			const extensions = await ctx.extensions.list();
			const extension = findExtension(extensions, text(input, "extension"));
			if (extension === undefined)
				return `No installed extension "${text(input, "extension")}". Find it with extension_settings_find.`;
			const changes = Array.isArray(input.changes) ? input.changes : [];
			const wanted: { key: string; value: SettingValue; line: string }[] = [];
			const problems: string[] = [];
			for (const raw of changes.slice(0, 20)) {
				const change = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
					string,
					unknown
				>;
				const setting = extension.settings.find((known) => known.key === change.key);
				if (setting === undefined) {
					problems.push(`${String(change.key)}: no such setting of ${extension.id}`);
					continue;
				}
				const value = settingValue(setting, change.value);
				if (value === null) {
					problems.push(
						`${setting.key}: ${shown(change.value)} is not what it takes (${takes(setting)})`,
					);
					continue;
				}
				const now = extension.values[setting.key] ?? setting.default;
				if (value === now) continue;
				wanted.push({
					key: setting.key,
					value,
					line: `${extension.name} › ${setting.title}: ${shown(now)} → ${shown(value)}`,
				});
			}
			const lines = wanted.map((change) => change.line);
			let outcome = "";
			if (wanted.length > 0) {
				const answer = await ctx.approve({
					tool: "extension_settings_set",
					risk: "ui",
					permission: pagePermission("extensions"),
					title: ctx.t.approvalSettings,
					lines,
					...(text(input, "reason") === "" ? {} : { reason: text(input, "reason").slice(0, 300) }),
				});
				if (!answer.approved) {
					outcome = `The user did not allow: ${lines.join("; ")}. Do not try again.`;
				} else {
					for (const change of wanted)
						await ctx.extensions.set(extension.id, change.key, change.value);
					ctx.step({ tool: "extension_settings_set", detail: lines.join("; ") });
					outcome = `Changed: ${lines.join("; ")}.${extension.enabled ? "" : " The extension is turned off; it uses them once turned on."}`;
				}
			}
			return [
				outcome,
				problems.length > 0 ? `Not changed: ${problems.join("; ")}.` : "",
				wanted.length + problems.length === 0
					? "Nothing to change: the settings already have these values."
					: "",
			]
				.filter((line) => line !== "")
				.join("\n");
		},
	},
];

registerTools(TOOLS);
