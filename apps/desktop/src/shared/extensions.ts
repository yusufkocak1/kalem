/**
 * Kalem extensions: what a package's `manifest.json` may say, and checking
 * it. Pure.
 */

/** In `permissions.http`: any address, for a tool that calls what the user types (an API client). */
export const ANY_HOST = "*";

export const EXTENSION_FILE_EXTENSION = ".kalem-ext";
export const MANIFEST_FILE = "manifest.json";
export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
export const MAX_PACKAGE_FILES = 500;

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}(?:\.[a-z0-9][a-z0-9-]{0,39}){1,2}$/;
const NAME_PATTERN = /^[a-z][a-zA-Z0-9-]{0,39}$/;
const TOOL_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;
const HOST_PATTERN =
	/^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::\d{1,5})?$/;

export const SETTING_TYPES = ["string", "number", "boolean"] as const;
export type SettingType = (typeof SETTING_TYPES)[number];
export type SettingValue = string | number | boolean;

/** One of the values a text setting is limited to, with what the user reads for it. */
export interface SettingChoice {
	readonly value: string;
	readonly title: string;
}

export interface ExtensionSetting {
	readonly key: string;
	readonly type: SettingType;
	readonly title: string;
	readonly description: string;
	readonly default: SettingValue;
	/** A text setting limited to these values (a select); absent for any text. */
	readonly values?: readonly SettingChoice[];
}

export interface ExtensionSecret {
	readonly key: string;
	readonly title: string;
	readonly description: string;
}

export interface ExtensionCommand {
	readonly id: string;
	readonly title: string;
}

export const PANE_DOCKS = ["left", "right", "bottom"] as const;

export interface ExtensionPane {
	readonly id: string;
	readonly title: string;
	/** Its title in other languages, by language code. */
	readonly titles: Readonly<Record<string, string>>;
	/** Where it goes the first time. */
	readonly dock: (typeof PANE_DOCKS)[number];
	/** Its icon as 24×24 path data; `null` for Kalem's own extension icon. */
	readonly icon: readonly string[] | null;
}

/** A page of its `ui` that opens as a tab in the documents' place, as many times as it is asked to. */
export interface ExtensionEditor {
	readonly id: string;
	readonly title: string;
}

export interface ExtensionPermissions {
	readonly http: readonly string[];
	/** Settings (strings) whose address it may reach: the user types the server's address there. */
	readonly httpFromSettings: readonly string[];
	readonly assistantTools: boolean;
	/** Runs programs on this computer. */
	readonly process: boolean;
	/** Reads and writes files on this computer. */
	readonly files: boolean;
}

export interface ExtensionManifest {
	readonly id: string;
	readonly name: string;
	readonly version: string;
	readonly description: string;
	/** The description in other languages, by language code. */
	readonly descriptions: Readonly<Record<string, string>>;
	readonly publisher: string;
	readonly engine: string;
	readonly host: string | null;
	readonly ui: string | null;
	/** A picture of it (.svg or .png in the package), shown in Settings and the market. */
	readonly icon: string | null;
	readonly permissions: ExtensionPermissions;
	readonly commands: readonly ExtensionCommand[];
	readonly settings: readonly ExtensionSetting[];
	readonly secrets: readonly ExtensionSecret[];
	readonly panes: readonly ExtensionPane[];
	readonly editors: readonly ExtensionEditor[];
	/**
	 * When its host code starts: `startup` with the app, for one that shows something in the status
	 * bar or works in the background; `onDemand` when one of its panes, commands or tools is first used.
	 */
	readonly activation: "startup" | "onDemand";
	/** It has things to point the assistant to with "@" (`kalem.assistant.onReferences`). */
	readonly references: boolean;
	/** Its host code's timers run on time although its page is never shown (it follows builds, programs). */
	readonly backgroundTimers: boolean;
}

export type ManifestResult =
	| { readonly ok: true; readonly manifest: ExtensionManifest }
	| { readonly ok: false; readonly error: string };

const record = (raw: unknown): Record<string, unknown> =>
	typeof raw === "object" && raw !== null && !Array.isArray(raw)
		? (raw as Record<string, unknown>)
		: {};

const list = (raw: unknown): readonly unknown[] => (Array.isArray(raw) ? raw : []);

const text = (raw: unknown, max: number): string =>
	typeof raw === "string" ? raw.trim().slice(0, max) : "";

