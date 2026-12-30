import type { Settings } from "./bridge.js";
import { DEFAULT_SETTINGS } from "./bridge.js";
import type { Strings } from "./i18n.js";
import { format } from "./i18n.js";
import type { SettingCategory } from "./settings-schema.js";
import { resettable, SETTING_DEFS } from "./settings-schema.js";

/**
 * The pages of the Settings window, in groups: what a setting is about (the
 * app as a whole, the window's look, the document, the assistant, the
 * services it connects to). A setting's category stays what the assistant's
 * permissions name (`settings:appearance`): the pages only arrange the
 * window, so what the user always allowed is kept.
 */
export type SettingPage =
	| "general"
	| "shortcuts"
	| "interface"
	| "panels"
	| "writing"
	| "typography"
	| "page"
	| "templates"
	| "assistant"
	| "assistantTools"
	| "memory"
	| "modes"
	| "teams"
	| "mcp"
	| "connections"
	| "extensions";

type StringKey = keyof Strings;

export interface SettingGroup {
	/** Its heading in the list at the left; `null` for pages that stand on their own. */
	readonly label: StringKey | null;
	readonly pages: readonly SettingPage[];
}

/** The list at the left, in groups. */
export const SETTING_GROUPS: readonly SettingGroup[] = [
	{ label: null, pages: ["general", "shortcuts"] },
	{ label: "settingsCatAppearance", pages: ["interface", "panels"] },
	{ label: "settingsGroupDocument", pages: ["writing", "typography", "page", "templates"] },
	{
		label: "settingsCatAssistant",
		pages: ["assistant", "assistantTools", "memory", "modes", "teams", "mcp"],
	},
	{ label: null, pages: ["connections", "extensions"] },
];

export const SETTING_PAGES: readonly SettingPage[] = SETTING_GROUPS.flatMap((group) => group.pages);

/** The page of a category's settings, unless one is put elsewhere (`MOVED`). */
const CATEGORY_PAGE: Readonly<Record<SettingCategory, SettingPage>> = {
	appearance: "interface",
	typography: "typography",
	editor: "writing",
	panels: "panels",
	assistant: "assistant",
	modes: "modes",
	connections: "connections",
	page: "page",
	templates: "templates",
	system: "general",
};

/** Settings shown on another page than their category's: where a person looks for them. */
const MOVED: Partial<Record<keyof Settings, SettingPage>> = {
	// The app as a whole, not its look.
	language: "general",
	shortcuts: "shortcuts",
	// How the document is shown on the screen, with how it is written.
	zoom: "writing",
	fullWidth: "writing",
	lineNumbers: "writing",
	codeLineNumbers: "writing",
	documentMap: "writing",
	typewriterScroll: "writing",
	// Saving to Confluence is set up with Confluence.
	confluenceReviewBeforeSave: "connections",
	confluenceFetch: "connections",
	confluenceFetchMinutes: "connections",
	// The assistant's panel takes a side as the other panels do: it is set up with them.
	assistant: "panels",
	assistantPlace: "panels",
	assistantWidth: "panels",
	assistantHeight: "panels",
	assistantMcpServers: "mcp",
	assistantPermissions: "assistantTools",
	assistantToolPolicies: "assistantTools",
	assistantApprovals: "assistantTools",
	copilotTools: "assistantTools",
	assistantEditReview: "assistantTools",
	// What the assistant knows before it is asked.
	assistantDocumentAuto: "memory",
	assistantContext: "memory",
	assistantMemory: "memory",
	assistantEnvironments: "memory",
	assistantEnvironment: "memory",
	assistantMcpOff: "mcp",
	assistantOrchestration: "teams",
};

/** The page a setting is shown on. */
export function pageOf(key: keyof Settings): SettingPage {
	const moved = MOVED[key];
	if (moved !== undefined) return moved;
	const category = SETTING_DEFS.find((def) => def.key === key)?.category;
	return category === undefined ? "general" : CATEGORY_PAGE[category];
}

/** The group a page is in. */
export const groupOf = (page: SettingPage): SettingGroup =>
	SETTING_GROUPS.find((group) => group.pages.includes(page)) ??
	(SETTING_GROUPS.at(-1) as SettingGroup);

