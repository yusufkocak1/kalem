import type { ChatSummary, StoredChat } from "./chats.js";
import type { ClaudeEvent, PromptImage } from "./claude.js";
import type { SymbolQuery, SymbolResult } from "./code-navigation.js";
import type { ConfluenceFormat } from "./confluence.js";
import type { AtomDetails } from "./confluence-atoms.js";
import type { JiraServer, MentionUser } from "./confluence-insert.js";
import type { ConfluenceSearchRequest, ConfluenceSearchResults } from "./confluence-search.js";
import type { CustomMode } from "./custom-modes.js";
import type { TextFormat } from "./encoding.js";
import type { Environment } from "./environments.js";
import type { ExtensionReference, ExtensionWorkspace } from "./extension-api.js";
import type { Registry, RegistryEntry } from "./extension-registry.js";
import type { ExtensionManifest, ExtensionPermissions, SettingValue } from "./extensions.js";
import type {
	FilePreview,
	FindQuery,
	FindResult,
	ReplaceResult,
	ReplaceTarget,
	WorkspaceFile,
	WorkspaceHeading,
} from "./find.js";
import type { Lang } from "./i18n.js";
import type { JiraAccount, JiraComment, JiraIssue, JiraSearchResults } from "./jira.js";
import { DEFAULT_BUG_WATCH_FIELDS } from "./jira-bug-watch.js";
import type {
	DevelopmentItem,
	DevelopmentKind,
	DevelopmentSummary,
	JiraTransition,
	TransitionValues,
} from "./jira-dev.js";
import type {
	JiraAttachment,
	JiraEditableField,
	JiraOption,
	JiraSprint,
	JiraUser,
} from "./jira-fields.js";
import type { IssueLayout } from "./jira-layout.js";
import { DEFAULT_ISSUE_LAYOUT } from "./jira-layout.js";
import type { WorklogContext, WorklogEntry } from "./jira-worklog.js";
import type { LinkedItem } from "./linked-item.js";
import type { LocalNote } from "./local-notes.js";
import { defaultServers } from "./mcp-presets.js";
import type { McpServer, McpToolList } from "./mcp-servers.js";
import type { MemoryCard } from "./memory.js";
import type { Mode, ModeSettings } from "./mode-config.js";
import type { ModelOption } from "./models.js";
import type { Rename } from "./moved-links.js";
import type { NetworkEntry, NetworkEvent, NetworkLogState } from "./network.js";
import type { OrchestrationSettings } from "./orchestration.js";
import { DEFAULT_ORCHESTRATION } from "./orchestration.js";
import type { PaletteChoice, PaletteTheme } from "./palette.js";
import { PALETTES } from "./palette.js";
import type { PanePlaces, ToolPane } from "./panes.js";
import { DEFAULT_PANE_PLACES } from "./panes.js";
import type { ProfileInput, ProfilesState } from "./profiles.js";
import type { AssistantConfig, AssistantUpdate, ChatMessage, ProviderId } from "./providers.js";
import type { ProxyMode } from "./proxy.js";
import type { ShortcutInfo, Shortcuts } from "./shortcuts.js";
import type { SpecProfileChoice, SpecSummary } from "./spec-export.js";
import type { TemplateInfo } from "./templates.js";
import type {
	ApprovalAnswer,
	ApprovalMode,
	ApprovalRequest,
	ToolPolicy,
	ToolRisk,
} from "./tool-protocol.js";
import type { Typography } from "./typography.js";
import { DEFAULT_TYPOGRAPHY } from "./typography.js";
import type { ServiceUsage } from "./usage.js";
export type Theme = "system" | "light" | "dark";

