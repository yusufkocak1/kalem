import { randomUUID } from "node:crypto";
import type { MenuItemConstructorOptions, WebContents } from "electron";
import { app, BrowserWindow, Menu, session, shell } from "electron";
import type { Command, PaletteCommand, Settings, TabDocument } from "../shared/bridge.js";
import { CHANNEL, COMMANDS, PAGE_SIZES } from "../shared/bridge.js";
import type { Lang, Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { ShortcutInfo } from "../shared/shortcuts.js";
import { normalShortcut, pressedShortcut, shownShortcut } from "../shared/shortcuts.js";
import { QUICK_NOTE_SHORTCUT } from "./tray.js";
import type { AppWindow, WindowManager } from "./windows.js";

export interface MenuContext {
	readonly windows: WindowManager;
	readonly t: Strings;
	readonly settings: Settings;
	readonly recentFiles: readonly string[];
	/** The folder opened with Open Folder. */
	readonly workspaces: readonly string[];
	openFolder(win: AppWindow | undefined): void;
	closeFolder(): void;
	changeSettings(patch: Partial<Settings>): void;
	changeLanguage(language: Lang | null): void;
	/** The hidden debug mode is on: the View menu offers the network log and the developer tools. */
	readonly debugMode: boolean;
	setDebugMode(on: boolean): void;
	clearRecentFiles(): void;
	exportPdf(doc: AppWindow): void;
	print(doc: AppWindow): void;
	showAbout(): void;
	checkForUpdates(): void;
	reportProblem(): void;
	quickNote(): void;
	readonly extensionCommands: readonly {
		readonly extension: string;
		readonly name: string;
		readonly command: string;
		readonly title: string;
	}[];
	runExtensionCommand(extension: string, command: string): void;
}

type Click = NonNullable<MenuItemConstructorOptions["click"]>;

export function welcomeDocument(): TabDocument {
	return { tabId: randomUUID(), payload: { kind: "welcome" } };
}

const isMac = process.platform === "darwin";

function targetOf(ctx: MenuContext, window: Parameters<Click>[1]): AppWindow | undefined {
	const target = window instanceof BrowserWindow ? window : BrowserWindow.getFocusedWindow();
	return target === null ? undefined : ctx.windows.get(target.webContents);
}

/** The app command each `send` click sends, so the palette can name it (and give it an icon). */
const SENT = new WeakMap<Click, Command>();

function send(ctx: MenuContext, command: Command): Click {
	const click: Click = (_item, window) => {
		targetOf(ctx, window)?.window.webContents.send(CHANNEL.command, command);
	};
	SENT.set(click, command);
	return click;
}

/** The menu's own shortcuts, before the user's, by the item's id. */
const INITIAL = new Map<string, { readonly keys: string; readonly editor: boolean }>();
/** Keys the text or its undo depends on: these stay as they are. */
const FIXED: ReadonlySet<string> = new Set([
	"command:undo",
	"command:redo",
	"command:paste-plain",
	"command:indent",
	"command:outdent",
]);

/** The shortcut of a command: the user's, or Kalem's; empty for none. */
export function shortcutOf(id: string, settings: Settings, initial: string): string {
	return FIXED.has(id) ? initial : (settings.shortcuts[id] ?? initial);
}

/** Puts the user's shortcuts on the items, and keeps what they had for the Settings window. */
function withShortcuts(
	items: MenuItemConstructorOptions[],
	settings: Settings,
): MenuItemConstructorOptions[] {
	return items.map((item) => {
		if (Array.isArray(item.submenu))
			return { ...item, submenu: withShortcuts(item.submenu, settings) };
		const id = item.id ?? "";
		if (!/^(command|item):/.test(id)) return item;
		const initial = String(item.accelerator ?? "");
		if (initial !== "" || !INITIAL.has(id)) {
			INITIAL.set(id, {
				keys: initial === "" ? "" : (normalShortcut(initial, isMac) ?? initial),
				editor: item.registerAccelerator === false && id !== "item:quick-note",
			});
		}
		const own = FIXED.has(id) ? undefined : settings.shortcuts[id];
		if (own === undefined) return item;
		const { accelerator: _accelerator, registerAccelerator, ...rest } = item;
		if (own === "") return rest;
		return {
			...rest,
			accelerator: own,
			...(id === "item:quick-note" && registerAccelerator !== undefined
				? { registerAccelerator }
				: {}),
		};
	});
}

/** The menu's commands with their shortcuts, for the Settings window: each once. */
export function shortcutList(): ShortcutInfo[] {
	const found = new Map<string, ShortcutInfo>();
	const walk = (items: readonly Electron.MenuItem[], path: string[]): void => {
		for (const item of items) {
			const label = item.label.replace(/&/g, "");
			if (item.submenu) {
				walk(item.submenu.items, [...path, label]);
				continue;
			}
			const id = item.id ?? "";
			const initial = INITIAL.get(id);
			if (initial === undefined || !item.visible) continue;
			const keys = item.accelerator ? String(item.accelerator) : "";
			// A command may be in two menus: the entry with its shortcut stands for both.
			if (found.has(id) && keys === "") continue;
			found.set(id, {
				id,
				label,
				group: path.join(" › "),
				keys: keys === "" ? "" : (normalShortcut(keys, isMac) ?? keys),
				initial: initial.keys,
				fixed: FIXED.has(id),
			});
		}
	};
	walk(Menu.getApplicationMenu()?.items ?? [], []);
	return [...found.values()];
}

/**
 * Runs the command the user gave these keys to, before the page sees them:
 * the editor and the text fields have shortcuts of their own, which may be
 * the same. Keys the user took from a command the editor runs itself do
 * nothing. Whether the key press was one of these.
 */
export function runShortcut(
	input: Electron.Input,
	settings: Settings,
	window: BrowserWindow,
): boolean {
	const { shortcuts } = settings;
	const changed = Object.keys(shortcuts);
	if (changed.length === 0) return false;
	const keys = pressedShortcut(
		{
			key: input.key,
			code: input.code,
			ctrl: input.control,
			alt: input.alt,
			shift: input.shift,
			meta: input.meta,
		},
		isMac,
	);
	if (keys === null) return false;
	const id = changed.find((each) => shortcuts[each] === keys && !FIXED.has(each));
	if (id !== undefined) {
		// With the tray on, the quick note's is the system's to run.
		if (id === "item:quick-note" && settings.tray) return false;
		const item = Menu.getApplicationMenu()?.getMenuItemById(id);
		if (item?.enabled === true) item.click(undefined, window, window.webContents);
		return item !== null && item !== undefined;
	}
	const left = changed.some((each) => {
		const initial = INITIAL.get(each);
		return initial?.editor === true && initial.keys === keys;
	});
	return left && !shortcutList().some((each) => each.keys === keys);
}

/**
 * Gives every item that sends an app command the id `command:<name>`; an item
 * with an id of its own keeps it. The palette reads them back.
 */
function nameCommands(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
	return items.map((item) => {
		const command = item.click === undefined ? undefined : SENT.get(item.click as Click);
		const submenu = Array.isArray(item.submenu) ? nameCommands(item.submenu) : item.submenu;
		return {
			...item,
			...(item.id === undefined && command !== undefined ? { id: `command:${command}` } : {}),
			...(submenu === undefined ? {} : { submenu }),
		};
	});
}

function withWindow(ctx: MenuContext, action: (doc: AppWindow) => void): Click {
	return (_item, window) => {
		const doc = targetOf(ctx, window);
		if (doc !== undefined) action(doc);
	};
}

/**
 * Shortcut the editor handles itself. It is shown in the menu but not
 * registered, otherwise one key press would run the command twice.
 */
function editorShortcut(
	accelerator: string,
): Pick<MenuItemConstructorOptions, "accelerator" | "registerAccelerator"> {
	return { accelerator, registerAccelerator: false };
}

/** Shared by the menu bar and the ribbon's "File" button. */
export function fileMenuTemplate(ctx: MenuContext): MenuItemConstructorOptions[] {
	const { t, windows } = ctx;

	const recent: MenuItemConstructorOptions[] =
		ctx.recentFiles.length === 0
			? [{ label: t.noRecent, enabled: false }]
			: [
					...ctx.recentFiles.map(
						(path): MenuItemConstructorOptions => ({
							// `&` marks a mnemonic on Windows.
							label: path.replace(/&/g, "&&"),
							id: `recent:${path}`,
							click: (_item, window) => void windows.openPath(path, targetOf(ctx, window)),
						}),
					),
					{ type: "separator" },
					{ label: t.clearRecent, id: "item:clear-recent", click: () => ctx.clearRecentFiles() },
				];

	return [
		{
			label: t.new,
			id: "item:new",
			accelerator: "CmdOrCtrl+N",
			click: (_item, window) => {
				const win = targetOf(ctx, window);
				if (win === undefined) windows.open();
				else windows.addTab(win, { kind: "empty" }, false);
			},
		},
		{ label: t.newFromTemplate, click: send(ctx, "new-from-template") },
		{
			label: t.newWindow,
			id: "item:new-window",
			accelerator: "CmdOrCtrl+Shift+N",
			click: () => void windows.open(),
		},
		{
			label: t.quickNote,
			id: "item:quick-note",
			accelerator: QUICK_NOTE_SHORTCUT,
			// With the tray on, the shortcut is registered system-wide instead.
			registerAccelerator: !ctx.settings.tray,
			click: () => ctx.quickNote(),
		},
		{
			label: t.open,
			id: "item:open",
			accelerator: "CmdOrCtrl+O",
			click: (_item, window) => void windows.showOpenDialog(targetOf(ctx, window)),
		},
		{ label: t.openRecent, submenu: recent },
		{
			label: t.quickOpen,
			accelerator: "CmdOrCtrl+Shift+P",
			click: send(ctx, "quick-open"),
		},
		{
			label: t.openFolder,
			id: "item:open-folder",
			click: (_item, window) => ctx.openFolder(targetOf(ctx, window)),
		},
		// Only while a folder is open: there is nothing to close otherwise.
		{
			label: ctx.workspaces.length > 1 ? t.closeAllFolders : t.closeFolder,
			visible: ctx.workspaces.length > 0,
			click: () => ctx.closeFolder(),
		},
		{ type: "separator" },
		{ label: t.save, accelerator: "CmdOrCtrl+S", click: send(ctx, "save") },
		{ label: t.saveAs, accelerator: "CmdOrCtrl+Shift+S", click: send(ctx, "save-as") },
		{ label: t.saveAsPackage, click: send(ctx, "save-as-package") },
		{ label: t.versionHistory, click: send(ctx, "version-history") },
		{
			label: t.showInFolder,
			id: "item:show-in-folder",
			click: withWindow(ctx, (win) => {
				const path = windows.activeTab(win)?.path ?? null;
				if (path !== null) shell.showItemInFolder(path);
			}),
		},
		{ type: "separator" },
		// What comes in, what goes out, and the Atlassian pages: one item each, the rest under them.
		{
			label: t.importMenu,
			submenu: [
				{
					label: t.importFromWord,
					id: "item:import-word",
					accelerator: "CmdOrCtrl+Shift+O",
					click: (_item, window) => void windows.showWordDialog(targetOf(ctx, window)),
				},
				{
					label: t.importFromConfluence,
					id: "item:import-confluence",
					click: (_item, window) => void windows.showConfluenceDialog(targetOf(ctx, window)),
				},
			],
		},
		{
			label: t.export,
			submenu: [
				{ label: t.exportHtml, click: send(ctx, "export-html") },
				{ label: t.exportDocx, click: send(ctx, "export-docx") },
				{
					label: t.exportPdf,
					id: "item:export-pdf",
					click: withWindow(ctx, (win) => ctx.exportPdf(win)),
				},
				{ type: "separator" },
				{ label: t.exportConfluence, click: send(ctx, "export-confluence") },
				{ label: t.exportConfluenceWiki, click: send(ctx, "export-confluence-wiki") },
			],
		},
		{
			label: t.confluenceJiraMenu,
			submenu: [
				{ label: t.confluenceOpen, click: send(ctx, "confluence-open") },
				{ label: t.publishMenu, click: send(ctx, "publish-confluence") },
				{ label: t.changesCommand, click: send(ctx, "confluence-changes") },
				{ label: t.pageHistoryCommand, click: send(ctx, "confluence-history") },
				{ label: t.confluenceAttachmentsMenu, click: send(ctx, "confluence-attachments") },
				{ type: "separator" },
				{ label: t.jiraMenu, click: send(ctx, "jira-open") },
			],
		},
		{ type: "separator" },
		{
			label: t.print,
			id: "item:print",
			accelerator: "CmdOrCtrl+P",
			click: withWindow(ctx, (win) => ctx.print(win)),
		},
		{ label: t.pageSetup, submenu: pageSetupTemplate(ctx) },
		{ type: "separator" },
		// On macOS the shortcut is on the app menu's entry, where Mac apps keep it.
		{
			label: t.settingsMenu,
			...(isMac ? {} : { accelerator: "CmdOrCtrl+," }),
			click: send(ctx, "settings"),
		},
		{ type: "separator" },
		{ label: t.closeTab, accelerator: "CmdOrCtrl+W", click: send(ctx, "close-tab") },
		{
			label: t.closeWindow,
			id: "item:close-window",
			accelerator: "CmdOrCtrl+Shift+W",
			role: "close",
		},
		...(isMac ? [] : [{ label: t.quit, role: "quit" } satisfies MenuItemConstructorOptions]),
	];
}

function pageSetupTemplate(ctx: MenuContext): MenuItemConstructorOptions[] {
	const { t, settings } = ctx;
	const radio = <K extends keyof Settings>(
		key: K,
		value: Settings[K],
		label: string,
	): MenuItemConstructorOptions => ({
		label,
		type: "radio",
		checked: settings[key] === value,
		click: () => ctx.changeSettings({ [key]: value }),
	});

	return [
		{ label: t.pageSize, submenu: PAGE_SIZES.map((size) => radio("pageSize", size, size)) },
		{
			label: t.orientation,
			submenu: [radio("landscape", false, t.portrait), radio("landscape", true, t.landscape)],
		},
		{
			label: t.margins,
			submenu: [
				radio("margins", "normal", t.marginsNormal),
				radio("margins", "narrow", t.marginsNarrow),
				radio("margins", "wide", t.marginsWide),
			],
		},
		{ type: "separator" },
		{
			label: t.pageNumbers,
			type: "checkbox",
			checked: settings.pageNumbers,
			click: () => ctx.changeSettings({ pageNumbers: !settings.pageNumbers }),
		},
	];
}

/** macOS's app menu, as Electron's `appMenu` role makes it, with the settings where Mac apps have them. */
function appMenuTemplate(ctx: MenuContext): MenuItemConstructorOptions {
	return {
		label: app.name,
		submenu: [
			{ role: "about" },
			{ type: "separator" },
			{ label: ctx.t.settingsMenu, accelerator: "Cmd+,", click: send(ctx, "settings") },
			{ type: "separator" },
			{ role: "services" },
			{ type: "separator" },
			{ role: "hide" },
			{ role: "hideOthers" },
			{ role: "unhide" },
			{ type: "separator" },
			{ role: "quit" },
		],
	};
}

function menuTemplate(ctx: MenuContext): MenuItemConstructorOptions[] {
	const { t, settings } = ctx;

	const headings = ([1, 2, 3, 4, 5, 6] as const).map(
		(level): MenuItemConstructorOptions => ({
			label: format(t.heading, level),
			...editorShortcut(`CmdOrCtrl+Alt+${level}`),
			click: send(ctx, `heading-${level}`),
		}),
	);

	const themes = (
		[
			["light", t.themeLight],
			["dark", t.themeDark],
			["system", t.themeSystem],
		] as const
	).map(
		([theme, label]): MenuItemConstructorOptions => ({
			label,
			type: "radio",
			checked: settings.theme === theme,
			click: () => ctx.changeSettings({ theme }),
		}),
	);

	const densities = (
		[
			["compact", t.densityCompact],
			["standard", t.densityStandard],
			["comfortable", t.densityComfortable],
		] as const
	).map(
		([density, label]): MenuItemConstructorOptions => ({
			label,
			type: "radio",
			checked: settings.density === density,
			click: () => ctx.changeSettings({ density }),
		}),
	);

	const accents = (
		[
			["palette", t.accentPalette],
			["system", t.accentSystem],
		] as const
	).map(
		([accentSource, label]): MenuItemConstructorOptions => ({
			label,
			type: "radio",
			checked: settings.accentSource === accentSource,
			click: () => ctx.changeSettings({ accentSource }),
		}),
	);

	const languages = (
		[
			[null, t.languageSystem],
			["tr", "Türkçe"],
			["en", "English"],
		] as const
	).map(
		([language, label]): MenuItemConstructorOptions => ({
			label,
			type: "radio",
			checked: settings.language === language,
			click: () => ctx.changeLanguage(language),
		}),
	);

	return [
		...(isMac ? [appMenuTemplate(ctx)] : []),
		{ label: t.file, submenu: fileMenuTemplate(ctx) },
		{
			label: t.edit,
			submenu: [
				{ label: t.undo, ...editorShortcut("CmdOrCtrl+Z"), click: send(ctx, "undo") },
				{
					label: t.redo,
					...editorShortcut(isMac ? "Shift+Cmd+Z" : "Ctrl+Y"),
					click: send(ctx, "redo"),
				},
				{ type: "separator" },
				{ label: t.cut, role: "cut" },
				{ label: t.copy, role: "copy" },
				{ label: t.paste, role: "paste" },
				{
					label: t.pastePlain,
					...editorShortcut("CmdOrCtrl+Shift+V"),
					click: send(ctx, "paste-plain"),
				},
				{ label: t.selectAll, role: "selectAll" },
				{ type: "separator" },
				{ label: `${t.find}…`, accelerator: "CmdOrCtrl+F", click: send(ctx, "find") },
				{ label: `${t.replace}…`, accelerator: "CmdOrCtrl+H", click: send(ctx, "replace") },
				{
					label: t.searchFolder,
					accelerator: "CmdOrCtrl+Shift+E",
					click: send(ctx, "search-folder"),
				},
				{
					label: t.findInFiles,
					accelerator: "CmdOrCtrl+Shift+F",
					click: send(ctx, "find-in-files"),
				},
				{
					label: t.replaceInFiles,
					accelerator: "CmdOrCtrl+Shift+R",
					click: send(ctx, "replace-in-files"),
				},
				{ label: t.searchEverywhere, click: send(ctx, "search-everywhere") },
			],
		},
		{
			label: t.insert,
			submenu: [
				{ label: `${t.image}…`, click: send(ctx, "image") },
				{ label: `${t.attachFile}…`, click: send(ctx, "attach-file") },
				{ label: t.diagramInsert, click: send(ctx, "diagram") },
				{ label: t.diagramWritten, click: send(ctx, "mermaid") },
				{ label: t.table, click: send(ctx, "table") },
				{ label: `${t.link}…`, ...editorShortcut("CmdOrCtrl+K"), click: send(ctx, "link") },
				{ type: "separator" },
				{ label: t.divider, click: send(ctx, "divider") },
				{ label: t.codeBlock, click: send(ctx, "code-block") },
				{ label: t.quote, click: send(ctx, "quote") },
				{ label: t.taskList, click: send(ctx, "task-list") },
				{ type: "separator" },
				{ label: t.formulaInline, click: send(ctx, "formula") },
				{ label: t.formulaBlock, click: send(ctx, "formula-block") },
				{ label: t.toc, click: send(ctx, "toc") },
				{ label: t.insertDate, click: send(ctx, "insert-date") },
				{ label: `${t.insertTemplate}…`, click: send(ctx, "insert-template") },
				{ type: "separator" },
				{ label: t.noteNewMenu, accelerator: "CmdOrCtrl+Alt+M", click: send(ctx, "note-new") },
				{ label: t.notePrevious, click: send(ctx, "note-previous") },
				{ label: t.noteNext, click: send(ctx, "note-next") },
			],
		},
		{
			label: t.format,
			submenu: [
				{ label: t.bold, ...editorShortcut("CmdOrCtrl+B"), click: send(ctx, "bold") },
				{ label: t.italic, ...editorShortcut("CmdOrCtrl+I"), click: send(ctx, "italic") },
				{
					label: t.strikethrough,
					...editorShortcut("CmdOrCtrl+Shift+X"),
					click: send(ctx, "strikethrough"),
				},
				{ label: t.inlineCode, ...editorShortcut("CmdOrCtrl+E"), click: send(ctx, "inline-code") },
				{ label: t.changeCase, submenu: caseMenuTemplate(ctx) },
				{ type: "separator" },
				{
					label: t.normalText,
					...editorShortcut("CmdOrCtrl+Alt+0"),
					click: send(ctx, "paragraph"),
				},
				...headings,
				{ type: "separator" },
				{
					label: t.bulletList,
					...editorShortcut("CmdOrCtrl+Shift+8"),
					click: send(ctx, "bullet-list"),
				},
				{
					label: t.orderedList,
					...editorShortcut("CmdOrCtrl+Shift+7"),
					click: send(ctx, "ordered-list"),
				},
				{ label: t.indent, ...editorShortcut("Tab"), click: send(ctx, "indent") },
				{ label: t.outdent, ...editorShortcut("Shift+Tab"), click: send(ctx, "outdent") },
				{
					label: t.mergeBlocks,
					accelerator: "CmdOrCtrl+Shift+M",
					click: send(ctx, "merge-blocks"),
				},
				{ type: "separator" },
				{ label: t.formatCode, accelerator: "Shift+Alt+F", click: send(ctx, "format-code") },
				{ label: t.formatAllCode, click: send(ctx, "format-all-code") },
			],
		},
		{
			label: t.view,
			submenu: [
				{ label: t.commandPalette, accelerator: "F1", click: send(ctx, "command-palette") },
				{ type: "separator" },
				{
					label: t.navigationPane,
					type: "checkbox",
					checked: settings.navigation,
					click: () => ctx.changeSettings({ navigation: !settings.navigation }),
				},
				{
					label: t.assistantPane,
					type: "checkbox",
					checked: settings.assistant,
					accelerator: "CmdOrCtrl+Shift+L",
					click: send(ctx, "assistant"),
				},
				{
					label: t.selectionAssistantMenu,
					// The document takes the key itself, where the caret is.
					...editorShortcut("CmdOrCtrl+J"),
					click: send(ctx, "assistant-prompt"),
				},
				{
					label: t.markdownSource,
					...editorShortcut("CmdOrCtrl+Shift+M"),
					click: send(ctx, "source"),
				},
				{ label: t.readOnly, click: send(ctx, "read-only") },
				{
					label: t.localNotes,
					type: "checkbox",
					checked: settings.localNotes,
					click: () => ctx.changeSettings({ localNotes: !settings.localNotes }),
				},
				{
					label: t.documentMapSetting,
					type: "checkbox",
					checked: settings.documentMap,
					click: () => ctx.changeSettings({ documentMap: !settings.documentMap }),
				},
				{
					label: t.notesAligned,
					type: "checkbox",
					checked: settings.notesAligned,
					click: () => ctx.changeSettings({ notesAligned: !settings.notesAligned }),
				},
				{ label: t.splitView, accelerator: "CmdOrCtrl+Shift+Y", click: send(ctx, "split-view") },
				{ label: t.splitOther, accelerator: "F6", click: send(ctx, "split-other") },
				{ label: t.focusMode, accelerator: "CmdOrCtrl+Shift+Alt+F", click: send(ctx, "focus") },
				{
					label: t.typewriterScroll,
					type: "checkbox",
					checked: settings.typewriterScroll,
					click: () => ctx.changeSettings({ typewriterScroll: !settings.typewriterScroll }),
				},
				{ type: "separator" },
				{ label: t.zoomIn, accelerator: "CmdOrCtrl+=", click: send(ctx, "zoom-in") },
				{ label: t.zoomOut, accelerator: "CmdOrCtrl+-", click: send(ctx, "zoom-out") },
				{ label: t.zoomReset, accelerator: "CmdOrCtrl+0", click: send(ctx, "zoom-reset") },
				{
					label: t.fullWidth,
					type: "checkbox",
					checked: settings.fullWidth,
					click: () => ctx.changeSettings({ fullWidth: !settings.fullWidth }),
				},
				{ label: t.typographyOpen, click: send(ctx, "typography") },
				{ label: t.homeMenu, accelerator: "CmdOrCtrl+Shift+H", click: send(ctx, "home") },
				{ label: t.roleMenu, click: send(ctx, "set-up-role") },
				{ label: t.profilesMenu, click: send(ctx, "workspaces") },
				{ type: "separator" },
				{
					label: t.ribbonSimple,
					type: "checkbox",
					id: "item:ribbon-simple",
					accelerator: "CmdOrCtrl+F1",
					checked: settings.ribbonSimple,
					click: () => ctx.changeSettings({ ribbonSimple: !settings.ribbonSimple }),
				},
				{
					label: t.lineNumbersDocuments,
					id: "item:line-numbers",
					type: "checkbox",
					checked: settings.lineNumbers,
					click: () => ctx.changeSettings({ lineNumbers: !settings.lineNumbers }),
				},
				{
					label: t.lineNumbersCode,
					id: "item:code-line-numbers",
					type: "checkbox",
					checked: settings.codeLineNumbers,
					click: () => ctx.changeSettings({ codeLineNumbers: !settings.codeLineNumbers }),
				},
				{ type: "separator" },
				{ label: t.theme, submenu: themes },
				{ label: t.density, submenu: densities },
				{ label: t.accentSource, submenu: accents },
				{ label: t.language, submenu: languages },
				{ type: "separator" },
				{
					label: t.spellCheck,
					id: "item:spell-check",
					type: "checkbox",
					checked: settings.spellCheck,
					click: () => ctx.changeSettings({ spellCheck: !settings.spellCheck }),
				},
				{
					label: t.autoSave,
					type: "checkbox",
					checked: settings.autoSave,
					click: () => ctx.changeSettings({ autoSave: !settings.autoSave }),
				},
				{ type: "separator" },
				{ label: t.nextTab, accelerator: "Ctrl+Tab", click: send(ctx, "next-tab") },
				{ label: t.moveTabToWindow, click: send(ctx, "move-tab") },
				{ label: t.previousTab, accelerator: "Ctrl+Shift+Tab", click: send(ctx, "previous-tab") },
				{ type: "separator" },
				{ label: t.fullScreen, role: "togglefullscreen" },
				...(isMac
					? []
					: [
							{
								label: t.runInTray,
								type: "checkbox",
								checked: settings.tray,
								click: () => ctx.changeSettings({ tray: !settings.tray }),
							} satisfies MenuItemConstructorOptions,
						]),
				...(app.isPackaged && !ctx.debugMode
					? []
					: [{ label: t.devTools, role: "toggleDevTools" } satisfies MenuItemConstructorOptions]),
				...(ctx.debugMode
					? ([
							{ type: "separator" },
							{ label: t.networkLog, accelerator: "F12", click: send(ctx, "network-log") },
							{ label: t.debugModeOff, click: () => ctx.setDebugMode(false) },
						] satisfies MenuItemConstructorOptions[])
					: []),
			],
		},
		{
			label: t.extensionsMenu,
			submenu: [
				...extensionMenuItems(ctx),
				{ label: t.extensionsManage, click: send(ctx, "extensions") },
			],
		},
		{
			label: t.help,
			role: "help",
			submenu: [
				{
					label: t.welcomeDocument,
					click: (_item, window) => {
						const win = targetOf(ctx, window);
						if (win === undefined) ctx.windows.open([welcomeDocument()]);
						else ctx.windows.addTab(win, { kind: "welcome" });
					},
				},
				{ type: "separator" },
				{ label: t.checkForUpdates, click: () => ctx.checkForUpdates() },
				{
					label: t.checkUpdatesAutomatically,
					type: "checkbox",
					checked: settings.checkUpdates,
					click: () => ctx.changeSettings({ checkUpdates: !settings.checkUpdates }),
				},
				{ type: "separator" },
				{ label: t.reportProblem, click: () => ctx.reportProblem() },
				...(isMac ? [] : [{ label: t.about, click: () => ctx.showAbout() }]),
			],
		},
	];
}

function extensionMenuItems(ctx: MenuContext): MenuItemConstructorOptions[] {
	const byExtension = new Map<string, MenuItemConstructorOptions[]>();
	const names = new Map<string, string>();
	for (const command of ctx.extensionCommands) {
		names.set(command.extension, command.name);
		const items = byExtension.get(command.extension) ?? [];
		items.push({
			label: command.title,
			id: `item:extension.${command.extension}.${command.command}`,
			click: () => ctx.runExtensionCommand(command.extension, command.command),
		});
		byExtension.set(command.extension, items);
	}
	if (byExtension.size === 0) return [];
	return [
		...[...byExtension].map(([id, submenu]) => ({ label: names.get(id) ?? id, submenu })),
		{ type: "separator" },
	];
}

export function installMenu(ctx: MenuContext): void {
	Menu.setApplicationMenu(
		Menu.buildFromTemplate(withShortcuts(nameCommands(menuTemplate(ctx)), ctx.settings)),
	);
}

function caseMenuTemplate(ctx: MenuContext): MenuItemConstructorOptions[] {
	const { t } = ctx;
	return [
		{ label: t.caseSentence, click: send(ctx, "case-sentence") },
		{ label: t.caseLower, click: send(ctx, "case-lower") },
		{ label: t.caseUpper, click: send(ctx, "case-upper") },
		{ label: t.caseTitle, click: send(ctx, "case-title") },
		{ label: t.caseToggle, click: send(ctx, "case-toggle") },
		{ type: "separator" },
		{ label: t.caseCycle, ...editorShortcut("Shift+F3"), click: send(ctx, "case-cycle") },
		{ type: "separator" },
		{ label: t.collapseSpaces, click: send(ctx, "collapse-spaces") },
	];
}

export function popupCaseMenu(ctx: MenuContext, win: AppWindow, x: number, y: number): void {
	Menu.buildFromTemplate(withShortcuts(nameCommands(caseMenuTemplate(ctx)), ctx.settings)).popup({
		window: win.window,
		x: Math.round(x),
		y: Math.round(y),
	});
}

export function popupTabMenu(
	ctx: MenuContext,
	win: AppWindow,
	tabId: string,
	x: number,
	y: number,
): void {
	const { t } = ctx;
	const action = (name: "beside" | "move" | "close") => () =>
		win.window.webContents.send(CHANNEL.tabMenu, tabId, name);
	Menu.buildFromTemplate([
		{ label: t.tabOpenBeside, click: action("beside") },
		{ label: t.moveTabToWindow, enabled: win.tabs.size > 1, click: action("move") },
		{ type: "separator" },
		{ label: t.closeTab, click: action("close") },
	]).popup({ window: win.window, x: Math.round(x), y: Math.round(y) });
}

export function popupFileMenu(ctx: MenuContext, win: AppWindow, x: number, y: number): void {
	Menu.buildFromTemplate(withShortcuts(nameCommands(fileMenuTemplate(ctx)), ctx.settings)).popup({
		window: win.window,
		x: Math.round(x),
		y: Math.round(y),
	});
}

/** Electron shows no context menu by default, so spelling suggestions need one. */
export function popupContextMenu(
	t: Strings,
	settings: Settings,
	contents: WebContents,
	params: Electron.ContextMenuParams,
): void {
	const items: MenuItemConstructorOptions[] = [];

	if (params.misspelledWord !== "") {
		if (params.dictionarySuggestions.length === 0) {
			items.push({ label: t.noSuggestions, enabled: false });
		}
		for (const suggestion of params.dictionarySuggestions) {
			items.push({ label: suggestion, click: () => contents.replaceMisspelling(suggestion) });
		}
		items.push({
			label: t.addToDictionary,
			click: () => session.defaultSession.addWordToSpellCheckerDictionary(params.misspelledWord),
		});
		items.push({ type: "separator" });
	}

	if (params.isEditable) {
		items.push(
			// Chromium sees no selection when the editor has blocks selected (it keeps
			// that selection itself), so its canCut/canCopy would disable them. With
			// nothing selected they do nothing.
			{ label: t.cut, role: "cut" },
			{ label: t.copy, role: "copy" },
			{ label: t.paste, role: "paste", enabled: params.editFlags.canPaste },
			{
				label: t.pastePlain,
				enabled: params.editFlags.canPaste,
				click: () => contents.send(CHANNEL.command, "paste-plain" satisfies Command),
			},
			{ type: "separator" },
			{ label: t.selectAll, role: "selectAll" },
		);
	} else if (params.selectionText.trim() !== "") {
		items.push({ label: t.copy, role: "copy" });
	}
	const noteKeys = shortcutOf("command:note-new", settings, "CmdOrCtrl+Alt+M");
	// A note of the user's own on the words: read-only documents take them too.
	if (params.isEditable || params.selectionText.trim() !== "") {
		items.push(
			{ type: "separator" },
			{
				label: t.noteNewMenu,
				...(noteKeys === "" ? {} : { accelerator: noteKeys }),
				click: () => contents.send(CHANNEL.command, "note-new" satisfies Command),
			},
		);
	}

	if (items.length === 0) return;
	const window = BrowserWindow.fromWebContents(contents);
	Menu.buildFromTemplate(items).popup(window === null ? {} : { window });
}

/**
 * Every command of the application menu, for the command palette: the
 * items that do something (not submenus, separators, hidden or disabled
 * ones), each with the menus it is under and its shortcut. The id is its
 * place in the menu, which `runPaletteCommand` finds it by.
 */
export function paletteCommands(): PaletteCommand[] {
	const menu = Menu.getApplicationMenu();
	if (menu === null) return [];
	const found: PaletteCommand[] = [];
	const walk = (items: readonly Electron.MenuItem[], path: string[], ids: number[]): void => {
		items.forEach((item, index) => {
			if (!item.visible || item.type === "separator") return;
			const label = item.label.replace(/&/g, "");
			if (item.submenu !== undefined && item.submenu !== null) {
				walk(item.submenu.items, [...path, label], [...ids, index]);
				return;
			}
			if (!item.enabled || label === "") return;
			const own = item.id ?? "";
			const recent = own.startsWith("recent:") ? own.slice("recent:".length) : null;
			found.push({
				id: [...ids, index].join("."),
				label: recent ?? label,
				group: path.join(" › "),
				accelerator: shownShortcut(item.accelerator ?? "", isMac),
				checked: item.type === "checkbox" || item.type === "radio" ? item.checked : null,
				action: actionOf(own, item.role),
				path: recent,
			});
		});
	};
	walk(menu.items, [], []);
	return found;
}

/** What a menu item does, by the id `nameCommands` or its template gave it, or its role. */
function actionOf(id: string, role: string | undefined): string | null {
	if (id.startsWith("command:")) {
		const name = id.slice("command:".length);
		return (COMMANDS as readonly string[]).includes(name) ? name : null;
	}
	if (id.startsWith("item:")) return id;
	return role === undefined || role === null ? null : `role:${role}`;
}

/** Runs the menu item a palette command names, as a click on it in `window` would. */
export function runPaletteCommand(id: string, window: BrowserWindow): void {
	let items = Menu.getApplicationMenu()?.items ?? [];
	let item: Electron.MenuItem | undefined;
	for (const part of id.split(".")) {
		item = items[Number(part)];
		if (item === undefined) return;
		items = item.submenu?.items ?? [];
	}
	if (item === undefined || !item.enabled || item.submenu) return;
	item.click(undefined, window, window.webContents);
}
