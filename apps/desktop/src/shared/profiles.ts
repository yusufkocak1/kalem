/**
 * Work profiles: the projects the user switches between. Each keeps its
 * folders and the settings it has of its own (its Confluence space, its
 * Jira project, how the assistant works there); every other setting is
 * shared, so the settings in force are the shared ones with the active
 * profile's laid over them. Pure.
 */

import type { Settings } from "./bridge.js";
import { isSettingKey, parseSetting, SETTING_DEFS, settingDef } from "./settings-schema.js";

export interface Profile {
	readonly id: string;
	readonly name: string;
	/** Its colour in the status bar, as `#rrggbb`. */
	readonly color: string;
	/** The folders the Files pane shows while it is active. */
	readonly folders: readonly string[];
	/** The settings it keeps of its own; only those a profile may keep. */
	readonly overrides: Partial<Settings>;
}

export const CONTEXT_KEYS = [
	"jiraProject",
	"confluenceSpace",
	"assistantContext",
	"assistantMcpOff",
] as const satisfies readonly (keyof Settings)[];

export type ProfileValues = Pick<Settings, (typeof CONTEXT_KEYS)[number]>;

/** A profile as the window sees it: what it keeps of its own, by name. */
export interface ProfileSummary {
	readonly id: string;
	readonly name: string;
	readonly color: string;
	readonly folders: readonly string[];
	readonly own: readonly (keyof Settings)[];
	/** Its context settings as they are in force while it is active. */
	readonly values: ProfileValues;
}

export interface ProfilesState {
	readonly active: string | null;
	readonly profiles: readonly ProfileSummary[];
}

/** A profile made or renamed from the window. */
export interface ProfileInput {
	/** Missing for a new one. */
	readonly id?: string;
	readonly name: string;
	readonly color: string;
	/** A new one starts with what is in force now: the open folders, the settings it may keep. */
	readonly fromCurrent?: boolean;
	readonly folders?: readonly string[];
	/** Kept as its own, beside what it keeps already. */
	readonly overrides?: Partial<Settings>;
}

export const MAX_PROFILES = 20;
export const MAX_PROFILE_FOLDERS = 20;

export const PROFILE_COLORS = [
	"#0f766e",
	"#2563eb",
	"#7c3aed",
	"#db2777",
	"#ea580c",
	"#ca8a04",
	"#16a34a",
	"#475569",
] as const;

/** The settings a profile may keep of its own, in the schema's order. */
export const PROFILE_KEYS: readonly (keyof Settings)[] = SETTING_DEFS.filter(
	(def) => def.profile === true,
).map((def) => def.key);

export const isProfileKey = (key: keyof Settings): boolean => settingDef(key).profile === true;

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const ABSOLUTE = /^(\/|[A-Za-z]:[\\/]|\\\\)/;

export function parseFolders(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const paths = value.filter(
		(item): item is string => typeof item === "string" && item.length < 4096 && ABSOLUTE.test(item),
	);
	return [...new Set(paths)].slice(0, MAX_PROFILE_FOLDERS);
}

export function parseColor(value: unknown): string {
	if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) return PROFILE_COLORS[0];
	// kalem-locale-ok: a hex colour
	return value.toLowerCase();
}

export function profileName(value: unknown): string {
	return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 60) : "";
}

/** The settings a stored profile keeps: those a profile may keep, each made valid. */
export function parseOverrides(raw: unknown): Partial<Settings> {
	const stored = record(raw);
	const own: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(stored)) {
		if (isSettingKey(key) && isProfileKey(key)) own[key] = parseSetting(key, value);
	}
	return own as Partial<Settings>;
}

/** The file may be hand-edited or from another version: every field is checked. */
export function parseProfiles(raw: unknown): Profile[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	return raw
		.flatMap((item): Profile[] => {
			const value = record(item);
			const id = typeof value.id === "string" ? value.id : "";
			const name = profileName(value.name);
			if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || name === "" || seen.has(id)) return [];
			seen.add(id);
			return [
				{
					id,
					name,
					color: parseColor(value.color),
					folders: parseFolders(value.folders),
					overrides: parseOverrides(value.overrides),
				},
			];
		})
		.slice(0, MAX_PROFILES);
}