export const PAGE_SIZES = ["A4", "A3", "A5", "Letter", "Legal"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export const PAGE_MARGINS = ["normal", "narrow", "wide"] as const;
export type PageMargins = (typeof PAGE_MARGINS)[number];

/** Portrait width and height in mm. */
export const PAGE_SIZE_MM: Readonly<Record<PageSize, readonly [number, number]>> = {
	A4: [210, 297],
	A3: [297, 420],
	A5: [148, 210],
	Letter: [215.9, 279.4],
	Legal: [215.9, 355.6],
};

/** Vertical and horizontal margin in cm, as Word's presets. */
export const MARGIN_CM: Readonly<Record<PageMargins, readonly [number, number]>> = {
	normal: [2.5, 2.5],
	narrow: [1.27, 1.27],
	wide: [2.54, 5.08],
};

/** `Typography` (line spacing, paragraph spacing, typeface…) is part of the settings. */
export interface Settings extends Typography {
	readonly theme: Theme;
	/** The app's colours: a made palette, or the user's own (`paletteCustom`). */
	readonly palette: PaletteChoice;
	/** The user's own colours, for each theme. */
	readonly paletteCustom: PaletteTheme;
	/** `null` follows the operating system. */
	readonly language: Lang | null;
	/** Document zoom in percent. */
	readonly zoom: number;
	readonly fullWidth: boolean;
	/**
	 * Line numbers beside a document's page (the file's lines). Off at first:
	 * a page is read as a page, and the Markdown file's lines mean little to
	 * someone who does not write Markdown.
	 */
	readonly lineNumbers: boolean;
	/** Line numbers beside a text or code file, and beside a document in source mode. */
	readonly codeLineNumbers: boolean;
	/** The simplified ribbon: one row of buttons, the groups' names left out (Ctrl+F1). */
	readonly ribbonSimple: boolean;
	/**
	 * The documents' tabs in the window's title bar, which Kalem draws itself;
	 * off, the system's title bar. A window takes it when it opens.
	 */
	readonly tabsInTitleBar: boolean;
	/**
	 * The window's frame and side panels show the system's material through
	 * them (Mica on Windows 11, vibrancy on macOS); the page stays opaque. A
	 * window takes it when it opens; elsewhere it does nothing.
	 */
	readonly windowMaterial: boolean;
	/** How close together the app's controls are: rows, buttons, lists. */
	readonly density: Density;
	/** The accent: the palette's, or the system's (Windows, macOS), fitted to the theme. */
	readonly accentSource: AccentSource;
	/** In focus mode, the line being written is kept at the middle of the view, as on a typewriter. */
	readonly typewriterScroll: boolean;
	/** The user's own keyboard shortcuts for the menu's commands. */
	readonly shortcuts: Shortcuts;
	/** Whom the app was set up for (the first start's question); `""` until asked. */
	readonly role: UserRole | "";
	readonly navigation: boolean;
	readonly autoSave: boolean;
	readonly spellCheck: boolean;
	/** Page setup for printing and PDF export. */
	readonly pageSize: PageSize;
	readonly landscape: boolean;
	readonly margins: PageMargins;
	/** PDF export only: the print dialog has its own header and footer option. */
	readonly pageNumbers: boolean;
	/** What the side pane (the left dock) shows. */
	readonly sidePane: SidePane;
	/** Where each tool pane is: the left, right or bottom dock, or hidden. */
	readonly panePlaces: PanePlaces;
	/** The panes' order on their edges, as the user dragged them; empty for Kalem's own. */
	readonly paneOrder: readonly ToolPane[];
	/** The right dock: open or not, what it shows, its width. */
	readonly rightDock: boolean;
	readonly rightPane: ToolPane;
	readonly rightWidth: number;
	/** The bottom dock, under the document: open or not, what it shows, its height. */
	readonly bottomDock: boolean;
	readonly bottomPane: ToolPane;
	readonly bottomHeight: number;
	/** The space the Confluence pane lists; empty for all spaces. */
	readonly confluenceSpace: string;
	/** Starred Confluence pages, shown at the top of the Confluence pane. */
	readonly confluenceFavorites: readonly ConfluenceFavorite[];
	/** Saving a Confluence page shows what changed in it first, to check before it is written. */
	readonly confluenceReviewBeforeSave: boolean;
	/** The open Confluence pages are looked at every `confluenceFetchMinutes` for a newer version. */
	readonly confluenceFetch: boolean;
	readonly confluenceFetchMinutes: number;
	/**
	 * Closing the app keeps the open tabs, unsaved text included, and opening
	 * it brings them back as they were, as Notepad++ does; nothing is asked.
	 */
	readonly restoreSession: boolean;
	/** Closing the app asks first. */
	readonly confirmClose: boolean;
	/** The user's own notes (balloons beside the text, kept on this computer) are shown. */
	readonly localNotes: boolean;
	/** The My Notes pane's cards beside the lines they are on, moving with the page. */
	readonly notesAligned: boolean;
	/** The document's map beside the scrollbar: headings, notes, the assistant's changes, what was found. */
	readonly documentMap: boolean;
	/** Jira issues the user starred, newest first. */
	readonly jiraFavorites: readonly JiraFavorite[];
	/** How the Jira issue popup lays out its fields: columns, and which fields in what order. */
	readonly jiraIssueLayout: IssueLayout;
	/** Documents pinned to the start page, in the order they were pinned. */
	readonly pinnedFiles: readonly string[];
	/** Look for a new release once a day (a request to GitHub). */
	readonly checkUpdates: boolean;
	/** A notification-area icon and the system-wide quick note shortcut; the app stays there when its windows close. */
	readonly tray: boolean;
	/** The proxy the app's requests go through: the system's, none, or `proxyServer`. */
	readonly proxyMode: ProxyMode;
	readonly proxyServer: string;
	/** Hosts reached without the proxy, separated by commas. */
	readonly proxyBypass: string;
	/** The Claude assistant's panel, at the right of the document. */
	readonly assistant: boolean;
	/**
	 * Add the active document to each chat on its own. Off, it is offered: its
	 * chip shows faded, and a click adds it.
	 */
	readonly assistantDocumentAuto: boolean;
	/** The Claude Code CLI the user picked; empty to look for it. */
	readonly claudePath: string;
	/** The GitHub Copilot CLI the user picked; empty to look for it. */
	readonly copilotPath: string;
	/** The assistant panel's width in pixels. */
	readonly assistantWidth: number;
	/** The navigation pane's width in pixels. */
	readonly navigationWidth: number;
	/** The kinds of change the user allowed the assistant always (`settings:appearance`, `document`…). */
	readonly assistantPermissions: readonly string[];
	/** What the user set for each of Kalem's tools: asked every time, run without asking, or off. */
	readonly assistantToolPolicies: Readonly<Record<string, ToolPolicy>>;
	/** How much the assistant does without asking: nothing, code changes, or everything (commands too). */
	readonly assistantApprovals: ApprovalMode;
	/** How Copilot reaches Kalem's tools: through MCP, in blocks, or whichever works. */
	readonly copilotTools: CopilotTools;
	/** The layout spec files for a coding agent are written in; "auto" is the one the folder uses. */
	readonly specProfile: SpecProfileChoice;
	/** The assistant's changes to the document are shown in it, each accepted or rejected; else asked first, all at once. */
	readonly assistantEditReview: boolean;
	/** The document template new documents start from and reviews check against; empty for the built-in one. */
	readonly defaultTemplate: string;
	/** The assistant's modes as the user shaped them: steps, options; what is missing is the default. */
	readonly assistantModes: ModeSettings;
	/** Modes the user made: their instructions, steps, tools and the MCP servers they use. */
	readonly assistantCustomModes: readonly CustomMode[];
	/** The teams: model classes, roles and playbooks, as the user changed them. */
	readonly assistantOrchestration: OrchestrationSettings;
	/** Where the work runs (local, test…): variables, and secrets by name (their values are in the keychain). */
	readonly assistantEnvironments: readonly Environment[];
	/** The environment in force, by id; empty for none. */
	readonly assistantEnvironment: string;
	/** What the user asked the assistant to remember, a card each, with where it applies. */
	readonly assistantMemory: readonly MemoryCard[];
	/** The assistant's MCP servers; each mode chooses which of them it uses. */
	readonly assistantMcpServers: readonly McpServer[];
	/** The extension catalogs the market lists, each trusted by its owner's key. */
	readonly extensionRegistries: readonly Registry[];
	/** Whether Kalem's own catalog is in the market (on unless the user turns it off). */
	readonly kalemCatalog: boolean;
	/** Where the assistant's panel is: at the right (as before), at the left, or under the document. */
	readonly assistantPlace: AssistantPlace;
	/** The assistant panel's height under the document, in pixels. */
	readonly assistantHeight: number;
	/** The Jira project the Jira pane and the assistant start from; empty for every project. */
	readonly jiraProject: string;
	readonly jiraBugAlerts: boolean;
	/** The people fields (comma separated) whose issues' linked bugs are announced. */
	readonly jiraBugWatchFields: string;
	/** Bugs linked to the issues the user watches are announced too. */
	readonly jiraBugWatchWatched: boolean;
	/** What the assistant is told about the work at hand: the team, the product, how its documents are written. */
	readonly assistantContext: string;
	/** The assistant's MCP servers turned off here, by name; the others are used as each mode chooses. */
	readonly assistantMcpOff: readonly string[];
	/** The Files pane shows every work profile's folders, grouped; the assistant still works in the active one's. */
	readonly profilesSideBySide: boolean;
}

export interface CopilotAccount {
	readonly login: string;
}

export interface CopilotDeviceCode {
	readonly userCode: string;
	readonly verificationUri: string;
	/** Seconds the code is valid for. */
	readonly expiresIn: number;
}

export type CopilotLoginFailure = "denied" | "expired" | "cancelled" | "noCopilot" | "failed";

export type CopilotLoginResult =
	| { readonly account: CopilotAccount }
	| { readonly error: CopilotLoginFailure; readonly detail?: string };

export interface ProxyAccount {
	readonly username: string;
	readonly hasPassword: boolean;
}

export interface ProxyLogin {
	readonly username: string;
	/** `null` keeps the password already kept. */
	readonly password: string | null;
}

export interface ProxyTestResult {
	readonly ok: boolean;
	/** The proxy Chromium chose for the address, as `PROXY host:port` or `DIRECT`. */
	readonly route: string;
	readonly status?: number;
	readonly error?: string;
}

export type AssistantPlace = "right" | "left" | "bottom";

/** An assistant mode written to a file: where, and what was left out to be filled in by whoever imports it. */
export interface ModeExportResult {
	readonly path: string;
	readonly fillIn: readonly string[];
}

/** A mode imported from a file: its name, where it went, the servers it added and what they need filled in. */
export interface ModeImportResult {
	readonly name: string;
	/** The user's mode it became. */
	readonly custom?: string;
	/** Kalem's mode it reshaped. */
	readonly kalem?: Mode;
	readonly added: readonly string[];
	readonly fillIn: readonly string[];
}

export type CopilotTools = "auto" | "mcp" | "block";

export type SidePane = ToolPane;

export const DEFAULT_SETTINGS: Settings = {
	theme: "system",
	palette: "kalem",
	paletteCustom: PALETTES.kalem,
	language: null,
	zoom: 100,
	fullWidth: false,
	lineNumbers: false,
	codeLineNumbers: true,
	ribbonSimple: false,
	tabsInTitleBar: true,
	windowMaterial: true,
	density: "standard",
	accentSource: "palette",
	typewriterScroll: true,
	shortcuts: {},
	role: "",
	...DEFAULT_TYPOGRAPHY,
	navigation: true,
	autoSave: false,
	spellCheck: true,
	pageSize: "A4",
	landscape: false,
	margins: "normal",
	pageNumbers: false,
	sidePane: "outline",
	panePlaces: DEFAULT_PANE_PLACES,
	paneOrder: [],
	rightDock: false,
	rightPane: "outline",
	rightWidth: 280,
	bottomDock: false,
	bottomPane: "outline",
	bottomHeight: 320,
	confluenceSpace: "",
	confluenceFavorites: [],
	confluenceReviewBeforeSave: true,
	confluenceFetch: true,
	confluenceFetchMinutes: 10,
	restoreSession: true,
	confirmClose: true,
	localNotes: true,
	notesAligned: true,
	documentMap: true,
	jiraFavorites: [],
	jiraIssueLayout: DEFAULT_ISSUE_LAYOUT,
	pinnedFiles: [],
	checkUpdates: true,
	tray: false,
	proxyMode: "system",
	proxyServer: "",
	proxyBypass: "",
	assistant: false,
	assistantDocumentAuto: false,
	claudePath: "",
	copilotPath: "",
	assistantWidth: 380,
	navigationWidth: 248,
	assistantPermissions: [],
	assistantToolPolicies: {},
	assistantApprovals: "ask",
	copilotTools: "auto",
	specProfile: "auto",
	assistantEditReview: true,
	defaultTemplate: "",
	assistantModes: {},
	assistantCustomModes: [],
	assistantOrchestration: DEFAULT_ORCHESTRATION,
	assistantEnvironments: [],
	assistantEnvironment: "",
	assistantMemory: [],
	assistantMcpServers: defaultServers(),
	extensionRegistries: [],
	kalemCatalog: true,
	assistantPlace: "right",
	assistantHeight: 320,
	jiraProject: "",
	jiraBugAlerts: true,
	jiraBugWatchFields: DEFAULT_BUG_WATCH_FIELDS,
	jiraBugWatchWatched: true,
	assistantContext: "",
	assistantMcpOff: [],
	profilesSideBySide: true,
};

export const MIN_ASSISTANT_WIDTH = 280;
export const MAX_ASSISTANT_WIDTH = 1200;

export function clampAssistantWidth(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_SETTINGS.assistantWidth;
	return Math.round(Math.min(MAX_ASSISTANT_WIDTH, Math.max(MIN_ASSISTANT_WIDTH, value)));
}

export const MIN_NAVIGATION_WIDTH = 200;
export const MAX_NAVIGATION_WIDTH = 720;

export function clampNavigationWidth(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_SETTINGS.navigationWidth;
	return Math.round(Math.min(MAX_NAVIGATION_WIDTH, Math.max(MIN_NAVIGATION_WIDTH, value)));
}

/** The `@page` rule printing and PDF export lay the document out with. */
export function pageRule(settings: Settings): string {
	const [vertical, horizontal] = MARGIN_CM[settings.margins];
	const orientation = settings.landscape ? "landscape" : "portrait";
	return `@page { size: ${settings.pageSize} ${orientation}; margin: ${vertical}cm ${horizontal}cm; }`;
}

export const MIN_ZOOM = 50;
export const MAX_ZOOM = 200;
export const ZOOM_STEP = 10;

export function clampZoom(value: number): number {
	if (!Number.isFinite(value)) return 100;
	const snapped = Math.round(value / ZOOM_STEP) * ZOOM_STEP;
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, snapped));
}

export interface OpenedFile {
	readonly path: string;
	readonly name: string;
	/** LF line endings, no BOM. */
	readonly text: string;
	readonly format: TextFormat;
	/** mtime in ms, used to detect external changes. */
	readonly modified: number;
	/** What relative links resolve against when it is not `path`: a package's unpacked text. */
	readonly base?: string;
}

export interface WordContent {
	/** File name without extension; the suggested document name. */
	readonly name: string;
	readonly html: string;
	readonly warnings: readonly string[];
	readonly skippedImages: number;
}

export interface ConfluenceContent {
	/** File name without extension; the suggested document name. */
	readonly name: string;
	/** Storage format or wiki markup, as read from the file. */
	readonly text: string;
}

/** A Confluence page a tab is bound to: saving the tab updates the page. */
export interface RemotePage {
	/** The site's REST base, e.g. `https://acme.atlassian.net/wiki`. */
	readonly site: string;
	readonly id: string;
	readonly title: string;
	readonly spaceKey: string;
	/** The page version the tab's text is based on. */
	readonly version: number;
	readonly webUrl: string;
}

/** A file attached to a Confluence page. */
export interface ConfluenceAttachment {
	readonly id: string;
	readonly name: string;
	/** Bytes; `null` when Confluence did not say. */
	readonly size: number | null;
	readonly mediaType: string;
	/** When this version was uploaded (ms), `null` when unknown. */
	readonly modified: number | null;
	/** Who uploaded this version; empty on Cloud, which only gives an account id. */
	readonly author: string;
	readonly version: number;
}

