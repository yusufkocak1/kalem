import type { AppUpdater } from "electron-updater";

/** No byte for this long: the connection is taken as stuck. */
export const STALLED_AFTER = 45_000;

type Source = Pick<AppUpdater, "checkForUpdates" | "downloadUpdate" | "on" | "removeListener">;

/**
 * Downloads the update the updater points at, telling its percentage. The
 * updater itself waits for ever on a connection that went quiet; here that
 * is an error (`stalled`), so whoever asked is told.
 */
export async function downloadUpdate(
	updater: Source,
	stalled: () => Error,
	progress: (percent: number) => void,
	wait = STALLED_AFTER,
): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let giveUp: (error: Error) => void = () => {};
	const quiet = new Promise<never>((_resolve, reject) => {
		giveUp = reject;
	});
	const alive = (): void => {
		clearTimeout(timer);
		timer = setTimeout(() => giveUp(stalled()), wait);
	};
	const onProgress = (info: { readonly percent: number }): void => {
		alive();
		progress(Math.max(0, Math.min(100, Math.floor(info.percent))));
	};

	updater.on("download-progress", onProgress);
	alive();
	let cancel = (): void => {};
	try {
		const found = await Promise.race([updater.checkForUpdates(), quiet]);
		const token = found?.cancellationToken;
		if (token !== undefined) cancel = () => token.cancel();
		alive();
		await Promise.race([updater.downloadUpdate(token), quiet]);
	} catch (error) {
		// Otherwise the next try would wait on this same stuck download.
		cancel();
		throw error;
	} finally {
		clearTimeout(timer);
		updater.removeListener("download-progress", onProgress);
	}
}