/** `{ "tr": "…" }`: the description in other languages. */
export const parseDescriptions = (raw: unknown): Record<string, string> => parseTexts(raw, 500);

function parseTexts(raw: unknown, max: number): Record<string, string> {
	return Object.fromEntries(
		Object.entries(record(raw))
			.filter(([language, value]) => /^[a-z]{2}$/.test(language) && text(value, max) !== "")
			.slice(0, 20)
			.map(([language, value]) => [language, text(value, max)]),
	);
}

export const descriptionIn = (
	item: Pick<ExtensionManifest, "description" | "descriptions">,
	language: string,
): string => item.descriptions[language.slice(0, 2)] ?? item.description;

export const paneTitle = (
	pane: Pick<ExtensionPane, "title" | "titles">,
	language: string,
): string => pane.titles[language.slice(0, 2)] ?? pane.title;

const ICON_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9 ,.+-]{1,600}$/;

/** A pane's icon: the path data of a 24×24 drawing, which Kalem strokes in its own colour. */
function parsePaneIcon(raw: unknown): readonly string[] | null {
	const paths = list(raw);
	return paths.length > 0 &&
		paths.length <= 12 &&
		paths.every((path): path is string => typeof path === "string" && ICON_PATH.test(path))
		? paths
		: null;
}

export function parseVersion(version: string): readonly [number, number, number] | null {
	const match = VERSION_PATTERN.exec(version.trim());
	if (match === null) return null;
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: string, b: string): number {
	const left = parseVersion(a) ?? [0, 0, 0];
	const right = parseVersion(b) ?? [0, 0, 0];
	for (let i = 0; i < 3; i++) {
		const diff = (left[i] as number) - (right[i] as number);
		if (diff !== 0) return Math.sign(diff);
	}
	return 0;
}

/** `*`, `1.2.3`, `>=1.2.3`, `^1.2.3`, `~1.2.3`, or several joined by spaces (all must hold). */
export function isValidRange(range: string): boolean {
	const parts = range.trim().split(/\s+/);
	return parts.every(
		(part) => part === "*" || parseVersion(part.replace(/^(?:>=|<=|>|<|\^|~|=)/, "")) !== null,
	);
}

export function satisfies(version: string, range: string): boolean {
	const current = parseVersion(version);
	if (current === null || !isValidRange(range)) return false;
	return range
		.trim()
		.split(/\s+/)
		.every((part) => {
			if (part === "*") return true;
			const operator = /^(>=|<=|>|<|\^|~|=)?/.exec(part)?.[1] ?? "=";
			const wanted = part.slice(operator === "=" && !part.startsWith("=") ? 0 : operator.length);
			const base = parseVersion(wanted) as readonly [number, number, number];
			const cmp = compareVersions(version, wanted);
			switch (operator) {
				case ">=":
					return cmp >= 0;
				case "<=":
					return cmp <= 0;
				case ">":
					return cmp > 0;
				case "<":
					return cmp < 0;
				case "^":
					return (
						cmp >= 0 &&
						(base[0] === 0 ? current[0] === 0 && current[1] === base[1] : current[0] === base[0])
					);
				case "~":
					return cmp >= 0 && current[0] === base[0] && current[1] === base[1];
				default:
					return cmp === 0;
			}
		});
}