/** A diagram's PNG and its data file, new or replacing existing files. */
export interface DiagramWrite {
	readonly bytes: Uint8Array;
	/** The diagram's data, written to `<name>.diagram.json` next to the picture. */
	readonly data: string;
	/** For a new diagram. */
	readonly title?: string;
	/** The document's URL of the diagram being replaced. */
	readonly url?: string;
	/** The attachment being replaced, on a Confluence page. */
	readonly name?: string;
}

/** A file uploaded to the page, ready to be linked. */
export interface ConfluenceUpload {
	readonly name: string;
	/** Markdown URL of the attachment. */
	readonly url: string;
	readonly image: boolean;
}

export interface ConfluencePageContent {
	readonly page: RemotePage;
	/** Storage format (XHTML). */
	readonly storage: string;
	/** The names of the people the page mentions, by account id, user key or user name. */
	readonly users?: Readonly<Record<string, string>>;
}

/** One version of a page. */
export interface ConfluenceVersion {
	readonly number: number;
	/** ISO, or `null` */
	readonly when: string | null;
	/** Who saved it, by name (an account id where the name cannot be read). */
	readonly by: string;
	/** The note given with the change. */
	readonly message: string;
	readonly minor: boolean;
}

/** A page as it was at one of its versions. */
export interface ConfluenceVersionContent {
	readonly title: string;
	readonly storage: string;
	/** See `ConfluencePageContent.users`. */
	readonly users: Readonly<Record<string, string>>;
}

export interface ConfluenceAccount {
	readonly site: string;
	/** Empty for a personal access token (Server / Data Center). */
	readonly username: string;
	readonly cloud: boolean;
}

export interface ConfluenceLogin {
	readonly site: string;
	readonly username: string;
	readonly token: string;
}

export interface ConfluenceSpace {
	readonly key: string;
	readonly name: string;
}

/** A page in the space's page tree. */
export interface ConfluenceTreePage {
	readonly id: string;
	readonly title: string;
	/** `null` when the server does not say (Cloud): the page may be expanded to find out. */
	readonly hasChildren: boolean | null;
}

/** Where a moved page goes: under the target as its last child, or just before or after it. */
export type ConfluenceMovePosition = "append" | "before" | "after";

/** Where a level of the page tree hangs: a space's top-level pages or a page's children. */
export type ConfluenceTreeParent =
	| { readonly space: string; readonly page?: undefined }
	| { readonly page: string; readonly space?: undefined };

/** A local document published as a new page: where, under which title, and what it says. */
export interface ConfluencePublishRequest {
	readonly space: string;
	/** The parent page; `null` for a top-level page. */
	readonly parent: string | null;
	readonly title: string;
	/** The document's Markdown; its local pictures and files go as attachments. */
	readonly markdown: string;
	/** Open the new page in a tab of this window. */
	readonly open: boolean;
}

export interface ConfluencePublished {
	readonly id: string;
	readonly title: string;
	readonly url: string;
	readonly spaceKey: string;
	/** How many of the document's files were attached. */
	readonly attached: number;
	/** The document's files that could not be read, as it names them. */
	readonly missing: readonly string[];
}

export interface ConfluenceNewPage {
	readonly space: string;
	/** The parent page; `null` for a top-level page. */
	readonly parent: string | null;
	readonly title: string;
}

/** A page the user starred; kept per site in the settings. */
export interface ConfluenceFavorite {
	readonly site: string;
	readonly id: string;
	readonly title: string;
	/** The group the user put it in; none when missing. */
	readonly group?: string;
}

/** A Jira issue the user starred: what the list shows of it until Jira says more. */
export interface JiraFavorite {
	readonly site: string;
	readonly key: string;
	readonly summary: string;
	readonly type: string;
}

export interface ConfluencePageSummary {
	readonly id: string;
	readonly title: string;
	readonly spaceName: string;
	/** ISO date, when the server reports it. */
	readonly modified: string | null;
}

export interface ConfluenceSaveRequest {
	readonly storage: string;
	readonly version: number;
	/** Content of the page that has no Markdown equivalent; the user confirms losing it. */
	readonly losses: readonly string[];
	/** Save over a newer version on the server. */
	readonly overwrite: boolean;
	/** The user saved from the page's changes, having seen them: no second question. */
	readonly reviewed?: boolean;
}

export type ConfluenceSaveResult =
	| { readonly ok: true; readonly page: RemotePage }
	| { readonly ok: false; readonly reason: "conflict" | "cancelled" };

/** An unsaved document left over from a session that did not exit cleanly. */
export interface Draft {
	readonly id: string;
	readonly path: string | null;
	readonly name: string;
	readonly text: string;
	readonly format: TextFormat;
	readonly time: number;
	/** See `OpenedFile.base`. */
	readonly base?: string;
	readonly remote?: RemotePage;
	/** The page's storage the text was made from; unchanged parts are written back from it. */
	readonly storage?: string;
	/** See `ConfluencePageContent.users`. */
	readonly users?: Readonly<Record<string, string>>;
}

export type DocumentPayload =
	| { readonly kind: "empty" }
	| { readonly kind: "file"; readonly file: OpenedFile }
	| { readonly kind: "word"; readonly word: WordContent }
	| { readonly kind: "confluence"; readonly confluence: ConfluenceContent }
	| { readonly kind: "confluence-page"; readonly content: ConfluencePageContent }
	/** Unsaved text: left by a crash, or kept when the app closed (`restored`, no warning then). */
	| { readonly kind: "draft"; readonly draft: Draft; readonly restored?: boolean }
	/** An empty document that saves to `path` without asking; the file appears on first save. */
	| { readonly kind: "new-file"; readonly path: string; readonly name: string }
	/** A tab moved over from another window, with its unsaved edits. */
	| { readonly kind: "moved"; readonly draft: Draft; readonly dirty: boolean }
	| { readonly kind: "welcome" };

/** A document and the tab it belongs to. An existing tab id means "load into that tab". */
export interface TabDocument {
	readonly tabId: string;
	readonly payload: DocumentPayload;
	/** Where the tab was scrolled to when the app closed, brought back with it. */
	readonly view?: TabView;
}

/** How a tab was being looked at. */
export interface TabView {
	/** The page's scroll from the top, in pixels. */
	readonly scroll: number;
}

/** A window's tabs as the renderer has them, asked for when the app closes (see `session-store.ts`). */
export interface SessionSnapshot {
	/** Tab ids in the tab strip's order. */
	readonly order: readonly string[];
	readonly active: string | null;
	readonly split?: SplitState;
	readonly tabs: Readonly<Record<string, SessionTab>>;
}

/** Two documents side by side: the tabs on each side, and how much of the width the left one has (0–1). */
export interface SplitState {
	readonly left: string;
	readonly right: string;
	readonly share: number;
}

export interface SessionTab {
	readonly dirty: boolean;
	readonly name: string;
	/** The unsaved text, for a dirty tab: it is kept as the tab's draft. */
	readonly text?: string;
	readonly format?: TextFormat;
	readonly scroll: number;
}

export interface Startup {
	readonly settings: Settings;
	readonly language: Lang;
	readonly platform: string;
	readonly version: string;
	/** The hidden debug mode is on: the network log can be opened. */
	readonly debugMode: boolean;
	/** One entry per tab; the last one is the active tab unless `active` says another. */
	readonly documents: readonly TabDocument[];
	readonly active?: string;
	readonly split?: SplitState;
	/** URL scheme that serves document-relative images. */
	readonly documentScheme: string;
	/**
	 * How this window's title bar is drawn: by Kalem, with the system's window
	 * buttons laid over its right end ("overlay": Windows, Linux) or its
	 * traffic lights at its left ("inset": macOS); `null`, by the system.
	 */
	readonly titleBar: TitleBar;
	/**
	 * The system material behind the window's frame (`windowMaterial`): Mica on
	 * Windows 11, vibrancy on macOS; `null` when the window has none.
	 */
	readonly material: WindowMaterial;
	/** The system's accent colour (`#rrggbb`); `null` where it has none (Linux). */
	readonly systemAccent: string | null;
	/** The app's first start on this computer: the window offers to set it up for its user. */
	readonly firstRun: boolean;
	/** Work profiles were offered to this user once already. */
	readonly profilesOffered: boolean;
}

export type TitleBar = "overlay" | "inset" | null;
export type WindowMaterial = "mica" | "vibrancy" | null;
export const DENSITIES = ["compact", "standard", "comfortable"] as const;
export type Density = (typeof DENSITIES)[number];
export type AccentSource = "palette" | "system";

/** Whom the app is set up for: the ribbon, the panes and the line numbers follow. */
export type UserRole = "writer" | "analyst" | "developer";
export const USER_ROLES: readonly UserRole[] = ["writer", "analyst", "developer"];

/** The title bar Kalem draws, for the system's window buttons over it. */
export const TITLE_BAR_HEIGHT = 38;

/** What the renderer knows of a tab that is moving to another window. */
export interface MovedTab {
	readonly text: string;
	readonly format: TextFormat;
	readonly dirty: boolean;
}

export interface WorkspaceEntry {
	readonly path: string;
	readonly name: string;
	/** Nesting below the workspace root, from 0. */
	readonly depth: number;
	readonly folder: boolean;
}

/** One folder of the workspace with what is in it. */
export interface WorkspaceRoot {
	readonly path: string;
	/** The work profile it is of, when profiles are shown side by side. */
	readonly profile?: string | null;
	readonly entries: readonly WorkspaceEntry[];
	readonly truncated: boolean;
}

export interface Workspace {
	/**
	 * The folders opened with Open Folder; without any, the active document's
	 * folder. Empty when no folder is open and the document was never saved.
	 */
	readonly roots: readonly WorkspaceRoot[];
	/** Opened with Open Folder, rather than the active document's folder. */
	readonly opened: boolean;
}

export interface SearchHit {
	readonly path: string;
	/** Path below the workspace root, with `/`; with several roots, from the root's name. */
	readonly relative: string;
	/** From 1. */
	readonly line: number;
	readonly column: number;
	readonly text: string;
}

export interface Version {
	/** Opaque; pass back to `readVersion`. */
	readonly id: string;
	/** When it was saved, in ms. */
	readonly time: number;
	/** In bytes. */
	readonly size: number;
	/** `assistant`: the text before the assistant changed it; a save otherwise. */
	readonly kind?: "assistant";
}

