/**
 * Exporting the settings to a file and taking them from one: the user sees
 * what changes, and the MCP servers it brings, before anything does.
 */
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import { app, dialog, ipcMain } from "electron";
import type { Settings } from "../shared/bridge.js";
import { CHANNEL } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { SettingsFileError } from "../shared/settings-share.js";
import {
	describeImport,
	exportSettings,
	readSettingsFile,
	SETTINGS_FILE_EXTENSION,
} from "../shared/settings-share.js";
import { serverLine } from "./mode-share-ipc.js";
import type { SettingsStore } from "./settings.js";
import type { AppWindow } from "./windows.js";

export interface SettingsShareIpcContext {
	readonly store: SettingsStore;
	strings(): Strings;
	senderOf(event: IpcMainInvokeEvent): AppWindow;
	changeSettings(patch: Partial<Settings>): void;
}

const ERRORS: Readonly<Record<SettingsFileError, keyof Strings>> = {
	json: "modeImportNotJson",
	kind: "settingsImportNotSettings",
	newer: "modeImportNewer",
};
/** The question lists this many changes; the rest are counted. */
const LISTED = 14;

export function registerSettingsShareIpc(ctx: SettingsShareIpcContext): void {
	ipcMain.handle(CHANNEL.settingsExport, async (event): Promise<string | null> => {
		const t = ctx.strings();
		const result = await dialog.showSaveDialog(ctx.senderOf(event).window, {
			title: t.settingsExportTitle,
			defaultPath: join(
				app.getPath("documents"),
				`${t.settingsExportName}${SETTINGS_FILE_EXTENSION}`,
			),
			filters: [{ name: t.settingsFiles, extensions: ["json"] }],
		});
		if (result.canceled || result.filePath === undefined || result.filePath === "") return null;
		await writeFile(result.filePath, exportSettings(ctx.store.settings), "utf8");
		return result.filePath;
	});

	ipcMain.handle(CHANNEL.settingsImport, async (event): Promise<boolean> => {
		const { window } = ctx.senderOf(event);
		const t = ctx.strings();
		const opened = await dialog.showOpenDialog(window, {
			title: t.settingsImportTitle,
			properties: ["openFile", "dontAddToRecent"],
			filters: [{ name: t.settingsFiles, extensions: ["json"] }],
		});
		const path = opened.filePaths[0];
		if (opened.canceled || path === undefined) return false;
		const { settings } = ctx.store;
		const read = readSettingsFile(await readFile(path, "utf8").catch(() => ""), settings);
		if (!read.ok) {
			await dialog.showMessageBox(window, {
				type: "warning",
				message: format(t.settingsImportFailed, basename(path)),
				detail: t[ERRORS[read.error]],
			});
			return false;
		}
		const { patch, servers } = read.found;
		const lines = describeImport(t, patch);
		if (lines.length === 0 && servers.length === 0) {
			await dialog.showMessageBox(window, { type: "info", message: t.settingsImportSame });
			return false;
		}
		const buttons =
			servers.length > 0
				? [t.modeImportWithServers, t.settingsImportOnly, t.cancel]
				: [t.modeImportGo, t.cancel];
		const answer = await dialog.showMessageBox(window, {
			type: "question",
			message: t.settingsImportAsk,
			detail: [
				...lines.slice(0, LISTED).map((line) => `• ${line}`),
				...(lines.length > LISTED ? [format(t.settingsImportMore, lines.length - LISTED)] : []),
				...(servers.length === 0
					? []
					: ["", t.modeImportServers, ...servers.map(serverLine), "", t.modeImportServerWarning]),
			].join("\n"),
			buttons,
			defaultId: 0,
			cancelId: buttons.length - 1,
			noLink: true,
		});
		if (answer.response === buttons.length - 1) return false;
		const withServers = servers.length > 0 && answer.response === 0;
		ctx.changeSettings({
			...patch,
			...(withServers
				? { assistantMcpServers: [...settings.assistantMcpServers, ...servers] }
				: {}),
		});
		return true;
	});
}
