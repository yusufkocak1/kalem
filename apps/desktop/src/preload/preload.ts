import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
	AssistantToolCall,
	Command,
	KalemBridge,
	Settings,
	TabDocument,
} from "../shared/bridge.js";
import { CHANNEL } from "../shared/bridge.js";
import type { ClaudeEvent } from "../shared/claude.js";
import type { Rename } from "../shared/moved-links.js";
import type { NetworkEvent } from "../shared/network.js";
import type { ProfilesState } from "../shared/profiles.js";
import type { ApprovalRequest } from "../shared/tool-protocol.js";

function listen<Args extends unknown[]>(
	channel: string,
	handler: (...args: Args) => void,
): () => void {
	const wrapped = (_event: Electron.IpcRendererEvent, ...args: unknown[]): void =>
		handler(...(args as Args));
	ipcRenderer.on(channel, wrapped);
	return () => {
		ipcRenderer.removeListener(channel, wrapped);
	};
}

// `ipcRenderer` itself is never exposed: the page can only call these functions.
const bridge: KalemBridge = {
	getStartup: () => ipcRenderer.invoke(CHANNEL.getStartup),

	newWindow: () => ipcRenderer.send(CHANNEL.newWindow),
	newTab: () => ipcRenderer.send(CHANNEL.newTab),
	showOpenDialog: () => ipcRenderer.invoke(CHANNEL.showOpenDialog),
	openPath: (path) => ipcRenderer.invoke(CHANNEL.openPath, path),
	recentFiles: () => ipcRenderer.invoke(CHANNEL.recentFiles),
	paletteCommands: () => ipcRenderer.invoke(CHANNEL.paletteCommands),
	shortcuts: () => ipcRenderer.invoke(CHANNEL.shortcuts),
	recordShortcut: (on) => ipcRenderer.send(CHANNEL.recordShortcut, on),
	settingsExport: () => ipcRenderer.invoke(CHANNEL.settingsExport),
	settingsImport: () => ipcRenderer.invoke(CHANNEL.settingsImport),
	runPaletteCommand: (id) => ipcRenderer.send(CHANNEL.runPaletteCommand, id),
	importWord: () => ipcRenderer.invoke(CHANNEL.importWord),
	importConfluence: () => ipcRenderer.invoke(CHANNEL.importConfluence),
	confluenceAccount: () => ipcRenderer.invoke(CHANNEL.confluenceAccount),
	confluenceConnect: (login) => ipcRenderer.invoke(CHANNEL.confluenceConnect, login),
	confluenceDisconnect: () => ipcRenderer.invoke(CHANNEL.confluenceDisconnect),
	confluenceSpaces: () => ipcRenderer.invoke(CHANNEL.confluenceSpaces),
	confluenceTree: (parent) => ipcRenderer.invoke(CHANNEL.confluenceTree, parent),
	confluenceCreatePage: (request) => ipcRenderer.invoke(CHANNEL.confluenceCreatePage, request),
	confluenceMovePage: (pageId, target, position) =>
		ipcRenderer.invoke(CHANNEL.confluenceMovePage, pageId, target, position),
	confluencePublish: (tabId, request) =>
		ipcRenderer.invoke(CHANNEL.confluencePublish, tabId, request),
	confluenceFind: (request) => ipcRenderer.invoke(CHANNEL.confluenceFind, request),
	confluenceAtom: (tabId, xml) => ipcRenderer.invoke(CHANNEL.confluenceAtom, tabId, xml),
	confluenceUsers: (query) => ipcRenderer.invoke(CHANNEL.confluenceUsers, query),
	confluenceJiraServer: () => ipcRenderer.invoke(CHANNEL.confluenceJiraServer),
	jiraAccount: () => ipcRenderer.invoke(CHANNEL.jiraAccount),
	jiraConnect: (login) => ipcRenderer.invoke(CHANNEL.jiraConnect, login),
	jiraDisconnect: () => ipcRenderer.invoke(CHANNEL.jiraDisconnect),
	jiraBugAlerts: () => ipcRenderer.invoke(CHANNEL.jiraBugAlerts),
	jiraBugSeen: (keys) => ipcRenderer.send(CHANNEL.jiraBugSeen, keys),
	onJiraBugAlerts: (handler) => listen<[string[]]>(CHANNEL.jiraBugAlerts, handler),
	onJiraBugOpen: (handler) => listen<[string | null]>(CHANNEL.jiraBugOpen, handler),
	jiraSuggestedSite: () => ipcRenderer.invoke(CHANNEL.jiraSuggestedSite),
	jiraIssue: (key) => ipcRenderer.invoke(CHANNEL.jiraIssue, key),
	jiraSearch: (query, next) => ipcRenderer.invoke(CHANNEL.jiraSearch, query, next),
	jiraWorklogContext: (key) => ipcRenderer.invoke(CHANNEL.jiraWorklogContext, key),
	jiraTransitions: (key) => ipcRenderer.invoke(CHANNEL.jiraTransitions, key),
	jiraTransition: (key, id, values) => ipcRenderer.invoke(CHANNEL.jiraTransition, key, id, values),
	jiraDevelopment: (issueId) => ipcRenderer.invoke(CHANNEL.jiraDevelopment, issueId),
	jiraDevelopmentDetail: (issueId, kind) =>
		ipcRenderer.invoke(CHANNEL.jiraDevelopmentDetail, issueId, kind),
	jiraLogWork: (key, entry) => ipcRenderer.invoke(CHANNEL.jiraLogWork, key, entry),
	jiraAssignableUsers: (key, query) => ipcRenderer.invoke(CHANNEL.jiraAssignableUsers, key, query),
	jiraAssign: (key, userId) => ipcRenderer.invoke(CHANNEL.jiraAssign, key, userId),
	jiraMentionUsers: (query) => ipcRenderer.invoke(CHANNEL.jiraMentionUsers, query),
	jiraSprints: (key, boardId) => ipcRenderer.invoke(CHANNEL.jiraSprints, key, boardId),
	jiraMoveToSprint: (key, sprintId) => ipcRenderer.invoke(CHANNEL.jiraMoveToSprint, key, sprintId),
	jiraFieldOptions: (key, field) => ipcRenderer.invoke(CHANNEL.jiraFieldOptions, key, field),
	jiraSetField: (key, field, option) =>
		ipcRenderer.invoke(CHANNEL.jiraSetField, key, field, option),
	jiraUpdateLabels: (key, add, remove) =>
		ipcRenderer.invoke(CHANNEL.jiraUpdateLabels, key, add, remove),
	jiraSetDescription: (key, value) => ipcRenderer.invoke(CHANNEL.jiraSetDescription, key, value),
	jiraLabelSuggestions: (query) => ipcRenderer.invoke(CHANNEL.jiraLabelSuggestions, query),
	jiraAddComment: (key, wiki) => ipcRenderer.invoke(CHANNEL.jiraAddComment, key, wiki),
	jiraUploadAttachment: (key, file) => ipcRenderer.invoke(CHANNEL.jiraUploadAttachment, key, file),
	confluenceAncestors: (pageId) => ipcRenderer.invoke(CHANNEL.confluenceAncestors, pageId),
	confluenceVersions: (pageId, site) =>
		ipcRenderer.invoke(CHANNEL.confluenceVersions, pageId, site),
	confluenceVersion: (pageId, version, site) =>
		ipcRenderer.invoke(CHANNEL.confluenceVersion, pageId, version, site),
	confluenceSearch: (query, spaceKey) =>
		ipcRenderer.invoke(CHANNEL.confluenceSearch, query, spaceKey),
	confluenceOpenPage: (pageId) => ipcRenderer.invoke(CHANNEL.confluenceOpenPage, pageId),
	confluenceReloadPage: (tabId) => ipcRenderer.invoke(CHANNEL.confluenceReloadPage, tabId),
	confluenceLatestPage: (tabId) => ipcRenderer.invoke(CHANNEL.confluenceLatestPage, tabId),
	confluenceRebasePage: (tabId, version) =>
		ipcRenderer.invoke(CHANNEL.confluenceRebasePage, tabId, version),
	confluenceSavePage: (tabId, request) =>
		ipcRenderer.invoke(CHANNEL.confluenceSavePage, tabId, request),
	confluenceAttachImage: (tabId, image) =>
		ipcRenderer.invoke(CHANNEL.confluenceAttachImage, tabId, image),
	confluenceAttachments: (tabId) => ipcRenderer.invoke(CHANNEL.confluenceAttachments, tabId),
	confluenceWriteDiagram: (tabId, diagram) =>
		ipcRenderer.invoke(CHANNEL.confluenceWriteDiagram, tabId, diagram),
	writeDiagram: (documentPath, diagram) =>
		ipcRenderer.invoke(CHANNEL.writeDiagram, documentPath, diagram),
	confluenceUploadFiles: (tabId, paths) =>
		ipcRenderer.invoke(CHANNEL.confluenceUploadFiles, tabId, paths),
	confluenceOpenAttachment: (tabId, name) =>
		ipcRenderer.invoke(CHANNEL.confluenceOpenAttachment, tabId, name),
	confluenceDownloadAttachment: (tabId, name) =>
		ipcRenderer.invoke(CHANNEL.confluenceDownloadAttachment, tabId, name),
	confluenceDeleteAttachment: (tabId, attachment) =>
		ipcRenderer.invoke(CHANNEL.confluenceDeleteAttachment, tabId, attachment),
	chooseSavePath: (tabId, suggestedName, kind) =>
		ipcRenderer.invoke(CHANNEL.chooseSavePath, tabId, suggestedName, kind),
	writeDocument: (tabId, path, text, format) =>
		ipcRenderer.invoke(CHANNEL.writeDocument, tabId, path, text, format),
	reloadDocument: (tabId) => ipcRenderer.invoke(CHANNEL.reloadDocument, tabId),
	reportState: (tabId, state) => ipcRenderer.send(CHANNEL.reportState, tabId, state),
	tabActivated: (tabId) => ipcRenderer.send(CHANNEL.tabActivated, tabId),
	assistantActivity: (busy) => ipcRenderer.send(CHANNEL.assistantActivity, busy),
	assistantAttention: (text) => ipcRenderer.send(CHANNEL.assistantAttention, text),
	assistantCheckpoint: (tabId, text) => ipcRenderer.send(CHANNEL.assistantCheckpoint, tabId, text),
	titleBarColors: (color, symbolColor) =>
		ipcRenderer.send(CHANNEL.titleBarColors, color, symbolColor),
	onSystemAccent: (handler) => listen<[string | null]>(CHANNEL.systemAccent, handler),
	confirmCloseTab: (tabId) => ipcRenderer.invoke(CHANNEL.confirmCloseTab, tabId),
	tabClosed: (tabId) => ipcRenderer.send(CHANNEL.tabClosed, tabId),
	answerSave: (tabId, saved) => ipcRenderer.send(CHANNEL.answerSave, tabId, saved),

	writeImage: (documentPath, image) => ipcRenderer.invoke(CHANNEL.writeImage, documentPath, image),
	pickImages: () => ipcRenderer.invoke(CHANNEL.pickImages),
	pickAttachments: (documentPath) => ipcRenderer.invoke(CHANNEL.pickAttachments, documentPath),
	attachPaths: (documentPath, paths) =>
		ipcRenderer.invoke(CHANNEL.attachPaths, documentPath, paths),

	writeDraft: (tabId, request) => ipcRenderer.invoke(CHANNEL.writeDraft, tabId, request),
	deleteDraft: (tabId) => ipcRenderer.invoke(CHANNEL.deleteDraft, tabId),

	writeHtml: (suggestedName, html) => ipcRenderer.invoke(CHANNEL.writeHtml, suggestedName, html),
	writeDocx: (tabId, suggestedName, markdown) =>
		ipcRenderer.invoke(CHANNEL.writeDocx, tabId, suggestedName, markdown),
	writeConfluence: (suggestedName, text, format) =>
		ipcRenderer.invoke(CHANNEL.writeConfluence, suggestedName, text, format),

	updateSettings: (patch) => ipcRenderer.send(CHANNEL.updateSettings, patch),
	clipboard: (action) => ipcRenderer.send(CHANNEL.clipboard, action),
	openLink: (href) => ipcRenderer.send(CHANNEL.openLink, href),
	showFileMenu: (x, y) => ipcRenderer.send(CHANNEL.showFileMenu, x, y),
	showTabMenu: (tabId, x, y) => ipcRenderer.send(CHANNEL.showTabMenu, tabId, x, y),
	showCaseMenu: (x, y) => ipcRenderer.send(CHANNEL.showCaseMenu, x, y),
	moveTabToWindow: (tabId, tab, at) => ipcRenderer.send(CHANNEL.moveTabToWindow, tabId, tab, at),
	onTabMoved: (handler) => listen<[string]>(CHANNEL.tabMoved, handler),
	onTabMenu: (handler) => listen<[string, "beside" | "move" | "close"]>(CHANNEL.tabMenu, handler),
	pathForFile: (file) => webUtils.getPathForFile(file),

	onCommand: (handler) => listen<[Command]>(CHANNEL.command, handler),
	onDocument: (handler) => listen<[TabDocument]>(CHANNEL.document, handler),
	onDocumentMoved: (handler) => listen<[string, string]>(CHANNEL.documentMoved, handler),
	onRelink: (handler) => listen<[string, string, readonly Rename[]]>(CHANNEL.relink, handler),
	onActivateTab: (handler) => listen<[string]>(CHANNEL.activateTab, handler),
	onSaveRequest: (handler) => listen<[string]>(CHANNEL.saveRequest, handler),
	onSessionRequest: (handler) =>
		listen<[]>(CHANNEL.sessionRequest, () => {
			let snapshot: unknown = null;
			try {
				snapshot = handler();
			} catch {
				// The main process closes with what it knows.
			}
			ipcRenderer.send(CHANNEL.answerSession, snapshot);
		}),
	onSettings: (handler) => listen<[Settings]>(CHANNEL.settings, handler),
	getProfiles: () => ipcRenderer.invoke(CHANNEL.getProfiles),
	switchProfile: (id) => ipcRenderer.send(CHANNEL.switchProfile, id),
	saveProfile: (input) => ipcRenderer.invoke(CHANNEL.saveProfile, input),
	deleteProfile: (id) => ipcRenderer.send(CHANNEL.deleteProfile, id),
	profilesOffered: () => ipcRenderer.send(CHANNEL.profilesOffered),
	pickProfileFolders: () => ipcRenderer.invoke(CHANNEL.pickProfileFolders),
	setSettingOwn: (key, own) => ipcRenderer.send(CHANNEL.setSettingOwn, key, own),
	onProfiles: (handler) => listen<[ProfilesState]>(CHANNEL.profiles, handler),
	onExternalChange: (handler) => listen<[string, number]>(CHANNEL.externalChange, handler),
	getWorkspace: () => ipcRenderer.invoke(CHANNEL.getWorkspace),
	openFolder: () => ipcRenderer.invoke(CHANNEL.openFolder),
	closeFolder: (path) => ipcRenderer.send(CHANNEL.closeFolder, path),
	searchWorkspace: (query) => ipcRenderer.invoke(CHANNEL.searchWorkspace, query),
	findInFiles: (query) => ipcRenderer.invoke(CHANNEL.findInFiles, query),
	replaceInFiles: (query, replacement, target, continues) =>
		ipcRenderer.invoke(CHANNEL.replaceInFiles, query, replacement, target, continues),
	undoReplaceInFiles: () => ipcRenderer.invoke(CHANNEL.undoReplaceInFiles),
	followSymbol: (query) => ipcRenderer.invoke(CHANNEL.followSymbol, query),
	previewFile: (path, line) => ipcRenderer.invoke(CHANNEL.previewFile, path, line),
	workspaceFiles: () => ipcRenderer.invoke(CHANNEL.workspaceFiles),
	workspaceHeadings: () => ipcRenderer.invoke(CHANNEL.workspaceHeadings),
	createInWorkspace: (parent, name, kind) =>
		ipcRenderer.invoke(CHANNEL.createInWorkspace, parent, name, kind),
	renameInWorkspace: (path, name) => ipcRenderer.invoke(CHANNEL.renameInWorkspace, path, name),
	moveInWorkspace: (path, folder) => ipcRenderer.invoke(CHANNEL.moveInWorkspace, path, folder),
	trashInWorkspace: (path) => ipcRenderer.invoke(CHANNEL.trashInWorkspace, path),
	revealInFolder: (path) => ipcRenderer.send(CHANNEL.revealInFolder, path),
	openWithSystem: (path) => ipcRenderer.invoke(CHANNEL.openWithSystem, path),
	onWorkspaceChange: (handler) => listen<[]>(CHANNEL.workspaceChange, handler),
	listVersions: (tabId) => ipcRenderer.invoke(CHANNEL.listVersions, tabId),
	readVersion: (tabId, id) => ipcRenderer.invoke(CHANNEL.readVersion, tabId, id),
	assistantStatus: (refresh) => ipcRenderer.invoke(CHANNEL.assistantStatus, refresh === true),
	assistantConfig: () => ipcRenderer.invoke(CHANNEL.assistantConfig),
	assistantConfigure: (update) => ipcRenderer.invoke(CHANNEL.assistantConfigure, update),
	assistantSetModel: (model) => ipcRenderer.invoke(CHANNEL.assistantSetModel, model),
	assistantToolCatalog: () => ipcRenderer.invoke(CHANNEL.assistantToolCatalog),
	assistantModeExport: (which) => ipcRenderer.invoke(CHANNEL.assistantModeExport, which),
	assistantModeImport: () => ipcRenderer.invoke(CHANNEL.assistantModeImport),
	memoryExport: (withEnvironments) => ipcRenderer.invoke(CHANNEL.memoryExport, withEnvironments),
	memoryImport: () => ipcRenderer.invoke(CHANNEL.memoryImport),
	assistantModels: (request) => ipcRenderer.invoke(CHANNEL.assistantModels, request),
	assistantUsage: (request) => ipcRenderer.invoke(CHANNEL.assistantUsage, request),
	assistantLocate: () => ipcRenderer.invoke(CHANNEL.assistantLocate),
	assistantUsePath: (path) => ipcRenderer.invoke(CHANNEL.assistantUsePath, path),
	assistantSearch: () => ipcRenderer.invoke(CHANNEL.assistantSearch),
	assistantUseFound: (path) => ipcRenderer.invoke(CHANNEL.assistantUseFound, path),
	assistantSearchReport: () => ipcRenderer.invoke(CHANNEL.assistantSearchReport),
	assistantChats: () => ipcRenderer.invoke(CHANNEL.assistantChats),
	assistantChat: (id) => ipcRenderer.invoke(CHANNEL.assistantChat, id),
	assistantSaveChat: (chat) => ipcRenderer.invoke(CHANNEL.assistantSaveChat, chat),
	assistantDeleteChat: (id) => ipcRenderer.invoke(CHANNEL.assistantDeleteChat, id),
	assistantAsk: (request) => ipcRenderer.invoke(CHANNEL.assistantAsk, request),
	assistantStop: (chatId) => ipcRenderer.invoke(CHANNEL.assistantStop, chatId),
	assistantSteer: (chatId, id, text) =>
		ipcRenderer.invoke(CHANNEL.assistantSteer, chatId, id, text),
	assistantUnsteer: (chatId, id) => ipcRenderer.invoke(CHANNEL.assistantUnsteer, chatId, id),
	assistantRetryCheck: (review, index) =>
		ipcRenderer.invoke(CHANNEL.assistantRetryCheck, review, index),
	assistantPickSources: (kind) => ipcRenderer.invoke(CHANNEL.assistantPickSources, kind),
	assistantApplyEdit: (id) => ipcRenderer.invoke(CHANNEL.assistantApplyEdit, id),
	assistantEditPath: (id) => ipcRenderer.invoke(CHANNEL.assistantEditPath, id),
	onAssistantEvent: (handler) => listen<[string, ClaudeEvent]>(CHANNEL.assistantEvent, handler),
	setDebugMode: (on) => ipcRenderer.invoke(CHANNEL.setDebugMode, on),
	copilotAccount: () => ipcRenderer.invoke(CHANNEL.copilotAccount),
	copilotLoginBegin: () => ipcRenderer.invoke(CHANNEL.copilotLoginBegin),
	copilotLoginWait: () => ipcRenderer.invoke(CHANNEL.copilotLoginWait),
	copilotLoginCancel: () => ipcRenderer.invoke(CHANNEL.copilotLoginCancel),
	copilotLogout: () => ipcRenderer.invoke(CHANNEL.copilotLogout),
	proxyAccount: () => ipcRenderer.invoke(CHANNEL.proxyAccount),
	proxySetLogin: (login) => ipcRenderer.invoke(CHANNEL.proxySetLogin, login),
	proxyTest: () => ipcRenderer.invoke(CHANNEL.proxyTest),
	onDebugMode: (handler) => listen<[boolean]>(CHANNEL.debugMode, handler),
	networkLog: () => ipcRenderer.invoke(CHANNEL.networkLog),
	networkEntry: (id) => ipcRenderer.invoke(CHANNEL.networkEntry, id),
	networkRecord: (on) => ipcRenderer.invoke(CHANNEL.networkRecord, on),
	networkClear: () => ipcRenderer.invoke(CHANNEL.networkClear),
	networkExport: () => ipcRenderer.invoke(CHANNEL.networkExport),
	onNetworkEvent: (handler) => listen<[NetworkEvent]>(CHANNEL.networkEvent, handler),
	assistantApprove: (id, answer) => ipcRenderer.invoke(CHANNEL.assistantApprove, id, answer),
	assistantToolResult: (id, answer) => ipcRenderer.invoke(CHANNEL.assistantToolResult, id, answer),
	assistantForgetPermissions: () => ipcRenderer.invoke(CHANNEL.assistantForgetPermissions),
	environmentSecrets: (environment) => ipcRenderer.invoke(CHANNEL.environmentSecrets, environment),
	environmentSetSecret: (environment, name, value) =>
		ipcRenderer.invoke(CHANNEL.environmentSetSecret, environment, name, value),
	environmentForget: (environment) => ipcRenderer.invoke(CHANNEL.environmentForget, environment),
	assistantCompact: (sessionId) => ipcRenderer.invoke(CHANNEL.assistantCompact, sessionId),
	assistantCliCommands: (folders) => ipcRenderer.invoke(CHANNEL.assistantCliCommands, folders),
	mcpListTools: (server) => ipcRenderer.invoke(CHANNEL.mcpListTools, server),
	mcpFindCommand: (command) => ipcRenderer.invoke(CHANNEL.mcpFindCommand, command),
	templates: () => ipcRenderer.invoke(CHANNEL.templates),
	specStatus: (name, text) => ipcRenderer.invoke(CHANNEL.specStatus, name, text),
	localNotes: (key) => ipcRenderer.invoke(CHANNEL.localNotes, key),
	setLocalNotes: (key, notes) => ipcRenderer.invoke(CHANNEL.setLocalNotes, key, notes),
	templateNew: (id) => ipcRenderer.invoke(CHANNEL.templateNew, id),
	templateText: (id, title) => ipcRenderer.invoke(CHANNEL.templateText, id, title),
	templateOpen: (id) => ipcRenderer.invoke(CHANNEL.templateOpen, id),
	templateCopy: (id) => ipcRenderer.invoke(CHANNEL.templateCopy, id),
	templateDelete: (id) => ipcRenderer.invoke(CHANNEL.templateDelete, id),
	templateSave: (request) => ipcRenderer.invoke(CHANNEL.templateSave, request),
	templateImport: () => ipcRenderer.invoke(CHANNEL.templateImport),
	extensions: () => ipcRenderer.invoke(CHANNEL.extensions),
	extensionMarket: (force) => ipcRenderer.invoke(CHANNEL.extensionMarket, force),
	extensionMarketPick: (registry, id) =>
		ipcRenderer.invoke(CHANNEL.extensionMarketPick, registry, id),
	extensionPick: () => ipcRenderer.invoke(CHANNEL.extensionPick),
	extensionInstall: (token) => ipcRenderer.invoke(CHANNEL.extensionInstall, token),
	extensionUpdateAll: () => ipcRenderer.invoke(CHANNEL.extensionUpdateAll),
	extensionUninstall: (id) => ipcRenderer.invoke(CHANNEL.extensionUninstall, id),
	extensionSetEnabled: (id, enabled) =>
		ipcRenderer.invoke(CHANNEL.extensionSetEnabled, id, enabled),
	extensionRestart: (id) => ipcRenderer.invoke(CHANNEL.extensionRestart, id),
	extensionSetSetting: (id, key, value) =>
		ipcRenderer.invoke(CHANNEL.extensionSetSetting, id, key, value),
	extensionSetSecret: (id, key, value) =>
		ipcRenderer.invoke(CHANNEL.extensionSetSecret, id, key, value),
	extensionDevTools: (id) => ipcRenderer.invoke(CHANNEL.extensionDevTools, id),
	onExtensionsChanged: (handler) => listen(CHANNEL.extensionsChanged, handler),
	extensionUiCall: (id, name, input) =>
		ipcRenderer.invoke(CHANNEL.extensionUiCall, id, name, input),
	onExtensionUiMessage: (handler) => listen(CHANNEL.extensionUiMessage, handler),
	onExtensionOpenSettings: (handler) => listen(CHANNEL.extensionOpenSettings, handler),
	onExtensionShowPane: (handler) => listen(CHANNEL.extensionShowPane, handler),
	onExtensionOpenEditor: (handler) => listen(CHANNEL.extensionOpenEditor, handler),
	onExtensionCloseEditor: (handler) => listen(CHANNEL.extensionCloseEditor, handler),
	onExtensionSettingsChanged: (handler) => listen(CHANNEL.extensionSettingsChanged, handler),
	onExtensionWorkspaceChanged: (handler) => listen(CHANNEL.extensionWorkspaceChanged, handler),
	updateState: () => ipcRenderer.invoke(CHANNEL.updateState),
	onUpdateState: (handler) => listen(CHANNEL.updateState, handler),
	showUpdate: () => ipcRenderer.send(CHANNEL.showUpdate),
	extensionReferences: (query) => ipcRenderer.invoke(CHANNEL.extensionReferences, query),
	onExtensionReference: (handler) => listen(CHANNEL.extensionReference, handler),
	onExtensionPickLink: (handler) => listen(CHANNEL.extensionPickLink, handler),
	extensionLinkPicked: (id, item) => ipcRenderer.send(CHANNEL.extensionLinkPicked, id, item),
	onExtensionOpenLink: (handler) => listen(CHANNEL.extensionOpenLink, handler),
	extensionStatusItems: () => ipcRenderer.invoke(CHANNEL.extensionStatusItems),
	onExtensionStatusItems: (handler) => listen(CHANNEL.extensionStatusItems, handler),
	extensionRunCommand: (id, command) => ipcRenderer.send(CHANNEL.extensionRunCommand, id, command),
	onAssistantApproval: (handler) => listen<[ApprovalRequest]>(CHANNEL.assistantApproval, handler),
	onAssistantToolCall: (handler) => listen<[AssistantToolCall]>(CHANNEL.assistantToolCall, handler),
};

contextBridge.exposeInMainWorld("kalem", bridge);
