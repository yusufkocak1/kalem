/**
 * Runs the extensions: each one's host code in a hidden, sandboxed page
 * of its own session, which can reach nothing but its own files. All it
 * does goes through the `kalem` object (see `extension-preload.ts`) and is
 * checked here against the permissions the user granted: the servers it
 * may reach, whether it may give the assistant tools.
 */
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { IpcMainInvokeEvent, Session, WebContents } from "electron";
import { BrowserWindow, dialog, ipcMain, session, shell, WebContentsView } from "electron";
import type {
	ExtensionEditorTab,
	ExtensionReferenceItem,
	ExtensionStatusItem,
} from "../shared/bridge.js";
import type {
	ExtensionCall,
	ExtensionHttpResponse,
	ExtensionReference,
	ExtensionToolSpec,
	ExtensionWorkspace,
	ExtensionWorkspaceProfile,
} from "../shared/extension-api.js";
import {
	contentTypeOf,
	EXTENSION_CHANNEL,
	EXTENSION_CSP,
	HOST_PAGE,
	hostStartScript,
	MAX_HTTP_RESPONSE,
	MAX_REDIRECTS,
	parseHttpRequest,
	parseReference,
	parseReferences,
	UI_SCRIPT,
} from "../shared/extension-api.js";
import type { ExtensionManifest, ExtensionPermissions } from "../shared/extensions.js";
import { hostOfSetting, isAllowedUrl, isToolName, safeEntryPath } from "../shared/extensions.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { LinkedItem } from "../shared/linked-item.js";
import { linkedItemOf } from "../shared/linked-item.js";
import type { KalemTool } from "./assistant-tools.js";
import { registerTools, toolNamed, unregisterTools } from "./assistant-tools.js";
import { fileCall } from "./extension-files.js";
import { ExtensionProcesses, parseSpawnRequest } from "./extension-process.js";
import type { ExtensionStore, InstalledExtension } from "./extension-store.js";
import UI_STYLE from "./extension-ui-kit.kit.css";
import { fetchWithoutRedirects } from "./net-manual.js";
import { networkLog } from "./network-log.js";
import { EXTENSION_SCHEME } from "./protocol.js";

export type ExtensionStatus = "stopped" | "idle" | "starting" | "running" | "failed";

export interface ExtensionRuntimeState {
	readonly status: ExtensionStatus;
	readonly error: string | null;
	readonly log: readonly string[];
}

interface Running {
	readonly manifest: ExtensionManifest;
	readonly granted: ExtensionPermissions;
	readonly view: WebContentsView;
	readonly contents: WebContents;
	status: ExtensionStatus;
	error: string | null;
	readonly tools: Set<string>;
	readonly specs: Map<string, ExtensionToolSpec>;
	readonly commands: Set<string>;
	readonly uiHandlers: Set<string>;
	references: boolean;
}

interface Waiting {
	readonly owner: number;
	resolve(value: unknown): void;
	reject(error: Error): void;
}

export interface ExtensionHostOptions {
	readonly store: ExtensionStore;
	readonly preloadPath: string;
	strings(): Strings;
	/** Something the menu or the settings show changed. */
	changed(): void;
	/** Sends the extension's panes a message from its host code. */
	postToUi(id: string, message: unknown): void;
	/** Brings one of the extension's panes into view. */
	showPane(id: string, pane: string): void;
	/** Shows the extension's own settings. */
	openSettings(id: string): void;
	/** Opens one of the extension's editors as a tab, or brings the tab with that key forward. */
	openEditor(id: string, tab: ExtensionEditorTab): void;
	/** Closes the extension's editor tab with that key. */
	closeEditor(id: string, key: string): void;
	/** Adds a folder to the open folders. */
	addFolder(folder: string): void;
	/** Asks the assistant the user set up, without tools; resolves to its reply. */
	complete(system: string, prompt: string): Promise<string>;
	/** Adds a reference to the question being written to the assistant, and shows it. */
	reference(name: string, reference: ExtensionReference): void;
	/** Lets the user pick a Jira issue or a Confluence page; `null` when they pick none. */
	pickLink(purpose: string): Promise<LinkedItem | null>;
	/** Opens an issue or a page in Kalem when it is on the connected site, else in the browser. */
	openLink(item: LinkedItem): void;
	/** The app's language (`tr`, `en`). */
	language(): string;
	/** The open folders, the first one first. */
	workspaceFolders(): readonly string[];
	/** The work profiles, the active one marked. */
	workspaceProfiles(): readonly ExtensionWorkspaceProfile[];
	/** The status bar items of every extension changed. */
	statusItemsChanged(): void;
}

const MAX_LOG_LINES = 200;
const TOOL_TIMEOUT = 5 * 60_000;
const START_TIMEOUT = 30_000;
const REFERENCES_TIMEOUT = 10_000;