const PAGE_LABELS: Readonly<Record<SettingPage, StringKey>> = {
	general: "settingsPageGeneral",
	shortcuts: "settingsPageShortcuts",
	interface: "settingsPageInterface",
	panels: "settingsCatPanels",
	writing: "settingsCatEditor",
	typography: "settingsCatTypography",
	page: "settingsCatPage",
	templates: "settingsPageTemplates",
	assistant: "settingsPageService",
	assistantTools: "settingsPageTools",
	memory: "settingsPageMemory",
	modes: "settingsPageModes",
	teams: "teamSettingsTitle",
	mcp: "mcpTitle",
	connections: "settingsCatConnections",
	extensions: "settingsPageExtensions",
};

/** What is shown on a page together: a setting's row, or a block drawn by a part of its own (`#name`). */
export interface PagePart {
	/** Its heading; none for the page's own first part. */
	readonly label?: StringKey;
	/** Closed until opened: for settings that are seldom changed. */
	readonly advanced?: true;
	/** Framed on its own, as each service is. */
	readonly card?: true;
	readonly items: readonly (keyof Settings | `#${string}`)[];
}

/**
 * How each page is laid out, from what is looked for most to what is seldom
 * changed. What a page has and is not named here comes at the end of its
 * first part, so no setting is left out.
 */
export const PAGE_PARTS: Partial<Record<SettingPage, readonly PagePart[]>> = {
	general: [
		{ items: ["language", "restoreSession", "confirmClose", "tray", "checkUpdates"] },
		{ label: "settingsTransfer", items: ["#transfer"] },
	],
	shortcuts: [{ items: ["#shortcuts"] }],
	interface: [
		{ items: ["theme", "#palette", "accentSource"] },
		{ label: "settingsPartWindow", items: ["density", "ribbonSimple"] },
		{ advanced: true, items: ["tabsInTitleBar", "windowMaterial"] },
	],
	panels: [
		{ items: ["#panes", "assistant", "profilesSideBySide"] },
		{
			advanced: true,
			items: [
				"navigation",
				"sidePane",
				"navigationWidth",
				"rightDock",
				"rightPane",
				"rightWidth",
				"bottomDock",
				"bottomPane",
				"bottomHeight",
				"assistantWidth",
				"assistantHeight",
			],
		},
	],
	writing: [
		{
			label: "settingsPageDocumentView",
			items: ["zoom", "fullWidth", "lineNumbers", "documentMap"],
		},
		{
			label: "settingsPageEditing",
			items: ["autoSave", "spellCheck", "localNotes", "notesAligned"],
		},
		{ advanced: true, items: ["codeLineNumbers", "typewriterScroll"] },
	],
	templates: [{ items: ["#templates", "specProfile"] }],
	assistantTools: [
		{ items: ["assistantApprovals", "assistantEditReview", "#permissions", "#tools"] },
		{ advanced: true, items: ["copilotTools"] },
	],
	memory: [{ items: ["assistantDocumentAuto", "#memory", "#environments"] }],
	mcp: [{ items: ["#mcp", "#mcp-here"] }],
	connections: [
		{
			card: true,
			items: [
				"#confluence",
				"confluenceReviewBeforeSave",
				"confluenceFetch",
				"confluenceFetchMinutes",
			],
		},
		{
			card: true,
			items: ["#jira", "jiraBugAlerts", "jiraBugWatchWatched", "jiraBugWatchFields"],
		},
		{ card: true, items: ["proxyMode", "#proxy"] },
	],
};

/** A page's name in the list at the left. */
export const pageLabel = (t: Strings, page: SettingPage): string => t[PAGE_LABELS[page]];

/** A page's heading: with its group's name, as a search lists the pages of every group. */
export function pageTitle(t: Strings, page: SettingPage): string {
	const group = groupOf(page);
	return group.label === null ? pageLabel(t, page) : `${t[group.label]} › ${pageLabel(t, page)}`;
}

/** The settings a page's "Reset" puts back. */
export function pageResettable(page: SettingPage): (keyof Settings)[] {
	const categories = new Set(SETTING_DEFS.map((def) => def.category));
	const all = [...categories].flatMap((category) => resettable(category));
	return all.filter((key) => pageOf(key) === page);
}

