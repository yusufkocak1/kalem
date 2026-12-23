import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_SETTINGS, type Settings } from "../shared/bridge.js";
import type { Profile, ProfileInput } from "../shared/profiles.js";
import {
	currentOverrides,
	effectiveSettings,
	isProfileKey,
	MAX_PROFILES,
	parseActive,
	parseColor,
	parseFolders,
	parseOverrides,
	parseProfiles,
	profileId,
	profileName,
	type ShownFolder,
	shownFolders,
	splitPatch,
} from "../shared/profiles.js";
import { migratePermissions } from "../shared/settings-pages.js";
import { parseSettings } from "../shared/settings-schema.js";
import { pathKey } from "./path-key.js";

export const MAX_RECENT_FILES = 12;

export interface WindowBounds {
	readonly width: number;
	readonly height: number;
	readonly x: number | null;
	readonly y: number | null;
	readonly maximized: boolean;
}

export interface StoredState {
	readonly settings: Settings;
	readonly recentFiles: readonly string[];
	readonly window: WindowBounds | null;
	/** Whether the welcome document has been shown once. */
	readonly welcomed: boolean;
	/** The folders opened with Open Folder, in the order they were opened. */
	readonly workspaces: readonly string[];
	/** When releases were last looked up, in ms. */
	readonly lastUpdateCheck: number | null;
	/**
	 * The hidden debug mode (seven clicks on the version in Settings): the
	 * network log records the app's requests. Not a setting: nothing lists
	 * it and the assistant's tools cannot change it.
	 */
	readonly debugMode: boolean;
	readonly profiles: readonly Profile[];
	readonly activeProfile: string | null;
	/** The open folders while no profile is active, kept while one is. */
	readonly looseFolders: readonly string[];
	readonly profilesOffered: boolean;
	/** The layout defaults the settings were saved with; 2: the bottom panel opens at 320 pixels, not 240. */
	readonly layoutVersion: 2;
}

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function asBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function asNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseBounds(raw: unknown): WindowBounds | null {
	const value = asRecord(raw);
	const width = asNumber(value.width);
	const height = asNumber(value.height);
	if (width === null || height === null) return null;
	return {
		width: Math.max(480, Math.round(width)),
		height: Math.max(360, Math.round(height)),
		x: asNumber(value.x),
		y: asNumber(value.y),
		maximized: asBoolean(value.maximized, false),
	};
}

/** The file may be hand-edited, truncated or written by another version: validate every field. */
export function parseStoredState(raw: unknown): StoredState {
	const root = asRecord(raw);

	const recentFiles = Array.isArray(root.recentFiles)
		? root.recentFiles.filter((p): p is string => typeof p === "string" && p !== "")
		: [];

	const settings = parseSettings(root.settings);
	const profiles = parseProfiles(root.profiles);
	return {
		// An earlier version allowed the assistant's changes a category at a time; now a page at a time.
		settings: {
			...settings,
			bottomHeight:
				root.layoutVersion !== 2 && settings.bottomHeight === 240
					? DEFAULT_SETTINGS.bottomHeight
					: settings.bottomHeight,
			assistantPermissions: migratePermissions(settings.assistantPermissions),
		},
		recentFiles: [...new Set(recentFiles)].slice(0, MAX_RECENT_FILES),
		window: parseBounds(root.window),
		welcomed: asBoolean(root.welcomed, false),
		workspaces: parseWorkspaces(root),
		lastUpdateCheck: asNumber(root.lastUpdateCheck),
		debugMode: asBoolean(root.debugMode, false),
		profiles,
		activeProfile: parseActive(root.activeProfile, profiles),
		looseFolders: parseFolderList(root.looseFolders),
		profilesOffered: asBoolean(root.profilesOffered, false),
		layoutVersion: 2,
	};
}

export const MAX_WORKSPACES = 20;

/** The open folders; an older version kept only one, as `workspace`. */
function parseWorkspaces(root: Record<string, unknown>): string[] {
	return parseFolderList(
		Array.isArray(root.workspaces)
			? root.workspaces
			: typeof root.workspace === "string"
				? [root.workspace]
				: [],
	);
}

function parseFolderList(value: unknown): string[] {
	const list = Array.isArray(value) ? value : [];
	return [...new Set(list.filter((p): p is string => typeof p === "string" && p !== ""))].slice(
		0,
		MAX_WORKSPACES,
	);
}

export class SettingsStore {
	readonly #file: string;
	#state: StoredState;

	constructor(file: string) {
		this.#file = file;
		this.#state = this.#read();
	}

