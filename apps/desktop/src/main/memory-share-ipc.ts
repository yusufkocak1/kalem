/**
 * Sharing the user's memory with teammates: the cards, and the environments
 * when asked (variables and secrets' names, never a value), written to a
 * file the user picks; a teammate's file taken in once the user has seen
 * what it adds.
 */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import { app, dialog, ipcMain } from "electron";
import type { MemoryShareResult, Settings } from "../shared/bridge.js";
import { CHANNEL } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { MemoryFileError } from "../shared/memory-share.js";
import { exportMemory, mergeMemory, parseMemoryFile } from "../shared/memory-share.js";
import type { SettingsStore } from "./settings.js";
import type { AppWindow } from "./windows.js";

export interface MemoryShareIpcContext {
	readonly store: SettingsStore;
	strings(): Strings;
	senderOf(event: IpcMainInvokeEvent): AppWindow;
	changeSettings(patch: Partial<Settings>): void;
}

const ERRORS: Readonly<Record<MemoryFileError, keyof Strings>> = {
	json: "memoryImportNotJson",
	kind: "memoryImportNotMemory",
	newer: "memoryImportNewer",
	empty: "memoryImportEmpty",
};

export function registerMemoryShareIpc(ctx: MemoryShareIpcContext): void {
	ipcMain.handle(
		CHANNEL.memoryExport,
		async (event, withEnvironments: unknown): Promise<MemoryShareResult | null> => {
			const win = ctx.senderOf(event);
			const t = ctx.strings();
			const settings = ctx.store.settings;
			const { file, leftOut } = exportMemory(
				settings.assistantMemory,
				settings.assistantEnvironments,
				withEnvironments === true,
			);
			const result = await dialog.showSaveDialog(win.window, {
				title: t.memoryExportTitle,
				defaultPath: join(app.getPath("documents"), "kalem-memory.json"),
				filters: [{ name: t.memoryFiles, extensions: ["json"] }],
			});
			if (result.canceled || result.filePath === undefined || result.filePath === "") return null;
			await writeFile(result.filePath, `${JSON.stringify(file, null, 2)}\n`, "utf8");
			return {
				message:
					leftOut === 0
						? format(t.memoryExported, result.filePath)
						: format(t.memoryExportedLeftOut, result.filePath, leftOut),
			};
		},
	);

	ipcMain.handle(CHANNEL.memoryImport, async (event): Promise<MemoryShareResult | null> => {
		const win = ctx.senderOf(event);
		const t = ctx.strings();
		const opened = await dialog.showOpenDialog(win.window, {
			title: t.memoryImportTitle,
			properties: ["openFile", "dontAddToRecent"],
			filters: [{ name: t.memoryFiles, extensions: ["json"] }],
		});
		const path = opened.filePaths[0];
		if (opened.canceled || path === undefined) return null;
		const read = parseMemoryFile(await readFile(path, "utf8").catch(() => ""));
		if (!read.ok) {
			await dialog.showMessageBox(win.window, {
				type: "warning",
				message: format(t.memoryImportFailed, basename(path)),
				detail: t[ERRORS[read.error]],
			});
			return null;
		}
		const settings = ctx.store.settings;
		const merged = mergeMemory(
			settings.assistantMemory,
			settings.assistantEnvironments,
			read.file,
			() => `env-${randomUUID().slice(0, 8)}`,
		);
		const answer = await dialog.showMessageBox(win.window, {
			type: "question",
			message: format(t.memoryImportAsk, read.file.cards.length, read.file.environments.length),
			detail: [
				t.memoryImportDetail,
				...read.file.cards.map((card) => `• ${card.title}`),
				...read.file.environments.map((environment) => `• ${environment.name}`),
				...(merged.secretsToFill.length === 0
					? []
					: ["", format(t.memoryImportFill, merged.secretsToFill.join(", "))]),
			].join("\n"),
			buttons: [t.memoryImportGo, t.cancel],
			defaultId: 0,
			cancelId: 1,
			noLink: true,
		});
		if (answer.response !== 0) return null;
		ctx.changeSettings({
			assistantMemory: merged.cards,
			assistantEnvironments: merged.environments,
		});
		return { message: format(t.memoryImported, merged.added, merged.updated) };
	});
}