const fetchTraced = networkLog.trace("extensions", (url: string, init?: RequestInit) =>
	fetchWithoutRedirects(url, init),
);

const partitionOf = (id: string): string => `persist:kalem-ext-${id}`;

export class ExtensionHost {
	readonly #options: ExtensionHostOptions;
	readonly #running = new Map<string, Running>();
	readonly #byContents = new Map<number, string>();
	readonly #waiting = new Map<string, Waiting>();
	readonly #logs = new Map<string, string[]>();
	readonly #sessions = new Set<string>();
	readonly #stopped = new Map<string, string | null>();
	readonly #processes = new ExtensionProcesses();
	readonly #statusItems = new Map<string, ExtensionStatusItem>();
	/** Extensions waiting to be used, with the tools offered for them until their host code starts. */
	readonly #idle = new Map<string, { manifest: ExtensionManifest; tools: string[] }>();
	readonly #activating = new Map<string, Promise<void>>();
	readonly #used = new Set<string>();

	constructor(options: ExtensionHostOptions) {
		this.#options = options;
		ipcMain.handle(EXTENSION_CHANNEL.request, (event, method: unknown, args: unknown) =>
			this.#request(event, method, Array.isArray(args) ? args : []),
		);
		ipcMain.on(EXTENSION_CHANNEL.result, (event, raw: unknown) =>
			this.#result(event.sender.id, raw),
		);
	}

	async startAll(): Promise<void> {
		for (const extension of await this.#options.store.list()) {
			if (extension.enabled) await this.enable(extension.manifest.id).catch(() => {});
		}
	}

	/**
	 * Gets a turned-on extension ready: its host code starts now when it asks to start with the app
	 * or its tools are not known yet; otherwise when one of its panes, commands or tools is used.
	 */
	async enable(id: string): Promise<void> {
		const extension = await this.#options.store.get(id);
		if (extension === null || !extension.enabled) return;
		const { manifest } = extension;
		const learned =
			manifest.host === null || manifest.activation === "startup"
				? null
				: await this.#options.store.learned(id, manifest.version);
		if (learned === null) {
			await this.start(id);
			return;
		}
		this.#rest(extension, learned);
	}

