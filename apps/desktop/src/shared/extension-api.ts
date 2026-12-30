/** What goes between an extension's host window and the main process. */

export const EXTENSION_CHANNEL = {
	request: "kalem-ext:request",
	call: "kalem-ext:call",
	result: "kalem-ext:result",
	event: "kalem-ext:event",
	workspace: "kalem-ext:workspace",
	settings: "kalem-ext:settings",
} as const;

/** The work profile in force, as an extension sees it. */
export interface ExtensionWorkspaceProfile {
	readonly id: string;
	readonly name: string;
	readonly color: string;
	readonly folders: readonly string[];
	readonly active: boolean;
}

/** What an extension is told when the open folders or the work profile change. */
export interface ExtensionWorkspace {
	readonly folders: readonly string[];
	readonly profile: { readonly id: string; readonly name: string } | null;
}

export interface ExtensionCall {
	readonly id: string;
	readonly kind: "command" | "tool" | "ui" | "references";
	readonly name: string;
	readonly input: unknown;
}

export interface ExtensionToolSpec {
	readonly name: string;
	readonly description: string;
	readonly parameters?: unknown;
	/** It changes something outside Kalem: the user is asked before each call. */
	readonly writes?: boolean;
}

/** Something of an extension's the user points the assistant to: its name and what the model reads. */
export interface ExtensionReference {
	readonly label: string;
	/** A few words beside it in the "@" list. */
	readonly detail: string;
	readonly text: string;
}

const MAX_REFERENCES = 20;
const MAX_REFERENCE_TEXT = 40_000;

export function parseReference(raw: unknown): ExtensionReference | null {
	const source = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const text = (value: unknown, max: number): string =>
		typeof value === "string" ? value.trim().slice(0, max) : "";
	const label = text(source.label, 200);
	const body = text(source.text, MAX_REFERENCE_TEXT);
	return label === "" || body === ""
		? null
		: { label, detail: text(source.detail, 200), text: body };
}

export const parseReferences = (raw: unknown): ExtensionReference[] =>
	(Array.isArray(raw) ? raw.slice(0, MAX_REFERENCES) : []).flatMap(
		(item) => parseReference(item) ?? [],
	);

export interface ExtensionHttpRequest {
	readonly method: string;
	readonly headers: Readonly<Record<string, string>>;
	readonly body: string | null;
	readonly timeoutMs: number;
}

export interface ExtensionHttpResponse {
	readonly ok: boolean;
	readonly status: number;
	readonly statusText: string;
	readonly url: string;
	readonly headers: Readonly<Record<string, string>>;
	readonly body: string;
}

export const MAX_HTTP_RESPONSE = 10 * 1024 * 1024;
export const DEFAULT_HTTP_TIMEOUT = 60_000;
export const MAX_HTTP_TIMEOUT = 300_000;
export const MAX_REDIRECTS = 5;

const FORBIDDEN_HEADERS = new Set(["host", "cookie", "proxy-authorization", "content-length"]);

export function parseHttpRequest(raw: unknown): ExtensionHttpRequest {
	const source = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
	// kalem-locale-ok: ASCII protocol values
	const method = typeof source.method === "string" ? source.method.toUpperCase() : "GET";
	if (!/^[A-Z]{3,7}$/.test(method)) throw new Error(`Bad method: ${method}`);
	const headers: Record<string, string> = {};
	const given = typeof source.headers === "object" && source.headers !== null ? source.headers : {};
	for (const [name, value] of Object.entries(given)) {
		if (typeof value !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(name)) continue;
		// kalem-locale-ok: ASCII protocol values
		if (FORBIDDEN_HEADERS.has(name.toLowerCase())) continue;
		headers[name] = value;
	}
	const body =
		source.body === undefined || source.body === null
			? null
			: typeof source.body === "string"
				? source.body
				: JSON.stringify(source.body);
	const timeout =
		typeof source.timeoutMs === "number" && Number.isFinite(source.timeoutMs)
			? source.timeoutMs
			: DEFAULT_HTTP_TIMEOUT;
	return { method, headers, body, timeoutMs: Math.min(Math.max(timeout, 1000), MAX_HTTP_TIMEOUT) };
}

