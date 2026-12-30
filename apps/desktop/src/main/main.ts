import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
	app,
	BrowserWindow,
	dialog,
	session as electronSession,
	globalShortcut,
	ipcMain,
	nativeTheme,
	net,
	safeStorage,
	shell,
} from "electron";
import type { Draft, Settings, TabDocument } from "../shared/bridge.js";
import { CHANNEL } from "../shared/bridge.js";
import { activeRegistries } from "../shared/extension-registry.js";
import type { Lang, Strings } from "../shared/i18n.js";
import { format, pickLanguage, stringsFor } from "../shared/i18n.js";
import { quickNoteName } from "../shared/notes.js";
import { isPaneShown, oneOnEachSide, revealPane } from "../shared/panes.js";
import { isEditablePath, isPackagePath, isProgramPath, uncShare } from "../shared/paths.js";
import type { ProfilesState } from "../shared/profiles.js";
import { summarize } from "../shared/profiles.js";
import { watchSystemAccent } from "./accent.js";
import { AppLog, logConsole } from "./app-log.js";
import { ChatStore } from "./assistant-chats.js";
import type { AssistantService } from "./assistant-ipc.js";
import { AssistantStore } from "./assistant-store.js";
import { confluenceClient } from "./confluence-ipc.js";
import { ConfluenceStore } from "./confluence-store.js";
import { CopilotLogin, registerCopilotLoginIpc } from "./copilot-login.js";
import { DraftStore } from "./drafts.js";
import { ExtensionHost } from "./extension-host.js";
import { registerExtensionIpc } from "./extension-ipc.js";
import { ExtensionStore } from "./extension-store.js";
import { VersionStore } from "./history.js";
import { registerIpc } from "./ipc.js";
import { jiraConnection } from "./jira-ipc.js";
import type { BrokenFile } from "./json-file.js";
import { onBrokenFile } from "./json-file.js";
import { pickLink } from "./link-pick.js";
import type { MenuContext } from "./menu.js";
import {
	installMenu,
	popupCaseMenu,
	popupContextMenu,
	popupFileMenu,
	popupTabMenu,
	runShortcut,
	shortcutOf,
	welcomeDocument,
} from "./menu.js";
import { networkLog } from "./network-log.js";
import { PackageStore } from "./package.js";
import { pathKey } from "./path-key.js";
import { reportProblem, systemLine } from "./problem-report.js";
import { EXTENSION_SCHEME, handleDocumentScheme, registerDocumentScheme } from "./protocol.js";
import { ProxyManager, registerProxyIpc } from "./proxy.js";
import { SecretStore } from "./secret-store.js";
import type { StoredSession } from "./session-store.js";
import { SessionStore } from "./session-store.js";
import { MAX_WORKSPACES, SettingsStore } from "./settings.js";
import { setNoAnswerText, timeLimited } from "./time-limit.js";
import { QUICK_NOTE_SHORTCUT, TrayIcon } from "./tray.js";
import { Updater } from "./updater.js";
import type { AppWindow } from "./windows.js";
import { errorMessage, WindowManager } from "./windows.js";
import { WorkspaceWatcher } from "./workspace-files.js";
import { WorkspaceIndexes } from "./workspace-tools.js";

// Lets end-to-end tests run against a throwaway profile. The single-instance
// lock is tied to this folder, so tests do not collide with a running app.
const userDataDir = process.env.KALEM_USER_DATA_DIR;
if (userDataDir !== undefined && userDataDir !== "") {
	app.setPath("userData", resolve(userDataDir));
}

registerDocumentScheme();

const NEW_WINDOW_FLAG = "--new-window";

const PAGE_NUMBER_FOOTER =
	'<div style="width:100%;font:9px sans-serif;color:#555;text-align:center">' +
	'<span class="pageNumber"></span> / <span class="totalPages"></span></div>';

/**
 * Files named on the command line: documents open in Kalem, other files
 * where they belong. A document that is not there is kept, so that opening
 * it says so; it used to be dropped without a word.
 */
function documentArguments(argv: readonly string[], cwd: string): string[] {
	return argv
		.slice(1)
		.filter((arg) => !arg.startsWith("-"))
		.map((arg) => resolve(cwd, arg))
		.filter((path) => {
			try {
				return statSync(path).isFile();
			} catch {
				return isEditablePath(path) && !existsSync(path);
			}
		});
}

/** Set while the app starts for the first time on this computer, until its first window asks. */
let firstRun = false;

