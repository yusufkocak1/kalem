/**
 * Requests that do not wait forever. A server that takes a request and never
 * answers (a VPN that dropped, a proxy that swallows it) used to leave
 * "Connecting…" on the screen for good, and held up every request behind it.
 */

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** For the answer to begin, and then for each next part of it. */
const ANSWER_LIMIT = 60_000;
/** A change is not cut off early: the server may be at work on it. */
const WRITE_LIMIT = 2 * 60_000;
/** Until a sent file is answered, its sending included. */
const UPLOAD_LIMIT = 10 * 60_000;

/** The server did not answer in time; the message is the user's to read. */
export class NoAnswerError extends Error {}

let noAnswerText = (host: string): string => `${host} did not answer in time.`;

/** Sets the sentence the errors say, once the interface language is known. */
export function setNoAnswerText(text: (host: string) => string): void {
	noAnswerText = text;
}

function hostOf(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return url;
	}
}

/** The end-to-end tests do not wait a minute. */
function forced(): number | undefined {
	const value = Number(process.env.KALEM_ANSWER_LIMIT);
	return Number.isFinite(value) && value > 0 ? value : undefined;
}

function limitFor(init: RequestInit | undefined, answer: number): number {
	const body = init?.body ?? null;
	if (body !== null && typeof body !== "string") return Math.max(answer, UPLOAD_LIMIT);
	return (init?.method ?? "GET") === "GET" ? answer : Math.max(answer, WRITE_LIMIT);
}

/** `work`, or a rejection with `late()` once `limit` ms have passed. */
async function inTime<T>(work: Promise<T>, limit: number, late: () => Error): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			work,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(late()), limit);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** The answer with its body given up on when it stops coming. */
function watched(response: Response, limit: number, late: () => Error): Response {
	if (response.body === null || [204, 205, 304].includes(response.status)) return response;
	const reader = response.body.getReader();
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const { done, value } = await inTime(reader.read(), limit, late);
				if (done) controller.close();
				else controller.enqueue(value);
			} catch (error) {
				controller.error(error);
			}
		},
		cancel: (reason) => reader.cancel(reason),
	});
	const { status, statusText, headers, url } = response;
	return Object.defineProperty(new Response(body, { status, statusText, headers }), "url", {
		value: url,
	});
}

/** `fetchImpl`, failing with `NoAnswerError` when the server goes quiet for `answer` ms. */
export function timeLimited(fetchImpl: Fetch, answer = ANSWER_LIMIT): Fetch {
	return async (url, init) => {
		const stop = new AbortController();
		const signal = init?.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal;
		const late = (): Error => {
			const error = new NoAnswerError(noAnswerText(hostOf(url)));
			stop.abort(error);
			return error;
		};
		const response = await inTime(
			fetchImpl(url, { ...init, signal }),
			forced() ?? limitFor(init, answer),
			late,
		);
		return watched(response, forced() ?? answer, late);
	};
}
