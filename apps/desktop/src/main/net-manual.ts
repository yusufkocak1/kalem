import { net } from "electron";

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

// Electron's net.fetch fails a manual redirect with "Redirect was cancelled" instead of returning it.
export function fetchWithoutRedirects(url: string, init: RequestInit = {}): Promise<Response> {
	return new Promise((resolve, reject) => {
		let settled = false;
		const finish = (value: Response | Error): void => {
			if (settled) return;
			settled = true;
			init.signal?.removeEventListener("abort", onAbort);
			if (value instanceof Error) reject(value);
			else resolve(value);
		};
		const request = net.request({ url, method: init.method ?? "GET", redirect: "manual" });
		const onAbort = (): void => {
			request.abort();
			finish(init.signal?.reason instanceof Error ? init.signal.reason : new Error("Aborted."));
		};
		if (init.signal?.aborted) return onAbort();
		init.signal?.addEventListener("abort", onAbort);
		for (const [name, value] of new Headers(init.headers).entries()) request.setHeader(name, value);

		request.on("redirect", (status, _method, location, headers) => {
			const answer = new Headers();
			for (const [name, value] of Object.entries(headers))
				for (const item of value) answer.append(name, item);
			answer.set("location", location);
			finish(new Response(null, { status, headers: answer }));
			request.abort();
		});
		request.on("response", (message) => {
			const chunks: Buffer[] = [];
			message.on("data", (chunk: Buffer) => chunks.push(chunk));
			message.on("error", (error: Error) => finish(error));
			message.on("end", () => {
				const headers = new Headers();
				for (const [name, value] of Object.entries(message.headers))
					for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
				const body = NULL_BODY.has(message.statusCode) ? null : Buffer.concat(chunks);
				finish(
					new Response(body, {
						status: message.statusCode,
						statusText: message.statusMessage,
						headers,
					}),
				);
			});
		});
		request.on("error", (error) => finish(error));
		request.on("abort", () => finish(new Error("Aborted.")));
		if (init.body !== undefined && init.body !== null) request.write(String(init.body));
		request.end();
	});
}