/** The patch that puts a page's settings back as they were when the app was installed. */
export function pageResetPatch(page: SettingPage): Partial<Settings> {
	return Object.fromEntries(
		pageResettable(page).map((key) => [key, DEFAULT_SETTINGS[key]]),
	) as Partial<Settings>;
}

/** Whether two stored values are the same, whatever order an object's keys were written in. */
export function sameValue(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((each, index) => sameValue(each, b[index]));
	}
	const left = Object.keys(a);
	const right = Object.keys(b);
	return (
		left.length === right.length &&
		left.every(
			(key) =>
				Object.hasOwn(b, key) &&
				sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
		)
	);
}

/** The settings among `keys` that differ from their defaults. */
export const changedKeys = (
	settings: Settings,
	keys: readonly (keyof Settings)[],
): (keyof Settings)[] => keys.filter((key) => !sameValue(settings[key], DEFAULT_SETTINGS[key]));

/**
 * What the user allows the assistant to change, a page at a time: the
 * settings as they are found in the window, so "always allow" on a change of
 * the theme covers Theme & Window and not, as a category would, the
 * language too.
 */
export const pagePermission = (page: SettingPage): string => `settings/${page}`;

const isPage = (value: string): value is SettingPage =>
	SETTING_PAGES.includes(value as SettingPage);

/** The page a page permission names; `null` for another permission. */
export function permissionPage(permission: string): SettingPage | null {
	if (!permission.startsWith("settings/")) return null;
	const page = permission.slice("settings/".length);
	return isPage(page) ? page : null;
}

/** Pages brought together into one: it is allowed when each of them was. */
const MERGED: Partial<Record<SettingPage, readonly string[]>> = {
	interface: ["appearance", "window"],
	writing: ["documentView", "editor"],
};

/** Page permissions kept before pages were brought together, as the pages are now. */
function mergePages(permissions: readonly string[]): string[] {
	const has = (page: string): boolean => permissions.includes(`settings/${page}`);
	// The proxy is the user's alone to change: its page never allowed anything.
	const gone = new Set(
		["proxy", ...Object.values(MERGED).flat()].map((page) => `settings/${page}`),
	);
	if (!permissions.some((permission) => gone.has(permission))) return [...permissions];
	const merged = SETTING_PAGES.filter((page) => MERGED[page]?.every(has));
	return [
		...new Set([
			...permissions.filter((permission) => !gone.has(permission)),
			...merged.map(pagePermission),
		]),
	];
}

/**
 * Permissions kept by an earlier version, a category at a time
 * (`settings:appearance`), as page permissions. A page is allowed when the
 * old permissions covered every setting the assistant may change on it, so
 * nothing is allowed that was not before: a page that brings two categories
 * together (General: the language and the session) is asked about again
 * unless both were allowed. Permissions that already name a page, and the
 * others (the document, the commands), are kept as they are.
 */
export function migratePermissions(stored: readonly string[]): string[] {
	const permissions = mergePages(stored);
	const old = new Set<string>();
	const kept: string[] = [];
	for (const permission of permissions) {
		const name = permission.startsWith("settings:") ? permission.slice("settings:".length) : null;
		if (name === null || name.startsWith("sensitive:")) kept.push(permission);
		else old.add(name);
	}
	if (old.size === 0) return permissions;
	const pages = SETTING_PAGES.filter((page) => {
		// The modes' and the MCP servers' own tools asked by their page's name.
		if (old.has(page) && (page === "mcp" || page === "modes")) return true;
		const changeable = SETTING_DEFS.filter(
			(def) => pageOf(def.key) === page && def.assistant !== "hidden",
		);
		return changeable.length > 0 && changeable.every((def) => old.has(def.category));
	});
	return [...new Set([...kept, ...pages.map(pagePermission)])];
}

/** A kind of change the assistant may be allowed, as the user reads it. */
export function permissionLabel(t: Strings, permission: string): string {
	const page = permissionPage(permission);
	if (page !== null) return format(t.permissionSettings, pageTitle(t, page));
	if (permission === "view") return t.permissionView;
	if (permission === "commands") return t.permissionCommands;
	if (permission === "document") return t.permissionDocument;
	if (permission === "prompts") return t.permissionPrompts;
	return permission;
}
