import type { BrowserWindow, MessageBoxOptions } from "electron";
import { app, dialog, net, shell } from "electron";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { networkLog } from "./network-log.js";
import type { SettingsStore } from "./settings.js";
import type { Release } from "./updates.js";
import {
	checkDue,
	compareVersions,
	latestRelease,
	latestReleaseInFeed,
	RELEASES_FEED_URL,
	RELEASES_URL,
} from "./updates.js";
import { errorMessage } from "./windows.js";

/** Electron's fetch, its requests in the debug mode's network log. */
const fetch = networkLog.trace("updates", (url: string, init?: RequestInit) =>
	net.fetch(url, init),
);

export interface UpdaterOptions {
	readonly store: SettingsStore;
	strings(): Strings;
	window(): BrowserWindow | undefined;
}

/**
 * Looks for a newer `desktop-v*` release on GitHub. The installed app
 * downloads and installs it after asking; the portable exe cannot replace
 * itself, so it only points at the download page.
 */
export class Updater {
	readonly #options: UpdaterOptions;
	#busy = false;

	constructor(options: UpdaterOptions) {
		this.#options = options;
	}

	/** The NSIS install; the portable launcher sets this variable. */
	get #installed(): boolean {
		return app.isPackaged && process.platform === "win32" && !process.env.PORTABLE_EXECUTABLE_FILE;
	}

	async #ask(options: MessageBoxOptions): Promise<number> {
		const win = this.#options.window();
		const { response } =
			win === undefined
				? await dialog.showMessageBox(options)
				: await dialog.showMessageBox(win, options);
		return response;
	}

	/** At startup: at most once a day, only when enabled, silent unless there is news. */
	checkInBackground(): void {
		const { store } = this.#options;
		if (!app.isPackaged || !store.settings.checkUpdates) return;
		if (!checkDue(store.state.lastUpdateCheck, Date.now())) return;
		void this.check(false);
	}

	async check(manual: boolean): Promise<void> {
		if (this.#busy) return;
		this.#busy = true;
		const t = this.#options.strings();
		try {
			const release = await this.#latest();
			this.#options.store.update({ lastUpdateCheck: Date.now() });

			if (release === null || compareVersions(release.version, app.getVersion()) <= 0) {
				if (manual) {
					await this.#ask({
						type: "info",
						message: format(t.updateNone, app.getVersion()),
						buttons: ["OK"],
					});
				}
				return;
			}
			await this.#offer(release);
		} catch (error) {
			if (manual) {
				await this.#ask({
					type: "error",
					message: t.updateFailed,
					detail: errorMessage(error),
					buttons: ["OK"],
				});
			}
		} finally {
			this.#busy = false;
		}
	}

	/** From the API, or from the releases feed when the API turns the request away. */
	async #latest(): Promise<Release | null> {
		const headers = { "User-Agent": "Kalem" };
		const response = await fetch(RELEASES_URL, {
			headers: { ...headers, Accept: "application/vnd.github+json" },
		});
		if (response.ok)
			return latestRelease(
				await response.json(),
				process.platform === "darwin" ? ".dmg" : undefined,
			);

		const feed = await fetch(RELEASES_FEED_URL, { headers }).catch(() => null);
		if (feed === null || !feed.ok) throw new Error(`GitHub: ${response.status}`);
		const release = latestReleaseInFeed(await feed.text());
		if (release === null) return null;
		const manifest = await fetch(`${release.downloads}/latest.yml`, {
			method: "HEAD",
			headers,
		}).catch(() => null);
		return { ...release, installable: manifest?.ok === true };
	}

	async #offer(release: Release): Promise<void> {
		const t = this.#options.strings();
		const message = format(t.updateAvailable, release.version, app.getVersion());

		if (!this.#installed || !release.installable) {
			const choice = await this.#ask({
				type: "info",
				message,
				detail: t.updateManual,
				buttons: [t.updateOpenPage, t.later],
				defaultId: 0,
				cancelId: 1,
				noLink: true,
			});
			if (choice === 0) await shell.openExternal(release.page);
			return;
		}

		const choice = await this.#ask({
			type: "info",
			message,
			buttons: [t.updateInstall, t.updateNotes, t.later],
			defaultId: 0,
			cancelId: 2,
			noLink: true,
		});
		if (choice === 1) await shell.openExternal(release.page);
		if (choice !== 0) return;

		const { autoUpdater } = await import("electron-updater");
		autoUpdater.autoDownload = false;
		autoUpdater.autoInstallOnAppQuit = true;
		autoUpdater.setFeedURL({ provider: "generic", url: release.downloads });
		await autoUpdater.checkForUpdates();
		await autoUpdater.downloadUpdate();

		const restart = await this.#ask({
			type: "info",
			message: format(t.updateReady, release.version),
			detail: t.updateReadyDetail,
			buttons: [t.restart, t.later],
			defaultId: 0,
			cancelId: 1,
			noLink: true,
		});
		// Unsaved documents are asked about as the windows close.
		if (restart === 0) autoUpdater.quitAndInstall();
	}
}
