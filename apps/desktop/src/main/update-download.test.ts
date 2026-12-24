import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadUpdate } from "./update-download.js";

class FakeUpdater extends EventEmitter {
	readonly token = { cancel: vi.fn() };
	finish: () => void = () => {};
	fail: (error: Error) => void = () => {};
	checkForUpdates = vi.fn(async () => ({ cancellationToken: this.token }));
	downloadUpdate = vi.fn(
		() =>
			new Promise<string[]>((resolve, reject) => {
				this.finish = () => resolve([]);
				this.fail = reject;
			}),
	);
}

const start = (updater: FakeUpdater, percents: number[] = []) =>
	downloadUpdate(
		updater as unknown as Parameters<typeof downloadUpdate>[0],
		() => new Error("stalled"),
		(percent) => percents.push(percent),
		1000,
	);

describe("downloadUpdate", () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it("tells the percentage and ends with the download", async () => {
		const updater = new FakeUpdater();
		const percents: number[] = [];
		const done = start(updater, percents);
		await vi.advanceTimersByTimeAsync(0);
		updater.emit("download-progress", { percent: 12.7 });
		updater.emit("download-progress", { percent: 100 });
		updater.finish();
		await done;
		expect(percents).toEqual([12, 100]);
		expect(updater.listenerCount("download-progress")).toBe(0);
		expect(updater.token.cancel).not.toHaveBeenCalled();
	});

	it("goes on as long as bytes come, and gives up when they stop", async () => {
		const updater = new FakeUpdater();
		const done = start(updater);
		const failed = expect(done).rejects.toThrow("stalled");
		for (let i = 0; i < 5; i++) {
			await vi.advanceTimersByTimeAsync(900);
			updater.emit("download-progress", { percent: i });
		}
		expect(updater.token.cancel).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		await failed;
		expect(updater.token.cancel).toHaveBeenCalledOnce();
	});

	it("gives up on a check that is never answered", async () => {
		const updater = new FakeUpdater();
		updater.checkForUpdates.mockReturnValue(new Promise(() => {}));
		const failed = expect(start(updater)).rejects.toThrow("stalled");
		await vi.advanceTimersByTimeAsync(1000);
		await failed;
		expect(updater.downloadUpdate).not.toHaveBeenCalled();
	});

	it("passes on why the download failed", async () => {
		const updater = new FakeUpdater();
		const failed = expect(start(updater)).rejects.toThrow("ENOSPC");
		await vi.advanceTimersByTimeAsync(0);
		updater.fail(new Error("ENOSPC"));
		await failed;
	});
});