/** The file a host window starts with: it loads the extension's host code and calls `activate`. */
export function hostStartScript(hostPath: string): string {
	return `try {
	const extension = await import(${JSON.stringify(`/${hostPath}`)});
	if (typeof extension.activate !== "function") throw new Error("The host file exports no activate(kalem) function.");
	await extension.activate(window.kalem);
	await window.kalem._ready();
} catch (error) {
	await window.kalem._failed(error);
}
`;
}

export const HOST_PAGE = `<!doctype html><meta charset="utf-8"><title>host</title><script type="module" src="/__kalem/start.js"></script>`;

export const EXTENSION_CSP =
	"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
	html: "text/html; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	mjs: "text/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
	json: "application/json; charset=utf-8",
	svg: "image/svg+xml",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	woff: "font/woff",
	woff2: "font/woff2",
	txt: "text/plain; charset=utf-8",
};

export function contentTypeOf(path: string): string {
	const dot = path.lastIndexOf(".");
	return (
		// kalem-locale-ok: ASCII protocol values
		CONTENT_TYPES[dot === -1 ? "" : path.slice(dot + 1).toLowerCase()] ?? "application/octet-stream"
	);
}

/** The script an extension's pane loads as `/__kalem/ui.js`: `window.kalem` talks to its host code through Kalem. */
export const UI_SCRIPT = `(() => {
	const pending = new Map();
	const listeners = [];
	const settingsListeners = [];
	const workspaceListeners = [];
	const editorListeners = [];
	let editorData;
	let hasEditorData = false;
	let next = 0;
	const params = new URLSearchParams(location.search);
	// Kalem says when the pane is out of sight: a hidden pane's page is otherwise "visible".
	let outOfSight = false;
	const native = (name) => Object.getOwnPropertyDescriptor(Document.prototype, name).get.call(document);
	try {
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (outOfSight ? "hidden" : native("visibilityState")) });
		Object.defineProperty(document, "hidden", { configurable: true, get: () => outOfSight || native("hidden") });
	} catch {}
	window.addEventListener("message", (event) => {
		if (event.source !== window.parent) return;
		const data = event.data;
		if (data === null || typeof data !== "object") return;
		if (data.kalem === "reply") {
			const waiting = pending.get(data.id);
			if (waiting === undefined) return;
			pending.delete(data.id);
			if (data.ok) waiting.resolve(data.value);
			else waiting.reject(new Error(data.error));
		} else if (data.kalem === "message") {
			for (const listener of listeners) listener(data.data);
		} else if (data.kalem === "editor-data") {
			editorData = data.data;
			hasEditorData = true;
			for (const listener of editorListeners) listener(editorData);
		} else if (data.kalem === "settings") {
			for (const listener of settingsListeners) listener();
		} else if (data.kalem === "workspace") {
			for (const listener of workspaceListeners) listener(data.workspace);
		} else if (data.kalem === "visibility") {
			if (outOfSight === !data.visible) return;
			outOfSight = !data.visible;
			document.dispatchEvent(new Event("visibilitychange"));
		} else if (data.kalem === "theme") {
			for (const [name, value] of Object.entries(data.vars)) document.documentElement.style.setProperty(name, value);
			document.documentElement.dataset.theme = data.dark ? "dark" : "light";
		}
	});
	window.kalem = {
		pane: params.get("pane"),
		editor: params.get("editor") === null ? null : { id: params.get("editor"), key: params.get("key") },
		language: params.get("lang") || "en",
		call(name, input) {
			return new Promise((resolve, reject) => {
				const id = ++next;
				pending.set(id, { resolve, reject });
				window.parent.postMessage({ kalem: "call", id, name, input: input ?? null }, "*");
			});
		},
		onMessage(listener) {
			listeners.push(listener);
		},
		onEditorData(listener) {
			editorListeners.push(listener);
			if (hasEditorData) listener(editorData);
		},
		onSettingsChanged(listener) {
			settingsListeners.push(listener);
		},
		onWorkspaceChanged(listener) {
			workspaceListeners.push(listener);
		},
	};
	window.parent.postMessage({ kalem: "ready" }, "*");
})();
`;