export function parseActive(raw: unknown, profiles: readonly Profile[]): string | null {
	return typeof raw === "string" && profiles.some((profile) => profile.id === raw) ? raw : null;
}

/** The settings in force: the shared ones, with the profile's own laid over them. */
export function effectiveSettings(shared: Settings, profile: Profile | null): Settings {
	return profile === null ? shared : { ...shared, ...profile.overrides };
}

/** A change split by where each setting is kept: the profile's own ones go to it, the rest are shared. */
export function splitPatch(
	profile: Profile | null,
	patch: Partial<Settings>,
): { readonly shared: Partial<Settings>; readonly own: Partial<Settings> } {
	const shared: Record<string, unknown> = {};
	const own: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(patch)) {
		if (profile !== null && Object.hasOwn(profile.overrides, key)) own[key] = value;
		else shared[key] = value;
	}
	return { shared: shared as Partial<Settings>, own: own as Partial<Settings> };
}

/** The settings a new profile starts with: those a profile may keep, as they are now. */
export function currentOverrides(settings: Settings): Partial<Settings> {
	return Object.fromEntries(PROFILE_KEYS.map((key) => [key, settings[key]])) as Partial<Settings>;
}

/** A new profile's id from its name: lower case, dashes, unique among `taken`. */
export function profileId(name: string, taken: readonly string[]): string {
	const base =
		name
			.toLocaleLowerCase("en")
			.normalize("NFKD")
			.replace(/[\u0300-\u036f]/g, "")
			.replace(/ı/g, "i")
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 32) || "profile";
	let id = base;
	for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
	return id;
}

export function summarize(profile: Profile, shared: Settings): ProfileSummary {
	const settings = effectiveSettings(shared, profile);
	return {
		id: profile.id,
		name: profile.name,
		color: profile.color,
		folders: profile.folders,
		own: Object.keys(profile.overrides) as (keyof Settings)[],
		values: Object.fromEntries(
			CONTEXT_KEYS.map((key) => [key, settings[key]]),
		) as unknown as ProfileValues,
	};
}

/** What the assistant is told of the work at hand; empty when there is nothing to tell. */
export function workContextPrompt(profile: string | null, settings: Settings): string {
	const lines: string[] = [];
	if (profile !== null) {
		lines.push(
			`The user is working in "${profile}", one of their work profiles. Its folders, Jira project, Confluence space and the notes below are what "here", "our project" and "the team" mean.`,
		);
	}
	if (settings.jiraProject !== "") {
		lines.push(
			`Jira project: ${settings.jiraProject}. When the user asks about issues, sprints or tasks without naming a project, search in it (JQL \`project = ${settings.jiraProject}\`); other projects only when they name one.`,
		);
	}
	if (settings.confluenceSpace !== "") {
		lines.push(
			`Confluence space: ${settings.confluenceSpace}. Look for the documentation there first (CQL \`space = "${settings.confluenceSpace}"\`).`,
		);
	}
	const notes = settings.assistantContext.trim();
	if (notes !== "")
		lines.push(`What the user says about this work:\n<work-context>\n${notes}\n</work-context>`);
	return lines.length === 0 ? "" : `## Work context\n${lines.join("\n")}`;
}

/** A folder the Files pane shows, and the profile it is of (`null`: no profile). */
export interface ShownFolder {
	readonly path: string;
	readonly profile: string | null;
}

/**
 * The open folders first, then, side by side, the other profiles' ones,
 * each once: the assistant works in the open ones only.
 */
export function shownFolders(
	open: readonly string[],
	active: string | null,
	profiles: readonly Profile[],
	sideBySide: boolean,
	key: (path: string) => string,
): ShownFolder[] {
	const seen = new Set<string>();
	const shown: ShownFolder[] = [];
	const add = (path: string, profile: string | null): void => {
		if (seen.has(key(path))) return;
		seen.add(key(path));
		shown.push({ path, profile });
	};
	for (const path of open) add(path, active);
	if (sideBySide) {
		for (const profile of profiles) {
			if (profile.id !== active) for (const path of profile.folders) add(path, profile.id);
		}
	}
	return shown;
}
