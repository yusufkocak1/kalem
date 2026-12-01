import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Notification } from "electron";
import type { Settings } from "../shared/bridge.js";
import { CHANNEL } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { BugWatchState, WatchedBug } from "../shared/jira-bug-watch.js";
import {
	assignedBugsJql,
	assignedBugsOf,
	bugTypeIds,
	bugWatchStateOf,
	fieldNamesOf,
	linkedBugsOf,
	markSeen,
	mergeBugs,
	nextBugState,
	ownedIssuesJql,
	peopleFieldClauses,
} from "../shared/jira-bug-watch.js";
import type { JiraClient } from "./jira-client.js";
import type { WindowManager } from "./windows.js";

const FIRST_CHECK = 15_000;
const INTERVAL = 5 * 60_000;
const MAX_NOTICES = 3;

export interface JiraBugWatchContext {
	jira(): Promise<JiraClient | null>;
	settings(): Settings;
	strings(): Strings;
	readonly windows: WindowManager;
	readonly file: string;
}

export interface JiraBugWatch {
	unseen(): Promise<string[]>;
	seen(keys: readonly string[] | "all"): Promise<void>;
	check(): Promise<void>;
}

async function currentBugs(client: JiraClient, settings: Settings): Promise<WatchedBug[]> {
	const types = bugTypeIds(await client.allIssueTypes());
	if (types.length === 0) return [];
	const fields = peopleFieldClauses(
		await client.fieldList(),
		fieldNamesOf(settings.jiraBugWatchFields),
	);
	const owned = ownedIssuesJql(fields, settings.jiraBugWatchWatched);
	const [assigned, linked] = await Promise.all([
		client.searchRaw(assignedBugsJql(types), ["summary"]),
		owned === null ? Promise.resolve([]) : client.searchRaw(owned, ["issuelinks"], 200),
	]);
	return mergeBugs(assignedBugsOf(assigned), linkedBugsOf(linked, types));
}

export function startJiraBugWatch(ctx: JiraBugWatchContext): JiraBugWatch {
	let sites: Record<string, BugWatchState> | null = null;
	let site: string | null = null;
	let running: Promise<void> | null = null;

	const load = async (): Promise<Record<string, BugWatchState>> => {
		if (sites !== null) return sites;
		const loaded: Record<string, BugWatchState> = {};
		try {
			const raw: unknown = JSON.parse(await readFile(ctx.file, "utf8"));
			for (const [name, value] of Object.entries(
				typeof raw === "object" && raw !== null ? raw : {},
			)) {
				const state = bugWatchStateOf(value);
				if (state !== null) loaded[name] = state;
			}
		} catch {}
		sites = loaded;
		return loaded;
	};

	const save = async (): Promise<void> => {
		if (sites === null) return;
		await mkdir(dirname(ctx.file), { recursive: true });
		const temp = `${ctx.file}.tmp`;
		await writeFile(temp, JSON.stringify(sites, null, "\t"));
		await rename(temp, ctx.file);
	};

	const unseen = async (): Promise<string[]> => {
		if (site === null || !ctx.settings().jiraBugAlerts) return [];
		return [...((await load())[site]?.unseen ?? [])];
	};

	const broadcast = async (): Promise<void> => {
		const keys = await unseen();
		for (const win of ctx.windows.all()) {
			if (!win.window.isDestroyed()) win.window.webContents.send(CHANNEL.jiraBugAlerts, keys);
		}
	};

	const open = (key: string | null): void => {
		const win = ctx.windows.focused() ?? ctx.windows.all()[0];
		if (win === undefined || win.window.isDestroyed()) return;
		if (win.window.isMinimized()) win.window.restore();
		win.window.focus();
		win.window.webContents.send(CHANNEL.jiraBugOpen, key);
	};

	const announce = (fresh: readonly WatchedBug[]): void => {
		if (fresh.length === 0 || !Notification.isSupported()) return;
		const t = ctx.strings();
		const notices =
			fresh.length > MAX_NOTICES
				? [
						{
							key: null,
							title: format(t.jiraBugNoticeMany, String(fresh.length)),
							body: fresh.map((bug) => bug.key).join(", "),
						},
					]
				: fresh.map((bug) => ({
						key: bug.key,
						title:
							bug.via === null
								? format(t.jiraBugNoticeAssigned, bug.key)
								: format(t.jiraBugNoticeLinked, bug.key, bug.via),
						body: bug.summary,
					}));
		for (const notice of notices) {
			const shown = new Notification({ title: notice.title, body: notice.body.slice(0, 200) });
			shown.on("click", () => open(notice.key));
			shown.show();
		}
	};

	const check = async (): Promise<void> => {
		if (!ctx.settings().jiraBugAlerts) {
			site = null;
			return broadcast();
		}
		const client = await ctx.jira();
		if (client === null) {
			site = null;
			return broadcast();
		}
		const bugs = await currentBugs(client, ctx.settings());
		const all = await load();
		site = client.site;
		const { state, fresh } = nextBugState(all[site] ?? null, bugs);
		all[site] = state;
		await save();
		announce(fresh);
		await broadcast();
	};

	const guarded = (): Promise<void> => {
		running ??= check()
			.catch(() => {})
			.finally(() => {
				running = null;
			});
		return running;
	};

	setTimeout(() => {
		void guarded();
		setInterval(() => void guarded(), INTERVAL);
	}, FIRST_CHECK);

	return {
		unseen,
		check: guarded,
		async seen(keys) {
			if (site === null) return;
			const all = await load();
			const state = all[site];
			if (state === undefined) return;
			const next = markSeen(state, keys);
			if (next.unseen.length === state.unseen.length) return;
			all[site] = next;
			await save();
			await broadcast();
		},
	};
}
