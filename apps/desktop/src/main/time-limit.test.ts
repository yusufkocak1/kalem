import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoAnswerError, setNoAnswerText, timeLimited } from "./time-limit.js";

const never = new Promise<never>(() => {});

beforeEach(() => {
	vi.useFakeTimers();
	setNoAnswerText((host) => `${host}: no answer`);
});
afterEach(() => vi.useRealTimers());

describe("timeLimited", () => {
	it("gives up on a server that never answers, and lets the request go", async () => {
		let signal: AbortSignal | null | undefined;
		const fetch = timeLimited((_url, init) => {
			signal = init?.signal;
			return never;
		}, 1000);
		const answer = fetch("https://jira.example.com/rest/api/2/myself").catch((error) => error);
		await vi.advanceTimersByTimeAsync(999);
		expect(signal?.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		const error = await answer;
		expect(error).toBeInstanceOf(NoAnswerError);
		expect(error.message).toBe("jira.example.com: no answer");
		expect(signal?.aborted).toBe(true);
	});

	it("gives a change and a sent file longer", async () => {
		const settled = vi.fn();
		const fetch = timeLimited(() => never, 1000);
		void fetch("https://x.test/a", { method: "PUT", body: "{}" }).catch(() => settled("change"));
		void fetch("https://x.test/a", { method: "POST", body: new FormData() }).catch(() =>
			settled("file"),
		);
		await vi.advanceTimersByTimeAsync(119_000);
		expect(settled).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(2000);
		expect(settled.mock.calls).toEqual([["change"]]);
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(settled.mock.calls).toEqual([["change"], ["file"]]);
	});

	it("gives up on an answer that stops halfway, not on one that comes slowly", async () => {
		const answerWith = (parts: number) =>
			timeLimited(async () => {
				let sent = 0;
				return new Response(
					new ReadableStream<Uint8Array>({
						async pull(controller) {
							if (sent === parts) return never;
							await new Promise((resolve) => setTimeout(resolve, 800));
							controller.enqueue(new TextEncoder().encode(String(sent++)));
							if (parts === 3 && sent === 3) controller.close();
						},
					}),
					{ status: 201, headers: { "X-Seen": "yes" } },
				);
			}, 1000);

		const slow = await answerWith(3)("https://x.test/a");
		expect([slow.status, slow.headers.get("X-Seen")]).toEqual([201, "yes"]);
		const text = slow.text();
		await vi.advanceTimersByTimeAsync(2400);
		expect(await text).toBe("012");

		const cut = await answerWith(1)("https://x.test/a");
		const failure = cut.text().catch((error) => error);
		await vi.advanceTimersByTimeAsync(3000);
		expect(await failure).toBeInstanceOf(NoAnswerError);
	});

	it("still stops when the caller says so", async () => {
		const caller = new AbortController();
		const fetch = timeLimited(
			(_url, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
				}),
		);
		const answer = fetch("https://x.test/a", { signal: caller.signal }).catch((error) => error);
		caller.abort(new Error("stopped"));
		expect((await answer).message).toBe("stopped");
	});

	it("leaves an answer without a body as it is", async () => {
		const response = new Response(null, { status: 204 });
		expect(await timeLimited(async () => response)("https://x.test/a")).toBe(response);
	});
});
