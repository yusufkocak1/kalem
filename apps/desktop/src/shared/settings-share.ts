/**
 * The app's settings in a file, for another computer or a colleague. What
 * belongs to this computer (paths of programs, pinned files), what the user
 * allows (the assistant's permissions, whose extensions are trusted) and
 * what is told to the assistant in private (its memory) is not in it, and is
 * not taken from one; what looks like a secret is left out as in a mode's
 * file. Pure.
 */
import type { Settings } from "./bridge.js";
import type { Environment } from "./environments.js";
import { MAX_ENVIRONMENTS } from "./environments.js";
import type { Strings } from "./i18n.js";
import type { McpServer } from "./mcp-servers.js";
import { MAX_SERVERS } from "./mcp-servers.js";
import { looksSecret, shareableServer } from "./mode-share.js";
import { pageOf, pageTitle, sameValue } from "./settings-pages.js";
import { isSettingKey, parseSetting, SETTING_DEFS, valueLabel } from "./settings-schema.js";

export const SETTINGS_FILE_KIND = "kalem-settings";
export const SETTINGS_FILE_VERSION = 1;
export const SETTINGS_FILE_EXTENSION = ".kalem-settings.json";

/** Settings that stay where they are. */
const KEPT: ReadonlySet<keyof Settings> = new Set<keyof Settings>([
	"claudePath",
	"copilotPath",
	"pinnedFiles",
	"defaultTemplate",
	"proxyMode",
	"proxyServer",
	"proxyBypass",
	"assistantPermissions",
	"assistantToolPolicies",
	"assistantApprovals",
	"assistantMemory",
	"extensionRegistries",
	"kalemCatalog",
	"role",
]);

export const isShared = (key: keyof Settings): boolean => !KEPT.has(key);

const shareableEnvironment = (environment: Environment): Environment => ({
	...environment,
	variables: Object.fromEntries(
		Object.entries(environment.variables).map(([name, value]) => [
			name,
			looksSecret(name) ? "" : value,
		]),
	),
});

/** The settings as their file holds them. */
export function exportSettings(settings: Settings): string {
	const shared = Object.fromEntries(
		SETTING_DEFS.filter(({ key }) => isShared(key)).map(({ key }) => [key, settings[key]]),
	);
	const file = {
		kind: SETTINGS_FILE_KIND,
		version: SETTINGS_FILE_VERSION,
		settings: {
			...shared,
			assistantMcpServers: settings.assistantMcpServers.map(shareableServer),
			assistantEnvironments: settings.assistantEnvironments.map(shareableEnvironment),
		},
	};
	return `${JSON.stringify(file, null, 2)}\n`;
}

export type SettingsFileError = "json" | "kind" | "newer";

/** What a settings file changes here. */
export interface SettingsImport {
	/** Everything but the MCP servers it brings. */
	readonly patch: Partial<Settings>;
	/** Servers the user has none of by name: each runs a program or reaches an address. */
	readonly servers: readonly McpServer[];
}

/** Reads a settings file against the settings in force; only what differs is in the result. */
export function readSettingsFile(
	text: string,
	current: Settings,
):
	| { readonly ok: true; readonly found: SettingsImport }
	| { readonly ok: false; readonly error: SettingsFileError } {
	let raw: unknown;
	try {
		raw = JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch {
		return { ok: false, error: "json" };
	}
	const file = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const { settings } = file;
	if (file.kind !== SETTINGS_FILE_KIND || typeof settings !== "object" || settings === null)
		return { ok: false, error: "kind" };
	if (typeof file.version === "number" && file.version > SETTINGS_FILE_VERSION)
		return { ok: false, error: "newer" };

	const patch: Record<string, unknown> = {};
	let servers: readonly McpServer[] = [];
	for (const [key, value] of Object.entries(settings)) {
		if (!isSettingKey(key) || !isShared(key)) continue;
		if (key === "assistantMcpServers") {
			// The user's own of the same name stay: theirs have their secrets in them.
			const names = new Set(current.assistantMcpServers.map((server) => server.name));
			servers = parseSetting(key, value)
				.filter((server) => !names.has(server.name))
				.slice(0, Math.max(0, MAX_SERVERS - names.size));
			continue;
		}
		if (key === "assistantEnvironments") {
			const own = current.assistantEnvironments;
			const ids = new Set(own.map((environment) => environment.id));
			const added = parseSetting(key, value).filter((environment) => !ids.has(environment.id));
			if (added.length > 0) patch[key] = [...own, ...added].slice(0, MAX_ENVIRONMENTS);
			continue;
		}
		const parsed = parseSetting(key, value);
		if (!sameValue(parsed, current[key])) patch[key] = parsed;
	}
	return { ok: true, found: { patch: patch as Partial<Settings>, servers } };
}

/** The changes as the question lists them: a setting with its new value, or the page it is on. */
export function describeImport(t: Strings, patch: Partial<Settings>): string[] {
	const lines = SETTING_DEFS.filter(({ key }) => Object.hasOwn(patch, key)).map((def) => {
		const value = patch[def.key];
		if (def.label === null || def.type === "custom") return pageTitle(t, pageOf(def.key));
		const shown = valueLabel(t, def, value);
		return `${t[def.label]}: ${shown.length > 60 ? `${shown.slice(0, 59)}…` : shown}`;
	});
	return [...new Set(lines)];
}
