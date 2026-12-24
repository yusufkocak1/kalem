import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { IpcMainEvent, IpcMainInvokeEvent } from "electron";
import { app, dialog, ipcMain, Notification, shell } from "electron";
import type {
	Attachment,
	DraftRequest,
	ImageFile,
	SaveResult,
	SearchResult,
	Settings,
	Startup,
	WindowState,
	Workspace,
} from "../shared/bridge.js";
import { CHANNEL, TITLE_BAR_HEIGHT } from "../shared/bridge.js";
import { toTextFormat } from "../shared/encoding.js";
import type { FindQuery, FindResult, ReplaceResult, ReplaceTarget } from "../shared/find.js";
import type { Lang, Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { imageInfo } from "../shared/image-size.js";
import { assetsFolderName, parseDataUrl } from "../shared/images.js";
import type { Rename } from "../shared/moved-links.js";
import {
	extension,
	isEditablePath,
	isPackagePath,
	isProgramPath,
	MARKDOWN_EXTENSIONS,
	opensAsText,
	PACKAGE_EXTENSIONS,
	stripExtension,
	TEXT_EXTENSIONS,
} from "../shared/paths.js";
import type { ProfileInput, ProfilesState } from "../shared/profiles.js";
import { isSettingKey } from "../shared/settings-schema.js";
import { systemAccent } from "./accent.js";
import type { ChatStore } from "./assistant-chats.js";
import type { AssistantService } from "./assistant-ipc.js";
import { registerAssistantIpc } from "./assistant-ipc.js";
import { AssistantToolServer } from "./assistant-mcp.js";
import type { AssistantStore } from "./assistant-store.js";
import type { ExtensionSettingsAccess } from "./assistant-tools.js";
import { followSymbol, workspaceProject } from "./code-navigation.js";
import type { ConfluenceClient } from "./confluence-client.js";
import { confluenceClient, connectConfluence, registerConfluenceIpc } from "./confluence-ipc.js";
import type { ConfluenceStore } from "./confluence-store.js";
import {
	checkDiagramBytes,
	checkDiagramData,
	diagramPath,
	writeDiagram,
	writeNewDiagram,
} from "./diagram-files.js";
import type { DocxImage } from "./docx.js";
import { markdownToDocx } from "./docx.js";
import type { DraftStore } from "./drafts.js";
import { copyAttachment, MAX_IMAGE_SIZE, writeDocument, writeImage } from "./files.js";
import { filePreview, findInFiles, HeadingCache, workspaceFiles } from "./find-in-files.js";
import type { VersionStore } from "./history.js";
import { startJiraBugWatch } from "./jira-bug-watch.js";
import { connectJira, jiraConnection, registerJiraIpc } from "./jira-ipc.js";
import type { LinkingFile } from "./link-updates.js";
import { filesLinkingTo, relinkFile, renameOf } from "./link-updates.js";
import { LocalNotesStore } from "./local-notes-store.js";
import { KeptServers } from "./mcp-kept.js";
import { programEnvironment } from "./mcp-probe.js";
import { registerMemoryShareIpc } from "./memory-share-ipc.js";
import { paletteCommands, runPaletteCommand, shortcutList } from "./menu.js";
import { registerModeShareIpc } from "./mode-share-ipc.js";
import { registerNetworkIpc } from "./network-ipc.js";
import { networkLog } from "./network-log.js";
import type { PackageStore } from "./package.js";
import { PACKAGE_ASSETS } from "./package.js";
import { DOCUMENT_SCHEME } from "./protocol.js";
import { relocateLinks } from "./relocate.js";
import type { ReplacedFile } from "./replace-in-files.js";
import { joined, planReplace, replacePlanned, undoReplace } from "./replace-in-files.js";
import type { SecretStore } from "./secret-store.js";
import { gateFor } from "./secret-store.js";
import type { SettingsStore } from "./settings.js";
import { registerSettingsShareIpc } from "./settings-share-ipc.js";
import { specsOf } from "./specs.js";
import { TemplateStore } from "./templates.js";
import { registerTemplateIpc } from "./templates-ipc.js";
import type { AppWindow, WindowManager } from "./windows.js";
import { errorMessage, pathKey } from "./windows.js";
import { listWorkspace, searchWorkspace } from "./workspace.js";
import {
	createEntry,
	isInside,
	moveEntries,
	plannedMoves,
	renameEntry,
	WorkspaceFileError,
} from "./workspace-files.js";
import type { WorkspaceIndexes } from "./workspace-tools.js";

/** Files named in a question; the rest are counted. */
const MAX_NAMED = 12;

export interface IpcContext {
	/** The app starts for the first time; asking it once answers for the first window only. */
	firstRun(): boolean;
	readonly windows: WindowManager;
	readonly store: SettingsStore;
	readonly drafts: DraftStore;
	readonly packages: PackageStore;
	readonly versions: VersionStore;
	readonly confluence: ConfluenceStore;
	/** The Jira login, stored like Confluence's. */
	readonly jira: ConfluenceStore;
	readonly assistant: AssistantStore;
	readonly chats: ChatStore;
	/** The environments' secrets. */
	readonly secrets: SecretStore;
	/** The open folders' file lists and texts, shared by Find in Files and the assistant. */
	readonly indexes: WorkspaceIndexes;
	/** The installed extensions' settings, for the assistant. */
	readonly extensionSettings?: ExtensionSettingsAccess;
	strings(): Strings;
	language(): Lang;
	changeSettings(patch: Partial<Settings>): void;
	/** Changes the interface's language; `null` follows the system. Offers a restart. */
	changeLanguage(language: Lang | null): void;
	showFileMenu(win: AppWindow, x: number, y: number): void;
	showTabMenu(win: AppWindow, tabId: string, x: number, y: number): void;
	showCaseMenu(win: AppWindow, x: number, y: number): void;
	/** Lets the user pick a folder and opens it in every window. */
	openFolder(win: AppWindow): Promise<void>;
	/** Opens `folder` in every window, next to the open ones. */
	addFolder(folder: string): void;
	/** Closes one open folder; all of them with `null`. */
	closeFolder(path: string | null): void;
	/** Turns the hidden debug mode on or off, in every window. */
	setDebugMode(on: boolean): void;
	readonly profiles: {
		pickFolders(win: AppWindow): Promise<string[]>;
		state(): ProfilesState;
		switch(id: string | null): void;
		save(input: ProfileInput): string;
		remove(id: string): void;
		setOwn(key: keyof Settings, own: boolean): void;
	};
}

const TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
};