export interface SearchResult {
	readonly hits: readonly SearchHit[];
	readonly truncated: boolean;
}

export interface WindowState {
	readonly name: string;
	readonly dirty: boolean;
}

export type CloseChoice = "save" | "discard" | "cancel";

export interface SaveResult {
	/** New mtime of the file. */
	readonly modified: number;
	/**
	 * Set when the saved document differs from what the editor shows: its links
	 * were moved along with the files, or it became a package. Load it.
	 */
	readonly file?: OpenedFile;
}

export interface ImageFile {
	readonly name: string;
	readonly type: string;
	readonly bytes: Uint8Array;
}

/** A file copied next to the document, ready to be linked. */
export interface Attachment {
	readonly name: string;
	/** Relative URL for the Markdown link. */
	readonly url: string;
}

/** Whether the assistant can be asked, with the service it uses. */
export interface AssistantStatus {
	readonly provider: ProviderId;
	/** The model in use; empty when a CLI chooses. */
	readonly model: string;
	readonly ready: boolean;
	/** Under the panel's title: the CLI's version, or the service and its model. */
	readonly label: string;
	/** The CLI's path or the service's address. */
	readonly detail: string;
	/** What keeps it from being ready: the CLI is not installed, or the service is not set up. */
	readonly missing: "cli" | "setup" | null;
	/**
	 * Files that may be the missing CLI, found by going through this
	 * computer's folders; none was started. The user picks one to use it.
	 */
	readonly offered?: readonly string[];
}

/** What sharing memory came to, as the window says it. */
export interface MemoryShareResult {
	readonly message: string;
}

/** One question to the assistant; the reply comes through `onAssistantEvent`. */
export interface AssistantRequest {
	/** The chat the reply belongs to. */
	readonly chatId: string;
	readonly prompt: string;
	/** The conversation to continue; `null` starts one. */
	readonly sessionId: string | null;
	/** The active tab: a new conversation runs in its document's folder. */
	readonly tabId: string | null;
	/** The folder a CLI conversation ran in, as the chat remembers it. */
	readonly folder: string | null;
	/** The chat so far, for an API that has not seen it in this run. */
	readonly history: readonly ChatMessage[];
	/** The document's pictures, for the model to look at. */
	readonly images?: readonly PromptImage[];
	/** Files and folders added to the chat, whose text goes with the question. */
	readonly sources?: readonly string[];
	/** The question with the whole document in it, when `prompt` has only its outline. */
	readonly fullPrompt?: string;
	/**
	 * The question with the whole document in it, when it asks for a review that a
	 * CLI may run side by side: each reviewer starts a conversation of its own.
	 */
	readonly reviewPrompt?: string;
	/** The active document, for the tools to read and change; left out when it is not shared. */
	readonly document?: {
		readonly tabId: string;
		readonly name: string;
		readonly text: string;
		readonly selection: string;
	};
	/** What the user is doing with the assistant: asking, writing, reviewing… */
	readonly mode?: string;
	/**
	 * Every mode the automatic choice found the question asks for, in order,
	 * when there are several: the question is worked in all of them.
	 */
	readonly modes?: readonly string[];
	/**
	 * The picker is on "auto": the mode was chosen for the question, the tools and
	 * servers of every mode go with it, and the model may change modes (use_mode).
	 */
	readonly auto?: boolean;
	/** A team's task (`mode` is `team:…`): the user's words alone, as the manager reads them. */
	readonly goal?: string;
	/** The document template the user picked for this question (its id), whatever the mode. */
	readonly template?: string;
}

/** A tool's part that the window runs: the document's change, a command. */
/** A slash command of Claude Code's (a plugin's, the user's), as the command menu lists it. */
export interface CliCommandInfo {
	readonly name: string;
	readonly description: string;
	readonly argument?: string;
	/** `user`, `project`, or the plugin's name. */
	readonly source: string;
}

export interface AssistantToolCall {
	readonly id: string;
	readonly chatId: string;
	readonly name: string;
	readonly input: unknown;
}

export interface DraftRequest {
	readonly name: string;
	readonly text: string;
	readonly format: TextFormat;
}

export const COMMANDS = [
	"save",
	"save-as",
	"save-as-package",
	"close-tab",
	"next-tab",
	"previous-tab",
	"undo",
	"redo",
	"paste-plain",
	"find",
	"replace",
	"image",
	"attach-file",
	"diagram",
	"table",
	"link",
	"divider",
	"code-block",
	"formula",
	"formula-block",
	"mermaid",
	"toc",
	"insert-date",
	"insert-template",
	"quote",
	"task-list",
	"bold",
	"italic",
	"strikethrough",
	"inline-code",
	"paragraph",
	"heading-1",
	"heading-2",
	"heading-3",
	"heading-4",
	"heading-5",
	"heading-6",
	"bullet-list",
	"ordered-list",
	"indent",
	"outdent",
	"merge-blocks",
	"source",
	"read-only",
	"focus",
	"typography",
	"zoom-in",
	"zoom-out",
	"zoom-reset",
	"export-html",
	"export-docx",
	"export-confluence",
	"export-confluence-wiki",
	"publish-confluence",
	"confluence-changes",
	"confluence-history",
	"note-new",
	"note-next",
	"note-previous",
	"notes-toggle",
	"confluence-open",
	"quick-open",
	"search-folder",
	"find-in-files",
	"replace-in-files",
	"split-view",
	"split-other",
	"search-everywhere",
	"version-history",
	"confluence-attachments",
	"jira-open",
	"settings",
	"move-tab",
	"case-upper",
	"case-lower",
	"case-title",
	"case-sentence",
	"case-toggle",
	"case-cycle",
	"collapse-spaces",
	"format-code",
	"format-all-code",
	"assistant",
	"assistant-prompt",
	"set-up-role",
	"workspaces",
	"home",
	"new-from-template",
	"command-palette",
	"network-log",
	"extensions",
] as const;

/** A command of the application menu, as the command palette lists it. */
export interface ExtensionInfo {
	readonly manifest: ExtensionManifest;
	readonly enabled: boolean;
	readonly source: "file" | "registry";
	readonly granted: ExtensionPermissions;
	readonly installedAt: number;
	readonly registry: string | null;
	readonly blocked: string | null;
	readonly status: "stopped" | "idle" | "starting" | "running" | "failed";
	readonly error: string | null;
	readonly log: readonly string[];
	readonly settings: Readonly<Record<string, SettingValue>>;
	/** Which secrets are set. */
	readonly secrets: Readonly<Record<string, boolean>>;
}

export interface ExtensionStatusItem {
	readonly extension: string;
	readonly key: string;
	readonly text: string;
	readonly tooltip: string;
	readonly command: string | null;
}

/** A reference with the extension it is from. */
export interface ExtensionReferenceItem extends ExtensionReference {
	/** The extension's name. */
	readonly name: string;
	readonly extension?: string;
}

/** A tab in the documents' place showing one of an extension's editors. */
export interface ExtensionEditorTab {
	readonly extension: string;
	readonly editor: string;
	/** The same key brings the same tab forward instead of opening another. */
	readonly key: string;
	readonly title: string;
	readonly tooltip: string;
	/** Given to the page (`kalem.onEditorData`) when it opens and each time it is opened again. */
	readonly data: unknown;
}

export interface MarketEntry extends RegistryEntry {
	/** The catalog's index address. */
	readonly registry: string;
	readonly installedVersion: string | null;
	/** A newer version than the installed one. */
	readonly update: boolean;
}

export interface MarketCatalog {
	readonly registry: Registry;
	readonly name: string;
	readonly entries: readonly MarketEntry[];
	/** Why it could not be read (or trusted); `null` when it was. */
	readonly error: string | null;
}

export interface ExtensionPreview {
	/** The catalog it comes from; `null` for a file. */
	readonly registry: string | null;
	/** Its picture, as a data: address; `null` without one. */
	readonly icon: string | null;
	readonly token: string;
	readonly manifest: ExtensionManifest;
	/** The version installed now; `null` for a new extension. */
	readonly installedVersion: string | null;
	/** It asks for permissions not granted before. */
	readonly asksForMore: boolean;
}

/** What updating them all came to, by the extensions' names. */
export interface ExtensionUpdateReport {
	readonly updated: readonly string[];
	/** They ask for more than was granted, or come from another place than before: the user looks at each. */
	readonly waiting: readonly string[];
	readonly failed: readonly { readonly name: string; readonly error: string }[];
}

export interface PaletteCommand {
	/** Where it is in the menu; what it is run by. */
	readonly id: string;
	readonly label: string;
	/** The menus it is under: "File › Export". */
	readonly group: string;
	/** As the menu shows it; empty when it has none. */
	readonly accelerator: string;
	/** For a check or radio item, whether it is on; `null` for the rest. */
	readonly checked: boolean | null;
	/**
	 * What the item does, which gives it its icon: an app command (`save`), a
	 * menu item's own name (`item:open`) or an Electron role (`role:copy`);
	 * `null` when nothing names it.
	 */
	readonly action: string | null;
	/** For a recent document, its path: the palette shows its name and folder. */
	readonly path: string | null;
}

export type Command = (typeof COMMANDS)[number];

/** The update's place in the status bar. */
export type UpdateState =
	| { readonly stage: "checking" }
	| { readonly stage: "downloading"; readonly version: string; readonly percent: number }
	| { readonly stage: "ready"; readonly version: string };

/** `window.kalem` as seen by the renderer. */
export interface KalemBridge {
	getStartup(): Promise<Startup>;

	newWindow(): void;
	newTab(): void;
	showOpenDialog(): Promise<void>;
	openPath(path: string): Promise<void>;
	/** The documents opened last, newest first. */
	recentFiles(): Promise<readonly string[]>;
	/** The application menu's commands, for the command palette. */
	paletteCommands(): Promise<readonly PaletteCommand[]>;
	/** The menu's commands with their keyboard shortcuts. */
	shortcuts(): Promise<readonly ShortcutInfo[]>;
	/** While the user presses new keys for a command, shortcuts do nothing. */
	recordShortcut(on: boolean): void;
	/** The settings in a file; its path, or `null` when cancelled. */
	settingsExport(): Promise<string | null>;
	/** Settings from a file, after the user saw what changes; whether anything did. */
	settingsImport(): Promise<boolean>;
	/** Runs one of them, in this window. */
	runPaletteCommand(id: string): void;
	importWord(): Promise<void>;
	importConfluence(): Promise<void>;