	#read(): StoredState {
		try {
			return parseStoredState(JSON.parse(readFileSync(this.#file, "utf8")));
		} catch {
			return parseStoredState(null);
		}
	}

	get state(): StoredState {
		return this.#state;
	}

	/** The settings in force: the shared ones with the active profile's own laid over them. */
	get settings(): Settings {
		return effectiveSettings(this.#state.settings, this.activeProfile);
	}

	/** The folders the Files pane shows: the open ones, and the other profiles' beside them. */
	get shownFolders(): ShownFolder[] {
		return shownFolders(
			this.#state.workspaces,
			this.#state.activeProfile,
			this.#state.profiles,
			this.settings.profilesSideBySide,
			pathKey,
		);
	}

	get activeProfile(): Profile | null {
		return this.#state.profiles.find((profile) => profile.id === this.#state.activeProfile) ?? null;
	}

	update(patch: Partial<StoredState>): void {
		const active = this.activeProfile;
		const folders = patch.workspaces;
		const next =
			active !== null && folders !== undefined
				? {
						...patch,
						profiles: (patch.profiles ?? this.#state.profiles).map((profile) =>
							profile.id === active.id ? { ...profile, folders } : profile,
						),
					}
				: patch;
		this.#state = parseStoredState({ ...this.#state, ...next });
		this.#write();
	}

	updateSettings(patch: Partial<Settings>): void {
		const active = this.activeProfile;
		const { shared, own } = splitPatch(active, patch);
		this.update({
			settings: { ...this.#state.settings, ...shared },
			...(active === null
				? {}
				: {
						profiles: this.#withProfile(active.id, { overrides: { ...active.overrides, ...own } }),
					}),
		});
	}

	/** Makes the profile active (`null`: none), its folders the open ones. */
	switchProfile(id: string | null): void {
		const target = this.#state.profiles.find((profile) => profile.id === id) ?? null;
		if ((target?.id ?? null) === this.#state.activeProfile) return;
		const leaving = this.activeProfile;
		this.#state = parseStoredState({
			...this.#state,
			looseFolders: leaving === null ? this.#state.workspaces : this.#state.looseFolders,
			activeProfile: target?.id ?? null,
			workspaces: target === null ? this.#state.looseFolders : target.folders,
		});
		this.#write();
	}

	/** Makes a profile or renames it; a new one starts from what is in force now when asked. Its id. */
	saveProfile(input: ProfileInput): string {
		const name = profileName(input.name);
		if (name === "") throw new Error("A profile needs a name");
		const color = parseColor(input.color);
		const existing = this.#state.profiles.find((profile) => profile.id === input.id);
		if (existing !== undefined) {
			const folders = input.folders === undefined ? existing.folders : parseFolders(input.folders);
			this.update({
				profiles: this.#withProfile(existing.id, {
					name,
					color,
					folders,
					overrides: { ...existing.overrides, ...parseOverrides(input.overrides) },
				}),
				...(this.#state.activeProfile === existing.id ? { workspaces: folders } : {}),
			});
			return existing.id;
		}
		if (this.#state.profiles.length >= MAX_PROFILES) throw new Error("Too many profiles");
		const id = profileId(
			name,
			this.#state.profiles.map((profile) => profile.id),
		);
		const fresh: Profile = {
			id,
			name,
			color,
			folders:
				input.folders !== undefined
					? parseFolders(input.folders)
					: input.fromCurrent === true
						? this.#state.workspaces
						: [],
			overrides: {
				...(input.fromCurrent === true ? currentOverrides(this.settings) : {}),
				...parseOverrides(input.overrides),
			},
		};
		this.update({ profiles: [...this.#state.profiles, fresh] });
		return id;
	}

	deleteProfile(id: string): void {
		if (this.#state.activeProfile === id) this.switchProfile(null);
		this.update({ profiles: this.#state.profiles.filter((profile) => profile.id !== id) });
	}

	/**
	 * Whether the active profile keeps a setting of its own. Taken in, it
	 * starts from the value in force; let go, the shared value is in force again.
	 */
	setOwn(key: keyof Settings, own: boolean): void {
		const active = this.activeProfile;
		if (active === null || !isProfileKey(key)) return;
		const { [key]: _dropped, ...rest } = active.overrides;
		const overrides = own ? { ...active.overrides, [key]: this.settings[key] } : rest;
		this.update({ profiles: this.#withProfile(active.id, { overrides }) });
	}

	#withProfile(id: string, patch: Partial<Profile>): Profile[] {
		return this.#state.profiles.map((profile) =>
			profile.id === id ? { ...profile, ...patch } : profile,
		);
	}

	// Synchronous on purpose: the last write happens while the app is quitting.
	#write(): void {
		try {
			mkdirSync(dirname(this.#file), { recursive: true });
			const temp = `${this.#file}.tmp`;
			writeFileSync(temp, `${JSON.stringify(this.#state, null, 2)}\n`, "utf8");
			renameSync(temp, this.#file);
		} catch (error) {
			console.warn("Settings could not be saved:", error);
		}
	}
}