/** A path inside the package: relative, forward slashes, no `..`. */
export function safeEntryPath(path: string): string | null {
	const normalized = path.replace(/\\/g, "/").replace(/^\.\//, "");
	if (normalized === "" || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return null;
	const parts = normalized.split("/");
	if (parts.some((part) => part === ".." || part === "." || part.includes("\0"))) return null;
	return normalized;
}

export const isToolName = (name: string): boolean => TOOL_NAME_PATTERN.test(name);

function parseSettingValue(type: SettingType, raw: unknown): SettingValue {
	if (type === "number") return typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
	if (type === "boolean") return raw === true;
	return typeof raw === "string" ? raw.slice(0, 2000) : "";
}

/** A text setting's choices: `"pty"` or `{ "value": "pty", "title": "Real terminal" }`. */
function parseChoices(raw: unknown): SettingChoice[] {
	if (!Array.isArray(raw)) return [];
	const choices: SettingChoice[] = [];
	for (const item of raw.slice(0, 50)) {
		const fields = record(item);
		const value = typeof item === "string" ? item.slice(0, 200) : text(fields.value, 200);
		if (value === "" || choices.some((choice) => choice.value === value)) continue;
		choices.push({
			value,
			title: typeof item === "string" ? value : text(fields.title, 80) || value,
		});
	}
	return choices;
}

export function coerceSetting(setting: ExtensionSetting, raw: unknown): SettingValue {
	if (setting.values !== undefined && setting.values.length > 0)
		return setting.values.some((choice) => choice.value === raw)
			? (raw as string)
			: setting.default;
	if (setting.type === "number") {
		const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
		return typeof value === "number" && Number.isFinite(value) ? value : setting.default;
	}
	if (setting.type === "boolean") return typeof raw === "boolean" ? raw : setting.default;
	return typeof raw === "string" ? raw.slice(0, 2000) : setting.default;
}

function named<T extends { readonly key?: string; readonly id?: string }>(
	raw: unknown,
	max: number,
	parse: (item: Record<string, unknown>) => T | null,
): T[] {
	const seen = new Set<string>();
	const found: T[] = [];
	for (const item of list(raw).slice(0, max)) {
		const parsed = parse(record(item));
		if (parsed === null) continue;
		const name = parsed.key ?? parsed.id ?? "";
		if (seen.has(name)) continue;
		seen.add(name);
		found.push(parsed);
	}
	return found;
}

export function parseManifest(raw: unknown): ManifestResult {
	const source = record(raw);
	// kalem-locale-ok: ASCII protocol values
	const id = text(source.id, 100).toLowerCase();
	if (!ID_PATTERN.test(id)) {
		return {
			ok: false,
			error: `"id" must look like "publisher.name" (lower case): ${JSON.stringify(source.id)}`,
		};
	}
	const name = text(source.name, 60);
	if (name === "") return { ok: false, error: `"name" is missing.` };
	const version = text(source.version, 20);
	if (parseVersion(version) === null)
		return { ok: false, error: `"version" must be x.y.z: ${JSON.stringify(source.version)}` };
	const engines = record(source.engines);
	const engine = text(engines.kalem, 60) || "*";
	if (!isValidRange(engine))
		return { ok: false, error: `"engines.kalem" is not a version range: ${engine}` };

	const entry = (key: "host" | "ui" | "icon"): string | null | undefined => {
		if (source[key] === undefined) return null;
		const path = typeof source[key] === "string" ? safeEntryPath(source[key] as string) : null;
		return path ?? undefined;
	};
	const host = entry("host");
	if (host === undefined) return { ok: false, error: `"host" must be a file in the package.` };
	const ui = entry("ui");
	if (ui === undefined) return { ok: false, error: `"ui" must be a file in the package.` };
	const icon = entry("icon");
	if (icon === undefined || (icon !== null && !/\.(?:svg|png)$/i.test(icon))) {
		return { ok: false, error: `"icon" must be an .svg or .png file in the package.` };
	}

	const permissions = record(source.permissions);
	const http: string[] = [];
	for (const item of list(permissions.http).slice(0, 50)) {
		// kalem-locale-ok: ASCII protocol values
		const value = typeof item === "string" ? item.trim().toLowerCase() : "";
		if (value !== ANY_HOST && !HOST_PATTERN.test(value))
			return { ok: false, error: `"permissions.http" has a bad host: ${JSON.stringify(item)}` };
		if (!http.includes(value)) http.push(value);
	}

	const contributes = record(source.contributes);
	const commands = named(contributes.commands, 50, (item): ExtensionCommand | null => {
		const commandId = text(item.id, 40);
		const title = text(item.title, 80);
		return NAME_PATTERN.test(commandId) && title !== "" ? { id: commandId, title } : null;
	});
	const settings = named(contributes.settings, 50, (item): ExtensionSetting | null => {
		const key = text(item.key, 40);
		const type = SETTING_TYPES.find((known) => known === item.type) ?? "string";
		const title = text(item.title, 80) || key;
		if (!NAME_PATTERN.test(key)) return null;
		const choices = type === "string" ? parseChoices(item.values) : [];
		const given = parseSettingValue(type, item.default);
		return {
			key,
			type,
			title,
			description: text(item.description, 300),
			default:
				choices.length > 0 && !choices.some((choice) => choice.value === given)
					? (choices[0]?.value ?? "")
					: given,
			...(choices.length > 0 ? { values: choices } : {}),
		};
	});
	const secrets = named(contributes.secrets, 20, (item): ExtensionSecret | null => {
		const key = text(item.key, 40);
		return NAME_PATTERN.test(key)
			? { key, title: text(item.title, 80) || key, description: text(item.description, 300) }
			: null;
	});
	const panes = named(contributes.panes, 5, (item): ExtensionPane | null => {
		const paneId = text(item.id, 40);
		const title = text(item.title, 40);
		const dock = PANE_DOCKS.find((known) => known === item.dock) ?? "right";
		return NAME_PATTERN.test(paneId) && title !== ""
			? {
					id: paneId,
					title,
					titles: parseTexts(item.titles, 40),
					dock,
					icon: parsePaneIcon(item.icon),
				}
			: null;
	});
	const editors = named(contributes.editors, 10, (item): ExtensionEditor | null => {
		const editorId = text(item.id, 40);
		const title = text(item.title, 40);
		return NAME_PATTERN.test(editorId) && title !== "" ? { id: editorId, title } : null;
	});
	const httpFromSettings: string[] = [];
	for (const item of list(permissions.httpFromSettings).slice(0, 10)) {
		const setting = settings.find((known) => known.key === item);
		if (setting === undefined || setting.type !== "string") {
			return {
				ok: false,
				error: `"permissions.httpFromSettings" names no text setting: ${JSON.stringify(item)}`,
			};
		}
		if (!httpFromSettings.includes(setting.key)) httpFromSettings.push(setting.key);
	}
	if (panes.length > 0 && ui === null) return { ok: false, error: `A pane needs a "ui" file.` };
	if (editors.length > 0 && ui === null)
		return { ok: false, error: `An editor needs a "ui" file.` };
	if (commands.length > 0 && host === null)
		return { ok: false, error: `A command needs a "host" file.` };

	return {
		ok: true,
		manifest: {
			id,
			name,
			version,
			description: text(source.description, 500),
			descriptions: parseDescriptions(source.descriptions),
			publisher: text(source.publisher, 80) || (id.split(".")[0] as string),
			engine,
			host,
			ui,
			icon,
			permissions: {
				http,
				httpFromSettings,
				assistantTools: permissions.assistantTools === true,
				process: permissions.process === true,
				files: permissions.files === true,
			},
			commands,
			settings,
			secrets,
			panes,
			editors,
			references: contributes.references === true,
			activation: source.activation === "startup" ? "startup" : "onDemand",
			backgroundTimers: source.backgroundTimers === true,
		},
	};
}

/** Whether the extension may reach `url`: http(s) to a host it was allowed, on its port if one was named. */
export function isAllowedUrl(url: string, hosts: readonly string[]): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
	if (parsed.username !== "" || parsed.password !== "") return false;
	// kalem-locale-ok: ASCII protocol values
	const hostname = parsed.hostname.toLowerCase();
	return hosts.some((allowed) => {
		if (allowed === ANY_HOST) return true;
		const [pattern, port] = allowed.split(":") as [string, string | undefined];
		if (port !== undefined && parsed.port !== port) return false;
		if (pattern.startsWith("*.")) {
			const suffix = pattern.slice(1);
			return hostname.endsWith(suffix) && hostname.length > suffix.length;
		}
		return hostname === pattern;
	});
}

/** Whether the permissions of `next` ask for anything `granted` did not. */
export function asksForMore(granted: ExtensionPermissions, next: ExtensionPermissions): boolean {
	return (
		(next.assistantTools && !granted.assistantTools) ||
		(next.process && !granted.process) ||
		(next.files && !granted.files) ||
		next.http.some((host) => !granted.http.includes(host)) ||
		next.httpFromSettings.some((key) => !granted.httpFromSettings.includes(key))
	);
}

export const NO_PERMISSIONS: ExtensionPermissions = {
	http: [],
	httpFromSettings: [],
	assistantTools: false,
	process: false,
	files: false,
};

/** The host of an address the user typed in a setting (`https://graylog.acme.local:9000/` → `graylog.acme.local:9000`). */
export function hostOfSetting(value: unknown): string | null {
	if (typeof value !== "string" || value.trim() === "") return null;
	try {
		const url = new URL(value.trim());
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		// kalem-locale-ok: ASCII host names
		return url.host.toLowerCase();
	} catch {
		return null;
	}
}