	confluenceAccount(): Promise<ConfluenceAccount | null>;
	/** Checks the login against the site and remembers it; the token never comes back. */
	confluenceConnect(login: ConfluenceLogin): Promise<ConfluenceAccount>;
	confluenceDisconnect(): Promise<void>;
	confluenceSpaces(): Promise<readonly ConfluenceSpace[]>;
	/** One level of a space's page tree. */
	confluenceTree(parent: ConfluenceTreeParent): Promise<readonly ConfluenceTreePage[]>;
	/** Creates an empty page (under `parent`, or at the top of the space) and opens it in a tab. */
	confluenceCreatePage(request: ConfluenceNewPage): Promise<ConfluenceTreePage>;
	/**
	 * Moves a page, with its children, relative to `target`: a page id or a
	 * page's address on the connected site.
	 */
	confluenceMovePage(
		pageId: string,
		target: string,
		position: ConfluenceMovePosition,
	): Promise<void>;
	/** Publishes the tab's document as a new page, with its local files attached. */
	confluencePublish(tabId: string, request: ConfluencePublishRequest): Promise<ConfluencePublished>;
	/** Recently changed pages, filtered by title and space when given. */
	/** The side pane's search: titles or whole pages, with filters, excerpts and more results. */
	confluenceFind(request: ConfluenceSearchRequest): Promise<ConfluenceSearchResults>;
	/** A kept atom of the tab's page described, with what the server knows (a user's name, Jira's address). */
	confluenceAtom(tabId: string, xml: string): Promise<AtomDetails | null>;
	/** Users of the connected site whose name matches, to mention. */
	confluenceUsers(query: string): Promise<readonly MentionUser[]>;
	/** The Jira server new Jira macros on the connected site name; `null` when it lists none. */
	confluenceJiraServer(): Promise<JiraServer | null>;
	/** The ids of the pages above a page, top first. */
	confluenceAncestors(pageId: string): Promise<readonly string[]>;
	/** A page's versions, the newest first; `site` is the one the page is on, when known. */
	confluenceVersions(pageId: string, site: string | null): Promise<readonly ConfluenceVersion[]>;
	confluenceVersion(
		pageId: string,
		version: number,
		site: string | null,
	): Promise<ConfluenceVersionContent>;
	confluenceSearch(
		query: string,
		spaceKey: string | null,
	): Promise<readonly ConfluencePageSummary[]>;
	/** Opens the page in a tab of this window. */
	confluenceOpenPage(pageId: string): Promise<void>;
	confluenceReloadPage(tabId: string): Promise<ConfluencePageContent>;
	/** The page as it is on Confluence now, without loading it into the tab: to merge with. */
	confluenceLatestPage(tabId: string): Promise<ConfluencePageContent>;
	/**
	 * After a merge, the version last fetched with `confluenceLatestPage` is
	 * what the tab's text is based on; `false` when that version is not the one.
	 */
	confluenceRebasePage(tabId: string, version: number): Promise<boolean>;
	confluenceSavePage(tabId: string, request: ConfluenceSaveRequest): Promise<ConfluenceSaveResult>;
	/** Attaches the image to the tab's page; resolves with the attachment's file name. */
	confluenceAttachImage(tabId: string, image: ImageFile): Promise<string>;
	/**
	 * Uploads a diagram to the tab's page: a new attachment named after
	 * `title`, or a new version of `name`.
	 */
	confluenceWriteDiagram(tabId: string, diagram: DiagramWrite): Promise<ConfluenceUpload>;
	/** The files attached to the tab's page. */
	confluenceAttachments(tabId: string): Promise<readonly ConfluenceAttachment[]>;
	/** Uploads files to the tab's page; without paths the user picks them. */
	confluenceUploadFiles(
		tabId: string,
		paths?: readonly string[],
	): Promise<readonly ConfluenceUpload[]>;
	/** Opens a copy of the attachment in the system's app for it. */
	confluenceOpenAttachment(tabId: string, name: string): Promise<void>;
	/** Saves the attachment where the user picks; resolves with that path, `null` if cancelled. */
	confluenceDownloadAttachment(tabId: string, name: string): Promise<string | null>;
	/** Asks, then deletes; `used` tells the question that the page links to it. */
	confluenceDeleteAttachment(
		tabId: string,
		attachment: { readonly id: string; readonly name: string; readonly used: boolean },
	): Promise<boolean>;
	/** The Jira connection: its own, or Confluence Cloud's login on the same site; `null` when none. */
	jiraAccount(): Promise<JiraAccount | null>;
	/** Checks the login against the site and remembers it; the token never comes back. */
	jiraConnect(login: ConfluenceLogin): Promise<JiraAccount>;
	jiraDisconnect(): Promise<void>;
	/** The announced bugs not opened yet. */
	jiraBugAlerts(): Promise<string[]>;
	jiraBugSeen(keys: readonly string[] | "all"): void;
	onJiraBugAlerts(handler: (keys: string[]) => void): () => void;
	/** A bug notification was clicked: its issue, or `null` for several. */
	onJiraBugOpen(handler: (key: string | null) => void): () => void;
	/** Jira's address as Confluence knows it (its Jira macro's servers), to fill in the login. */
	jiraSuggestedSite(): Promise<string | null>;
	jiraIssue(key: string): Promise<JiraIssue>;
	/** A search by JQL, an issue key or words; `next` continues an earlier answer. */
	jiraSearch(query: string, next: string | null): Promise<JiraSearchResults>;
	/** The steps the issue can take from its status. */
	jiraTransitions(key: string): Promise<JiraTransition[]>;
	/** Moves the issue along its workflow. */
	jiraTransition(key: string, transitionId: string, values?: TransitionValues): Promise<void>;
	/** The issue's Development panel: branches, commits, pull requests; `null` where Jira has none. */
	jiraDevelopment(issueId: string): Promise<DevelopmentSummary | null>;
	jiraDevelopmentDetail(issueId: string, kind: DevelopmentKind): Promise<DevelopmentItem[]>;
	/** What logging work on the issue asks for: Tempo's fields (when it is installed), the time spent and left. */
	jiraWorklogContext(key: string): Promise<WorklogContext>;
	/** Logs work on the issue; `offsetMinutes` is the local time zone's, for Jira's own work log. */
	jiraLogWork(key: string, entry: WorklogEntry & { readonly offsetMinutes: number }): Promise<void>;
	jiraAssignableUsers(key: string, query: string): Promise<JiraUser[]>;
	jiraAssign(key: string, userId: string | null): Promise<void>;
	jiraMentionUsers(query: string): Promise<JiraUser[]>;
	jiraSprints(key: string, boardId: string | null): Promise<JiraSprint[]>;
	jiraMoveToSprint(key: string, sprintId: string | null): Promise<void>;
	jiraFieldOptions(key: string, field: JiraEditableField): Promise<JiraOption[]>;
	jiraSetField(key: string, field: JiraEditableField, option: JiraOption | null): Promise<void>;
	jiraSetDescription(key: string, value: string): Promise<void>;
	jiraUpdateLabels(key: string, add: readonly string[], remove: readonly string[]): Promise<void>;
	jiraLabelSuggestions(query: string): Promise<string[]>;
	jiraAddComment(key: string, wiki: string): Promise<JiraComment>;
	jiraUploadAttachment(key: string, file: ImageFile): Promise<JiraAttachment[]>;
	/** `package` proposes a `.kmd`; otherwise Markdown (or the tab's current type) comes first. */
	/** `kind` "text": a text file, saved under any name with its own extension offered. */
	chooseSavePath(
		tabId: string,
		suggestedName: string,
		kind?: "package" | "text",
	): Promise<string | null>;
	writeDocument(tabId: string, path: string, text: string, format: TextFormat): Promise<SaveResult>;
	reloadDocument(tabId: string): Promise<OpenedFile | null>;
	reportState(tabId: string, state: WindowState): void;
	tabActivated(tabId: string): void;
	/** The title bar's colours, for the system's window buttons drawn over it. */
	titleBarColors(color: string, symbolColor: string): void;
	/** The system's accent changed (`#rrggbb`, or `null` where there is none). */
	onSystemAccent(handler: (accent: string | null) => void): () => void;
	/** The assistant started or finished an answer: the taskbar shows it, and a notification ends it. */
	assistantActivity(busy: boolean): void;
	/** The assistant waits for the user: a window not in front says so (a notification, the taskbar). */
	assistantAttention(text: string): void;
	/** The tab's text before the assistant changes it, kept in its version history. */
	assistantCheckpoint(tabId: string, text: string): void;
	/** Asks the user what to do with an unsaved tab that is about to close. */
	confirmCloseTab(tabId: string): Promise<CloseChoice>;
	tabClosed(tabId: string): void;
	/** Reply to `onSaveRequest`. */
	answerSave(tabId: string, saved: boolean): void;
	/** Answers the main process's question, as the app closes, of what the window's tabs are. */
	onSessionRequest(handler: () => SessionSnapshot): () => void;

	/** Writes the image next to the document; resolves with the relative URL for Markdown. */
	writeImage(documentPath: string, image: ImageFile): Promise<string>;
	pickImages(): Promise<readonly ImageFile[]>;
	/** Lets the user pick files and copies them next to the document. */
	pickAttachments(documentPath: string): Promise<readonly Attachment[]>;
	/**
	 * Writes a diagram next to the document (or into its package): a new file
	 * named after `title`, or over the one at `url`. Resolves with its URL.
	 */
	writeDiagram(documentPath: string, diagram: DiagramWrite): Promise<string>;
	/** Copies the given files (dropped onto the window) next to the document. */
	attachPaths(documentPath: string, paths: readonly string[]): Promise<readonly Attachment[]>;

	writeDraft(tabId: string, request: DraftRequest): Promise<void>;
	deleteDraft(tabId: string): Promise<void>;