function toFileName(name: string, fallback: string): string {
	const clean = name
		// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are invalid in file names
		.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return clean === "" || /^\.+$/.test(clean) ? fallback : clean.slice(0, 120);
}

function toImageFile(raw: unknown): ImageFile {
	const value = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	if (
		typeof value.name !== "string" ||
		typeof value.type !== "string" ||
		!(value.bytes instanceof Uint8Array)
	) {
		throw new Error("Invalid image payload");
	}
	return { name: value.name, type: value.type, bytes: value.bytes };
}

function toFindQuery(raw: unknown): FindQuery {
	const value = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	return {
		text: typeof value.text === "string" ? value.text : "",
		matchCase: value.matchCase === true,
		wholeWords: value.wholeWords === true,
		regex: value.regex === true,
		mask: typeof value.mask === "string" ? value.mask : "",
	};
}

/** The one match to replace; `null` for all of them, `undefined` when it is neither. */
function toReplaceTarget(raw: unknown): ReplaceTarget | null | undefined {
	if (raw === null || raw === undefined) return null;
	const { path, line, column } = raw as Record<string, unknown>;
	if (typeof path !== "string" || !Number.isInteger(line) || !Number.isInteger(column)) {
		return undefined;
	}
	return { path, line: line as number, column: column as number };
}

/**
 * IPC arguments are untyped at runtime and the main process writes to disk,
 * so every handler checks its sender and its arguments.
 */
