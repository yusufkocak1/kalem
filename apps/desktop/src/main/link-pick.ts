import { randomUUID } from "node:crypto";
import type { BrowserWindow, IpcMainEvent } from "electron";
import { ipcMain } from "electron";
import { CHANNEL } from "../shared/bridge.js";
import type { LinkedItem } from "../shared/linked-item.js";
import { linkedItemOf } from "../shared/linked-item.js";

/** Has a window ask the user for a Jira issue or a Confluence page; `null` when they pick none or it closes. */
export function pickLink(window: BrowserWindow, purpose: string): Promise<LinkedItem | null> {
	const id = randomUUID();
	const { webContents } = window;
	return new Promise((resolve) => {
		const finish = (item: LinkedItem | null): void => {
			ipcMain.off(CHANNEL.extensionLinkPicked, answered);
			webContents.off("destroyed", gone);
			resolve(item);
		};
		const answered = (event: IpcMainEvent, answer: unknown, item: unknown): void => {
			if (event.sender === webContents && answer === id) finish(linkedItemOf(item));
		};
		const gone = (): void => finish(null);
		ipcMain.on(CHANNEL.extensionLinkPicked, answered);
		webContents.once("destroyed", gone);
		webContents.send(CHANNEL.extensionPickLink, id, purpose);
	});
}