	writeHtml(suggestedName: string, html: string): Promise<boolean>;
	/** Converts the tab's Markdown to Word; images resolve against the tab's document. */
	writeDocx(tabId: string, suggestedName: string, markdown: string): Promise<boolean>;
	writeConfluence(suggestedName: string, text: string, format: ConfluenceFormat): Promise<boolean>;

	updateSettings(patch: Partial<Settings>): void;
	clipboard(action: "cut" | "copy" | "paste"): void;
	openLink(href: string): void;
	showFileMenu(x: number, y: number): void;
	showTabMenu(tabId: string, x: number, y: number): void;
	showCaseMenu(x: number, y: number): void;
	/** Moves a tab into a new window, placed at the screen point when given. */
	moveTabToWindow(tabId: string, tab: MovedTab, at?: { x: number; y: number }): void;
	/** The tab now lives in another window; drop it without asking. */
	onTabMoved(handler: (tabId: string) => void): () => void;
	/** The tab menu asked for something to be done with a tab. */
	onTabMenu(handler: (tabId: string, action: "beside" | "move" | "close") => void): () => void;
	pathForFile(file: File): string;

	onCommand(handler: (command: Command) => void): () => void;
	onDocument(handler: (document: TabDocument) => void): () => void;
	/** A tab's file was renamed (or its folder was): it now saves to `path`. */
	onDocumentMoved(handler: (tabId: string, path: string) => void): () => void;
	/** A file the tab's unsaved text may link to was renamed; `before` is where the tab's own file was. */
	onRelink(handler: (tabId: string, before: string, moves: readonly Rename[]) => void): () => void;
	onActivateTab(handler: (tabId: string) => void): () => void;
	/** The main process wants a tab saved (while closing the window). */
	onSaveRequest(handler: (tabId: string) => void): () => void;
	onSettings(handler: (settings: Settings) => void): () => void;
	getProfiles(): Promise<ProfilesState>;
	/** Makes a work profile active (`null`: none): its folders and its own settings come in force. */
	switchProfile(id: string | null): void;
	/** Makes a profile or renames it; resolves with its id. */
	saveProfile(input: ProfileInput): Promise<string>;
	deleteProfile(id: string): void;
	/** The offer of work profiles was shown: it is not shown again. */
	profilesOffered(): void;
	pickProfileFolders(): Promise<readonly string[]>;
	/** Whether the active profile keeps the setting of its own, or uses the shared value. */
	setSettingOwn(key: keyof Settings, own: boolean): void;
	onProfiles(handler: (state: ProfilesState) => void): () => void;
	onExternalChange(handler: (tabId: string, modified: number) => void): () => void;

	/** The open folder, or the active document's folder. */
	getWorkspace(): Promise<Workspace>;
	openFolder(): Promise<void>;
	/** Closes one of the open folders; all of them without a path. */
	closeFolder(path?: string): void;
	searchWorkspace(query: string): Promise<SearchResult>;
	/** Find in Files over the open folders; a newer call stops the one before it. */
	findInFiles(query: FindQuery): Promise<FindResult>;
	/**
	 * Replaces every match in the open folders' files, after asking, or only
	 * the one at `target`. Files with unsaved text in a tab are left out.
	 * One that `continues` the replacement before it is undone together with it.
	 */
	replaceInFiles(
		query: FindQuery,
		replacement: string,
		target: ReplaceTarget | null,
		continues: boolean,
	): Promise<ReplaceResult>;
	/** Puts the replaced files back, except those changed since. */
	undoReplaceInFiles(): Promise<ReplaceResult>;
	/** Where a name in code is declared, or used; `null` when there is no name to follow. */
	followSymbol(query: SymbolQuery): Promise<SymbolResult | null>;
	/** Lines around `line` of a file in the open folders; `null` outside them. */
	previewFile(path: string, line: number): Promise<FilePreview | null>;
	/** The open folders' files from the shared index (Git's list where there is one). */
	workspaceFiles(): Promise<readonly WorkspaceFile[]>;
	/** The headings of the open folders' Markdown files. */
	workspaceHeadings(): Promise<readonly WorkspaceHeading[]>;
	/** Creates an empty file or a folder in `parent`, one of the shown folders or inside one; returns its path. */
	createInWorkspace(parent: string, name: string, kind: "file" | "folder"): Promise<string>;
	/** Renames a file or folder of the shown folders; returns its new path. */
	renameInWorkspace(path: string, name: string): Promise<string>;
	/**
	 * Moves a file or folder into another of the shown folders after asking,
	 * its links with it; without `folder` that is asked for too. Returns the
	 * new path, `null` when the user said no.
	 */
	moveInWorkspace(path: string, folder: string | null): Promise<string | null>;
	/** Moves a file or folder of the shown folders to the recycle bin, once the user agrees; `true` when it went. */
	trashInWorkspace(path: string): Promise<boolean>;
	/** Shows a file or folder in the system's file manager. */
	revealInFolder(path: string): void;
	/** Opens a file of the shown folders with the system's app for it (programs are only shown). */
	openWithSystem(path: string): Promise<void>;

	/** Earlier saved states of the tab's document, newest first. */
	listVersions(tabId: string): Promise<readonly Version[]>;
	readVersion(tabId: string, id: string): Promise<string>;
	/** The open folder changed, in this window or another. */
	onWorkspaceChange(handler: () => void): () => void;