export function registerIpc(ctx: IpcContext): AssistantService {
	/** The assistant's MCP servers kept running between questions. */
	const keptServers = new KeptServers({
		folder: join(app.getPath("userData"), "assistant-tools"),
		node: process.execPath,
		env: programEnvironment,
		gate: (server) => gateFor(server, ctx.store.settings, ctx.secrets),
	});
	const { windows } = ctx;
	const senderOf = (event: IpcMainInvokeEvent | IpcMainEvent): AppWindow => {
		const win = windows.get(event.sender);
		if (win === undefined) throw new Error("Request from an unknown window");
		return win;
	};

	/** The tab must belong to the calling window. */
	const tabOf = (win: AppWindow, tabId: unknown) => {
		const tab = typeof tabId === "string" ? win.tabs.get(tabId) : undefined;
		if (tab === undefined) throw new Error("Unknown tab");
		return tab;
	};

	const on = (channel: string, handler: (win: AppWindow, ...args: unknown[]) => void) => {
		ipcMain.on(channel, (event, ...args: unknown[]) => {
			const win = windows.get(event.sender);
			if (win !== undefined) handler(win, ...args);
		});
	};

	/** Only next to a document this window opened or saved. */
	const writableDocument = (win: AppWindow, documentPath: unknown): string => {
		if (typeof documentPath !== "string" || !win.writable.has(pathKey(documentPath))) {
			throw new Error("This window is not allowed to write next to that document");
		}
		return documentPath;
	};

	/** Where a document's images and attachments go: next to it, or into the package. */
	const assetsTarget = async (
		documentPath: string,
	): Promise<{ contentPath: string; folderName: string }> => {
		if (!isPackagePath(documentPath)) {
			return { contentPath: documentPath, folderName: assetsFolderName(basename(documentPath)) };
		}
		const work = await ctx.packages.workFolder(documentPath);
		return { contentPath: join(work.folder, work.textName), folderName: PACKAGE_ASSETS };
	};

	ipcMain.handle(CHANNEL.getStartup, async (event): Promise<Startup> => {
		const win = senderOf(event);
		return {
			settings: ctx.store.settings,
			language: ctx.language(),
			platform: process.platform,
			version: app.getVersion(),
			debugMode: ctx.store.state.debugMode,
			documents: await windows.takePending(win),
			...(win.activeTabId === null ? {} : { active: win.activeTabId }),
			...(win.split === undefined ? {} : { split: win.split }),
			documentScheme: DOCUMENT_SCHEME,
			titleBar: win.titleBar,
			material: win.material,
			systemAccent: systemAccent(),
			firstRun: ctx.firstRun(),
			profilesOffered: ctx.store.state.profilesOffered,
		};
	});

	// --- Documents and tabs -------------------------------------------------

	on(CHANNEL.newWindow, () => void windows.open());
	on(CHANNEL.newTab, (win) => void windows.addTab(win, { kind: "empty" }, false));

	ipcMain.handle(CHANNEL.showOpenDialog, (event) => windows.showOpenDialog(senderOf(event)));

	ipcMain.handle(CHANNEL.openPath, async (event, path: unknown) => {
		const win = senderOf(event);
		// Documents open in the editor; other files where they belong (`openOther`), never as Markdown.
		if (typeof path !== "string" || !isAbsolute(path)) return;
		await windows.openPath(path, win);
	});

	ipcMain.handle(CHANNEL.recentFiles, () => ctx.store.state.recentFiles);
	ipcMain.handle(CHANNEL.paletteCommands, () => paletteCommands());
	ipcMain.handle(CHANNEL.shortcuts, () => shortcutList());
	on(CHANNEL.recordShortcut, (win, recording) => {
		win.recordingKeys = recording === true;
		win.window.webContents.setIgnoreMenuShortcuts(win.recordingKeys);
	});
	on(CHANNEL.runPaletteCommand, (win, id) => {
		if (typeof id === "string") runPaletteCommand(id, win.window);
	});
	ipcMain.handle(CHANNEL.importWord, (event) => windows.showWordDialog(senderOf(event)));
	ipcMain.handle(CHANNEL.importConfluence, (event) =>
		windows.showConfluenceDialog(senderOf(event)),
	);

	/** A path the user picked to save to, unless another tab has it open; this window may then write to it. */
	const allowSave = async (
		win: AppWindow,
		tab: { id: string },
		path: string,
	): Promise<string | null> => {
		if (windows.isOpenElsewhere(path, tab.id)) {
			const t = ctx.strings();
			await dialog.showMessageBox(win.window, {
				type: "warning",
				message: t.saveFailed,
				detail: t.openInAnotherWindow,
			});
			return null;
		}
		win.writable.add(pathKey(path));
		return path;
	};

	ipcMain.handle(
		CHANNEL.chooseSavePath,
		async (event, tabId: unknown, suggested: unknown, kind: unknown) => {
			const win = senderOf(event);
			const tab = tabOf(win, tabId);
			const t = ctx.strings();
			const name = toFileName(typeof suggested === "string" ? suggested : "", t.untitled);

			// A text file keeps its kind: its own extension is offered, any other name is taken as typed.
			if (kind === "text" && tab.path !== null) {
				const ext = extension(tab.path);
				const all = { name: t.allFiles, extensions: ["*"] };
				const picked = await dialog.showSaveDialog(win.window, {
					defaultPath: tab.path,
					filters:
						ext === "" ? [all] : [{ name: ext.toLocaleUpperCase("en"), extensions: [ext] }, all],
				});
				if (picked.canceled || picked.filePath === "") return null;
				return allowSave(win, tab, picked.filePath);
			}

			const markdown = { name: t.markdownDocuments, extensions: [...MARKDOWN_EXTENSIONS] };
			const text = { name: t.textDocuments, extensions: [...TEXT_EXTENSIONS] };
			const packaged = { name: t.packages, extensions: [...PACKAGE_EXTENSIONS] };
			const current = tab.path === null ? "md" : extension(tab.path);
			// Markdown unless asked for a package or already something else.
			const wanted =
				kind === "package"
					? "kmd"
					: TEXT_EXTENSIONS.includes(current) || PACKAGE_EXTENSIONS.includes(current)
						? current
						: "md";
			const first = TEXT_EXTENSIONS.includes(wanted)
				? text
				: PACKAGE_EXTENSIONS.includes(wanted)
					? packaged
					: markdown;
			const stem =
				tab.path === null
					? join(windows.defaultFolder(win), name)
					: join(dirname(tab.path), stripExtension(basename(tab.path)));
			const result = await dialog.showSaveDialog(win.window, {
				defaultPath: `${stem}.${wanted}`,
				// The first filter decides the extension the dialog proposes.
				filters: [first, ...[markdown, text, packaged].filter((filter) => filter !== first)],
			});
			if (result.canceled || result.filePath === "") return null;

			const path =
				isEditablePath(result.filePath) || TEXT_EXTENSIONS.includes(extension(result.filePath))
					? result.filePath
					: `${result.filePath}.${wanted}`;
			return allowSave(win, tab, path);
		},
	);

	ipcMain.handle(
		CHANNEL.writeDocument,
		async (
			event,
			tabId: unknown,
			path: unknown,
			text: unknown,
			rawFormat: unknown,
		): Promise<SaveResult> => {
			const win = senderOf(event);
			const tab = tabOf(win, tabId);
			if (typeof path !== "string" || typeof text !== "string") {
				throw new Error("Invalid save request");
			}
			if (!win.writable.has(pathKey(path))) {
				throw new Error("This window is not allowed to write to that path");
			}
			const format = toTextFormat(rawFormat);
			// Links in the editor resolve against this until the save completes.
			const from = tab.base ?? tab.path;

			let saved: { modified: number; text: string; changed: boolean; base: string | null };
			if (isPackagePath(path)) {
				saved = await ctx.packages.save(path, text, format, from);
			} else {
				// Links are moved only in Markdown; a text file is written exactly as it is.
				const relocated =
					from === null || opensAsText(path)
						? { text, changed: false }
						: await relocateLinks(text, from, path, assetsFolderName(basename(path)));
				const modified = await writeDocument(path, relocated.text, format);
				saved = { modified, ...relocated, base: null };
			}
			windows.markSaved(win, tab.id, path, saved.modified, saved.base);
			void ctx.versions.record(path, saved.text).catch(() => {});
			await ctx.drafts.delete(tab.id).catch(() => {});

			const movedBase =
				saved.base !== null && (from === null || pathKey(from) !== pathKey(saved.base));
			if (!saved.changed && !movedBase) return { modified: saved.modified };
			return {
				modified: saved.modified,
				file: {
					path,
					name: basename(path),
					text: saved.text,
					format,
					modified: saved.modified,
					...(saved.base === null ? {} : { base: saved.base }),
				},
			};
		},
	);

	ipcMain.handle(CHANNEL.reloadDocument, (event, tabId: unknown) => {
		const win = senderOf(event);
		return windows.reload(win, tabOf(win, tabId).id);
	});

	on(CHANNEL.reportState, (win, tabId, raw) => {
		if (typeof tabId !== "string") return;
		const state = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<WindowState>;
		windows.updateState(win, tabId, {
			name:
				typeof state.name === "string" && state.name !== "" ? state.name : ctx.strings().untitled,
			dirty: state.dirty === true,
		});
	});

	on(CHANNEL.tabActivated, (win, tabId) => {
		if (typeof tabId === "string") windows.setActiveTab(win, tabId);
	});

	/**
	 * The assistant at work: the taskbar's (or the Dock's) progress shows it
	 * for the window, and when the answer is ready in a window not in front,
	 * a notification says so; a click on it brings the window.
	 */
	const working = new WeakSet<object>();
	on(CHANNEL.assistantActivity, (win, busy) => {
		if (typeof busy !== "boolean" || busy === working.has(win)) return;
		if (busy) {
			working.add(win);
			// Above 1: an indeterminate bar where the system has one (Windows).
			win.window.setProgressBar(2);
			return;
		}
		working.delete(win);
		win.window.setProgressBar(-1);
		if (win.window.isFocused() || !Notification.isSupported()) return;
		const t = ctx.strings();
		const notice = new Notification({
			title: t.appName,
			body: t.assistantDoneNotice,
			silent: true,
		});
		notice.on("click", () => {
			if (win.window.isDestroyed()) return;
			if (win.window.isMinimized()) win.window.restore();
			win.window.focus();
		});
		notice.show();
	});

	// The assistant waits for the user to do something: a window not in front says so.
	on(CHANNEL.assistantAttention, (win, text) => {
		if (typeof text !== "string" || win.window.isFocused()) return;
		win.window.flashFrame(true);
		win.window.once("focus", () => {
			if (!win.window.isDestroyed()) win.window.flashFrame(false);
		});
		if (!Notification.isSupported()) return;
		const notice = new Notification({ title: ctx.strings().appName, body: text.slice(0, 200) });
		notice.on("click", () => {
			if (win.window.isDestroyed()) return;
			if (win.window.isMinimized()) win.window.restore();
			win.window.focus();
		});
		notice.show();
	});

	// The path is the window's own tab's, not one the renderer names.
	on(CHANNEL.assistantCheckpoint, (win, tabId, text) => {
		if (typeof tabId !== "string" || typeof text !== "string") return;
		const path = win.tabs.get(tabId)?.path ?? null;
		if (path !== null) void ctx.versions.checkpoint(path, text).catch(() => {});
	});

	on(CHANNEL.titleBarColors, (win, color, symbolColor) => {
		if (win.titleBar !== "overlay" || typeof color !== "string" || typeof symbolColor !== "string")
			return;
		// Only colours the renderer computed: #rrggbb or rgb()/rgba().
		const valid = (value: string): boolean => /^(#[0-9a-f]{6}|rgba?\([\d.,\s%]+\))$/i.test(value);
		if (!valid(color) || !valid(symbolColor)) return;
		win.window.setTitleBarOverlay({ color, symbolColor, height: TITLE_BAR_HEIGHT });
	});

	ipcMain.handle(CHANNEL.confirmCloseTab, (event, tabId: unknown) => {
		const win = senderOf(event);
		return windows.confirmCloseTab(win, tabOf(win, tabId).id);
	});

	on(CHANNEL.tabClosed, (win, tabId) => {
		if (typeof tabId === "string") windows.tabClosed(win, tabId);
	});

	on(CHANNEL.answerSave, (win, tabId, saved) => {
		if (typeof tabId === "string") windows.answerSave(win, tabId, saved === true);
	});

	on(CHANNEL.answerSession, (win, snapshot) => windows.answerSession(win, snapshot));

	// --- Images and attachments ---------------------------------------------

	ipcMain.handle(CHANNEL.writeImage, async (event, documentPath: unknown, raw: unknown) => {
		const target = await assetsTarget(writableDocument(senderOf(event), documentPath));
		return writeImage(target.contentPath, toImageFile(raw), target.folderName);
	});

	/**
	 * A new diagram (picture and data file) goes into the assets folder; an
	 * edited one replaces both.
	 */
	ipcMain.handle(CHANNEL.writeDiagram, async (event, documentPath: unknown, raw: unknown) => {
		const target = await assetsTarget(writableDocument(senderOf(event), documentPath));
		const request = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		const bytes = checkDiagramBytes(request.bytes);
		const data = checkDiagramData(request.data);
		if (typeof request.url === "string") {
			await writeDiagram(diagramPath(target.contentPath, request.url), bytes, data);
			return request.url;
		}
		const title = typeof request.title === "string" ? request.title : "";
		return writeNewDiagram(target.contentPath, target.folderName, title, bytes, data);
	});

	ipcMain.handle(CHANNEL.pickImages, async (event): Promise<ImageFile[]> => {
		const win = senderOf(event);
		const t = ctx.strings();
		const paths = await windows.showDialog(win, {
			defaultPath: windows.defaultFolder(win),
			properties: ["openFile", "multiSelections"],
			filters: [{ name: t.images, extensions: Object.keys(TYPE_BY_EXTENSION) }],
		});

		const images: ImageFile[] = [];
		for (const path of paths) {
			const type = TYPE_BY_EXTENSION[extension(path)];
			if (type === undefined) continue;
			try {
				if ((await stat(path)).size > MAX_IMAGE_SIZE) continue;
				images.push({ name: basename(path), type, bytes: await readFile(path) });
			} catch (error) {
				await dialog.showMessageBox(win.window, {
					type: "error",
					message: t.openFailed,
					detail: `${path}\n\n${errorMessage(error)}`,
				});
			}
		}
		return images;
	});

	/** Copies files next to the document; one bad file does not stop the rest. */
	const attach = async (
		win: AppWindow,
		documentPath: string,
		paths: readonly string[],
	): Promise<Attachment[]> => {
		const attachments: Attachment[] = [];
		const target = await assetsTarget(documentPath);
		for (const path of paths) {
			try {
				attachments.push(await copyAttachment(target.contentPath, path, target.folderName));
			} catch (error) {
				await dialog.showMessageBox(win.window, {
					type: "error",
					message: ctx.strings().attachFailed,
					detail: `${path}\n\n${errorMessage(error)}`,
				});
			}
		}
		return attachments;
	};

	ipcMain.handle(CHANNEL.pickAttachments, async (event, raw: unknown) => {
		const win = senderOf(event);
		const documentPath = writableDocument(win, raw);
		const paths = await windows.showDialog(win, {
			defaultPath: windows.defaultFolder(win),
			properties: ["openFile", "multiSelections"],
			filters: [{ name: ctx.strings().allFiles, extensions: ["*"] }],
		});
		return attach(win, documentPath, paths);
	});

	ipcMain.handle(CHANNEL.attachPaths, async (event, raw: unknown, paths: unknown) => {
		const win = senderOf(event);
		const documentPath = writableDocument(win, raw);
		if (!Array.isArray(paths)) return [];
		return attach(
			win,
			documentPath,
			paths.filter((path): path is string => typeof path === "string"),
		);
	});

	// --- Recovery drafts ----------------------------------------------------

	ipcMain.handle(CHANNEL.writeDraft, async (event, tabId: unknown, raw: unknown) => {
		const win = senderOf(event);
		const tab = tabOf(win, tabId);
		const request = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<DraftRequest>;
		if (typeof request.text !== "string") throw new Error("Invalid draft");
		await ctx.drafts.write(
			tab.id,
			{
				path: tab.path,
				remote: tab.remote,
				storage: tab.storage,
				name: typeof request.name === "string" ? request.name : tab.name,
				text: request.text,
				format: toTextFormat(request.format),
			},
			Date.now(),
		);
	});

	ipcMain.handle(CHANNEL.deleteDraft, (event, tabId: unknown) => {
		const win = senderOf(event);
		return ctx.drafts.delete(tabOf(win, tabId).id);
	});

	// --- Export -------------------------------------------------------------

	ipcMain.handle(CHANNEL.writeHtml, async (event, suggestedName: unknown, html: unknown) => {
		const win = senderOf(event);
		if (typeof html !== "string") throw new Error("Invalid export request");
		const t = ctx.strings();
		const name = toFileName(typeof suggestedName === "string" ? suggestedName : "", t.untitled);
		const result = await dialog.showSaveDialog(win.window, {
			defaultPath: join(windows.defaultFolder(win), `${name}.html`),
			filters: [{ name: "HTML", extensions: ["html", "htm"] }],
		});
		if (result.canceled || result.filePath === "") return false;
		await writeFile(result.filePath, html, "utf8");
		return true;
	});

	ipcMain.handle(
		CHANNEL.writeConfluence,
		async (event, suggestedName: unknown, text: unknown, format: unknown) => {
			const win = senderOf(event);
			if (typeof text !== "string" || (format !== "storage" && format !== "wiki")) {
				throw new Error("Invalid export request");
			}
			const t = ctx.strings();
			const name = toFileName(typeof suggestedName === "string" ? suggestedName : "", t.untitled);
			const extensions = format === "storage" ? ["xml", "xhtml"] : ["txt", "wiki"];
			const result = await dialog.showSaveDialog(win.window, {
				defaultPath: join(windows.defaultFolder(win), `${name}.${extensions[0]}`),
				filters: [
					{ name: format === "storage" ? t.confluenceStorage : t.confluenceWiki, extensions },
				],
			});
			if (result.canceled || result.filePath === "") return false;
			await writeFile(result.filePath, text, "utf8");
			return true;
		},
	);

	/** Images of a Word export: embedded, or files next to the document. Never fetched from the web. */
	const docxImage = async (base: string | null, url: string): Promise<DocxImage | null> => {
		let bytes: Uint8Array | null = null;
		if (/^data:/i.test(url)) {
			bytes = parseDataUrl(url)?.bytes ?? null;
		} else {
			let path: string | null = null;
			if (/^file:/i.test(url)) path = fileURLToPath(url);
			else if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && base !== null) {
				path = resolve(dirname(base), decodeURIComponent(url.split(/[?#]/)[0] ?? ""));
			}
			if (path === null || (await stat(path)).size > MAX_IMAGE_SIZE) return null;
			bytes = new Uint8Array(await readFile(path));
		}
		const info = bytes === null ? null : imageInfo(bytes);
		return bytes === null || info === null ? null : { data: bytes, info };
	};

	ipcMain.handle(
		CHANNEL.writeDocx,
		async (event, tabId: unknown, suggestedName: unknown, markdown: unknown) => {
			const win = senderOf(event);
			const tab = tabOf(win, tabId);
			if (typeof markdown !== "string") throw new Error("Invalid export request");
			const t = ctx.strings();
			const name = toFileName(typeof suggestedName === "string" ? suggestedName : "", t.untitled);
			const result = await dialog.showSaveDialog(win.window, {
				defaultPath: join(windows.defaultFolder(win), `${name}.docx`),
				filters: [{ name: "Word", extensions: ["docx"] }],
			});
			if (result.canceled || result.filePath === "") return false;
			const docx = await markdownToDocx(markdown, {
				title: name,
				page: ctx.store.settings,
				loadImage: (url) => docxImage(tab.base ?? tab.path, url),
			});
			await writeFile(result.filePath, docx);
			return true;
		},
	);

	// --- Workspace ----------------------------------------------------------

	/** Without an open folder, the folder each window last showed. */
	const followedRoots = new WeakMap<AppWindow, string>();

	const workspaceRoots = (
		win: AppWindow,
	): { roots: string[]; opened: boolean; profiles?: (string | null)[] } => {
		const shown = ctx.store.shownFolders;
		if (shown.length > 0) {
			return {
				roots: shown.map((folder) => folder.path),
				opened: true,
				profiles: shown.map((folder) => folder.profile),
			};
		}
		const path = windows.activeTab(win)?.path ?? null;
		const followed = followedRoots.get(win);
		if (path === null) return { roots: followed === undefined ? [] : [followed], opened: false };
		// A document further down the shown folder keeps the folder in place.
		if (followed !== undefined && pathKey(path).startsWith(pathKey(followed) + sep)) {
			return { roots: [followed], opened: false };
		}
		followedRoots.set(win, dirname(path));
		return { roots: [dirname(path)], opened: false };
	};

	const collator = () => new Intl.Collator(ctx.language(), { numeric: true, sensitivity: "base" });

	const listRoots = (paths: readonly string[]) =>
		Promise.all(paths.map(async (path) => ({ path, ...(await listWorkspace(path, collator())) })));

	ipcMain.handle(CHANNEL.specStatus, (event, name: unknown, text: unknown) =>
		typeof name === "string" && typeof text === "string"
			? specsOf(workspaceRoots(senderOf(event)).roots, name, text)
			: [],
	);

	ipcMain.handle(CHANNEL.getWorkspace, async (event): Promise<Workspace> => {
		const { roots, opened, profiles } = workspaceRoots(senderOf(event));
		const listed = await listRoots(roots);
		return {
			roots:
				profiles === undefined
					? listed
					: listed.map((root, index) => ({ ...root, profile: profiles[index] ?? null })),
			opened,
		};
	});

	ipcMain.handle(CHANNEL.openFolder, (event) => ctx.openFolder(senderOf(event)));
	on(CHANNEL.closeFolder, (_win, path) => ctx.closeFolder(typeof path === "string" ? path : null));

	/** A file operation's failure, in words the user reads. */
	const fileProblem = (error: unknown): Error => {
		if (!(error instanceof WorkspaceFileError))
			return error instanceof Error ? error : new Error(String(error));
		const t = ctx.strings();
		const name = basename(error.message);
		const text =
			error.problem === "invalid-name"
				? format(t.filesInvalidName, error.message)
				: error.problem === "exists"
					? format(t.filesExists, name)
					: error.problem === "missing"
						? format(t.filesMissing, name)
						: t.filesOutside;
		return new Error(text);
	};

	/** A path the Files pane names: a string inside one of the folders it shows. */
	const shownPath = (win: AppWindow, path: unknown): string => {
		if (typeof path !== "string" || !isAbsolute(path))
			throw fileProblem(new WorkspaceFileError("outside", ""));
		if (!isInside(path, workspaceRoots(win).roots))
			throw fileProblem(new WorkspaceFileError("outside", path));
		return path;
	};

	ipcMain.handle(
		CHANNEL.createInWorkspace,
		async (event, parent: unknown, name: unknown, kind: unknown) => {
			const win = senderOf(event);
			try {
				return await createEntry(
					shownPath(win, parent),
					typeof name === "string" ? name : "",
					kind === "folder" ? "folder" : "file",
					workspaceRoots(win).roots,
				);
			} catch (error) {
				throw fileProblem(error);
			}
		},
	);

	/** The path below the open folder it is in. */
	const relativeName = (path: string, roots: readonly string[]): string => {
		const root = roots.find((each) => isInside(path, [each]));
		return root === undefined ? path : relative(root, path);
	};

	const namedList = (paths: readonly string[], roots: readonly string[]): string => {
		const t = ctx.strings();
		return paths
			.slice(0, MAX_NAMED)
			.map((path) => relativeName(path, roots))
			.concat(paths.length > MAX_NAMED ? format(t.linksMore, paths.length - MAX_NAMED) : [])
			.join("\n");
	};

	/** Has the links in `files` follow what was moved, and says which could not. */
	const relinkAll = async (
		win: AppWindow,
		files: readonly LinkingFile[],
		moves: readonly Rename[],
	): Promise<void> => {
		const left: string[] = [];
		for (const file of files) {
			if (windows.relinkUnsaved(file.path, file.before, moves)) continue;
			await relinkFile(file, moves).catch((error: unknown) => {
				console.warn(`The links in ${file.path} could not be updated:`, error);
				left.push(file.path);
			});
		}
		await windows.filesChanged();
		if (left.length === 0 || win.window.isDestroyed()) return;
		await dialog.showMessageBox(win.window, {
			type: "warning",
			message: ctx.strings().linksFailed,
			detail: namedList(left, workspaceRoots(win).roots),
		});
	};

	/** Offers to have the open folders' links to a renamed file or folder follow it. */
	const followLinks = async (win: AppWindow, from: string, to: string): Promise<void> => {
		const { roots } = workspaceRoots(win);
		const moves = [renameOf(from, to)];
		const files = await filesLinkingTo(roots, ctx.indexes, moves);
		if (files.length === 0 || win.window.isDestroyed()) return;
		const t = ctx.strings();
		const { response } = await dialog.showMessageBox(win.window, {
			type: "question",
			message: format(
				files.length === 1 ? t.linksAskOne : t.linksAsk,
				files.length,
				basename(from),
			),
			detail: namedList(
				files.map((file) => file.path),
				roots,
			),
			buttons: [t.linksUpdate, t.linksLeave],
			defaultId: 0,
			cancelId: 1,
		});
		if (response === 0) await relinkAll(win, files, moves);
	};

	ipcMain.handle(CHANNEL.moveInWorkspace, async (event, path: unknown, folder: unknown) => {
		const win = senderOf(event);
		const t = ctx.strings();
		try {
			const { roots } = workspaceRoots(win);
			const from = shownPath(win, path);
			let into = folder === null ? null : shownPath(win, folder);
			if (into === null) {
				const picked = await dialog.showOpenDialog(win.window, {
					title: format(t.filesMoveTitle, basename(from)),
					buttonLabel: t.filesMoveHere,
					defaultPath: dirname(from),
					properties: ["openDirectory", "createDirectory"],
				});
				into = picked.canceled ? null : (picked.filePaths[0] ?? null);
				if (into === null) return null;
			}
			const planned = await plannedMoves(from, into, roots);
			const [first] = planned;
			if (first === undefined) return null;
			const moves = planned.map((move) => renameOf(move.from, move.to));
			const files = await filesLinkingTo(roots, ctx.indexes, moves, false);
			const breaks = files.length > 0;
			const { response } = await dialog.showMessageBox(win.window, {
				type: "question",
				message: format(
					t.filesMoveAsk,
					basename(from),
					relativeName(into, roots) || basename(into),
				),
				detail: breaks
					? `${format(t.filesMoveLinks, files.length)}\n\n${namedList(
							files.map((file) => file.before),
							roots,
						)}`
					: "",
				buttons: breaks ? [t.filesMoveAndLink, t.filesMoveOnly, t.cancel] : [t.filesMove, t.cancel],
				defaultId: 0,
				cancelId: breaks ? 2 : 1,
				noLink: true,
			});
			if (response === (breaks ? 2 : 1)) return null;
			await moveEntries(planned);
			for (const move of planned) windows.followRename(move.from, move.to);
			ctx.indexes.outdated();
			if (breaks && response === 0) await relinkAll(win, files, moves);
			return first.to;
		} catch (error) {
			throw fileProblem(error);
		}
	});

	ipcMain.handle(CHANNEL.renameInWorkspace, async (event, path: unknown, name: unknown) => {
		const win = senderOf(event);
		try {
			const from = shownPath(win, path);
			const to = await renameEntry(
				from,
				typeof name === "string" ? name : "",
				workspaceRoots(win).roots,
			);
			if (to !== from) {
				windows.followRename(from, to);
				void followLinks(win, from, to).catch((error: unknown) =>
					console.warn("Links could not be updated:", error),
				);
			}
			return to;
		} catch (error) {
			throw fileProblem(error);
		}
	});

	ipcMain.handle(CHANNEL.trashInWorkspace, async (event, path: unknown) => {
		const win = senderOf(event);
		const target = shownPath(win, path);
		if (workspaceRoots(win).roots.some((root) => pathKey(root) === pathKey(target))) {
			throw fileProblem(new WorkspaceFileError("outside", target));
		}
		const t = ctx.strings();
		const { response } = await dialog.showMessageBox(win.window, {
			type: "warning",
			message: format(t.filesTrashConfirm, basename(target)),
			detail: target,
			buttons: [t.filesTrash, t.cancel],
			defaultId: 0,
			cancelId: 1,
		});
		if (response !== 0) return false;
		await shell.trashItem(target);
		return true;
	});

	on(CHANNEL.revealInFolder, (win, path) => {
		try {
			shell.showItemInFolder(shownPath(win, path));
		} catch {
			// Not a path of the shown folders: nothing is revealed.
		}
	});

	ipcMain.handle(CHANNEL.openWithSystem, async (event, path: unknown) => {
		const target = shownPath(senderOf(event), path);
		// Programs are never run from the pane, only shown.
		if (isProgramPath(target)) {
			shell.showItemInFolder(target);
			return;
		}
		const failure = await shell.openPath(target);
		if (failure !== "") throw new Error(failure);
	});

	/** Each window's latest search in the Files pane: an older one still running stops. */
	const searchRuns = new WeakMap<AppWindow, number>();
	ipcMain.handle(CHANNEL.searchWorkspace, async (event, query: unknown): Promise<SearchResult> => {
		const win = senderOf(event);
		const { roots } = workspaceRoots(win);
		if (roots.length === 0 || typeof query !== "string") return { hits: [], truncated: false };
		const run = (searchRuns.get(win) ?? 0) + 1;
		searchRuns.set(win, run);
		return searchWorkspace(
			await listRoots(roots),
			query,
			ctx.language(),
			() => searchRuns.get(win) !== run,
		);
	});

	/** Each window's latest Find in Files: an older one still running stops. */
	const findRuns = new WeakMap<AppWindow, number>();
	let findRun = 0;
	const headingCache = new HeadingCache();

	ipcMain.handle(CHANNEL.findInFiles, async (event, raw: unknown): Promise<FindResult> => {
		const win = senderOf(event);
		const query = toFindQuery(raw);
		const run = ++findRun;
		findRuns.set(win, run);
		const { roots } = workspaceRoots(win);
		return findInFiles(roots, ctx.indexes, query, ctx.language(), () => findRuns.get(win) !== run);
	});

	/** What each window's last replacement changed, for the way back. */
	const replaced = new WeakMap<AppWindow, readonly ReplacedFile[]>();
	const hasUnsaved = (path: string): boolean => windows.hasUnsaved(path);

	ipcMain.handle(
		CHANNEL.replaceInFiles,
		async (
			event,
			raw: unknown,
			replacement: unknown,
			target: unknown,
			continues: unknown,
		): Promise<ReplaceResult> => {
			const win = senderOf(event);
			const query = toFindQuery(raw);
			const only = toReplaceTarget(target);
			const none = { matches: 0, files: 0, kept: [], cancelled: false };
			if (typeof replacement !== "string" || only === undefined) return none;
			const plan = await planReplace(workspaceRoots(win).roots, ctx.indexes, {
				query,
				replacement,
				only,
				lang: ctx.language(),
				unsaved: hasUnsaved,
			});
			if (typeof plan === "string") throw new Error(plan);
			if (plan.files.length === 0) return { ...none, kept: plan.kept };
			if (only === null) {
				const t = ctx.strings();
				const { response } = await dialog.showMessageBox(win.window, {
					type: "question",
					message: format(t.replaceAsk, plan.matches, plan.files.length),
					detail: t.replaceAskDetail,
					buttons: [t.replaceAll, t.cancel],
					defaultId: 0,
					cancelId: 1,
				});
				if (response !== 0) return { ...none, cancelled: true };
			}
			const { done, matches, kept } = await replacePlanned(plan);
			if (done.length > 0) {
				replaced.set(win, continues === true ? joined(replaced.get(win) ?? [], done) : done);
			}
			await windows.filesChanged();
			return { matches, files: done.length, kept, cancelled: false };
		},
	);

	ipcMain.handle(CHANNEL.undoReplaceInFiles, async (event): Promise<ReplaceResult> => {
		const win = senderOf(event);
		const files = replaced.get(win) ?? [];
		replaced.delete(win);
		const undone = await undoReplace(files, hasUnsaved);
		await windows.filesChanged();
		return { matches: 0, ...undone, cancelled: false };
	});

	/** Each window's latest followed name: an older one still looked for stops. */
	const followRuns = new WeakMap<AppWindow, number>();

	ipcMain.handle(CHANNEL.followSymbol, async (event, raw: unknown) => {
		const win = senderOf(event);
		const { path, text, offset } = (raw ?? {}) as Record<string, unknown>;
		if (typeof path !== "string" || typeof text !== "string" || !Number.isInteger(offset)) {
			return null;
		}
		const run = (followRuns.get(win) ?? 0) + 1;
		followRuns.set(win, run);
		return followSymbol(
			{ path, text, offset: offset as number },
			workspaceProject(workspaceRoots(win).roots, ctx.indexes, path),
			() => followRuns.get(win) !== run,
		);
	});

	ipcMain.handle(CHANNEL.previewFile, (event, path: unknown, line: unknown) => {
		if (typeof path !== "string" || typeof line !== "number" || !Number.isInteger(line))
			return null;
		return filePreview(workspaceRoots(senderOf(event)).roots, ctx.indexes, path, line);
	});

	ipcMain.handle(CHANNEL.workspaceFiles, (event) =>
		workspaceFiles(workspaceRoots(senderOf(event)).roots, ctx.indexes),
	);

	ipcMain.handle(CHANNEL.workspaceHeadings, (event) =>
		headingCache.headings(workspaceRoots(senderOf(event)).roots, ctx.indexes),
	);

	// --- Version history ----------------------------------------------------

	ipcMain.handle(CHANNEL.listVersions, (event, tabId: unknown) => {
		const path = tabOf(senderOf(event), tabId).path;
		return path === null ? [] : ctx.versions.list(path);
	});

	ipcMain.handle(CHANNEL.readVersion, (event, tabId: unknown, id: unknown) => {
		const path = tabOf(senderOf(event), tabId).path;
		if (path === null || typeof id !== "string") throw new Error("Invalid version request");
		return ctx.versions.read(path, id);
	});

	// --- App ----------------------------------------------------------------

	on(CHANNEL.updateSettings, (_win, patch) => {
		if (typeof patch !== "object" || patch === null) return;
		// Language changes go through the menu's flow, which offers a restart.
		const { language, ...rest } = patch as Partial<Settings>;
		if (Object.keys(rest).length > 0) ctx.changeSettings(rest);
		// A server no longer kept running (changed, turned off, removed) stops now.
		if (Object.hasOwn(rest, "assistantMcpServers")) {
			keptServers.retain(ctx.store.settings.assistantMcpServers);
		}
		if (
			Object.hasOwn(patch, "language") &&
			(language === null || language === "tr" || language === "en") &&
			language !== ctx.store.settings.language
		) {
			ctx.changeLanguage(language);
		}
	});

	ipcMain.handle(CHANNEL.getProfiles, () => ctx.profiles.state());
	on(CHANNEL.switchProfile, (_win, id) => {
		if (id === null || typeof id === "string") ctx.profiles.switch(id);
	});
	ipcMain.handle(CHANNEL.saveProfile, (_event, input: unknown) => {
		const value = (typeof input === "object" && input !== null ? input : {}) as Record<
			string,
			unknown
		>;
		return ctx.profiles.save({
			...(typeof value.id === "string" ? { id: value.id } : {}),
			name: typeof value.name === "string" ? value.name : "",
			color: typeof value.color === "string" ? value.color : "",
			fromCurrent: value.fromCurrent === true,
			...(Array.isArray(value.folders) ? { folders: value.folders as string[] } : {}),
			...(typeof value.overrides === "object" && value.overrides !== null
				? { overrides: value.overrides as Partial<Settings> }
				: {}),
		});
	});
	ipcMain.handle(CHANNEL.pickProfileFolders, (event) => ctx.profiles.pickFolders(senderOf(event)));
	on(CHANNEL.profilesOffered, () => {
		if (!ctx.store.state.profilesOffered) ctx.store.update({ profilesOffered: true });
	});
	on(CHANNEL.deleteProfile, (_win, id) => {
		if (typeof id === "string") ctx.profiles.remove(id);
	});
	on(CHANNEL.setSettingOwn, (_win, key, own) => {
		if (isSettingKey(key) && typeof own === "boolean") ctx.profiles.setOwn(key, own);
	});

	on(CHANNEL.clipboard, (win, action) => {
		const contents = win.window.webContents;
		if (action === "cut") contents.cut();
		else if (action === "copy") contents.copy();
		else if (action === "paste") contents.paste();
	});

	on(CHANNEL.openLink, (win, href) => {
		if (typeof href === "string") void windows.openLink(win, href);
	});

	on(CHANNEL.showCaseMenu, (win, x, y) => {
		if (typeof x === "number" && typeof y === "number") ctx.showCaseMenu(win, x, y);
	});

	on(CHANNEL.showTabMenu, (win, tabId, x, y) => {
		if (typeof tabId !== "string" || !win.tabs.has(tabId)) return;
		if (typeof x === "number" && typeof y === "number") ctx.showTabMenu(win, tabId, x, y);
	});

	on(CHANNEL.moveTabToWindow, (win, tabId, raw, at) => {
		const moved = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		if (typeof tabId !== "string" || typeof moved.text !== "string") return;
		const point = (typeof at === "object" && at !== null ? at : {}) as Record<string, unknown>;
		windows.moveTab(
			win,
			tabId,
			{ text: moved.text, format: toTextFormat(moved.format), dirty: moved.dirty === true },
			typeof point.x === "number" && typeof point.y === "number"
				? { x: point.x, y: point.y }
				: null,
		);
	});

	on(CHANNEL.showFileMenu, (win, x, y) => {
		if (typeof x === "number" && typeof y === "number") ctx.showFileMenu(win, x, y);
	});

	const { jira: jiraNow } = registerJiraIpc({
		jira: ctx.jira,
		confluence: ctx.confluence,
		strings: ctx.strings,
	});

	const bugWatch = startJiraBugWatch({
		jira: jiraNow,
		settings: () => ctx.store.settings,
		strings: ctx.strings,
		windows,
		file: join(app.getPath("userData"), "jira-bug-watch.json"),
	});
	ipcMain.handle(CHANNEL.jiraBugAlerts, () => bugWatch.unseen());
	on(CHANNEL.jiraBugSeen, (_win, keys) => {
		if (keys === "all") void bugWatch.seen("all");
		else if (Array.isArray(keys))
			void bugWatch.seen(keys.filter((key): key is string => typeof key === "string"));
	});

	registerConfluenceIpc({
		windows,
		drafts: ctx.drafts,
		confluence: ctx.confluence,
		jira: jiraNow,
		strings: ctx.strings,
		senderOf,
		tabOf,
		toImageFile,
	});

	/** The connected Confluence site, asked for each time: the connection can change. */
	const confluenceNow = async (): Promise<ConfluenceClient | null> => {
		const credentials = await ctx.confluence.get();
		return credentials === null ? null : confluenceClient(credentials);
	};

	const templates = new TemplateStore({
		folder: join(app.getPath("userData"), "templates"),
		workspaces: () => ctx.store.state.workspaces,
		language: ctx.language,
	});
	registerTemplateIpc({ templates, windows, strings: ctx.strings, senderOf });
	registerSettingsShareIpc({
		store: ctx.store,
		strings: ctx.strings,
		senderOf,
		changeSettings: ctx.changeSettings,
	});
	registerModeShareIpc({
		store: ctx.store,
		strings: ctx.strings,
		senderOf,
		changeSettings: ctx.changeSettings,
	});
	registerMemoryShareIpc({
		store: ctx.store,
		strings: ctx.strings,
		senderOf,
		changeSettings: ctx.changeSettings,
	});
	registerNetworkIpc({ log: networkLog, senderOf, setDebugMode: ctx.setDebugMode });

	// The user's own notes on documents: in the app's data folder, never in a document.
	const localNotes = new LocalNotesStore(join(app.getPath("userData"), "local-notes.json"));
	ipcMain.handle(CHANNEL.localNotes, (_event, key: unknown) =>
		typeof key === "string" && key !== "" ? localNotes.get(key) : [],
	);
	ipcMain.handle(CHANNEL.setLocalNotes, async (_event, key: unknown, notes: unknown) => {
		if (typeof key !== "string" || key === "") return;
		await localNotes.set(key, notes);
	});

	const assistant = registerAssistantIpc({
		templates,
		store: ctx.store,
		indexes: ctx.indexes,
		assistant: ctx.assistant,
		chats: ctx.chats,
		strings: ctx.strings,
		senderOf,
		confluence: confluenceNow,
		jira: jiraNow,
		...(ctx.extensionSettings === undefined ? {} : { extensions: ctx.extensionSettings }),
		connections: {
			async account(service) {
				if (service === "confluence") {
					const credentials = await ctx.confluence.get();
					return credentials === null
						? null
						: { site: confluenceClient(credentials).site, username: credentials.username };
				}
				const connection = await jiraConnection(ctx);
				return connection === null
					? null
					: {
							site: connection.client.site,
							username: connection.username,
							shared: connection.shared,
						};
			},
			async suggestedSite(service) {
				if (service === "confluence") return null;
				const credentials = await ctx.confluence.get();
				return credentials === null ? null : confluenceClient(credentials).jiraBase("");
			},
			async connect(service, login) {
				const account =
					service === "jira"
						? await connectJira(ctx, login)
						: await connectConfluence(ctx.confluence, login);
				return { site: account.site, username: account.username };
			},
			disconnect: (service) => (service === "jira" ? ctx.jira.clear() : ctx.confluence.clear()),
		},
		tools: new AssistantToolServer({
			folder: join(app.getPath("userData"), "assistant-tools"),
			node: process.execPath,
		}),
		kept: keptServers,
		secrets: ctx.secrets,
		changeSettings: ctx.changeSettings,
		changeLanguage: ctx.changeLanguage,
		language: ctx.language,
	});
	return assistant;
}
