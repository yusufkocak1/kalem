/** "Report a Problem": the app's log and what it runs on, in one text file the user can read before sending it. */
import { writeFile } from "node:fs/promises";
import { release, type as systemName, totalmem } from "node:os";
import { join } from "node:path";
import type { BrowserWindow } from "electron";
import { app, dialog, shell } from "electron";
import type { Settings } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import type { AppLog } from "./app-log.js";

const ISSUES_URL = "https://github.com/yusufkocak1/kalem/issues/new";

export interface ReportContext {
	readonly log: AppLog;
	readonly strings: Strings;
	readonly settings: Settings;
	readonly window: BrowserWindow | undefined;
	/** How many windows and tabs are open. */
	readonly open: { readonly windows: number; readonly tabs: number };
	extensions(): Promise<readonly { id: string; version: string; enabled: boolean }[]>;
}

/** What the app runs on: in the report's head, and in the log at each start. */
export function systemLine(): string {
	return `Kalem ${app.getVersion()} · Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · ${systemName()} ${release()} ${process.arch}`;
}

/** Settings that may explain a fault, none that says anything about the user. */
const TOLD = [
	"language",
	"theme",
	"windowMaterial",
	"tabsInTitleBar",
	"autoSave",
	"restoreSession",
	"proxyMode",
	"tray",
	"checkUpdates",
] as const satisfies readonly (keyof Settings)[];

export async function reportText(ctx: ReportContext): Promise<string> {
	const extensions = await ctx.extensions().catch(() => []);
	return [
		systemLine(),
		new Date().toISOString(),
		`${Math.round(totalmem() / 1024 ** 3)} GB · ${app.getLocale()} · ${app.isPackaged ? "installed" : "from source"}`,
		`${ctx.open.windows} windows, ${ctx.open.tabs} tabs`,
		"",
		"Settings",
		...TOLD.map((key) => `  ${key}: ${JSON.stringify(ctx.settings[key])}`),
		"",
		"Extensions",
		...(extensions.length === 0
			? ["  none"]
			: extensions.map(
					(each) => `  ${each.id} ${each.version}${each.enabled ? "" : " (turned off)"}`,
				)),
		"",
		"Log",
		ctx.log.read(),
	].join("\n");
}

export async function reportProblem(ctx: ReportContext): Promise<void> {
	const { strings: t, window } = ctx;
	const ask = async (options: Electron.MessageBoxOptions): Promise<number> =>
		(window === undefined || window.isDestroyed()
			? await dialog.showMessageBox(options)
			: await dialog.showMessageBox(window, options)
		).response;
	const choice = await ask({
		type: "info",
		message: t.reportTitle,
		detail: t.reportDetail,
		buttons: [t.reportSave, t.reportShowLog, t.cancel],
		defaultId: 0,
		cancelId: 2,
	});
	if (choice === 1) {
		const failure = await shell.openPath(ctx.log.folder);
		if (failure !== "") console.warn("The log's folder could not be shown:", failure);
	}
	if (choice !== 0) return;
	const day = new Date().toISOString().slice(0, 10);
	const options: Electron.SaveDialogOptions = {
		defaultPath: join(app.getPath("downloads"), `${t.reportFile}-${day}.txt`),
		filters: [{ name: t.textDocuments, extensions: ["txt"] }],
	};
	const { canceled, filePath } =
		window === undefined || window.isDestroyed()
			? await dialog.showSaveDialog(options)
			: await dialog.showSaveDialog(window, options);
	if (canceled || filePath === "") return;
	try {
		await writeFile(filePath, await reportText(ctx), "utf8");
	} catch (error) {
		await ask({
			type: "error",
			message: t.saveFailed,
			detail: error instanceof Error ? error.message : String(error),
		});
		return;
	}
	const next = await ask({
		type: "info",
		message: t.reportSaved,
		detail: `${filePath}\n\n${t.reportSavedDetail}`,
		buttons: [t.reportOpenIssue, t.reportShowFile, t.reportDone],
		defaultId: 0,
		cancelId: 2,
	});
	if (next === 0) await shell.openExternal(ISSUES_URL);
	if (next !== 2) shell.showItemInFolder(filePath);
}
