import type { BrowserWindow, MessageBoxOptions } from "electron";
import { app, dialog, net, shell } from "electron";
import type { UpdateState } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { networkLog } from "./network-log.js";
import type { ProxyManager } from "./proxy.js";
import type { SettingsStore } from "./settings.js";
import { downloadUpdate } from "./update-download.js";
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

/** GitHub is given this long to answer. */
const ANSWER_WAIT = 20_000;

export interface UpdaterOptions {
	readonly store: SettingsStore;
	strings(): Strings;
	window(): BrowserWindow | undefined;
	readonly proxy: Pick<ProxyManager, "cover" | "loginFor">;
	/** The app is about to restart into the new version. */
	restarting(): void;
	changed(state: UpdateState | null): void;
}

/**
 * Looks for a newer `desktop-v*` release on GitHub. The installed app
 * downloads and installs it after asking; the portable exe cannot replace
 * itself, so it only points at the download page.
 */
export class Updater {
	readonly #options: UpdaterOptions;
	#busy = false;
	/** Whether somebody is waiting for the answer of the check under way. */
	#asked = false;
	#state: UpdateState | null = null;
	/** Installs the downloaded version. */
	#install: (() => void) | null = null;

	constructor(options: UpdaterOptions) {
		this.#options = options;
	}

	get state(): UpdateState | null {
		return this.#state;
	}

	#show(state: UpdateState | null): void {
		this.#state = state;
		this.#options.changed(state);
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
		if (this.#state?.stage === "ready") {
			if (manual) await this.#offerRestart(this.#state.version);
			return;
		}
		if (this.#state?.stage === "downloading") {
			if (manual) await this.#showDownload(this.#state);
			return;
		}
		this.#asked ||= manual;
		if (this.#asked && this.#state === null) this.#show({ stage: "checking" });
		if (this.#busy) return;
		this.#busy = true;
		const t = this.#options.strings();
		try {
			const release = await this.#latest().finally(() => this.#show(null));
			this.#options.store.update({ lastUpdateCheck: Date.now() });

			if (release === null || compareVersions(release.version, app.getVersion()) <= 0) {
				if (this.#asked) {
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
			if (this.#asked) {
				const late = error instanceof Error && error.name === "TimeoutError";
				await this.#ask({
					type: "error",
					message: t.updateFailed,
					detail: late ? t.updateTimeout : errorMessage(error),
					buttons: ["OK"],
				});
			}
		} finally {
			this.#busy = false;
			this.#asked = false;
			if (this.#state?.stage === "checking") this.#show(null);
		}
	}

	async #showDownload(state: UpdateState & { stage: "downloading" }): Promise<void> {
		const t = this.#options.strings();
		await this.#ask({
			type: "info",
			message: format(t.updateDownloading, state.version, state.percent),
			detail: t.updateDownloadingDetail,
			buttons: ["OK"],
		});
	}

	/** From the API, or from the releases feed when the API turns the request away. */
	async #latest(): Promise<Release | null> {
		const headers = { "User-Agent": "Kalem" };
		const response = await fetch(RELEASES_URL, {
			headers: { ...headers, Accept: "application/vnd.github+json" },
			signal: AbortSignal.timeout(ANSWER_WAIT),
		});
		if (response.ok)
			return latestRelease(
				await response.json(),
				process.platform === "darwin" ? ".dmg" : undefined,
			);

		const feed = await fetch(RELEASES_FEED_URL, {
			headers,
			signal: AbortSignal.timeout(ANSWER_WAIT),
		}).catch(() => null);
		if (feed === null || !feed.ok) throw new Error(`GitHub: ${response.status}`);
		const release = latestReleaseInFeed(await feed.text());
		if (release === null) return null;
		const manifest = await fetch(`${release.downloads}/latest.yml`, {
			method: "HEAD",
			headers,
			signal: AbortSignal.timeout(ANSWER_WAIT),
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

		try {
			await this.#download(release);
		} catch (error) {
			this.#show(null);
			const answer = await this.#ask({
				type: "error",
				message: format(t.updateDownloadFailed, release.version),
				detail: `${errorMessage(error)}\n\n${t.updateDownloadByHand}`,
				buttons: [t.updateOpenPage, t.cancel],
				defaultId: 0,
				cancelId: 1,
				noLink: true,
			});
			if (answer === 0) await shell.openExternal(release.page);
			return;
		}
		this.#show({ stage: "ready", version: release.version });
		await this.#offerRestart(release.version);
	}

	async #download(release: Release): Promise<void> {
		const { version } = release;
		this.#show({ stage: "downloading", version, percent: 0 });
		const { autoUpdater } = await import("electron-updater");
		const { proxy } = this.#options;
		// The updater has a session of its own, which knows nothing of the proxy in Settings,
		// and waits for ever for a proxy's login that nobody gives.
		await proxy.cover(autoUpdater.netSession);
		autoUpdater.removeAllListeners("login");
		autoUpdater.on("login", (info, callback) => {
			const login = proxy.loginFor(info);
			// Without a login the request fails, and the reason is shown.
			if (login === null) (callback as () => void)();
			else callback(login.username, login.password);
		});
		// What goes wrong is worth keeping in the log; its report of each step is not.
		autoUpdater.logger = { info: () => {}, warn: console.warn, error: console.error };
		autoUpdater.autoDownload = false;
		autoUpdater.autoInstallOnAppQuit = true;
		autoUpdater.setFeedURL({ provider: "generic", url: release.downloads });
		await downloadUpdate(
			autoUpdater,
			() => new Error(this.#options.strings().updateStalled),
			(percent) => {
				if (this.#state?.stage === "downloading" && this.#state.percent === percent) return;
				this.#show({ stage: "downloading", version, percent });
			},
		);
		this.#install = () => autoUpdater.quitAndInstall();
	}

	async #offerRestart(version: string): Promise<void> {
		const t = this.#options.strings();
		const restart = await this.#ask({
			type: "info",
			message: format(t.updateReady, version),
			detail: t.updateReadyDetail,
			buttons: [t.restart, t.later],
			defaultId: 0,
			cancelId: 1,
			noLink: true,
		});
		if (restart !== 0) return;
		this.#options.restarting();
		// Unsaved documents are asked about as the windows close.
		this.#install?.();
	}
}