	/** The service in use and whether it can be asked; `refresh` looks for the CLI again. */
	assistantStatus(refresh?: boolean): Promise<AssistantStatus>;
	assistantConfig(): Promise<AssistantConfig>;
	/** Changes the model of the service in use; a chat goes on with it. */
	assistantSetModel(model: string): Promise<AssistantStatus>;
	/** Changes a service's settings and makes it the one in use. */
	assistantConfigure(update: AssistantUpdate): Promise<AssistantStatus>;
	/** The models a service offers; without `key`, the kept one is used. */
	/** Kalem's tools the assistant can be given, for choosing a mode's tools. */
	/** Writes an assistant mode (one of the user's, or one of Kalem's as shaped) to a file the user picks. */
	assistantModeExport(
		which: { readonly custom: string } | { readonly kalem: Mode },
	): Promise<ModeExportResult | null>;
	/** Reads a mode from a file the user picks and, once they say so, adds it. */
	assistantModeImport(): Promise<ModeImportResult | null>;
	/** Writes the memory cards (and the environments, when asked) to a file the user picks. */
	memoryExport(withEnvironments: boolean): Promise<MemoryShareResult | null>;
	/** Takes in a shared memory file the user picks, once they say so. */
	memoryImport(): Promise<MemoryShareResult | null>;
	assistantToolCatalog(): Promise<
		readonly {
			readonly name: string;
			readonly description: string;
			/** What it may change: `read`, `ui`, `document` or `external` (Jira, Confluence). */
			readonly risk?: ToolRisk;
			/** Its group in Settings: `jira`, `document`… or `extension:<id>`. */
			readonly group?: string;
			/** The extension's name, for an extension's tool. */
			readonly groupName?: string;
		}[]
	>;
	assistantModels(request: {
		readonly provider: ProviderId;
		readonly baseUrl: string;
		readonly key?: string;
		/**
		 * Without asking a CLI what the account has (it takes seconds to
		 * start, an older one never answers): its aliases and what its help
		 * names, at once. The picker shows these until the whole list comes.
		 */
		readonly quick?: boolean;
	}): Promise<readonly ModelOption[]>;
	/**
	 * How much of the plan the account has used: Claude Code's windows, the
	 * Copilot quota, OpenRouter's credits. `null` when the service does not
	 * say; `fresh` asks again rather than using an answer from moments ago.
	 */
	assistantUsage(request: {
		readonly provider: ProviderId;
		readonly key?: string;
		readonly fresh?: boolean;
	}): Promise<ServiceUsage | null>;
	/** Lets the user pick the program of the CLI in use. */
	assistantLocate(): Promise<AssistantStatus>;
	/** Uses the CLI at a path the user typed (its file, or a folder it is in), once they say so. */
	assistantUsePath(path: string): Promise<AssistantStatus>;
	/** Looks for the CLI in use through this computer's folders; what is found comes as `offered`. */
	assistantSearch(): Promise<AssistantStatus>;
	/** Uses a file the search offered. */
	assistantUseFound(path: string): Promise<AssistantStatus>;
	/** Where the CLI in use was looked for and what each file there answered, to send on. */
	assistantSearchReport(): Promise<string>;
	/** The kept chats, newest first. */
	assistantChats(): Promise<readonly ChatSummary[]>;
	assistantChat(id: string): Promise<StoredChat | null>;
	assistantSaveChat(chat: StoredChat): Promise<void>;
	assistantDeleteChat(id: string): Promise<void>;
	/** Asks the assistant; resolves when the reply has ended. */
	assistantAsk(request: AssistantRequest): Promise<void>;
	assistantStop(chatId: string): Promise<void>;
	/**
	 * Adds a message to the answer running in a chat, without stopping it: the
	 * answer takes it in when it can (a `steered` event says when). `false`
	 * when no answer is running there to take it.
	 */
	assistantSteer(chatId: string, id: string, text: string): Promise<boolean>;
	/** Takes back an added message the answer has not taken in yet; whether there was one. */
	assistantUnsteer(chatId: string, id: string): Promise<boolean>;
	/** Runs a check of a review run side by side again, one that failed. */
	assistantRetryCheck(review: string, index: number): Promise<void>;
	/** Asks for files or a folder to add to a chat; empty when cancelled. */
	assistantPickSources(kind: "files" | "folder"): Promise<string[]>;
	/** Writes a change the assistant proposed to a workspace file. */
	assistantApplyEdit(id: string): Promise<void>;
	/** The full path of a proposed change's file; `null` when the change is gone. */
	assistantEditPath(id: string): Promise<string | null>;
	/** The user's answer to a tool that asked before changing something. */
	assistantApprove(id: string, answer: ApprovalAnswer): Promise<void>;
	/** What the window did with a tool call it ran. */
	assistantToolResult(
		id: string,
		answer: { readonly ok: boolean; readonly text: string; readonly document?: string },
	): Promise<void>;
	/** Forgets the kinds of change allowed for this run of the app. */
	assistantForgetPermissions(): Promise<void>;
	/** An environment's secrets that have a value, by name; never their values. */
	environmentSecrets(environment: string): Promise<{ names: string[]; encrypted: boolean }>;
	/** Keeps a secret's value in the keychain; `null` forgets it. */
	environmentSetSecret(environment: string, name: string, value: string | null): Promise<void>;
	/** Forgets every secret of an environment that was removed. */
	environmentForget(environment: string): Promise<void>;
	/** Summarizes an API chat so far; a CLI compacts its own (`"cli"`). */
	assistantCompact(sessionId: string): Promise<"done" | "cli" | "none">;
	/** Claude Code's own slash commands on this computer: the user's, the folders', the plugins'. */
	assistantCliCommands(folders: readonly string[]): Promise<readonly CliCommandInfo[]>;
	/** Starts a mode's MCP server and asks it which tools it has. */
	mcpListTools(server: McpServer): Promise<McpToolList>;
	/** Where an MCP server's command is on this computer; `null` when it is not found. */
	mcpFindCommand(command: string): Promise<string | null>;
	onAssistantApproval(handler: (request: ApprovalRequest) => void): () => void;
	/** The user's own notes on a document (see `local-notes.ts`), by its key. */
	localNotes(key: string): Promise<readonly LocalNote[]>;
	/** Keeps a document's notes; none forgets the document. */
	setLocalNotes(key: string, notes: readonly LocalNote[]): Promise<void>;
	/** The document templates: the team's, the user's, and the built-in one. */
	templates(): Promise<readonly TemplateInfo[]>;
	/** The specs in the workspace made from a document (by its file's name), and whether each is behind its text. */
	specStatus(name: string, text: string): Promise<readonly SpecSummary[]>;
	/** A new tab with a document made from the template. */
	templateNew(id: string): Promise<void>;
	/** The document a template makes, as Markdown. */
	templateText(id: string, title: string): Promise<string>;
	/** Opens a template's file in a tab to edit it. */
	templateOpen(id: string): Promise<void>;
	/** A personal copy of the template, opened to edit. */
	templateCopy(id: string): Promise<TemplateInfo>;
	templateDelete(id: string): Promise<void>;
	/** Keeps a document as a template, the user's own or the team's. */
	templateSave(request: {
		readonly name: string;
		readonly text: string;
		readonly where: "personal" | "workspace";
	}): Promise<TemplateInfo>;
	/** Brings a template in from a file; a Word file opens as a document first (`"word"`). */
	templateImport(): Promise<TemplateInfo | "word" | null>;
	extensions(): Promise<readonly ExtensionInfo[]>;
	/** The catalogs' extensions; `force` reads them again from their servers. */
	extensionMarket(force: boolean): Promise<readonly MarketCatalog[]>;
	/** Downloads one from its catalog and checks it; nothing is installed until `extensionInstall`. */
	extensionMarketPick(registry: string, id: string): Promise<ExtensionPreview>;
	/** Picks a package and reads it; nothing is installed until `extensionInstall`. */
	extensionPick(): Promise<ExtensionPreview | null>;
	extensionInstall(token: string): Promise<void>;
	/** Installs the newer versions that ask for nothing new; an extension that is off stays off. */
	extensionUpdateAll(): Promise<ExtensionUpdateReport>;
	extensionUninstall(id: string): Promise<void>;
	extensionSetEnabled(id: string, enabled: boolean): Promise<void>;
	extensionRestart(id: string): Promise<void>;
	extensionSetSetting(id: string, key: string, value: SettingValue): Promise<void>;
	/** `null` forgets it; the value never comes back to the window. */
	extensionSetSecret(id: string, key: string, value: string | null): Promise<void>;
	extensionDevTools(id: string): Promise<void>;
	onExtensionsChanged(handler: () => void): () => void;
	/** A call from an extension's pane to its host code. */
	extensionUiCall(id: string, name: string, input: unknown): Promise<unknown>;
	/** Messages an extension's host code sends its panes. */
	onExtensionUiMessage(handler: (id: string, message: unknown) => void): () => void;
	onExtensionShowPane(handler: (id: string, pane: string) => void): () => void;
	/** An extension asks for its settings to be shown. */
	onExtensionOpenSettings(handler: (id: string) => void): () => void;
	onExtensionOpenEditor(handler: (tab: ExtensionEditorTab) => void): () => void;
	onExtensionCloseEditor(handler: (id: string, key: string) => void): () => void;
	/** An extension's settings or secrets were changed in Settings. */
	onExtensionSettingsChanged(handler: (id: string) => void): () => void;
	/** The open folders or the work profile changed: the extensions' panes are told. */
	onExtensionWorkspaceChanged(handler: (workspace: ExtensionWorkspace) => void): () => void;
	/** How far looking for a new release, or downloading it, has come. */
	updateState(): Promise<UpdateState | null>;
	onUpdateState(handler: (state: UpdateState | null) => void): () => void;
	/** Says where the update is; one that is ready offers the restart. */
	showUpdate(): void;
	/** What the extensions offer the assistant's "@" for these words. */
	extensionReferences(query: string): Promise<readonly ExtensionReferenceItem[]>;
	/** An extension points the assistant to something of its own. */
	onExtensionReference(handler: (reference: ExtensionReferenceItem) => void): () => void;
	/** An extension asks for a Jira issue or a Confluence page: `extensionLinkPicked` answers with `id`. */
	onExtensionPickLink(handler: (id: string, purpose: string) => void): () => void;
	extensionLinkPicked(id: string, item: LinkedItem | null): void;
	onExtensionOpenLink(handler: (item: LinkedItem) => void): () => void;
	extensionStatusItems(): Promise<readonly ExtensionStatusItem[]>;
	onExtensionStatusItems(handler: (items: readonly ExtensionStatusItem[]) => void): () => void;
	extensionRunCommand(id: string, command: string): void;
	onAssistantToolCall(handler: (call: AssistantToolCall) => void): () => void;
	onAssistantEvent(handler: (chatId: string, event: ClaudeEvent) => void): () => void;

	/** The GitHub account Kalem signed in to for Copilot with a device code; `null` when none. */
	copilotAccount(): Promise<CopilotAccount | null>;
	/** Asks GitHub for a device code to type on github.com. */
	copilotLoginBegin(): Promise<CopilotDeviceCode>;
	/** Waits until the code is approved (or refused, or runs out). */
	copilotLoginWait(): Promise<CopilotLoginResult>;
	copilotLoginCancel(): Promise<void>;
	copilotLogout(): Promise<void>;
	/** The proxy's login: its user name, and whether a password is kept. */
	proxyAccount(): Promise<ProxyAccount | null>;
	/** Keeps the proxy's login (the password encrypted); an empty user name forgets it. */
	proxySetLogin(login: ProxyLogin): Promise<void>;
	/** Reaches a site through the proxy as it is set now. */
	proxyTest(): Promise<ProxyTestResult>;

	/** Turns the hidden debug mode on or off; off forgets the network log. */
	setDebugMode(on: boolean): Promise<void>;
	/** Debug mode was turned on or off, in this window or another. */
	onDebugMode(handler: (on: boolean) => void): () => void;
	/** The network log's rows; empty while debug mode is off. */
	networkLog(): Promise<NetworkLogState>;
	/** One row with its headers and bodies; `null` when it is no longer kept. */
	networkEntry(id: number): Promise<NetworkEntry | null>;
	/** Pauses or resumes recording. */
	networkRecord(on: boolean): Promise<void>;
	networkClear(): Promise<void>;
	/** Saves the log as a HAR file; `false` when the user cancelled. */
	networkExport(): Promise<boolean>;
	onNetworkEvent(handler: (event: NetworkEvent) => void): () => void;
}