function start(): void {
	const log = new AppLog(join(app.getPath("userData"), "logs"));
	logConsole(log);
	log.write("info", systemLine());
	app.on("render-process-gone", (_event, contents, { reason, exitCode }) => {
		if (reason !== "clean-exit")
			log.write("error", `The page ${contents.getURL()} stopped: ${reason} (${exitCode})`);
	});
	app.on("child-process-gone", (_event, { type, name, reason, exitCode }) => {
		if (reason !== "clean-exit")
			log.write("error", `The process ${name ?? type} stopped: ${reason} (${exitCode})`);
	});
	app.on("web-contents-created", (_event, contents) =>
		contents.on("console-message", ({ level, message, sourceId, lineNumber }) => {
			if (level === "error") log.write("error", `${message} (${sourceId}:${lineNumber})`);
		}),
	);
	const store = new SettingsStore(join(app.getPath("userData"), "settings.json"));
	const drafts = new DraftStore(join(app.getPath("userData"), "drafts"));
	const sessions = new SessionStore(join(app.getPath("userData"), "session.json"));
	const packages = new PackageStore(join(app.getPath("userData"), "packages"));
	// Linux without a keyring falls back to a key written in Chromium itself: no protection at all.
	const strongEncryption = (): boolean =>
		safeStorage.isEncryptionAvailable() &&
		!(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text");
	const secrets = {
		encrypt: (text: string) => (strongEncryption() ? safeStorage.encryptString(text) : null),
		decrypt: (data: Buffer) => safeStorage.decryptString(data),
	};
	const confluence = new ConfluenceStore(join(app.getPath("userData"), "confluence.json"), secrets);
	const jira = new ConfluenceStore(join(app.getPath("userData"), "jira.json"), secrets);
	const assistant = new AssistantStore(join(app.getPath("userData"), "assistant.json"), secrets);
	const chats = new ChatStore(join(app.getPath("userData"), "assistant-chats.json"));
	const secretStore = new SecretStore(join(app.getPath("userData"), "secrets.json"), secrets);
	const extensionStore = new ExtensionStore(join(app.getPath("userData"), "extensions"), secrets);
	const copilotLogin = new CopilotLogin(
		new ConfluenceStore(join(app.getPath("userData"), "copilot-github.json"), secrets),
		timeLimited((url, init) => net.fetch(url, init), 30_000),
	);
	const proxy = new ProxyManager(
		new ConfluenceStore(join(app.getPath("userData"), "proxy.json"), secrets),
		() => store.settings,
	);
	// End-to-end tests keep every save as its own version.
	const versionInterval = Number(process.env.KALEM_VERSION_INTERVAL);
	const versions = new VersionStore(
		join(app.getPath("userData"), "history"),
		Number.isFinite(versionInterval) && process.env.KALEM_VERSION_INTERVAL !== ""
			? versionInterval
			: undefined,
	);

	// Resolved once at startup; a language change applies after a restart.
	let language: Lang = "en";
	let t: Strings = stringsFor(language);

	/** macOS "open with" requests that arrive before the app is ready. */
	const queuedFiles: string[] = [];
	let ready = false;

	const updater = new Updater({
		store,
		strings: () => t,
		window: () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0],
		proxy,
		restarting: () => windows.agreeToClose(),
		changed: (state) => {
			for (const win of windows.all()) {
				if (!win.window.isDestroyed()) win.window.webContents.send(CHANNEL.updateState, state);
			}
		},
	});
	ipcMain.handle(CHANNEL.updateState, () => updater.state);
	ipcMain.on(CHANNEL.showUpdate, () => void updater.check(true));

	/** A dated note in the open folder, or in Documents; nothing is written until it is saved. */
	async function quickNote(): Promise<void> {
		const folder = store.state.workspaces[0] ?? join(app.getPath("documents"), t.quickNotesFolder);
		await mkdir(folder, { recursive: true });
		const name = quickNoteName(t.quickNoteName, new Date(), (candidate) =>
			existsSync(join(folder, `${candidate}.md`)),
		);
		const win = windows.open([
			{
				tabId: randomUUID(),
				payload: { kind: "new-file", path: join(folder, `${name}.md`), name },
			},
		]);
		win.window.focus();
	}

	function showWindow(): void {
		const window = BrowserWindow.getAllWindows()[0];
		if (window === undefined) {
			windows.open();
			return;
		}
		if (window.isMinimized()) window.restore();
		window.show();
		window.focus();
	}

	const tray = new TrayIcon({
		strings: () => t,
		quickNote: () => void quickNote(),
		quickNoteShortcut: () => shortcutOf("item:quick-note", store.settings, QUICK_NOTE_SHORTCUT),
		newWindow: () => void windows.open(),
		show: showWindow,
		quit: () => app.quit(),
	});

	const broadcastExtensions = (): void => {
		for (const win of windows.all()) {
			if (!win.window.isDestroyed()) win.window.webContents.send(CHANNEL.extensionsChanged);
		}
	};
	let assistantService: AssistantService | null = null;
	const extensionHost = new ExtensionHost({
		store: extensionStore,
		preloadPath: join(__dirname, "extension-preload.cjs"),
		strings: () => t,
		changed: () => {
			refreshMenu();
			broadcastExtensions();
		},
		workspaceFolders: () => store.state.workspaces,
		workspaceProfiles: () =>
			store.state.profiles.map((profile) => ({
				id: profile.id,
				name: profile.name,
				color: profile.color,
				folders: profile.folders,
				active: profile.id === store.state.activeProfile,
			})),
		language: () => language,
		statusItemsChanged: () => {
			for (const win of windows.all()) {
				if (!win.window.isDestroyed()) {
					win.window.webContents.send(CHANNEL.extensionStatusItems, extensionHost.statusItems());
				}
			}
		},
		showPane: (id, pane) => {
			const target = BrowserWindow.getFocusedWindow() ?? windows.all()[0]?.window;
			target?.webContents.send(CHANNEL.extensionShowPane, id, pane);
		},
		openSettings: (id) => {
			const target = BrowserWindow.getFocusedWindow() ?? windows.all()[0]?.window;
			target?.webContents.send(CHANNEL.extensionOpenSettings, id);
		},
		openEditor: (_id, tab) => {
			const target = BrowserWindow.getFocusedWindow() ?? windows.all()[0]?.window;
			target?.webContents.send(CHANNEL.extensionOpenEditor, tab);
		},
		closeEditor: (id, key) => {
			for (const win of windows.all()) {
				if (!win.window.isDestroyed())
					win.window.webContents.send(CHANNEL.extensionCloseEditor, id, key);
			}
		},
		addFolder: (folder) => addFolders([folder]),
		reference: (name, reference) => {
			const target = BrowserWindow.getFocusedWindow() ?? windows.all()[0]?.window;
			target?.webContents.send(CHANNEL.extensionReference, { ...reference, name });
		},
		pickLink: (purpose) => {
			const target = BrowserWindow.getFocusedWindow() ?? windows.all()[0]?.window;
			return target === undefined ? Promise.resolve(null) : pickLink(target, purpose);
		},
		openLink: (item) => {
			const target = BrowserWindow.getFocusedWindow() ?? windows.all()[0]?.window;
			target?.webContents.send(CHANNEL.extensionOpenLink, item);
		},
		complete: (system, prompt) => {
			const target = BrowserWindow.getFocusedWindow() ?? windows.all()[0]?.window;
			if (assistantService === null || target === undefined)
				return Promise.reject(new Error("The assistant is not ready."));
			return assistantService.complete(system, prompt, target.webContents);
		},
		postToUi: (id, message) => {
			for (const win of windows.all()) {
				if (!win.window.isDestroyed())
					win.window.webContents.send(CHANNEL.extensionUiMessage, id, message);
			}
		},
	});

	const windows: WindowManager = new WindowManager({
		store,
		drafts,
		sessions,
		quitsOnLastWindow: () => process.platform !== "darwin" && !tray.enabled,
		// A profile given from outside is a test's: nobody is there to answer.
		asksToClose: () =>
			store.settings.confirmClose &&
			(!process.env.KALEM_USER_DATA_DIR || process.env.KALEM_ASK_TO_CLOSE === "on"),
		stopAskingToClose: () => changeSettings({ confirmClose: false }),
		packages,
		preloadPath: join(__dirname, "preload.cjs"),
		devUrl: process.env.KALEM_DEV_URL || null,
		rendererFile: join(__dirname, "..", "renderer", "index.html"),
		strings: () => t,
		language: () => language,
		onRecentFilesChanged: () => refreshMenu(),
		showContextMenu: (contents, params) => popupContextMenu(t, store.settings, contents, params),
		runShortcut: (input, window) => runShortcut(input, store.settings, window),
		openOther: (path, win, launch) => openOther(path, win, launch),
		reopen: async (saved) => {
			await drafts.idle();
			const recovered = await Promise.all((await drafts.list()).map(withPackageBase));
			const open = windows.all().length;
			await restoreSession({ windows: [saved] }, recovered);
			if (windows.all().length === open) windows.open([], { bounds: saved.bounds });
		},
	});

	/**
	 * A file that is neither a document nor text (text files open in a tab
	 * as they are): the system's app for it opens it when `launch` allows,
	 * otherwise it is shown in its folder. Programs are never run.
	 */
	async function openOther(
		path: string,
		win: AppWindow | undefined,
		launch: boolean,
	): Promise<void> {
		const fail = (detail: string): void => {
			const options = {
				type: "error" as const,
				message: t.openFailed,
				detail: `${path}\n${detail}`,
			};
			if (win !== undefined && !win.window.isDestroyed()) {
				void dialog.showMessageBox(win.window, options);
			} else void dialog.showMessageBox(options);
		};
		if (!launch || isProgramPath(path)) {
			shell.showItemInFolder(path);
			return;
		}
		const failure = await shell.openPath(path);
		if (failure !== "") fail(failure);
	}

	/** The page only writes to the clipboard: camera, microphone, location and the rest are refused unasked. */
	function applyPermissions(): void {
		const defaultSession = electronSession.defaultSession;
		const permitted = new Set(["clipboard-sanitized-write"]);
		defaultSession.setPermissionRequestHandler((_contents, permission, answer) =>
			answer(permitted.has(permission)),
		);
		defaultSession.setPermissionCheckHandler((_contents, permission) => permitted.has(permission));
	}

	function applySpellCheck(): void {
		const defaultSession = electronSession.defaultSession;
		defaultSession.setSpellCheckerEnabled(store.settings.spellCheck);
		// macOS uses the system spell checker and detects the language itself.
		if (process.platform === "darwin") return;
		const wanted = language === "tr" ? ["tr", "en-US"] : ["en-US"];
		const available = new Set(defaultSession.availableSpellCheckerLanguages);
		try {
			defaultSession.setSpellCheckerLanguages(wanted.filter((code) => available.has(code)));
		} catch (error) {
			console.warn("Spell checker languages could not be set:", error);
		}
	}

	function changeSettings(patch: Partial<Settings>): void {
		// One panel on each side: the assistant's opening closes the dock there, and the other way round.
		store.updateSettings(oneOnEachSide(store.settings, patch));
		applySettings();
		// What the active workspace shows of itself (its Jira project, its MCP servers) may have changed.
		if (store.state.activeProfile !== null) profilesChanged();
		if (Object.hasOwn(patch, "profilesSideBySide")) {
			watcher.watch(store.shownFolders.map((folder) => folder.path));
			workspaceChanged();
		}
	}

	function applySettings(): void {
		tray.apply(store.settings.tray);
		nativeTheme.themeSource = store.settings.theme;
		applySpellCheck();
		void proxy.apply().catch((error: unknown) => console.warn("Proxy:", error));
		windows.broadcastSettings(store.settings);
		refreshMenu();
	}

	/**
	 * The hidden debug mode: the network log records the app's requests and
	 * the View menu offers it and the developer tools. Off, the log is gone.
	 */
	function setDebugMode(on: boolean): void {
		if (store.state.debugMode !== on) store.update({ debugMode: on });
		networkLog.setEnabled(on);
		for (const win of windows.all()) win.window.webContents.send(CHANNEL.debugMode, on);
		refreshMenu();
	}
	networkLog.setEnabled(store.state.debugMode);
	networkLog.onChange((event) => {
		for (const win of windows.all()) win.window.webContents.send(CHANNEL.networkEvent, event);
	});

	function changeLanguage(next: Lang | null): void {
		store.updateSettings({ language: next });
		windows.broadcastSettings(store.settings);
		refreshMenu();
		if ((next ?? pickLanguage(app.getLocale())) === language) return;

		void dialog
			.showMessageBox({
				type: "info",
				message: t.languageRestart,
				buttons: [t.restart, t.later],
				defaultId: 0,
				cancelId: 1,
				noLink: true,
			})
			.then(({ response }) => {
				if (response !== 0) return;
				app.relaunch();
				windows.agreeToClose();
				app.quit();
			});
	}

	/** The window's background shows through the page margins; paper is white. */
	async function onPaper<T>(win: AppWindow, print: () => Promise<T>): Promise<T> {
		win.window.setBackgroundColor("#ffffff");
		try {
			return await print();
		} finally {
			win.window.setBackgroundColor(windows.backgroundColor());
		}
	}

	/** Prints the active tab: the renderer only lays out the visible document. */
	async function exportPdf(win: AppWindow): Promise<void> {
		const name = windows.activeTab(win)?.name ?? t.untitled;
		const result = await dialog.showSaveDialog(win.window, {
			defaultPath: join(windows.defaultFolder(win), `${name}.pdf`),
			filters: [{ name: "PDF", extensions: ["pdf"] }],
		});
		if (result.canceled || result.filePath === "") return;
		try {
			const { pageNumbers } = store.settings;
			// Size, orientation and margins come from the page's `@page` rule (see `pageRule`).
			const pdf = await onPaper(win, () =>
				win.window.webContents.printToPDF({
					printBackground: true,
					preferCSSPageSize: true,
					displayHeaderFooter: pageNumbers,
					...(pageNumbers
						? { headerTemplate: "<span></span>", footerTemplate: PAGE_NUMBER_FOOTER }
						: {}),
				}),
			);
			await writeFile(result.filePath, pdf);
		} catch (error) {
			void dialog.showMessageBox(win.window, {
				type: "error",
				message: t.exportFailed,
				detail: errorMessage(error),
			});
		}
	}

	// The system's accent, for the windows that take it (`accentSource`).
	watchSystemAccent((accent) => {
		for (const win of windows.all()) win.window.webContents.send(CHANNEL.systemAccent, accent);
	});

	const extensionsSee = (): string =>
		JSON.stringify([
			store.state.activeProfile,
			store.activeProfile?.name ?? null,
			store.state.workspaces.map(pathKey),
		]);
	let extensionsSaw = extensionsSee();
	/** Tells the extensions, when the open folders or the active profile are not what they were told last. */
	const tellExtensions = (): void => {
		const seen = extensionsSee();
		if (seen === extensionsSaw) return;
		extensionsSaw = seen;
		const workspace = extensionHost.workspaceChanged();
		for (const win of windows.all()) {
			if (!win.window.isDestroyed())
				win.window.webContents.send(CHANNEL.extensionWorkspaceChanged, workspace);
		}
	};
	/** The open folders' file lists and texts: Find in Files, Search Everywhere and the assistant. */
	const indexes = new WorkspaceIndexes();
	const workspaceChanged = (): void => {
		indexes.outdated();
		for (const win of windows.all()) win.window.webContents.send(CHANNEL.workspaceChange);
		tellExtensions();
	};
	/** Files appearing, going or renamed in the open folders refresh the Files pane. */
	const watcher = new WorkspaceWatcher(workspaceChanged);

	function profilesState(): ProfilesState {
		return {
			active: store.state.activeProfile,
			profiles: store.state.profiles.map((profile) => summarize(profile, store.state.settings)),
		};
	}

	function profilesChanged(): void {
		const state = profilesState();
		for (const win of windows.all()) win.window.webContents.send(CHANNEL.profiles, state);
	}

	function switchProfile(id: string | null): void {
		store.switchProfile(id);
		watcher.watch(store.shownFolders.map((folder) => folder.path));
		workspaceChanged();
		applySettings();
		profilesChanged();
	}

	function setWorkspaces(folders: readonly string[]): void {
		store.update({ workspaces: folders.slice(0, MAX_WORKSPACES) });
		watcher.watch(store.shownFolders.map((folder) => folder.path));
		workspaceChanged();
		refreshMenu();
	}

	/** Closes one open folder; all of them with `null`. */
	function closeFolder(folder: string | null): void {
		setWorkspaces(
			folder === null
				? []
				: store.state.workspaces.filter((open) => pathKey(open) !== pathKey(folder)),
		);
	}

	/** Adds folders to the open ones; a folder already open stays where it is. */
	async function openFolder(win: AppWindow | undefined): Promise<void> {
		const open = store.state.workspaces;
		const start = open.at(-1) ?? (win === undefined ? null : windows.defaultFolder(win));
		const options: Electron.OpenDialogOptions = {
			properties: ["openDirectory", "multiSelections"],
			...(start === null ? {} : { defaultPath: start }),
		};
		const result =
			win === undefined
				? await dialog.showOpenDialog(options)
				: await dialog.showOpenDialog(win.window, options);
		if (result.canceled || result.filePaths.length === 0) return;
		addFolders(result.filePaths);
	}

	/** Adds folders to the open ones and shows them; a folder already open stays where it is. */
	function addFolders(folders: readonly string[]): void {
		const open = store.state.workspaces;
		const keys = new Set(open.map(pathKey));
		setWorkspaces([...open, ...folders.filter((folder) => !keys.has(pathKey(folder)))]);
		// The files are what the user asked to see.
		// The files show in whichever dock they are in (or the left one, when hidden).
		if (!isPaneShown(store.settings, "files", () => true)) {
			changeSettings(revealPane(store.settings, "files"));
		}
	}

	function menuContext(): MenuContext {
		return {
			windows,
			t,
			settings: store.settings,
			recentFiles: store.state.recentFiles,
			workspaces: store.state.workspaces,
			openFolder: (win) => void openFolder(win),
			closeFolder: () => closeFolder(null),
			changeSettings,
			changeLanguage,
			debugMode: store.state.debugMode,
			setDebugMode,
			clearRecentFiles: () => {
				store.update({ recentFiles: [] });
				app.clearRecentDocuments();
				refreshMenu();
			},
			exportPdf: (win) => void exportPdf(win),
			checkForUpdates: () => void updater.check(true),
			quickNote: () => void quickNote(),
			extensionCommands: extensionHost.menuCommands(),
			runExtensionCommand: (extension, command) =>
				void extensionHost.runCommand(extension, command),
			print: (win) =>
				void onPaper(
					win,
					() =>
						new Promise<void>((resolve) =>
							win.window.webContents.print({ printBackground: true }, () => resolve()),
						),
				),
			reportProblem: () =>
				void reportProblem({
					log,
					strings: t,
					settings: store.settings,
					window: BrowserWindow.getFocusedWindow() ?? undefined,
					open: {
						windows: windows.all().length,
						tabs: windows.all().reduce((sum, win) => sum + win.tabs.size, 0),
					},
					extensions: async () =>
						(await extensionStore.list()).map(({ manifest, enabled }) => ({
							id: manifest.id,
							version: manifest.version,
							enabled,
						})),
				}).catch((error: unknown) => console.warn("The report could not be made:", error)),
			showAbout: () => {
				void dialog.showMessageBox({
					type: "info",
					message: t.appName,
					detail: format(
						t.aboutDetail,
						app.getVersion(),
						process.versions.electron,
						process.versions.chrome,
					),
				});
			},
		};
	}

	function refreshMenu(): void {
		if (ready) installMenu(menuContext());
	}

	/** A recovered package draft needs the package unpacked so its images resolve. */
	async function withPackageBase(draft: Draft): Promise<Draft> {
		if (draft.path === null || !isPackagePath(draft.path)) return draft;
		try {
			const file = await packages.open(
				draft.path,
				language === "tr" ? "windows-1254" : "windows-1252",
			);
			return file.base === undefined ? draft : { ...draft, base: file.base };
		} catch {
			return draft;
		}
	}

	/**
	 * Opens the windows of the last session: each tab from its draft (unsaved
	 * text), its file, or its Confluence page, in order, the active one
	 * active. A file that is gone or a page that cannot be fetched is left
	 * out. Resolves with the drafts it used.
	 */
	async function restoreSession(
		session: StoredSession,
		recovered: readonly Draft[],
	): Promise<Set<string>> {
		const used = new Set<string>();
		const credentials = await confluence.get().catch(() => null);
		const client = credentials === null ? null : confluenceClient(credentials);
		for (const saved of session.windows) {
			const documents = await Promise.all(
				saved.tabs.map(async (tab): Promise<TabDocument | null> => {
					const view = { scroll: tab.scroll };
					const draft = tab.draft ? recovered.find((item) => item.id === tab.id) : undefined;
					if (draft !== undefined) {
						used.add(draft.id);
						return { tabId: tab.id, payload: { kind: "draft", draft, restored: true }, view };
					}
					try {
						if (tab.path !== null) {
							return {
								tabId: tab.id,
								payload: { kind: "file", file: await windows.read(tab.path) },
								view,
							};
						}
						if (tab.page !== null && client !== null && client.site === tab.page.site) {
							const content = await client.page(tab.page.id);
							return { tabId: tab.id, payload: { kind: "confluence-page", content }, view };
						}
					} catch {
						// Gone, or out of reach: not opened.
					}
					return null;
				}),
			);
			const opened = documents.filter((document): document is TabDocument => document !== null);
			if (opened.length === 0) continue;
			windows.open(opened, {
				bounds: saved.bounds,
				active: saved.active,
				...(saved.split === undefined ? {} : { split: saved.split }),
			});
		}
		return used;
	}

	/** Says which of the app's own files could not be read, those found together in one box. */
	function tellOfBrokenFiles(): void {
		const found: BrokenFile[] = [];
		let timer: ReturnType<typeof setTimeout> | undefined;
		const tell = async (): Promise<void> => {
			const files = found.splice(0);
			const options: Electron.MessageBoxOptions = {
				type: "warning",
				message: t.brokenFiles,
				detail: files
					.map(({ file, kept, restored }) =>
						format(
							restored ? t.brokenFileRestored : t.brokenFileEmpty,
							basename(file),
							kept === null ? file : kept,
						),
					)
					.join("\n\n"),
				buttons: [t.brokenFilesOk, t.brokenFilesShow],
				defaultId: 0,
				cancelId: 0,
			};
			const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
			const { response } =
				window === undefined
					? await dialog.showMessageBox(options)
					: await dialog.showMessageBox(window, options);
			const first = files[0];
			if (response === 1 && first !== undefined) shell.showItemInFolder(first.kept ?? first.file);
		};
		onBrokenFile((broken) => {
			found.push(broken);
			clearTimeout(timer);
			timer = setTimeout(() => void tell(), 500);
		});
	}

	async function openDocuments(paths: readonly string[]): Promise<void> {
		for (const path of paths) await windows.openPath(path, windows.focused());
	}

	/** Taskbar jump list tasks; recent documents come from `app.addRecentDocument`. */
	function installUserTasks(): void {
		if (process.platform !== "win32" || !app.isPackaged) return;
		// The portable launcher runs a copy from a cache folder; tasks must start the launcher.
		const program = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
		app.setUserTasks([
			{
				program,
				arguments: NEW_WINDOW_FLAG,
				iconPath: program,
				iconIndex: 0,
				title: t.newWindow,
				description: t.newWindow,
			},
		]);
	}

	app.on("second-instance", (_event, argv, cwd) => {
		if (argv.includes(NEW_WINDOW_FLAG)) {
			windows.open();
			return;
		}
		const paths = documentArguments(argv, cwd);
		if (paths.length > 0) {
			void openDocuments(paths);
			return;
		}
		const window = BrowserWindow.getAllWindows()[0];
		if (window === undefined) {
			windows.open();
			return;
		}
		if (window.isMinimized()) window.restore();
		window.focus();
	});

	app.on("open-file", (event, path) => {
		event.preventDefault();
		if (ready) void openDocuments([path]);
		else queuedFiles.push(path);
	});

	app.on("before-quit", (event) => {
		if (windows.askToClose(() => app.quit())) event.preventDefault();
		else windows.beginQuit();
	});

	app.on("window-all-closed", () => {
		// With the tray icon the app stays, ready for the next quick note.
		if (process.platform !== "darwin" && !tray.enabled) app.quit();
	});

	// Closing a window deletes its drafts without waiting; quitting before they
	// are gone would bring a discarded document back as "recovered".
	let draftsSettled = false;
	app.on("will-quit", (event) => {
		watcher.close();
		extensionHost.stopAll();
		globalShortcut.unregisterAll();
		if (draftsSettled || !drafts.busy) return;
		event.preventDefault();
		void drafts.idle().finally(() => {
			draftsSettled = true;
			app.quit();
		});
	});

	app.on("quit", () => log.write("info", "Closed"));

	app.on("activate", () => {
		if (ready && BrowserWindow.getAllWindows().length === 0) windows.open();
	});

	void app.whenReady().then(async () => {
		language = store.settings.language ?? pickLanguage(app.getLocale());
		t = stringsFor(language);
		setNoAnswerText((host) => format(t.serverNoAnswer, host));
		ready = true;

		nativeTheme.themeSource = store.settings.theme;
		// Before any request: the first ones would otherwise miss the proxy.
		await proxy.start().catch((error: unknown) => console.warn("Proxy:", error));
		registerProxyIpc(proxy);
		await copilotLogin.start().catch((error: unknown) => console.warn("Copilot login:", error));
		registerCopilotLoginIpc(copilotLogin);
		watcher.watch(store.shownFolders.map((folder) => folder.path));
		handleDocumentScheme({
			loadAttachment: async (pageId, name) => {
				const credentials = await confluence.get();
				return credentials === null ? null : confluenceClient(credentials).attachment(pageId, name);
			},
			loadJiraAttachment: async (id, name) => {
				const connection = await jiraConnection({ jira, confluence });
				if (connection === null) return null;
				const response = await connection.client.attachment(id, name);
				return response.ok ? response : null;
			},
			loadJiraEditorImage: async (query) => {
				const connection = await jiraConnection({ jira, confluence });
				if (connection === null) return null;
				const response = await connection.client.editorImage(query);
				return response.ok ? response : null;
			},
			openShares: () => {
				const shares = new Set<string>();
				const add = (path: string | null): void => {
					const share = path === null ? null : uncShare(path);
					if (share !== null) shares.add(share);
				};
				for (const win of windows.all()) {
					for (const tab of win.tabs.values()) {
						add(tab.path);
						add(tab.base ?? null);
					}
				}
				for (const folder of store.state.workspaces) add(folder);
				return shares;
			},
		});
		applySpellCheck();
		applyPermissions();
		installUserTasks();
		const extensionSettingsChanged = (id: string): void => {
			extensionHost.settingsChanged(id);
			for (const win of windows.all()) {
				if (!win.window.isDestroyed())
					win.window.webContents.send(CHANNEL.extensionSettingsChanged, id);
			}
		};
		assistantService = registerIpc({
			// The app's first start on this computer: the first window offers to set it up.
			firstRun: () => {
				const was = firstRun;
				firstRun = false;
				return was;
			},
			windows,
			store,
			drafts,
			packages,
			versions,
			confluence,
			jira,
			assistant,
			chats,
			secrets: secretStore,
			indexes,
			extensionSettings: {
				async list() {
					return Promise.all(
						(await extensionStore.list()).map(async (extension) => ({
							id: extension.manifest.id,
							name: extension.manifest.name,
							enabled: extension.enabled,
							settings: extension.manifest.settings,
							values: await extensionStore.settingsOf(extension.manifest.id),
						})),
					);
				},
				async set(id, key, value) {
					await extensionStore.setSetting(id, key, value);
					extensionSettingsChanged(id);
				},
			},
			strings: () => t,
			language: () => language,
			changeSettings,
			changeLanguage,
			showFileMenu: (win, x, y) => popupFileMenu(menuContext(), win, x, y),
			showTabMenu: (win, tabId, x, y) => popupTabMenu(menuContext(), win, tabId, x, y),
			showCaseMenu: (win, x, y) => popupCaseMenu(menuContext(), win, x, y),
			openFolder,
			addFolder: (folder) => addFolders([folder]),
			closeFolder: (folder) => closeFolder(folder),
			setDebugMode,
			profiles: {
				pickFolders: async (win) => {
					const result = await dialog.showOpenDialog(win.window, {
						properties: ["openDirectory", "multiSelections", "dontAddToRecent"],
					});
					return result.canceled ? [] : result.filePaths;
				},
				state: profilesState,
				switch: switchProfile,
				save: (input) => {
					const id = store.saveProfile(input);
					if (store.state.activeProfile === id) {
						applySettings();
						watcher.watch(store.shownFolders.map((folder) => folder.path));
						workspaceChanged();
					} else if (store.settings.profilesSideBySide) {
						watcher.watch(store.shownFolders.map((folder) => folder.path));
						workspaceChanged();
					}
					profilesChanged();
					return id;
				},
				remove: (id) => {
					const wasActive = store.state.activeProfile === id;
					store.deleteProfile(id);
					if (wasActive) {
						watcher.watch(store.shownFolders.map((folder) => folder.path));
						workspaceChanged();
						applySettings();
					}
					profilesChanged();
				},
				setOwn: (key, own) => {
					store.setOwn(key, own);
					applySettings();
					profilesChanged();
				},
			},
		});
		const checkCatalogs = registerExtensionIpc({
			store: extensionStore,
			host: extensionHost,
			appVersion: app.getVersion(),
			strings: () => t,
			windowOf: (id) =>
				windows.all().find((win) => win.window.webContents.id === id)?.window ?? null,
			broadcast: broadcastExtensions,
			registries: () =>
				activeRegistries(store.settings.extensionRegistries, store.settings.kalemCatalog),
			settingsChanged: extensionSettingsChanged,
		});
		electronSession.defaultSession.protocol.handle(EXTENSION_SCHEME, (request) =>
			extensionHost.serveUi(request),
		);
		void extensionHost.startAll();
		const catalogCheck = (): void =>
			void checkCatalogs().catch((error: unknown) => console.warn("Catalogs:", error));
		setTimeout(catalogCheck, 15_000);
		setInterval(catalogCheck, 6 * 60 * 60_000).unref();
		refreshMenu();
		tray.apply(store.settings.tray);

		// A recovered tab keeps the draft's id: with a fresh id the document
		// would have no copy on disk until edited, and a second crash would lose it.
		// Working folders of packages from the last session; nothing is open yet.
		await packages.clear().catch(() => {});
		let recovered = await Promise.all((await drafts.list()).map(withPackageBase));
		// What was open when the app last closed comes back as it was; its drafts are its unsaved text.
		const session = sessions.take();
		if (session !== null && store.settings.restoreSession) {
			const used = await restoreSession(session, recovered);
			recovered = recovered.filter((draft) => !used.has(draft.id));
		}
		if (recovered.length > 0) {
			windows.open(
				recovered.map((draft) => ({ tabId: draft.id, payload: { kind: "draft", draft } })),
			);
		}

		await openDocuments([...documentArguments(process.argv, process.cwd()), ...queuedFiles]);

		if (BrowserWindow.getAllWindows().length === 0) {
			windows.open(store.state.welcomed ? [] : [welcomeDocument()]);
		}
		if (!store.state.welcomed) {
			firstRun = true;
			store.update({ welcomed: true });
		}
		tellOfBrokenFiles();
		// Not in the way of startup.
		setTimeout(() => updater.checkInBackground(), 10_000);
	});
}

// A second instance hands its documents to the running one and exits.
if (app.requestSingleInstanceLock()) start();
else app.quit();