	/** Stops its host code, if it runs, until one of its panes, commands or tools is used. */
	#rest(extension: InstalledExtension, learned: readonly ExtensionToolSpec[]): void {
		const { manifest } = extension;
		const { id } = manifest;
		this.stop(id);
		this.#stopped.delete(id);
		const tools = extension.granted.assistantTools
			? learned.flatMap((spec) => {
					const tool = this.#waitingTool(id, manifest, spec);
					return tool === null ? [] : [tool];
				})
			: [];
		registerTools(tools);
		this.#idle.set(id, { manifest, tools: tools.map((tool) => tool.definition.name) });
		this.#options.changed();
	}

	/** A tool offered for an extension whose host code has not started: using it starts it. */
	#waitingTool(id: string, manifest: ExtensionManifest, spec: ExtensionToolSpec): KalemTool | null {
		if (!isToolName(spec.name) || toolNamed(spec.name) !== undefined) return null;
		const tool: KalemTool = {
			definition: {
				name: spec.name,
				description: `[${manifest.name}] ${String(spec.description).slice(0, 4000)}`,
				parameters:
					typeof spec.parameters === "object" && spec.parameters !== null
						? (spec.parameters as KalemTool["definition"]["parameters"])
						: { type: "object" as const, properties: {}, required: [] },
			},
			risk: spec.writes === true ? "external" : "read",
			extension: { id, name: manifest.name },
			available: () => this.#idle.has(id) || this.#running.get(id)?.status === "running",
			run: async (input, ctx) => {
				await this.activate(id);
				const started = toolNamed(spec.name);
				if (started === undefined || started === tool)
					return `${manifest.name} no longer gives the tool ${spec.name}.`;
				return started.run(input, ctx);
			},
		};
		return tool;
	}

	#dropIdle(id: string): void {
		const idle = this.#idle.get(id);
		if (idle === undefined) return;
		this.#idle.delete(id);
		unregisterTools(idle.tools);
	}

	/** Starts the extension's host code to use it, if it is not running, and waits until it is ready. */
	activate(id: string): Promise<void> {
		this.#used.add(id);
		return this.#started(id);
	}

	#started(id: string): Promise<void> {
		if (this.#running.get(id)?.status === "running") return Promise.resolve();
		let activating = this.#activating.get(id);
		if (activating === undefined) {
			activating = (async () => {
				if (!this.#running.has(id)) await this.start(id);
				const until = Date.now() + START_TIMEOUT;
				while (this.#running.get(id)?.status === "starting" && Date.now() < until) {
					await new Promise((resolve) => setTimeout(resolve, 50));
				}
			})().finally(() => this.#activating.delete(id));
			this.#activating.set(id, activating);
		}
		return activating;
	}

	/**
	 * Starts the new version of an extension. One that was waiting to be used waits again once its
	 * tools are known, unless it was used meanwhile.
	 */
	async restartUpdated(id: string, wasIdle: boolean): Promise<void> {
		this.#used.delete(id);
		await this.start(id);
		if (wasIdle) void this.#restOnceKnown(id).catch(() => {});
	}

	async #restOnceKnown(id: string): Promise<void> {
		await this.#started(id);
		const extension = await this.#options.store.get(id);
		if (extension === null || !extension.enabled) return;
		const learned = await this.#options.store.learned(id, extension.manifest.version);
		if (learned === null || this.#used.has(id)) return;
		if (this.#running.get(id)?.status === "running") this.#rest(extension, learned);
	}

	async start(id: string): Promise<void> {
		this.stop(id);
		const extension = await this.#options.store.get(id);
		if (extension === null || !extension.enabled) return;
		const { manifest } = extension;
		this.#stopped.delete(id);
		if (manifest.host === null) {
			this.#options.changed();
			return;
		}
		this.#session(id);
		const view = new WebContentsView({
			webPreferences: {
				partition: partitionOf(id),
				preload: this.#options.preloadPath,
				sandbox: true,
				contextIsolation: true,
				nodeIntegration: false,
				webSecurity: true,
				spellcheck: false,
				// A hidden page's timers slow down, to once a minute after a while: an extension that
				// follows builds and programs by them asks to keep them on time.
				backgroundThrottling: !manifest.backgroundTimers,
			},
		});
		const contents = view.webContents;
		contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
		contents.setWindowOpenHandler(() => ({ action: "deny" }));
		contents.on("will-navigate", (event) => event.preventDefault());
		const running: Running = {
			manifest,
			granted: extension.granted,
			view,
			contents,
			status: "starting",
			error: null,
			tools: new Set(),
			specs: new Map(),
			commands: new Set(),
			uiHandlers: new Set(),
			references: false,
		};
		this.#running.set(id, running);
		const contentsId = contents.id;
		this.#byContents.set(contentsId, id);
		contents.on("render-process-gone", (_event, details) => {
			this.#fail(id, `The extension's process stopped (${details.reason}).`);
		});
		contents.on("destroyed", () => {
			this.#byContents.delete(contentsId);
			this.#rejectWaiting(contentsId, "The extension stopped.");
		});
		this.#append(id, `Starting ${manifest.name} ${manifest.version}`);
		this.#options.changed();
		await contents
			.loadURL(`${EXTENSION_SCHEME}://${id}/__kalem/host.html?lang=${this.#options.language()}`)
			.catch((error: unknown) => {
				this.#fail(id, error instanceof Error ? error.message : String(error));
			});
	}

	stop(id: string): void {
		if (this.#idle.has(id)) {
			this.#dropIdle(id);
			this.#options.changed();
		}
		const running = this.#running.get(id);
		if (running === undefined) return;
		this.#running.delete(id);
		this.#stopped.set(id, running.status === "failed" ? running.error : null);
		unregisterTools([...running.tools]);
		this.#processes.killAll(id);
		this.#clearStatusItems(id);
		if (!running.contents.isDestroyed()) running.contents.close();
		this.#options.changed();
	}

	/** The extensions' items in the status bar. */
	statusItems(): ExtensionStatusItem[] {
		return [...this.#statusItems.values()];
	}

	#setStatusItem(id: string, running: Running, rawKey: unknown, raw: unknown): void {
		const key = typeof rawKey === "string" ? rawKey.slice(0, 40) : "";
		if (key === "") throw new Error("A status item needs a key.");
		const slot = `${id}\n${key}`;
		if (raw === null || raw === undefined) {
			this.#statusItems.delete(slot);
		} else {
			const item = (typeof raw === "object" ? raw : {}) as Record<string, unknown>;
			const command = typeof item.command === "string" ? item.command : null;
			if (command !== null && !running.manifest.commands.some((known) => known.id === command)) {
				throw new Error(`"${command}" is not a command of the manifest.`);
			}
			if (
				!this.#statusItems.has(slot) &&
				[...this.#statusItems.values()].filter((each) => each.extension === id).length >= 3
			) {
				throw new Error("An extension may show at most 3 status items.");
			}
			const text = String(item.text ?? "");
			this.#statusItems.set(slot, {
				extension: id,
				key,
				text: text.length > 60 ? `${text.slice(0, 59)}…` : text,
				tooltip: String(item.tooltip ?? "").slice(0, 200),
				command,
			});
		}
		this.#options.statusItemsChanged();
	}

	#clearStatusItems(id: string): void {
		let changed = false;
		for (const [slot, item] of this.#statusItems) {
			if (item.extension === id) {
				this.#statusItems.delete(slot);
				changed = true;
			}
		}
		if (changed) this.#options.statusItemsChanged();
	}

	async #pickPath(raw: unknown): Promise<string | null> {
		const options = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		const parent = BrowserWindow.getFocusedWindow();
		const request: Electron.OpenDialogOptions = {
			...(typeof options.title === "string" ? { title: options.title.slice(0, 200) } : {}),
			...(typeof options.defaultPath === "string" ? { defaultPath: options.defaultPath } : {}),
			properties: [options.folder === true ? "openDirectory" : "openFile"],
		};
		const picked = await (parent === null
			? dialog.showOpenDialog(request)
			: dialog.showOpenDialog(parent, request));
		return picked.canceled ? null : (picked.filePaths[0] ?? null);
	}

	#workspace(): ExtensionWorkspace {
		const active = this.#options.workspaceProfiles().find((profile) => profile.active);
		return {
			folders: [...this.#options.workspaceFolders()],
			profile: active === undefined ? null : { id: active.id, name: active.name },
		};
	}

	/** Tells the running extensions that the open folders or the work profile changed. */
	workspaceChanged(): ExtensionWorkspace {
		const workspace = this.#workspace();
		for (const running of this.#running.values()) {
			if (running.contents.isDestroyed()) continue;
			running.contents.send(EXTENSION_CHANNEL.workspace, {
				folders: running.granted.files ? workspace.folders : [],
				profile: workspace.profile,
			});
		}
		return workspace;
	}

	/** Tells a running extension's host code that its settings or token changed. */
	settingsChanged(id: string): void {
		const running = this.#running.get(id);
		if (running === undefined || running.contents.isDestroyed()) return;
		running.contents.send(EXTENSION_CHANNEL.settings);
	}

	stopAll(): void {
		for (const id of [...this.#running.keys()]) this.stop(id);
	}

	state(id: string): ExtensionRuntimeState {
		const running = this.#running.get(id);
		const log = this.#logs.get(id) ?? [];
		if (this.#idle.has(id)) return { status: "idle", error: null, log };
		if (running === undefined) {
			const error = this.#stopped.get(id) ?? null;
			return { status: error === null ? "stopped" : "failed", error, log };
		}
		return { status: running.status, error: running.error, log };
	}

	clearLog(id: string): void {
		this.#logs.delete(id);
	}

	openDevTools(id: string): void {
		const running = this.#running.get(id);
		if (running !== undefined && !running.contents.isDestroyed()) {
			running.contents.openDevTools({ mode: "detach" });
		}
	}

	/** The extensions' commands, as the menu lists them. */
	menuCommands(): { extension: string; name: string; command: string; title: string }[] {
		const found: { extension: string; name: string; command: string; title: string }[] = [];
		const manifests = [
			...[...this.#running].map(([id, running]) => [id, running.manifest] as const),
			...[...this.#idle].map(([id, idle]) => [id, idle.manifest] as const),
		];
		for (const [id, manifest] of manifests) {
			for (const command of manifest.commands) {
				found.push({
					extension: id,
					name: manifest.name,
					command: command.id,
					title: command.title,
				});
			}
		}
		return found.sort((a, b) => a.name.localeCompare(b.name, "tr"));
	}

	async runCommand(id: string, command: string): Promise<void> {
		const t = this.#options.strings();
		if (this.#idle.has(id)) await this.activate(id).catch(() => {});
		const running = this.#running.get(id);
		try {
			if (running === undefined || running.status !== "running") {
				throw new Error(format(t.extensionNotRunning, running?.manifest.name ?? id));
			}
			if (!running.commands.has(command))
				throw new Error(`The extension did not register "${command}".`);
			await this.#call(running, { kind: "command", name: command, input: null }, null);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.#append(id, `Command ${command}: ${message}`);
			const parent = BrowserWindow.getFocusedWindow();
			const options = {
				type: "error" as const,
				message: format(t.extensionCommandFailed, running?.manifest.name ?? id),
				detail: message,
			};
			void (parent === null
				? dialog.showMessageBox(options)
				: dialog.showMessageBox(parent, options));
		}
	}

	#session(id: string): Session {
		const ses = session.fromPartition(partitionOf(id));
		if (this.#sessions.has(id)) return ses;
		this.#sessions.add(id);
		ses.webRequest.onBeforeRequest((details, callback) => {
			const allowed = /^(?:kalem-ext|data|blob|devtools|chrome-extension):/.test(details.url);
			callback({ cancel: !allowed });
		});
		ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
		ses.setPermissionCheckHandler(() => false);
		ses.protocol.handle(EXTENSION_SCHEME, (request) => this.#serve(id, request));
		return ses;
	}

	async #serve(id: string, request: Request): Promise<Response> {
		const url = new URL(request.url);
		const headers = {
			"Content-Security-Policy": EXTENSION_CSP,
			"X-Content-Type-Options": "nosniff",
		};
		if (url.hostname !== id) return new Response(null, { status: 404 });
		const manifest = this.#running.get(id)?.manifest;
		const path = decodeURIComponent(url.pathname.slice(1));
		if (path === "__kalem/host.html") {
			return new Response(HOST_PAGE, {
				headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
			});
		}
		if (path === "__kalem/start.js" && manifest?.host != null) {
			return new Response(hostStartScript(manifest.host), {
				headers: { ...headers, "Content-Type": "text/javascript; charset=utf-8" },
			});
		}
		return this.#serveFile(id, path);
	}

	/** An extension's pane and its files, as the app's windows load them. */
	async serveUi(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const extension = await this.#options.store.get(url.hostname);
		const path = decodeURIComponent(url.pathname.slice(1));
		if (extension !== null && path === extension.manifest.icon)
			return this.#serveFile(extension.manifest.id, path);
		if (extension === null || !extension.enabled || extension.manifest.ui === null) {
			return new Response(null, { status: 404 });
		}
		if (path === "__kalem/ui.js") return this.#text(UI_SCRIPT, "text/javascript; charset=utf-8");
		if (path === "__kalem/ui.css") return this.#text(UI_STYLE, "text/css; charset=utf-8");
		return this.#serveFile(extension.manifest.id, path);
	}

	#text(body: string, type: string): Response {
		return new Response(body, {
			headers: {
				"Content-Security-Policy": EXTENSION_CSP,
				"X-Content-Type-Options": "nosniff",
				"Content-Type": type,
			},
		});
	}

	async #serveFile(id: string, path: string): Promise<Response> {
		const safe = safeEntryPath(path);
		if (safe === null || safe.startsWith("__kalem/")) return new Response(null, { status: 404 });
		try {
			const data = await readFile(join(this.#options.store.folderOf(id), ...safe.split("/")));
			return new Response(data, {
				headers: {
					"Content-Security-Policy": EXTENSION_CSP,
					"X-Content-Type-Options": "nosniff",
					"Content-Type": contentTypeOf(safe),
				},
			});
		} catch {
			return new Response(null, { status: 404 });
		}
	}

	/** A call from one of the extension's panes to its host code (`kalem.ui.handle`). */
	async uiCall(id: string, name: string, input: unknown): Promise<unknown> {
		if (this.#idle.has(id) || this.#running.get(id)?.status === "starting") await this.activate(id);
		const running = this.#running.get(id);
		if (running === undefined || running.status !== "running") {
			throw new Error(
				format(this.#options.strings().extensionNotRunning, running?.manifest.name ?? id),
			);
		}
		if (!running.uiHandlers.has(name)) throw new Error(`The extension handles no "${name}".`);
		return this.#call(running, { kind: "ui", name, input }, TOOL_TIMEOUT);
	}

	/** What the extensions offer to point the assistant to for the words after "@"; one that fails offers nothing. */
	async references(query: string): Promise<ExtensionReferenceItem[]> {
		const providers = new Map(
			[...this.#running.values(), ...this.#idle.values()]
				.filter(({ manifest }) => manifest.references)
				.map(({ manifest }) => [manifest.id, manifest] as const),
		);
		const found = await Promise.all(
			[...providers].map(async ([id, manifest]) => {
				try {
					await this.activate(id);
					const running = this.#running.get(id);
					if (running?.status !== "running" || !running.references) return [];
					const call = { kind: "references", name: "", input: query } as const;
					return parseReferences(await this.#call(running, call, REFERENCES_TIMEOUT)).map(
						(reference) => ({ ...reference, extension: id, name: manifest.name }),
					);
				} catch (error) {
					this.#append(id, `References: ${error instanceof Error ? error.message : String(error)}`);
					return [];
				}
			}),
		);
		return found.flat();
	}

	async #request(event: IpcMainInvokeEvent, method: unknown, args: unknown[]): Promise<unknown> {
		const id = this.#byContents.get(event.sender.id);
		const running = id === undefined ? undefined : this.#running.get(id);
		if (id === undefined || running === undefined) throw new Error("Not an extension.");
		const store = this.#options.store;
		const [first, second] = args;
		switch (method) {
			case "settings.get": {
				const values = await store.settingsOf(id);
				return typeof first === "string" && Object.hasOwn(values, first) ? values[first] : null;
			}
			case "settings.all":
				return store.settingsOf(id);
			case "secrets.get":
				if (
					typeof first !== "string" ||
					!running.manifest.secrets.some((secret) => secret.key === first)
				) {
					throw new Error(`"${String(first)}" is not a secret of the manifest.`);
				}
				return store.secret(id, first);
			case "http.fetch":
				return this.#fetch(running, first, second);
			case "assistant.registerTool":
				return this.#registerTool(id, running, first);
			case "commands.register":
				if (
					typeof first !== "string" ||
					!running.manifest.commands.some((command) => command.id === first)
				) {
					throw new Error(`"${String(first)}" is not a command of the manifest.`);
				}
				running.commands.add(first);
				return null;
			case "storage.get":
				return typeof first === "string" ? store.value(id, first) : null;
			case "storage.canEncrypt":
				return store.canEncrypt;
			case "storage.keys":
				return Object.keys(await store.data(id));
			case "storage.set":
				if (typeof first !== "string" || first === "" || first.length > 200)
					throw new Error("Give a key.");
				if ((args[2] as { encrypted?: unknown } | null | undefined)?.encrypted === true)
					await store.setSealed(id, first, second);
				else await store.setData(id, first, second);
				return null;
			case "process.spawn": {
				if (!running.granted.process)
					throw new Error(
						`The extension may not run programs: add "process": true to its permissions.`,
					);
				const contents = running.contents;
				return this.#processes.spawn(id, parseSpawnRequest(first), (process, event) => {
					if (!contents.isDestroyed()) contents.send(EXTENSION_CHANNEL.event, { process, event });
				});
			}
			case "process.kill":
				this.#processes.kill(id, String(first));
				return null;
			case "process.write":
				if (!running.granted.process) throw new Error("The extension may not run programs.");
				this.#processes.write(id, String(first), String(second ?? ""));
				return null;
			case "workspace.folders":
				if (!running.granted.files)
					throw new Error(`The extension may not see files: add "files": true to its permissions.`);
				return [...this.#options.workspaceFolders()];
			case "workspace.profile":
				return this.#workspace().profile;
			case "workspace.profiles":
				if (!running.granted.files)
					throw new Error(`The extension may not see files: add "files": true to its permissions.`);
				return this.#options.workspaceProfiles().map((profile) => ({
					...profile,
					folders: [...profile.folders],
				}));
			case "ui.pickPath":
				return this.#pickPath(first);
			case "ui.openExternal": {
				const url = typeof first === "string" ? first : "";
				if (!/^https?:\/\//i.test(url))
					throw new Error("Only http and https addresses can be opened.");
				await shell.openExternal(url);
				return null;
			}
			case "ui.pickLink": {
				const purpose = (first as { purpose?: unknown } | null | undefined)?.purpose;
				const detail = typeof purpose === "string" ? purpose.trim().slice(0, 200) : "";
				return this.#options.pickLink(
					[running.manifest.name, detail].filter((part) => part !== "").join(" · "),
				);
			}
			case "ui.openLink": {
				const item = linkedItemOf(first);
				if (item === null) throw new Error("Give a Jira issue or a Confluence page.");
				this.#options.openLink(item);
				return null;
			}
			case "ui.setStatusItem":
				this.#setStatusItem(id, running, first, second);
				return null;
			case "ui.showMessage": {
				const parent = BrowserWindow.getFocusedWindow();
				const options = {
					message: running.manifest.name,
					detail: String(first ?? "").slice(0, 4000),
				};
				await (parent === null
					? dialog.showMessageBox(options)
					: dialog.showMessageBox(parent, options));
				return null;
			}
			case "ui.handle":
				if (typeof first !== "string" || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(first)) {
					throw new Error(`Bad handler name: ${String(first)}`);
				}
				running.uiHandlers.add(first);
				return null;
			case "ui.showPane":
				if (
					typeof first !== "string" ||
					!running.manifest.panes.some((pane) => pane.id === first)
				) {
					throw new Error(`"${String(first)}" is not a pane of the manifest.`);
				}
				this.#options.showPane(id, first);
				return null;
			case "ui.openSettings":
				this.#options.openSettings(id);
				return null;
			case "ui.openEditor": {
				const editor = running.manifest.editors.find((each) => each.id === first);
				if (editor === undefined)
					throw new Error(`"${String(first)}" is not an editor of the manifest.`);
				const options = (typeof second === "object" && second !== null ? second : {}) as Record<
					string,
					unknown
				>;
				const key =
					typeof options.key === "string" && options.key !== ""
						? options.key.slice(0, 200)
						: editor.id;
				const title =
					typeof options.title === "string" && options.title.trim() !== ""
						? options.title.trim().slice(0, 120)
						: editor.title;
				this.#options.openEditor(id, {
					extension: id,
					editor: editor.id,
					key,
					title,
					tooltip: typeof options.tooltip === "string" ? options.tooltip.slice(0, 500) : title,
					data: options.data ?? null,
				});
				return null;
			}
			case "ui.closeEditor":
				this.#options.closeEditor(id, String(first ?? ""));
				return null;
			case "workspace.addFolder": {
				if (!running.granted.files)
					throw new Error(`The extension may not see files: add "files": true to its permissions.`);
				const folder = typeof first === "string" ? first : "";
				const found = await stat(folder).catch(() => null);
				if (found === null || !found.isDirectory())
					throw new Error(`The folder ${folder} is not there.`);
				this.#options.addFolder(folder);
				return null;
			}
			case "assistant.complete": {
				if (!running.granted.assistantTools) {
					throw new Error(
						`The extension may not ask the assistant: add "assistantTools": true to its permissions.`,
					);
				}
				const system = String(first ?? "").slice(0, 20_000);
				const prompt = String(second ?? "").slice(0, 200_000);
				if (prompt.trim() === "") throw new Error("Ask something.");
				this.#append(id, "Asked the assistant");
				return this.#options.complete(system, prompt);
			}
			case "assistant.reference": {
				if (!running.granted.assistantTools) {
					throw new Error(
						`The extension may not refer the assistant to anything: add "assistantTools": true to its permissions.`,
					);
				}
				const reference = parseReference(first);
				if (reference === null) throw new Error("A reference needs a label and a text.");
				this.#options.reference(running.manifest.name, reference);
				return null;
			}
			case "assistant.onReferences":
				if (!running.granted.assistantTools || !running.manifest.references) {
					throw new Error(
						`To offer references, add "references": true to "contributes" and "assistantTools": true to the permissions.`,
					);
				}
				running.references = true;
				return null;
			case "ui.post":
				this.#options.postToUi(id, first ?? null);
				return null;
			default:
				if (typeof method === "string" && method.startsWith("fs.")) {
					if (!running.granted.files) {
						throw new Error(
							`The extension may not read or write files: add "files": true to its permissions.`,
						);
					}
					return fileCall(method, args, this.#options.workspaceFolders()[0] ?? null);
				}
				break;
		}
		switch (method) {
			case "log":
				for (const line of Array.isArray(first) ? first : []) this.#append(id, String(line));
				return null;
			case "host.ready":
				running.status = "running";
				this.#append(id, "Started");
				this.#learn(id, running);
				this.#options.changed();
				return null;
			case "host.failed":
				this.#fail(id, String(first ?? "Unknown error"));
				return null;
			default:
				throw new Error(`Unknown call: ${String(method)}`);
		}
	}

	async #fetch(
		running: Running,
		rawUrl: unknown,
		rawInit: unknown,
	): Promise<ExtensionHttpResponse> {
		const request = parseHttpRequest(rawInit);
		let url = typeof rawUrl === "string" ? rawUrl : "";
		let method = request.method;
		let payload = request.body;
		const values = await this.#options.store.settingsOf(running.manifest.id);
		const hosts = [
			...running.granted.http,
			...running.granted.httpFromSettings.flatMap((key) => hostOfSetting(values[key]) ?? []),
		];
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			if (!isAllowedUrl(url, hosts)) {
				throw new Error(
					`The extension may not reach ${url || "(no address)"}: add its host to "permissions.http".`,
				);
			}
			const response = await fetchTraced(url, {
				method,
				headers: request.headers,
				...(payload === null ? {} : { body: payload }),
				redirect: "manual",
				signal: AbortSignal.timeout(request.timeoutMs),
			});
			const location = response.headers.get("location");
			if (response.status >= 300 && response.status < 400 && location !== null) {
				await response.body?.cancel().catch(() => {});
				url = new URL(location, url).toString();
				if (response.status === 303 || (method === "POST" && response.status <= 302)) {
					method = "GET";
					payload = null;
				}
				continue;
			}
			const length = Number(response.headers.get("content-length") ?? 0);
			if (length > MAX_HTTP_RESPONSE) {
				await response.body?.cancel().catch(() => {});
				throw new Error("The answer is too large.");
			}
			const body = await response.text();
			return {
				ok: response.ok,
				status: response.status,
				statusText: response.statusText,
				url,
				headers: Object.fromEntries(response.headers.entries()),
				body: body.length > MAX_HTTP_RESPONSE ? body.slice(0, MAX_HTTP_RESPONSE) : body,
			};
		}
		throw new Error("Too many redirects.");
	}

	#registerTool(id: string, running: Running, raw: unknown): null {
		if (!running.granted.assistantTools) {
			throw new Error(
				`The extension may not give the assistant tools: add "assistantTools": true to its permissions.`,
			);
		}
		const spec = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<ExtensionToolSpec>;
		const name = typeof spec.name === "string" ? spec.name : "";
		if (!isToolName(name))
			throw new Error(`Bad tool name: "${name}" (letters, digits, _ and -, at most 64).`);
		const known = toolNamed(name);
		if (known !== undefined && !running.tools.has(name)) {
			throw new Error(`There is already a tool named "${name}".`);
		}
		const description = typeof spec.description === "string" ? spec.description.slice(0, 4000) : "";
		if (description === "") throw new Error("A tool needs a description.");
		const parameters =
			typeof spec.parameters === "object" && spec.parameters !== null
				? (spec.parameters as KalemTool["definition"]["parameters"])
				: { type: "object" as const, properties: {}, required: [] };
		const writes = spec.writes === true;
		const extensionName = running.manifest.name;
		const tool: KalemTool = {
			definition: { name, description: `[${extensionName}] ${description}`, parameters },
			risk: writes ? "external" : "read",
			extension: { id, name: extensionName },
			available: () => this.#running.get(id)?.status === "running",
			run: async (input, ctx) => {
				const current = this.#running.get(id);
				if (current === undefined) return `${extensionName} is not running.`;
				if (writes) {
					const answer = await ctx.approve({
						tool: name,
						risk: "external",
						permission: `extension:${id}`,
						title: format(ctx.t.extensionToolApproval, extensionName, name),
						lines: [],
						preview: JSON.stringify(input, null, 2).slice(0, 4000),
					});
					if (!answer.approved)
						return "The user did not allow it: nothing was done. Do not try again unless they ask.";
				}
				ctx.readExternal = true;
				ctx.step({ tool: name, detail: extensionName });
				const value = await this.#call(current, { kind: "tool", name, input }, TOOL_TIMEOUT);
				return typeof value === "string" ? value : JSON.stringify(value ?? null, null, 1);
			},
		};
		running.tools.add(name);
		running.specs.set(name, {
			name,
			description,
			parameters,
			...(writes ? { writes: true } : {}),
		});
		registerTools([tool]);
		if (running.status === "running") this.#learn(id, running);
		return null;
	}

	/** Keeps the tools it gave, to offer them next time before its host code starts. */
	#learn(id: string, running: Running): void {
		void this.#options.store
			.setLearned(id, { version: running.manifest.version, tools: [...running.specs.values()] })
			.catch(() => {});
	}

	#call(
		running: Running,
		call: Omit<ExtensionCall, "id">,
		timeout: number | null,
	): Promise<unknown> {
		this.#used.add(running.manifest.id);
		const { contents } = running;
		if (contents.isDestroyed()) return Promise.reject(new Error("The extension stopped."));
		const id = randomUUID();
		return new Promise((resolve, reject) => {
			const timer =
				timeout === null
					? null
					: setTimeout(() => {
							this.#waiting.delete(id);
							reject(new Error("The extension did not answer in time."));
						}, timeout);
			this.#waiting.set(id, {
				owner: contents.id,
				resolve: (value) => {
					if (timer !== null) clearTimeout(timer);
					resolve(value);
				},
				reject: (error) => {
					if (timer !== null) clearTimeout(timer);
					reject(error);
				},
			});
			contents.send(EXTENSION_CHANNEL.call, { id, ...call } satisfies ExtensionCall);
		});
	}

	#result(sender: number, raw: unknown): void {
		const result = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		const id = typeof result.id === "string" ? result.id : "";
		const waiting = this.#waiting.get(id);
		if (waiting === undefined || waiting.owner !== sender) return;
		this.#waiting.delete(id);
		if (result.ok === true) waiting.resolve(result.value);
		else
			waiting.reject(
				new Error(typeof result.error === "string" ? result.error.slice(0, 4000) : "Failed."),
			);
	}

	#rejectWaiting(owner: number, message: string): void {
		for (const [id, waiting] of this.#waiting) {
			if (waiting.owner !== owner) continue;
			this.#waiting.delete(id);
			waiting.reject(new Error(message));
		}
	}

	#fail(id: string, error: string): void {
		const running = this.#running.get(id);
		this.#append(id, `Failed: ${error}`);
		if (running === undefined) return;
		running.status = "failed";
		running.error = error.slice(0, 4000);
		unregisterTools([...running.tools]);
		running.tools.clear();
		this.#options.changed();
	}

	#append(id: string, line: string): void {
		const log = this.#logs.get(id) ?? [];
		log.push(`${new Date().toISOString().slice(11, 19)} ${line.slice(0, 2000)}`);
		if (log.length > MAX_LOG_LINES) log.splice(0, log.length - MAX_LOG_LINES);
		this.#logs.set(id, log);
	}
}