export const CHANNEL = {
	getStartup: "kalem:get-startup",
	newWindow: "kalem:new-window",
	newTab: "kalem:new-tab",
	showOpenDialog: "kalem:show-open-dialog",
	openPath: "kalem:open-path",
	recentFiles: "kalem:recent-files",
	paletteCommands: "kalem:palette-commands",
	shortcuts: "kalem:shortcuts",
	recordShortcut: "kalem:record-shortcut",
	settingsExport: "kalem:settings-export",
	settingsImport: "kalem:settings-import",
	runPaletteCommand: "kalem:run-palette-command",
	importWord: "kalem:import-word",
	importConfluence: "kalem:import-confluence",
	confluenceAccount: "kalem:confluence-account",
	confluenceConnect: "kalem:confluence-connect",
	confluenceDisconnect: "kalem:confluence-disconnect",
	confluenceSpaces: "kalem:confluence-spaces",
	confluenceTree: "kalem:confluence-tree",
	confluenceCreatePage: "kalem:confluence-create-page",
	confluenceMovePage: "kalem:confluence-move-page",
	confluencePublish: "kalem:confluence-publish",
	confluenceSearch: "kalem:confluence-search",
	confluenceFind: "kalem:confluence-find",
	confluenceAncestors: "kalem:confluence-ancestors",
	confluenceVersions: "kalem:confluence-versions",
	confluenceVersion: "kalem:confluence-version",
	confluenceAtom: "kalem:confluence-atom",
	confluenceUsers: "kalem:confluence-users",
	confluenceJiraServer: "kalem:confluence-jira-server",
	confluenceOpenPage: "kalem:confluence-open-page",
	confluenceReloadPage: "kalem:confluence-reload-page",
	confluenceLatestPage: "kalem:confluence-latest-page",
	confluenceRebasePage: "kalem:confluence-rebase-page",
	confluenceSavePage: "kalem:confluence-save-page",
	confluenceAttachImage: "kalem:confluence-attach-image",
	confluenceAttachments: "kalem:confluence-attachments",
	confluenceWriteDiagram: "kalem:confluence-write-diagram",
	writeDiagram: "kalem:write-diagram",
	confluenceUploadFiles: "kalem:confluence-upload-files",
	confluenceOpenAttachment: "kalem:confluence-open-attachment",
	confluenceDownloadAttachment: "kalem:confluence-download-attachment",
	confluenceDeleteAttachment: "kalem:confluence-delete-attachment",
	jiraAccount: "kalem:jira-account",
	jiraConnect: "kalem:jira-connect",
	jiraDisconnect: "kalem:jira-disconnect",
	jiraBugAlerts: "kalem:jira-bug-alerts",
	jiraBugSeen: "kalem:jira-bug-seen",
	jiraBugOpen: "kalem:jira-bug-open",
	jiraSuggestedSite: "kalem:jira-suggested-site",
	jiraIssue: "kalem:jira-issue",
	jiraSearch: "kalem:jira-search",
	jiraWorklogContext: "kalem:jira-worklog-context",
	jiraTransitions: "kalem:jira-transitions",
	jiraTransition: "kalem:jira-transition",
	jiraDevelopment: "kalem:jira-development",
	jiraDevelopmentDetail: "kalem:jira-development-detail",
	jiraLogWork: "kalem:jira-log-work",
	jiraAssignableUsers: "kalem:jira-assignable-users",
	jiraAssign: "kalem:jira-assign",
	jiraMentionUsers: "kalem:jira-mention-users",
	jiraSprints: "kalem:jira-sprints",
	jiraMoveToSprint: "kalem:jira-move-to-sprint",
	jiraFieldOptions: "kalem:jira-field-options",
	jiraSetField: "kalem:jira-set-field",
	jiraUpdateLabels: "kalem:jira-update-labels",
	jiraSetDescription: "kalem:jira-set-description",
	jiraLabelSuggestions: "kalem:jira-label-suggestions",
	jiraAddComment: "kalem:jira-add-comment",
	jiraUploadAttachment: "kalem:jira-upload-attachment",
	chooseSavePath: "kalem:choose-save-path",
	writeDocument: "kalem:write-document",
	reloadDocument: "kalem:reload-document",
	reportState: "kalem:report-state",
	tabActivated: "kalem:tab-activated",
	titleBarColors: "kalem:title-bar-colors",
	systemAccent: "kalem:system-accent",
	assistantActivity: "kalem:assistant-activity",
	assistantAttention: "kalem:assistant-attention",
	assistantCheckpoint: "kalem:assistant-checkpoint",
	confirmCloseTab: "kalem:confirm-close-tab",
	tabClosed: "kalem:tab-closed",
	answerSave: "kalem:answer-save",
	answerSession: "kalem:answer-session",
	writeImage: "kalem:write-image",
	pickImages: "kalem:pick-images",
	pickAttachments: "kalem:pick-attachments",
	attachPaths: "kalem:attach-paths",
	writeDraft: "kalem:write-draft",
	deleteDraft: "kalem:delete-draft",
	writeHtml: "kalem:write-html",
	writeDocx: "kalem:write-docx",
	writeConfluence: "kalem:write-confluence",
	updateSettings: "kalem:update-settings",
	clipboard: "kalem:clipboard",
	openLink: "kalem:open-link",
	showFileMenu: "kalem:show-file-menu",
	showTabMenu: "kalem:show-tab-menu",
	showCaseMenu: "kalem:show-case-menu",
	moveTabToWindow: "kalem:move-tab-to-window",
	tabMoved: "kalem:tab-moved",
	tabMenu: "kalem:tab-menu",
	command: "kalem:command",
	document: "kalem:document",
	activateTab: "kalem:activate-tab",
	saveRequest: "kalem:save-request",
	sessionRequest: "kalem:session-request",
	settings: "kalem:settings",
	profiles: "kalem:profiles",
	getProfiles: "kalem:get-profiles",
	switchProfile: "kalem:switch-profile",
	saveProfile: "kalem:save-profile",
	deleteProfile: "kalem:delete-profile",
	profilesOffered: "kalem:profiles-offered",
	pickProfileFolders: "kalem:pick-profile-folders",
	setSettingOwn: "kalem:set-setting-own",
	externalChange: "kalem:external-change",
	getWorkspace: "kalem:get-workspace",
	openFolder: "kalem:open-folder",
	closeFolder: "kalem:close-folder",
	searchWorkspace: "kalem:search-workspace",
	findInFiles: "kalem:find-in-files",
	replaceInFiles: "kalem:replace-in-files",
	undoReplaceInFiles: "kalem:undo-replace-in-files",
	followSymbol: "kalem:follow-symbol",
	previewFile: "kalem:preview-file",
	workspaceFiles: "kalem:workspace-files",
	workspaceHeadings: "kalem:workspace-headings",
	createInWorkspace: "kalem:create-in-workspace",
	renameInWorkspace: "kalem:rename-in-workspace",
	moveInWorkspace: "kalem:move-in-workspace",
	trashInWorkspace: "kalem:trash-in-workspace",
	revealInFolder: "kalem:reveal-in-folder",
	openWithSystem: "kalem:open-with-system",
	documentMoved: "kalem:document-moved",
	relink: "kalem:relink",
	workspaceChange: "kalem:workspace-change",
	listVersions: "kalem:list-versions",
	readVersion: "kalem:read-version",
	assistantStatus: "kalem:assistant-status",
	assistantConfig: "kalem:assistant-config",
	assistantConfigure: "kalem:assistant-configure",
	assistantSetModel: "kalem:assistant-set-model",
	assistantModels: "kalem:assistant-models",
	assistantUsage: "kalem:assistant-usage",
	assistantToolCatalog: "kalem:assistant-tool-catalog",
	assistantModeExport: "kalem:assistant-mode-export",
	assistantModeImport: "kalem:assistant-mode-import",
	memoryExport: "kalem:memory-export",
	memoryImport: "kalem:memory-import",
	assistantLocate: "kalem:assistant-locate",
	assistantUsePath: "kalem:assistant-use-path",
	assistantSearch: "kalem:assistant-search",
	assistantUseFound: "kalem:assistant-use-found",
	assistantSearchReport: "kalem:assistant-search-report",
	assistantChats: "kalem:assistant-chats",
	assistantChat: "kalem:assistant-chat",
	assistantSaveChat: "kalem:assistant-save-chat",
	assistantDeleteChat: "kalem:assistant-delete-chat",
	assistantAsk: "kalem:assistant-ask",
	assistantStop: "kalem:assistant-stop",
	assistantSteer: "kalem:assistant-steer",
	assistantUnsteer: "kalem:assistant-unsteer",
	assistantRetryCheck: "kalem:assistant-retry-check",
	assistantPickSources: "kalem:assistant-pick-sources",
	assistantApplyEdit: "kalem:assistant-apply-edit",
	assistantEditPath: "kalem:assistant-edit-path",
	assistantEvent: "kalem:assistant-event",
	assistantApproval: "kalem:assistant-approval",
	templates: "kalem:templates",
	extensions: "kalem:extensions",
	extensionMarket: "kalem:extension-market",
	extensionMarketPick: "kalem:extension-market-pick",
	extensionPick: "kalem:extension-pick",
	extensionInstall: "kalem:extension-install",
	extensionUpdateAll: "kalem:extension-update-all",
	extensionUninstall: "kalem:extension-uninstall",
	extensionSetEnabled: "kalem:extension-set-enabled",
	extensionRestart: "kalem:extension-restart",
	extensionSetSetting: "kalem:extension-set-setting",
	extensionSetSecret: "kalem:extension-set-secret",
	extensionDevTools: "kalem:extension-dev-tools",
	extensionsChanged: "kalem:extensions-changed",
	extensionUiCall: "kalem:extension-ui-call",
	extensionUiMessage: "kalem:extension-ui-message",
	extensionShowPane: "kalem:extension-show-pane",
	extensionOpenSettings: "kalem:extension-open-settings",
	extensionOpenEditor: "kalem:extension-open-editor",
	extensionCloseEditor: "kalem:extension-close-editor",
	extensionSettingsChanged: "kalem:extension-settings-changed",
	extensionWorkspaceChanged: "kalem:extension-workspace-changed",
	updateState: "kalem:update-state",
	showUpdate: "kalem:show-update",
	extensionReferences: "kalem:extension-references",
	extensionReference: "kalem:extension-reference",
	extensionPickLink: "kalem:extension-pick-link",
	extensionLinkPicked: "kalem:extension-link-picked",
	extensionOpenLink: "kalem:extension-open-link",
	extensionStatusItems: "kalem:extension-status-items",
	extensionRunCommand: "kalem:extension-run-command",
	specStatus: "kalem:spec-status",
	localNotes: "kalem:local-notes",
	setLocalNotes: "kalem:set-local-notes",
	templateNew: "kalem:template-new",
	templateText: "kalem:template-text",
	templateOpen: "kalem:template-open",
	templateCopy: "kalem:template-copy",
	templateDelete: "kalem:template-delete",
	templateSave: "kalem:template-save",
	templateImport: "kalem:template-import",
	assistantApprove: "kalem:assistant-approve",
	assistantToolCall: "kalem:assistant-tool-call",
	assistantToolResult: "kalem:assistant-tool-result",
	assistantForgetPermissions: "kalem:assistant-forget-permissions",
	environmentSecrets: "kalem:environment-secrets",
	environmentSetSecret: "kalem:environment-set-secret",
	environmentForget: "kalem:environment-forget",
	assistantCompact: "kalem:assistant-compact",
	assistantCliCommands: "kalem:assistant-cli-commands",
	mcpListTools: "kalem:mcp-list-tools",
	mcpFindCommand: "kalem:mcp-find-command",
	setDebugMode: "kalem:set-debug-mode",
	copilotAccount: "kalem:copilot-account",
	copilotLoginBegin: "kalem:copilot-login-begin",
	copilotLoginWait: "kalem:copilot-login-wait",
	copilotLoginCancel: "kalem:copilot-login-cancel",
	copilotLogout: "kalem:copilot-logout",
	proxyAccount: "kalem:proxy-account",
	proxySetLogin: "kalem:proxy-set-login",
	proxyTest: "kalem:proxy-test",
	debugMode: "kalem:debug-mode",
	networkLog: "kalem:network-log",
	networkEntry: "kalem:network-entry",
	networkRecord: "kalem:network-record",
	networkClear: "kalem:network-clear",
	networkExport: "kalem:network-export",
	networkEvent: "kalem:network-event",
} as const;
