import { parse } from "@kalem-editor/core";
import { renderToDOM } from "@kalem-editor/viewer";
import type { AssistantAction, DocumentAction } from "../shared/actions.js";
import { commandLabel, isDocumentAction } from "../shared/actions.js";
import { suggestionsFor } from "../shared/assistant-suggestions.js";
import type {
	AssistantPlace,
	AssistantStatus,
	Command,
	ExtensionReferenceItem,
	KalemBridge,
	Settings,
} from "../shared/bridge.js";
import { clampAssistantWidth, DEFAULT_SETTINGS, MIN_ASSISTANT_WIDTH } from "../shared/bridge.js";
import type { ChatSummary, SteeredText, StoredChat, StoredMessage } from "../shared/chats.js";
import { chatTitle, historyOf } from "../shared/chats.js";
import type {
	CheckProgress,
	ClaudeEvent,
	ContextDiagram,
	PlanStep,
	PromptImage,
	ProposedEdit,
	ReplyDiagram,
	ReplyPart,
	TeamGraph,
	TeamMessage,
} from "../shared/claude.js";
import { composePrompt, lineDiff, MAX_PROMPT_IMAGES, splitReply } from "../shared/claude.js";
import { withoutRequests as withoutLookups } from "../shared/confluence-tool.js";
import type { CustomMode } from "../shared/custom-modes.js";
import { isCustomModeId } from "../shared/custom-modes.js";
import { diagramSvg, svgMarkup } from "../shared/diagram.js";
import { findHeading, outlineOf, outlineText } from "../shared/document-outline.js";
import type { Finding, FindingEdit } from "../shared/findings.js";
import {
	addToQuestions,
	hasQuestions,
	hasSection,
	noteBlock,
	questionLine,
	revertFindingEdit,
	sectionHeading,
	withNoteAfter,
	withSections,
} from "../shared/findings.js";
import type { Lang, Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { literalMath, mathSpans } from "../shared/inline-math.js";
import type { MemoryCard } from "../shared/memory.js";
import { holdsSecret } from "../shared/memory.js";
import type { ModeSettings } from "../shared/mode-config.js";
import { resolveMode } from "../shared/mode-config.js";
import { detectMode } from "../shared/mode-detect.js";
import type { ModelOption } from "../shared/models.js";
import { claudeModelName } from "../shared/models.js";
import type { ModeChoice } from "../shared/modes.js";
import { customModeOf, isMode, MODE_HINTS, MODE_LABELS, MODES } from "../shared/modes.js";
import type { OrchestrationSettings, Playbook } from "../shared/orchestration.js";
import {
	AUTO_TEAM,
	isTeamChoice,
	resolvePlaybooks,
	sampleNamesOf,
	TEAM_PREFIX,
	teamOf,
} from "../shared/orchestration.js";
import { clampDockSize, MIN_DOCK_SIZE } from "../shared/panes.js";
import type { ProviderId } from "../shared/providers.js";
import { isCli, PROVIDER_INFO, providerLabel, SUGGESTED_MODELS } from "../shared/providers.js";
import type { SlashEntry } from "../shared/slash.js";
import { findSlash, matchSlash, slashQuery } from "../shared/slash.js";
import { hasBoundSteps, runsByWorkers } from "../shared/step-stages.js";
import type { ActivityLog } from "../shared/team-activity.js";
import { addActivity, newActivityLog } from "../shared/team-activity.js";
import type { TemplateInfo } from "../shared/templates.js";
import type { ApprovalAnswer, ApprovalMode, ApprovalRequest } from "../shared/tool-protocol.js";
import { APPROVAL_MODES, withoutToolCalls } from "../shared/tool-protocol.js";
import type { ApprovalState, ChecksView, MadeChange, Usage } from "./assistant-agent.js";
import {
	approvalCard,
	changeLine,
	checksCard,
	duration,
	planCard,
	usageText,
} from "./assistant-agent.js";
import type { FindingState, ReviewView } from "./assistant-review.js";
import { findingsCard, reviewView } from "./assistant-review.js";
import { createAssistantSettings } from "./assistant-settings.js";
import { el } from "./dom.js";
import type { DocumentEdits, FileEdits } from "./edit-summary.js";
import { createEditSummary } from "./edit-summary.js";
import type { IconName } from "./icons.js";
import { icon } from "./icons.js";
import { dressMath } from "./inline-math.js";
import { MODE_ICONS } from "./mode-settings.js";
import type { Previews } from "./previews.js";
import type { DocumentImage } from "./prompt-images.js";
import { encodeImage } from "./prompt-images.js";
import type { TeamLive, TeamLiveState } from "./team-live.js";
import { openTeamLive } from "./team-live.js";
import { sourceLabel } from "./template-picker.js";

/** What the assistant knows of the active document when a question is sent. */
export interface AssistantContext {
	readonly tabId: string;
	readonly name: string;
	readonly text: string;
	readonly diagrams: readonly ContextDiagram[];
}

export interface AssistantHost {
	/** The assistant is at work on an answer, or not any more: the status bar says it. */
	activity?(busy: boolean): void;
	/** The active document's Markdown, for the empty chat's suggestions. */
	documentText?(): string;
	readonly t: Strings;
	readonly lang: Lang;
	readonly bridge: KalemBridge;
	readonly previews: Previews;
	/** Whether the active document is added to a chat on its own; else it is offered, faded. */
	autoDocument(): boolean;
	/** The active document's tab; empty when none is open. */
	documentId(): string;
	/** A document open in a tab: its name as its chip shows it, and its text; `null` once it is closed. */
	documentOf(id: string): { readonly name: string; text(): string } | null;
	/**
	 * Opens a file's proposed changes in its tab, to review them there a line at a time;
	 * `settle` is told whether any was kept once all are decided. Resolves `false` when it
	 * cannot (a new file, a file changed since): the chat shows the change instead.
	 */
	reviewEdits?(
		edits: readonly ProposedEdit[],
		settle: (kept: readonly boolean[]) => void,
	): Promise<boolean>;
	/** Accepts or rejects all of a file's changes being reviewed in its tab; `false` when none is. */
	decideReview?(id: string, accept: boolean): boolean;
	/** The lines still waiting of a file's changes being reviewed in its tab; `null` when none is. */
	reviewCounts?(id: string): { readonly added: number; readonly removed: number } | null;
	/** The active document's name, as its chip shows it. */
	documentName(): string;
	/** The panel's width; `setWidth` keeps it. */
	width(): number;
	setWidth(width: number): void;
	/** Where the panel is: at the right, at the left, or under the document. */
	place(): AssistantPlace;
	/** The panel's height under the document; `setHeight` keeps it. */
	height(): number;
	setHeight(height: number): void;
	context(): Promise<AssistantContext>;
	/** The document's pictures, for the model to look at. */
	images(): Promise<DocumentImage[]>;
	/** The text last selected in the document; empty when none. */
	selection(): string;
	/** The folders opened with Open Folder: each chat's workspace unless it leaves one out. */
	workspaceFolders(): readonly string[];
	/** Puts a reply's Markdown at the caret, its Kalem diagrams as pictures. */
	insert(text: string): Promise<void>;
	/**
	 * Applies proposed changes to the active document; resolves with how many were made. With
	 * `review`, they are shown in the document for the user to accept or reject one by one.
	 */
	applyActions(actions: readonly DocumentAction[], review?: boolean): Promise<number>;
	insertDiagram(diagram: ReplyDiagram): Promise<void>;
	openDiagram(diagram: ReplyDiagram): void;
	/** Whether the document shows the diagram picture at `src`. */
	hasDiagram(src: string): boolean;
	updateDiagram(src: string, diagram: ReplyDiagram): Promise<void>;
	openLink(href: string): void;
	/** Runs one of the app's commands (save, export, insert a table…) on the active document. */
	runCommand(command: Command): void;
	/** Changes settings, as the menus do (an assistant's change undone). */
	changeSettings(patch: Partial<Settings>): void;
	/** The assistant connected or disconnected Jira or Confluence: the panes follow. */
	accountsChanged(): void;
	/** Marks the quotes in the document for this run; how many were found. */
	markQuotes(quotes: readonly string[]): number;
	/** Brings a quote of the document into view and selects it; `false` when it is not there. */
	revealQuote(quote: string): boolean;
	close(): void;
	errorText(error: unknown): string;
	/** The modes as the user shaped them in Settings. */
	modes(): ModeSettings;
	/** The modes the user made. */
	customModes(): readonly CustomMode[];
	/** The teams: model classes, roles and playbooks, as the user changed them. */
	orchestration(): OrchestrationSettings;
	/** The user's memory cards. */
	memory(): readonly MemoryCard[];
	/** Opens Settings on the assistant's modes. */
	openModeSettings(): void;
	/** How much the assistant does without asking, and setting it (kept in the settings). */
	approvalMode(): ApprovalMode;
	setApprovalMode(mode: ApprovalMode): void;
}

export interface AssistantPane {
	readonly element: HTMLElement;
	/** Looks for the service, and picks up the last chat, when shown for the first time. */
	show(): void;
	focus(): void;
	/** The document's selection changed. */
	refreshSelection(): void;
	/** The folders open in the Files pane changed. */
	workspaceChanged(): void;
	/** The service was set in the Settings window; `changed` when it is another service. */
	configured(status: AssistantStatus, changed: boolean): void;
	/** The settings changed (here or in the Settings window): the approval picker follows. */
	settingsChanged(): void;
	/** The active document's changes waiting for review in it; `null` when there are none. */
	documentEdits(edits: DocumentEdits | null): void;
	/** A file's changes being reviewed in its tab were decided in part, or the review ended. */
	editsChanged(): void;
	/** The active document changed, or another is active: the empty chat's suggestions follow it. */
	documentChanged(): void;
	/** A question from elsewhere (the command box): sent when the service is ready, else left in the box. */
	/** Asks a question; `document` adds the active document to the chat first (a question about it). */
	ask(question: string, options?: { readonly document?: boolean }): void;
	/** An extension's thing added to the next question, which the user goes on to write. */
	refer(reference: ExtensionReferenceItem): void;
}

interface Message {
	readonly role: "user" | "assistant";
	text: string;
	error: string | null;
	done: boolean;
	readonly notes: readonly string[];
	/** The model that answered; empty when the service chose. */
	model?: string;
	/** What it looked up in the workspace while answering, in this run. */
	steps?: string[];
	/** The step in hand, the waiting line says it (a command too). */
	lastStep?: string;
	/** Commands it ran in a terminal, with what they printed, in this run. */
	runs?: CommandRun[];
	/** Changes to workspace files it proposed, in this run. */
	edits?: ProposedEdit[];
	/** Where in the reply's text each proposed change came (by its id). */
	editAt?: Record<string, number>;
	/** What it asked the user before changing something, in this run. */
	approvals?: ApprovalRequest[];
	/** Where in the reply's text each question came (by its id): what follows shows after it. */
	approvalAt?: Record<string, number>;
	/** Its plan for the answer. */
	plan?: readonly PlanStep[];
	/** What it changed, each with its undo. */
	changes?: MadeChange[];
	/** What the answer cost. */
	usage?: Usage;
	/** Problems a review found in the document. */
	findings?: Finding[];
	/** The review run side by side that this reply ran: its id, and how its checks went. */
	review?: string;
	checks?: readonly CheckProgress[];
	/** Whether Kalem ran the rule checks before them. */
	rulesRan?: boolean;
	/** The card is of a mode's steps run by workers, not of a review's checks. */
	stepsRan?: boolean;
	/** The checks are a team's nodes: a row for each role's run. */
	teamRan?: boolean;
	/** The team's playbook, for the live view. */
	teamGraph?: TeamGraph;
	/** What the team's agents said to each other, and each run's whole exchange, by its row. */
	teamMessages?: TeamMessage[];
	teamTranscripts?: { prompt: string; reply: string }[];
	/** What each run does as it does it, by its row (`LEAD_ROW` for the lead). */
	teamActivity?: Map<number, ActivityLog>;
	/** What the user added while it ran, where in its text the answer took it in. */
	steered?: SteeredText[];
}

/** A message written while a reply ran, waiting for the answer to take it in. */
interface Queued {
	readonly id: string;
	readonly text: string;
}

/** A command the model ran in a terminal: its line, why, and what it printed once it ended. */
interface CommandRun {
	readonly key: string;
	readonly id?: string;
	/** Where in the reply's text it was run: the card shows there, after what led to it. */
	readonly at: number;
	readonly command: string;
	readonly reason?: string;
	done: boolean;
	output?: string;
	failed?: boolean;
	code?: number | null;
}

/** A reply's text as the user sees it: without the look-ups and tool calls written in it. */
const withoutRequests = (text: string): string => withoutToolCalls(withoutLookups(text));

/** Documents longer than this go to a model that reads them with tools as their outline only. */
const LARGE_DOCUMENT = 24_000;

/** A conversation, shown or not; a reply keeps coming in while another chat is shown. */
interface Chat {
	readonly id: string;
	title: string;
	provider: ProviderId;
	sessionId: string | null;
	folder: string | null;
	readonly created: number;
	updated: number;
	readonly messages: Message[];
	/** Files and folders added to the chat; their text goes with each question. */
	sources: string[];
	/** Folders open in the Files pane that this chat leaves out. */
	skipped: string[];
	/** Each document's text (by tab) the service was last given in this chat, in this run. */
	readonly sent: Map<string, string>;
	/** The reply coming in, and what ends the wait for it. */
	reply: Message | null;
	ended: (() => void) | null;
	/** What the user wrote while the reply ran that it has not taken in yet. */
	queued: Queued[];
	/** The documents (by tab) the user added to this chat or took out of it; the others are as the setting says. */
	readonly documents: Map<string, boolean>;
}

const INSTALL: Readonly<Record<"claude-code" | "copilot", { command: string; url: string }>> = {
	"claude-code": {
		command: "npm install -g @anthropic-ai/claude-code",
		url: "https://docs.anthropic.com/en/docs/claude-code/setup",
	},
	copilot: {
		command: "npm install -g @github/copilot",
		url: "https://docs.github.com/copilot/how-tos/set-up/install-copilot-cli",
	},
};

const WIDTH_STEP = 20;
const MAX_SOURCES = 20;

/** A path's last part, for a chip. */
const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function button(
	label: string,
	options: { icon?: IconName; class?: string; title?: string } = {},
): HTMLButtonElement {
	return el("button", {
		class: options.class ?? "assistant-action",
		attrs: { type: "button", ...(options.title === undefined ? {} : { title: options.title }) },
		children: [...(options.icon === undefined ? [] : [icon(options.icon)]), label],
	});
}

function iconButton(name: IconName, label: string): HTMLButtonElement {
	return el("button", {
		class: "icon-button",
		attrs: { type: "button", title: label, "aria-label": label, "data-icon": name },
		children: [icon(name)],
	});
}

export function createAssistantPane(host: AssistantHost): AssistantPane {
	const { t, bridge } = host;

	let status: AssistantStatus | null = null;
	/** The chats opened in this run, by id. */
	const chats = new Map<string, Chat>();
	let active: Chat = blankChat();
	/** Chats whose reply the user stopped: what they added to it is not asked on its own. */
	const stopped = new WeakSet<Chat>();
	/** The changes waiting above the question box: the document's, and the files' still to apply. */
	const editSummary = createEditSummary(t);
	let documentEdits: DocumentEdits | null = null;
	chats.set(active.id, active);
	let view: "chat" | "settings" | "history" = "chat";
	/** The box was asked for the focus before it could take it. */
	let focusWanted = false;
	let restored = false;
	/** A selection the user took off the next question. */
	let droppedSelection: string | null = null;
	/** The shown chat's messages and their elements. */
	const shown = new Map<Message, { element: HTMLElement; body: HTMLElement }>();

	function blankChat(): Chat {
		const now = Date.now();
		return {
			id: crypto.randomUUID(),
			title: "",
			provider: status?.provider ?? "claude-code",
			sessionId: null,
			folder: null,
			created: now,
			updated: now,
			messages: [],
			sources: [],
			skipped: [],
			sent: new Map(),
			reply: null,
			ended: null,
			queued: [],
			documents: new Map(),
		};
	}

	// --- Shell ---------------------------------------------------------------

	const subtitle = el("span", { class: "assistant-subtitle" });
	const historyButton = iconButton("chats", t.assistantChats);
	const newChat = iconButton("new", t.assistantNewChat);
	const settingsButton = iconButton("settings", t.assistantSettings);
	const close = iconButton("close", t.assistantClose);
	historyButton.addEventListener(
		"click",
		() => void setView(view === "history" ? "chat" : "history"),
	);
	newChat.addEventListener("click", () => startChat());
	settingsButton.addEventListener(
		"click",
		() => void setView(view === "settings" ? "chat" : "settings"),
	);
	close.addEventListener("click", () => host.close());

	const log = el("div", {
		class: "assistant-log",
		attrs: { role: "log", "aria-live": "polite", "aria-label": t.assistantConversation },
	});
	const empty = el("div", { class: "assistant-empty" });
	const missing = el("div", { class: "assistant-missing", attrs: { hidden: "" } });
	const history = el("div", {
		class: "assistant-history",
		attrs: { hidden: "", "aria-label": t.assistantChats },
	});
	const settings = createAssistantSettings({
		t,
		bridge,
		openLink: (href) => host.openLink(href),
		errorText: host.errorText,
		done(next, changed) {
			if (next !== null) configured(next, changed);
			void setView("chat");
		},
	});

	/** The service or model was set, here or in the Settings window. */
	function configured(next: AssistantStatus, changed: boolean): void {
		status = next;
		// Another service does not know what was said so far: it gets a chat of its own.
		if (changed && active.messages.length > 0) startChat();
		else if (changed) active.provider = next.provider;
		render();
	}

	const selectionText = el("span", { class: "assistant-chip-text" });
	const dropSelection = el("button", {
		class: "assistant-chip-close",
		attrs: {
			type: "button",
			title: t.assistantDropSelection,
			"aria-label": t.assistantDropSelection,
		},
		children: [icon("close")],
	});
	const selectionChip = el("span", {
		class: "assistant-chip",
		attrs: { hidden: "" },
		children: [selectionText, dropSelection],
	});
	dropSelection.addEventListener("click", () => {
		droppedSelection = host.selection();
		refreshSelection();
		input.focus();
	});

	// --- Sources: files and folders added to the chat ---

	const addButton = el("button", {
		class: "assistant-add",
		attrs: {
			type: "button",
			title: t.assistantAddSource,
			"aria-label": t.assistantAddSource,
			"aria-haspopup": "menu",
			"aria-expanded": "false",
		},
		children: [icon("plus")],
	});
	const addMenu = el("div", {
		class: "assistant-add-menu",
		attrs: { role: "menu", hidden: "", "aria-label": t.assistantAddSource },
	});
	const sourceList = el("div", { class: "assistant-sources", attrs: { hidden: "" } });

	// --- The document template the questions are asked by, whatever the mode ---

	/** The document template picked in the composer; `null` for none. */
	let pickedTemplate: { id: string; name: string } | null = null;
	try {
		const kept = JSON.parse(localStorage.getItem("kalem.assistant.template") ?? "null") as unknown;
		if (
			typeof kept === "object" &&
			kept !== null &&
			typeof (kept as { id?: unknown }).id === "string" &&
			typeof (kept as { name?: unknown }).name === "string"
		)
			pickedTemplate = kept as { id: string; name: string };
	} catch {
		// Storage may be unavailable: no template is picked.
	}
	const templateList = el("div", {
		class: "assistant-sources assistant-template",
		attrs: { hidden: "" },
	});

	function setTemplate(next: { id: string; name: string } | null): void {
		pickedTemplate = next;
		try {
			if (next === null) localStorage.removeItem("kalem.assistant.template");
			else localStorage.setItem("kalem.assistant.template", JSON.stringify(next));
		} catch {
			// Kept for this run only.
		}
		renderTemplate();
	}

	function renderTemplate(): void {
		templateList.hidden = pickedTemplate === null;
		if (pickedTemplate === null) {
			templateList.replaceChildren();
			return;
		}
		const { name } = pickedTemplate;
		const remove = el("button", {
			class: "assistant-chip-close",
			attrs: {
				type: "button",
				title: format(t.assistantRemoveTemplate, name),
				"aria-label": format(t.assistantRemoveTemplate, name),
			},
			children: [icon("close")],
		});
		remove.addEventListener("click", () => {
			setTemplate(null);
			input.focus();
		});
		templateList.replaceChildren(
			el("span", {
				class: "assistant-chip assistant-template-chip",
				attrs: { title: format(t.assistantTemplateChip, name), "data-template": pickedTemplate.id },
				children: [
					icon("file"),
					el("span", { class: "assistant-chip-text", text: format(t.assistantTemplateChip, name) }),
					remove,
				],
			}),
		);
	}

	/** The add menu turned into the list of document templates to pick from. */
	async function showTemplateMenu(): Promise<void> {
		let templates: readonly TemplateInfo[] = [];
		try {
			templates = await bridge.templates();
		} catch (error) {
			showNotice(format(t.assistantActionFailed, host.errorText(error)));
			return;
		}
		addMenu.replaceChildren(
			el("div", { class: "assistant-add-heading", text: t.assistantTemplateMenuTitle }),
			...(templates.length === 0
				? [el("div", { class: "assistant-add-empty", text: t.assistantTemplateNone })]
				: templates.map((template) => {
						const item = el("button", {
							class: "assistant-add-item",
							attrs: {
								type: "button",
								role: "menuitemradio",
								"aria-checked": String(template.id === pickedTemplate?.id),
								"data-template": template.id,
								title: `${template.name} · ${sourceLabel(t, template)}`,
							},
							children: [icon("file"), template.name],
						});
						item.addEventListener("click", () => {
							hideAddMenu();
							setTemplate({ id: template.id, name: template.name });
							input.focus();
						});
						return item;
					})),
		);
		addMenu.hidden = false;
		addButton.setAttribute("aria-expanded", "true");
		(
			(addMenu.querySelector('[aria-checked="true"]') ??
				addMenu.querySelector("button")) as HTMLElement | null
		)?.focus();
	}

	// --- Mentions: "@" adds a part of the document to the next question ---

	/** The headings of the sections added to the next question. */
	let mentions: string[] = [];
	/** What the extensions pointed to, added to the next question. */
	let references: ExtensionReferenceItem[] = [];
	const mentionList = el("div", {
		class: "assistant-sources assistant-mentions",
		attrs: { hidden: "" },
	});
	const mentionMenu = el("ul", {
		class: "assistant-mention-menu",
		attrs: { role: "listbox", hidden: "", "aria-label": t.mentionsTitle },
	});
	let mentionItems: { label: string; detail?: string; run: () => void }[] = [];
	let mentionTimer: ReturnType<typeof setTimeout> | undefined;
	/** Grows with each change of the "@" word: an answer to an older one is dropped. */
	let mentionAsk = 0;
	let mentionIndex = 0;

	function renderMentions(): void {
		mentionList.hidden = mentions.length === 0 && references.length === 0;
		const chip = (text: string, label: string, title: string, drop: () => void): HTMLElement => {
			const remove = el("button", {
				class: "assistant-chip-close",
				attrs: { type: "button", "aria-label": label },
				children: [icon("close")],
			});
			remove.addEventListener("click", () => {
				drop();
				renderMentions();
			});
			return el("span", {
				class: "assistant-chip assistant-mention",
				attrs: { title },
				children: [el("span", { class: "assistant-chip-text", text }), remove],
			});
		};
		mentionList.replaceChildren(
			...mentions.map((heading) =>
				chip(`§ ${heading}`, format(t.mentionSection, heading), heading, () => {
					mentions = mentions.filter((kept) => kept !== heading);
				}),
			),
			...references.map((reference) =>
				chip(
					`@ ${reference.label}`,
					format(t.mentionRemove, reference.label),
					[reference.name, reference.label, reference.detail].filter(Boolean).join(" · "),
					() => {
						references = references.filter((kept) => kept !== reference);
					},
				),
			),
		);
	}

	function addReference(reference: ExtensionReferenceItem): void {
		const same = (kept: ExtensionReferenceItem): boolean =>
			kept.name === reference.name && kept.label === reference.label;
		references = [...references.filter((kept) => !same(kept)), reference];
		renderMentions();
	}

	/** The "@" word being typed before the caret; `null` when there is none. */
	function mentionQuery(): { query: string; start: number } | null {
		const before = input.value.slice(0, input.selectionStart ?? input.value.length);
		const match = /(^|\s)@([^\s@]*)$/.exec(before);
		if (match === null) return null;
		const query = match[2] as string;
		return { query, start: before.length - query.length - 1 };
	}

	function hideMentions(): void {
		mentionAsk++;
		clearTimeout(mentionTimer);
		mentionMenu.hidden = true;
		mentionItems = [];
	}

	function renderMentionMenu(): void {
		mentionMenu.replaceChildren(
			...mentionItems.map((item, index) => {
				const row = el("li", {
					class: `assistant-command${index === mentionIndex ? " active" : ""}`,
					attrs: { role: "option", "aria-selected": String(index === mentionIndex) },
					children: [
						el("span", { class: "assistant-command-label", text: item.label }),
						...(item.detail === undefined
							? []
							: [el("span", { class: "assistant-mention-detail", text: item.detail })]),
					],
				});
				row.addEventListener("mousedown", (event) => {
					event.preventDefault();
					item.run();
				});
				return row;
			}),
		);
	}

	async function updateMentions(): Promise<void> {
		const typed = mentionQuery();
		const asked = ++mentionAsk;
		clearTimeout(mentionTimer);
		if (typed === null) {
			hideMentions();
			return;
		}
		const take = (): void => {
			const end = input.selectionStart ?? input.value.length;
			input.value = `${input.value.slice(0, typed.start)}${input.value.slice(end)}`;
			hideMentions();
			input.focus();
		};
		let headings: string[] = [];
		try {
			headings = outlineOf((await host.context()).text).map((entry) => entry.title);
		} catch {
			// No document: only the document's own choice.
		}
		if (asked !== mentionAsk) return;
		const wanted = typed.query.toLocaleLowerCase(host.lang);
		const fits = (label: string): boolean =>
			wanted === "" || label.toLocaleLowerCase(host.lang).includes(wanted);
		mentionItems = [
			...(fits(t.mentionDocument)
				? [
						{
							label: `@ ${t.mentionDocument}`,
							run: () => {
								take();
								shareDocument(active, true);
							},
						},
					]
				: []),
			...headings
				.filter(fits)
				.slice(0, 30)
				.map((heading) => ({
					label: `§ ${heading}`,
					run: () => {
						take();
						if (!mentions.includes(heading)) mentions = [...mentions, heading];
						renderMentions();
					},
				})),
		];
		mentionIndex = 0;
		mentionMenu.hidden = mentionItems.length === 0;
		renderMentionMenu();
		mentionTimer = setTimeout(async () => {
			const found = await bridge.extensionReferences(typed.query).catch(() => []);
			if (asked !== mentionAsk || found.length === 0) return;
			mentionItems = [
				...mentionItems,
				...found.map((reference) => ({
					label: `@ ${reference.label}`,
					detail: [reference.name, reference.detail].filter(Boolean).join(" · "),
					run: () => {
						take();
						addReference(reference);
					},
				})),
			];
			mentionMenu.hidden = false;
			renderMentionMenu();
		}, 120);
	}

	function menuItem(label: string, name: Parameters<typeof icon>[0], run: () => void): HTMLElement {
		const item = el("button", {
			class: "assistant-add-item",
			attrs: { type: "button", role: "menuitem" },
			children: [icon(name), label],
		});
		item.addEventListener("click", () => {
			hideAddMenu();
			run();
		});
		return item;
	}

	function showAddMenu(): void {
		addMenu.replaceChildren(
			menuItem(t.assistantAddFiles, "file", () => void pickSources("files")),
			menuItem(t.assistantAddFolder, "open", () => void pickSources("folder")),
			// An open folder this chat left out can come back.
			...host
				.workspaceFolders()
				.filter((folder) => active.skipped.includes(folder))
				.map((folder) =>
					menuItem(format(t.assistantAddWorkspace, baseName(folder)), "open", () => {
						active.skipped = active.skipped.filter((skipped) => skipped !== folder);
						save(active);
						renderSources();
					}),
				),
			menuItem(t.assistantUseTemplate, "file", () => void showTemplateMenu()),
			// The document left out of the chat comes in from here too.
			...(!documentOpen || host.documentName() === "" || documentShared(active)
				? []
				: [
						menuItem(format(t.assistantShareDocumentNamed, host.documentName()), "file", () =>
							shareDocument(active, true),
						),
					]),
		);
		addMenu.hidden = false;
		addButton.setAttribute("aria-expanded", "true");
		(addMenu.firstElementChild as HTMLElement | null)?.focus();
	}

	function hideAddMenu(): void {
		addMenu.hidden = true;
		addButton.setAttribute("aria-expanded", "false");
	}

	addButton.addEventListener("click", () => (addMenu.hidden ? showAddMenu() : hideAddMenu()));
	addMenu.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			hideAddMenu();
			addButton.focus();
		}
	});
	document.addEventListener("mousedown", (event) => {
		if (!addMenu.hidden && !addMenu.contains(event.target as Node) && event.target !== addButton) {
			hideAddMenu();
		}
	});

	async function pickSources(kind: "files" | "folder"): Promise<void> {
		try {
			addSources(await bridge.assistantPickSources(kind));
		} catch (error) {
			showNotice(format(t.assistantActionFailed, host.errorText(error)));
		}
	}

	function addSources(paths: readonly string[]): void {
		const chat = active;
		const added = paths.filter((path) => !chat.sources.includes(path));
		if (added.length === 0) return;
		chat.sources = [...chat.sources, ...added].slice(0, MAX_SOURCES);
		save(chat);
		renderSources();
		input.focus();
	}

	function removeSource(path: string): void {
		active.sources = active.sources.filter((source) => source !== path);
		save(active);
		renderSources();
	}

	/** The open folders this chat uses as its workspace. */
	function openFolders(chat: Chat): string[] {
		return host
			.workspaceFolders()
			.filter((folder) => !chat.skipped.includes(folder) && !chat.sources.includes(folder));
	}

	/** What goes with a question: the open folders, then what was added to the chat. */
	function chatSources(chat: Chat): string[] {
		return [...openFolders(chat), ...chat.sources].slice(0, MAX_SOURCES);
	}

	function skipFolder(path: string): void {
		active.skipped = [...active.skipped, path];
		save(active);
		renderSources();
	}

	/** The pictures pasted for the next question: they go with it once, as pictures. */
	let pasted: (PromptImage & { readonly preview: string })[] = [];

	/**
	 * What was pasted into the question: pictures (a screenshot, a copied image
	 * file) go with the next question; other files copied from a folder are
	 * added to the chat like the ones picked with "+".
	 */
	async function attach(files: readonly File[]): Promise<void> {
		const paths: string[] = [];
		let failed = false;
		for (const file of files) {
			let path = "";
			try {
				path = bridge.pathForFile(file);
			} catch {
				// Not a file on disk: a screenshot.
			}
			if (file.type.startsWith("image/")) {
				if (pasted.length >= MAX_PROMPT_IMAGES) {
					showNotice(format(t.assistantPicturesFull, MAX_PROMPT_IMAGES));
					break;
				}
				const encoded = await encodeImage(file);
				if (encoded === null) {
					failed = true;
					continue;
				}
				// Numbered on from the last, so a picture taken out leaves no two alike.
				const last = pasted.at(-1)?.label.match(/\d+$/)?.[0];
				pasted = [
					...pasted,
					{
						...encoded,
						label: `pasted-${Number(last ?? 0) + 1}`,
						preview: `data:${encoded.mediaType};base64,${encoded.data}`,
					},
				];
			} else if (path !== "") paths.push(path);
			else failed = true;
		}
		if (failed) showNotice(t.assistantPictureFailed);
		if (pasted.length > 0 && status?.provider === "copilot") {
			showNotice(t.assistantPicturesCopilot);
		}
		addSources(paths);
		renderSources();
		input.focus();
	}

	/** What the document chip last showed: drawn again only when it changes. */
	let documentShown = "";
	/** A document is open: the app tells the panel so first through `refreshSelection`. */
	let documentOpen = false;
	/**
	 * The documents in the chat, by tab, in the order they came: those the
	 * user added (or that went with a question), whichever tab is active,
	 * and the active one when the setting adds it on its own. A closed
	 * tab's is gone.
	 */
	function chatDocuments(chat: Chat): string[] {
		const ids = [...chat.documents].filter(([, on]) => on).map(([id]) => id);
		const activeId = host.documentId();
		if (activeId !== "" && !chat.documents.has(activeId) && host.autoDocument()) ids.push(activeId);
		return ids.filter((id) => host.documentOf(id) !== null);
	}

	/** Whether the active document goes with this chat's questions. */
	function documentShared(chat: Chat): boolean {
		const id = host.documentId();
		return id !== "" && chatDocuments(chat).includes(id);
	}

	/** Adds a document to the chat, or takes it out: the active one, unless another is named. */
	function shareDocument(chat: Chat, share: boolean, id = host.documentId()): void {
		if (id === "") return;
		chat.documents.set(id, share);
		if (chat !== active) return;
		renderSources();
		render();
		input.focus();
	}

	/**
	 * The documents' chips: each one in the chat with a ✕ to take it out,
	 * then the active one, when it is not in the chat, offered faded with a
	 * +, which a click adds. Opening another document leaves those in the
	 * chat where they are.
	 */
	function documentChips(): HTMLElement[] {
		if (!documentOpen) return [];
		const activeId = host.documentId();
		const ids = chatDocuments(active);
		const chips = ids.map((id) =>
			documentChip(host.documentOf(id)?.name ?? "", id, id === activeId),
		);
		const name = host.documentName();
		if (activeId !== "" && name !== "" && !ids.includes(activeId)) {
			chips.push(offeredChip(name));
		}
		return chips;
	}

	/** The active document, not in the chat: faded, with a + that adds it. */
	function offeredChip(name: string): HTMLElement {
		const file = icon("file");
		file.classList.add("assistant-chip-file");
		const plus = icon("plus");
		plus.classList.add("assistant-chip-plus");
		const add = el("button", {
			class: "assistant-chip assistant-source assistant-source-document assistant-chip-offered",
			attrs: {
				type: "button",
				title: format(t.assistantAddDocument, name),
				"aria-label": format(t.assistantAddDocument, name),
				"data-document": "",
			},
			children: [file, el("span", { class: "assistant-chip-text", text: name }), plus],
		});
		add.addEventListener("click", () => shareDocument(active, true));
		return add;
	}

	/** A document in the chat, the active one or one open in another tab, with a ✕ that takes it out. */
	function documentChip(name: string, id: string, isActive: boolean): HTMLElement {
		const remove = el("button", {
			class: "assistant-chip-close",
			attrs: {
				type: "button",
				title: format(t.assistantUnshareDocument, name),
				"aria-label": format(t.assistantUnshareDocument, name),
			},
			children: [icon("close")],
		});
		remove.addEventListener("click", () => shareDocument(active, false, id));
		return el("span", {
			class: "assistant-chip assistant-source assistant-source-document",
			attrs: {
				title: isActive ? t.assistantShareDocument : format(t.assistantOtherDocument, name),
				"data-document": "",
				...(isActive ? { "data-active": "" } : {}),
			},
			children: [icon("file"), el("span", { class: "assistant-chip-text", text: name }), remove],
		});
	}

	/** The document chips as drawn: the active tab, and each document in the chat by tab and name. */
	const documentState = (): string =>
		documentOpen
			? [
					host.documentId(),
					host.documentName(),
					...chatDocuments(active).map((id) => `${id}:${host.documentOf(id)?.name ?? ""}`),
				].join("\u0000")
			: "";

	/** Draws the chips again when the document chip changed (another tab, added or taken out). */
	function refreshDocumentChip(): void {
		if (documentState() !== documentShown) renderSources();
	}

	function renderSources(): void {
		const open = openFolders(active);
		const doc = documentChips();
		documentShown = documentState();
		sourceList.hidden =
			doc.length === 0 && active.sources.length === 0 && open.length === 0 && pasted.length === 0;
		sourceList.replaceChildren(
			...doc,
			...pasted.map((picture, index) => {
				const name = format(t.assistantPicture, index + 1);
				const remove = el("button", {
					class: "assistant-chip-close",
					attrs: {
						type: "button",
						title: format(t.assistantRemoveSource, name),
						"aria-label": format(t.assistantRemoveSource, name),
					},
					children: [icon("close")],
				});
				remove.addEventListener("click", () => {
					pasted = pasted.filter((each) => each !== picture);
					renderSources();
				});
				return el("span", {
					class: "assistant-chip assistant-source assistant-picture",
					attrs: { "data-picture": picture.label },
					children: [
						el("img", {
							class: "assistant-picture-thumb",
							attrs: { src: picture.preview, alt: "" },
						}),
						el("span", { class: "assistant-chip-text", text: name }),
						remove,
					],
				});
			}),
			...open.map((path) => {
				const name = baseName(path);
				const remove = el("button", {
					class: "assistant-chip-close",
					attrs: {
						type: "button",
						title: format(t.assistantSkipWorkspace, name),
						"aria-label": format(t.assistantSkipWorkspace, name),
					},
					children: [icon("close")],
				});
				remove.addEventListener("click", () => skipFolder(path));
				return el("span", {
					class: "assistant-chip assistant-source assistant-source-workspace",
					attrs: { title: `${path}\n${t.assistantWorkspaceChip}` },
					children: [
						icon("open"),
						el("span", { class: "assistant-chip-text", text: name }),
						remove,
					],
				});
			}),
			...active.sources.map((path) => {
				const name = baseName(path);
				const remove = el("button", {
					class: "assistant-chip-close",
					attrs: {
						type: "button",
						title: format(t.assistantRemoveSource, name),
						"aria-label": format(t.assistantRemoveSource, name),
					},
					children: [icon("close")],
				});
				remove.addEventListener("click", () => removeSource(path));
				return el("span", {
					class: "assistant-chip assistant-source",
					attrs: { title: path },
					children: [el("span", { class: "assistant-chip-text", text: name }), remove],
				});
			}),
		);
	}

	const input = el("textarea", {
		class: "assistant-input",
		attrs: { rows: "1", placeholder: t.assistantPlaceholder, "aria-label": t.assistantPlaceholder },
	});
	// A screenshot or copied files pasted into the question are attached; text is pasted as text.
	input.addEventListener("paste", (event) => {
		const data = event.clipboardData;
		const files = [...(data?.files ?? [])];
		if (files.length === 0) return;
		// Copied from Word or a spreadsheet: the text is what was meant, its picture is not.
		if (
			(data?.getData("text/plain") ?? "") !== "" &&
			files.every((file) => file.type.startsWith("image/"))
		) {
			return;
		}
		event.preventDefault();
		void attach(files);
	});
	const sendButton = el("button", {
		class: "assistant-send",
		attrs: { type: "button", title: t.assistantSend, "aria-label": t.assistantSend },
		children: [icon("send")],
	});
	// While a reply runs the box still takes a message, added to the answer: stopping is a button of its own.
	const stopButton = el("button", {
		class: "assistant-send assistant-stop busy",
		attrs: { type: "button", title: t.assistantStop, "aria-label": t.assistantStop, hidden: "" },
		children: [icon("stop")],
	});
	/** What was written while the reply runs, until the answer takes it in. */
	const queueList = el("div", {
		class: "assistant-queue",
		attrs: { hidden: "", role: "list", "aria-label": t.assistantQueued },
	});
	const modelSelect = el("select", {
		class: "assistant-model",
		attrs: { "aria-label": t.assistantModel, title: t.assistantModel },
	});
	/** An icon with a class of its own. */
	const glyph = (name: IconName, className: string): Element => {
		const svg = icon(name);
		svg.classList.add(className);
		return svg;
	};
	// The mode: one the user picked, or "auto" to pick one for each question.
	let mode: ModeChoice = "auto";
	try {
		const kept = localStorage.getItem("kalem.assistant.mode");
		if (isMode(kept) || kept === "auto" || isCustomModeId(kept) || isTeamChoice(kept)) mode = kept;
	} catch {
		// Storage may be unavailable: the default mode is fine.
	}
	/** The user's own mode a choice names; `null` for Kalem's, or one that was removed. */
	const ownMode = (choice: ModeChoice): CustomMode | null =>
		customModeOf(choice, host.customModes());
	const teams = (): Playbook[] => resolvePlaybooks(host.orchestration(), sampleNamesOf(t));
	const teamPlaybook = (choice: ModeChoice): Playbook | null =>
		isTeamChoice(choice) ? (teams().find((each) => each.id === teamOf(choice)) ?? null) : null;
	const modeLabel = (choice: ModeChoice): string =>
		choice === "auto"
			? t.modeAuto
			: isTeamChoice(choice)
				? teamOf(choice) === AUTO_TEAM
					? t.teamAuto
					: format(t.teamLabel, teamPlaybook(choice)?.name ?? teamOf(choice))
				: isMode(choice)
					? t[MODE_LABELS[choice]]
					: (ownMode(choice)?.name ?? t.modeAsk);
	const modeGlyphName = (choice: ModeChoice): IconName =>
		isTeamChoice(choice)
			? "team"
			: choice === "auto" || isMode(choice)
				? MODE_ICONS[choice]
				: (ownMode(choice)?.icon ?? "star");
	const modeHint = (choice: ModeChoice): string =>
		choice === "auto"
			? t.modeAutoHint
			: isTeamChoice(choice)
				? teamOf(choice) === AUTO_TEAM
					? t.teamAutoHint
					: (teamPlaybook(choice)?.description ?? "")
				: isMode(choice)
					? t[MODE_HINTS[choice]]
					: ownMode(choice)?.description || t.modeCustomHint;
	const modeStepCount = (choice: ModeChoice): number | null => {
		if (choice === "auto") return null;
		if (isTeamChoice(choice)) return null;
		if (isMode(choice))
			return resolveMode(choice, host.modes()).steps.filter((step) => step.on).length;
		return ownMode(choice)?.steps.filter((step) => step.on).length ?? null;
	};
	/** How much runs without asking, in the same menu as the mode: what Settings → Assistant keeps. */
	const approvalLabels: Record<ApprovalMode, [short: string, full: string]> = {
		ask: [t.approvalsAskShort, t.approvalsAsk],
		edits: [t.approvalsEditsShort, t.approvalsEdits],
		all: [t.approvalsAllShort, t.approvalsAll],
	};
	const APPROVAL_ICONS: Record<ApprovalMode, IconName> = {
		ask: "shield",
		edits: "shieldCheck",
		all: "shieldAlert",
	};
	const modeIcon = el("span", { class: "assistant-mode-icon" });
	const modeText = el("span", { class: "assistant-mode-text" });
	const modeButton = el("button", {
		class: "assistant-mode",
		attrs: {
			type: "button",
			"aria-haspopup": "menu",
			"aria-expanded": "false",
			"aria-label": t.assistantChatSettings,
		},
		children: [
			modeIcon,
			modeText,
			el("span", { class: "assistant-mode-shield", attrs: { "aria-hidden": "true" } }),
			glyph("chevron", "assistant-mode-chevron"),
		],
	});
	const modeMenu = el("div", {
		class: "assistant-mode-menu",
		attrs: { role: "menu", "aria-label": t.assistantChatSettings },
	});
	modeMenu.hidden = true;
	/** The model, in the same menu; kept in it while the menu is closed, so its list is always there. */
	const modelRow = el("div", {
		class: "assistant-menu-model-row",
		children: [
			el("hr", { class: "assistant-mode-separator" }),
			el("label", {
				class: "assistant-menu-model",
				children: [el("span", { text: t.assistantSectionModel }), modelSelect],
			}),
		],
	});
	modeMenu.append(modelRow);
	const modePicker = el("div", {
		class: "assistant-mode-picker",
		children: [modeButton, modeMenu],
	});

	function drawModeButton(): void {
		// A mode of the user's that was removed is no longer chosen.
		if (isCustomModeId(mode) && ownMode(mode) === null) mode = "auto";
		if (isTeamChoice(mode) && teamOf(mode) !== AUTO_TEAM && teamPlaybook(mode) === null)
			mode = "auto";
		modeIcon.replaceChildren(glyph(modeGlyphName(mode), "assistant-mode-glyph"));
		modeText.textContent = modeLabel(mode);
		const approvals = host.approvalMode();
		const shield = modeButton.querySelector(".assistant-mode-shield");
		shield?.replaceChildren(glyph(APPROVAL_ICONS[approvals], "assistant-mode-shield-glyph"));
		const model = status?.model ? `\n${t.assistantSectionModel}: ${status.model}` : "";
		modeButton.title = `${t.assistantMode}: ${modeLabel(mode)}\n${t.assistantSectionApprovals}: ${approvalLabels[approvals][0]}${model}`;
		modeButton.dataset.mode = mode;
		modeButton.dataset.approvals = approvals;
	}

	function closeModeMenu(focus = false): void {
		modeMenu.hidden = true;
		modeButton.setAttribute("aria-expanded", "false");
		if (focus) modeButton.focus();
	}

	function openModeMenu(): void {
		const settings = host.modes();
		const choices: ModeChoice[] = [
			"auto",
			...MODES.filter((each) => resolveMode(each, settings).enabled || each === mode),
			...host
				.customModes()
				.filter((each) => each.enabled || each.id === mode)
				.map((each) => each.id),
		];
		const teamChoices: ModeChoice[] =
			teams().length === 0
				? []
				: [`${TEAM_PREFIX}${AUTO_TEAM}`, ...teams().map((each) => `${TEAM_PREFIX}${each.id}`)];
		const heading = (text: string): HTMLElement =>
			el("div", { class: "assistant-menu-heading", attrs: { role: "presentation" }, text });
		const current = host.approvalMode();
		const choiceItem = (choice: ModeChoice): HTMLElement => {
			const count = modeStepCount(choice);
			const steps = count === null || count === 0 ? "" : format(t.modeSteps, count);
			const item = el("button", {
				class: "assistant-mode-item",
				attrs: {
					type: "button",
					role: "menuitemradio",
					"aria-checked": String(choice === mode),
					"data-mode": choice,
				},
				children: [
					el("span", {
						class: "assistant-mode-item-icon",
						children: [glyph(modeGlyphName(choice), "assistant-mode-item-glyph")],
					}),
					el("span", {
						class: "assistant-mode-item-text",
						children: [
							el("strong", { text: modeLabel(choice) }),
							el("span", { text: modeHint(choice) }),
						],
					}),
					...(steps === ""
						? []
						: [el("span", { class: "assistant-mode-item-steps", text: steps })]),
				],
			});
			item.addEventListener("click", () => {
				setMode(choice);
				closeModeMenu(true);
			});
			return item;
		};
		modeMenu.replaceChildren(
			heading(t.assistantSectionMode),
			...choices.map(choiceItem),
			...(teamChoices.length === 0
				? []
				: [
						el("hr", { class: "assistant-mode-separator" }),
						heading(t.teamSection),
						...teamChoices.map(choiceItem),
					]),
			el("hr", { class: "assistant-mode-separator" }),
			heading(t.assistantSectionApprovals),
			...APPROVAL_MODES.map((each) => {
				const item = el("button", {
					class: "assistant-mode-item assistant-approval-item",
					attrs: {
						type: "button",
						role: "menuitemradio",
						"aria-checked": String(each === current),
						"data-approvals": each,
					},
					children: [
						el("span", {
							class: "assistant-mode-item-icon",
							children: [glyph(APPROVAL_ICONS[each], "assistant-mode-item-glyph")],
						}),
						el("span", {
							class: "assistant-mode-item-text",
							children: [
								el("strong", { text: approvalLabels[each][0] }),
								el("span", { text: approvalLabels[each][1] }),
							],
						}),
					],
				});
				item.addEventListener("click", () => {
					host.setApprovalMode(each);
					drawModeButton();
					closeModeMenu(true);
				});
				return item;
			}),
			modelRow,
			el("hr", { class: "assistant-mode-separator" }),
			(() => {
				const customize = el("button", {
					class: "assistant-mode-customize",
					attrs: { type: "button", role: "menuitem" },
					children: [glyph("settings", "assistant-mode-customize-glyph"), t.modeCustomize],
				});
				customize.addEventListener("click", () => {
					closeModeMenu();
					host.openModeSettings();
				});
				return customize;
			})(),
		);
		modeMenu.hidden = false;
		modeButton.setAttribute("aria-expanded", "true");
		modeMenu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
	}

	modeButton.addEventListener("click", () => {
		if (modeMenu.hidden) openModeMenu();
		else closeModeMenu();
	});
	modeMenu.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.stopPropagation();
			closeModeMenu(true);
			return;
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		// The model list takes its own arrows.
		if (event.target === modelSelect) return;
		event.preventDefault();
		const items = [...modeMenu.querySelectorAll<HTMLElement>("button")];
		const index = items.indexOf(document.activeElement as HTMLElement);
		const step = event.key === "ArrowDown" ? 1 : -1;
		items[(index + step + items.length) % items.length]?.focus();
	});
	document.addEventListener("mousedown", (event) => {
		if (!modeMenu.hidden && !(event.target instanceof Node && modePicker.contains(event.target))) {
			closeModeMenu();
		}
	});

	function setMode(next: ModeChoice): void {
		mode = next;
		drawModeButton();
		try {
			localStorage.setItem("kalem.assistant.mode", mode);
		} catch {
			// Kept for this run only.
		}
	}
	drawModeButton();
	const MORE_MODELS = "\u0000more";
	modelSelect.addEventListener("change", async () => {
		const picked = modelSelect.value;
		if (picked === MORE_MODELS) {
			renderModels();
			void setView("settings");
			return;
		}
		closeModeMenu();
		await setModel(picked);
	});

	async function setModel(model: string): Promise<void> {
		modelSelect.disabled = true;
		try {
			status = await bridge.assistantSetModel(model);
		} catch (error) {
			showNotice(format(t.assistantActionFailed, host.errorText(error)));
		} finally {
			modelSelect.disabled = false;
			render();
		}
	}
	const menu = el("ul", {
		class: "assistant-commands",
		attrs: { id: "assistant-commands", role: "listbox", hidden: "", "aria-label": t.slashCommands },
	});
	input.setAttribute("aria-autocomplete", "list");
	input.setAttribute("aria-controls", menu.id);
	input.setAttribute("aria-expanded", "false");
	/** One click asks about the selection: the usual rewrites, applied as changes. */
	const quick = el("div", {
		class: "assistant-quick",
		attrs: { role: "group", "aria-label": t.assistantSelectionActions },
		children: (
			[
				[t.assistantQuickImprove, t.assistantPromptImprove, "wand"],
				[t.assistantQuickShorten, t.assistantPromptShorten, "outdent"],
				[t.assistantQuickFix, t.assistantPromptFix, "check"],
				[t.assistantQuickTranslate, t.assistantPromptTranslate, "replace"],
				[t.assistantQuickExplain, t.assistantPromptExplain, "chats"],
			] as const
		).map(([label, prompt, name]) => {
			const item = button(label, { class: "assistant-quick-button", icon: name, title: prompt });
			item.addEventListener("click", () => ask(prompt));
			return item;
		}),
	});
	const context = el("div", {
		class: "assistant-context",
		attrs: { hidden: "" },
		children: [selectionChip, quick],
	});
	const jump = el("button", {
		class: "assistant-jump",
		attrs: {
			type: "button",
			hidden: "",
			title: t.assistantJumpToEnd,
			"aria-label": t.assistantJumpToEnd,
		},
		children: [icon("arrowDown")],
	});
	jump.addEventListener("click", () => {
		log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
		input.focus();
	});
	/** A short word that something was done (a note kept), over the box for a few seconds. */
	const toastLine = el("div", { class: "assistant-toast", attrs: { role: "status", hidden: "" } });
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	const toast = (text: string): void => {
		toastLine.textContent = text;
		toastLine.hidden = false;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => {
			toastLine.hidden = true;
		}, 5000);
	};
	const composer = el("div", {
		class: "assistant-composer",
		children: [
			toastLine,
			editSummary.element,
			context,
			sourceList,
			templateList,
			mentionList,
			mentionMenu,
			queueList,
			el("div", {
				class: "assistant-box",
				children: [
					input,
					el("div", {
						class: "assistant-toolbar",
						children: [
							addButton,
							el("span", { class: "assistant-toolbar-space" }),
							modePicker,
							stopButton,
							sendButton,
						],
					}),
				],
			}),
			menu,
			addMenu,
			jump,
		],
	});

	const resizer = el("div", {
		class: "assistant-resizer",
		attrs: {
			role: "separator",
			tabindex: "0",
			"aria-orientation": "vertical",
			"aria-label": t.assistantResize,
			title: t.assistantResize,
			"aria-valuemin": String(MIN_ASSISTANT_WIDTH),
		},
	});

	const element = el("aside", {
		class: "assistant kalem-theme",
		attrs: { id: "assistant-pane", "aria-label": t.assistantPane },
		children: [
			resizer,
			el("div", {
				class: "assistant-header",
				children: [
					el("div", {
						class: "assistant-title",
						children: [icon("assistant"), el("h2", { text: t.assistantTitle }), subtitle],
					}),
					el("div", {
						class: "assistant-header-actions",
						children: [historyButton, newChat, settingsButton, close],
					}),
				],
			}),
			log,
			empty,
			missing,
			history,
			settings.element,
			composer,
		],
	});

	// Links in replies open in the browser; the window itself never navigates.
	log.addEventListener("click", (event) => {
		const link = event.target instanceof Element ? event.target.closest("a") : null;
		if (link === null) return;
		event.preventDefault();
		const href = link.getAttribute("href");
		if (href !== null && href !== "") host.openLink(href);
	});

	input.addEventListener("input", () => {
		updateMenu();
		void updateMentions();
	});
	// Late, so a click on the menu still lands; not when the box has the focus back by then.
	input.addEventListener("blur", () =>
		setTimeout(() => {
			if (document.activeElement !== input) hideMenu();
		}, 150),
	);
	input.addEventListener("keydown", (event) => {
		if (!mentionMenu.hidden && mentionItems.length > 0) {
			const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
			if (move !== 0) {
				event.preventDefault();
				mentionIndex = (mentionIndex + move + mentionItems.length) % mentionItems.length;
				renderMentionMenu();
				return;
			}
			if ((event.key === "Enter" && !event.shiftKey && !event.isComposing) || event.key === "Tab") {
				event.preventDefault();
				mentionItems[mentionIndex]?.run();
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				hideMentions();
				return;
			}
		}
		if (!menu.hidden && menuItems.length > 0) {
			const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
			if (move !== 0) {
				event.preventDefault();
				menuIndex = (menuIndex + move + menuItems.length) % menuItems.length;
				renderMenu();
				return;
			}
			if ((event.key === "Enter" && !event.shiftKey && !event.isComposing) || event.key === "Tab") {
				event.preventDefault();
				const picked = menuItems[menuIndex];
				if (picked !== undefined) pick(picked);
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				hideMenu();
				return;
			}
		}
		if (event.key === "ArrowUp" && input.value === "" && !event.isComposing) {
			// While the reply runs, the last message added to it comes back to be changed.
			const queued = active.queued.at(-1);
			if (queued !== undefined) {
				event.preventDefault();
				unqueue(active, queued);
				return;
			}
			// The last question comes back, to ask it again or change it.
			const last = [...active.messages].reverse().find((message) => message.role === "user");
			if (last !== undefined) {
				event.preventDefault();
				input.value = last.text;
			}
			return;
		}
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
			event.preventDefault();
			if (!runTyped()) void send();
		} else if (event.key === "Escape" && active.reply !== null) {
			event.preventDefault();
			stopReply(active);
		}
	});
	// While a reply runs, what is typed is added to it: the button says so.
	input.addEventListener("input", () => drawSendButton());
	sendButton.addEventListener("click", () => {
		if (!runTyped()) void send();
	});
	stopButton.addEventListener("click", () => stopReply(active));

	// --- Commands ------------------------------------------------------------------

	interface CommandChoice {
		readonly value: string;
		readonly label: string;
		/** The one in use now: marked, and first. */
		readonly current?: boolean;
		pick(): void;
	}

	interface ChatCommand extends SlashEntry {
		/** What the argument is, for a command that takes one. */
		readonly argument?: string;
		/** One of Claude Code's (a plugin's, the user's), which Claude Code runs. */
		readonly cli?: boolean;
		/** The values its argument takes, listed in the menu once its name is typed (the models). */
		choices?(): readonly CommandChoice[];
		/** What the menu shows instead of `/name <argument>`: a choice's name. */
		readonly shown?: string;
		run(arg: string): void;
	}

	/** Puts a question in the input and sends it, as if typed. */
	const ask = (question: string): void => {
		input.value = question;
		void send();
	};
	const app = (name: string, command: Command, label: string): ChatCommand => ({
		name,
		label: label.replace(/…$/, ""),
		run: () => host.runCommand(command),
	});
	const exportLabel = (label: string): string => `${t.export}: ${label}`;

	const commands: readonly ChatCommand[] = [
		{ name: "new", label: t.assistantNewChat, run: () => startChat() },
		{ name: "chats", label: t.assistantChats, run: () => void setView("history") },
		{
			name: "model",
			label: t.slashModel,
			argument: t.assistantModel,
			choices: () => modelChoices(),
			run(arg) {
				if (arg !== "") void setModel(arg);
				else {
					input.value = "/model ";
					input.focus();
					updateMenu();
				}
			},
		},
		{ name: "settings", label: t.assistantSettings, run: () => void setView("settings") },
		{
			name: "share",
			label: t.slashShare,
			run() {
				shareDocument(active, !documentShared(active));
			},
		},
		{ name: "stop", label: t.assistantStop, run: () => stopReply(active) },
		{
			name: "help",
			label: t.slashHelp,
			run() {
				input.value = "/";
				updateMenu();
			},
		},
		{
			name: "review",
			label: t.slashReview,
			run() {
				setMode("review");
				ask(t.reviewPrompt);
			},
		},
		{
			name: "write",
			label: t.slashWrite,
			argument: t.slashWriteArgument,
			run(arg) {
				setMode("write");
				ask(arg === "" ? t.writePrompt : format(t.writePromptAbout, arg));
			},
		},
		{
			name: "prompt",
			label: t.slashPrompt,
			run() {
				setMode("prompt");
				ask(t.promptPrompt);
			},
		},
		{ name: "trace", label: t.slashTrace, run: () => ask(t.tracePrompt) },
		{
			name: t.slashRememberName,
			label: t.slashRemember,
			argument: t.slashRememberArgument,
			run(arg) {
				const note = arg.trim();
				if (note === "") {
					input.value = `/${t.slashRememberName} `;
					input.focus();
					updateMenu();
					return;
				}
				if (holdsSecret(note)) {
					toast(t.memorySecretRefused);
					return;
				}
				const cards = host.memory();
				const taken = new Set(cards.map((card) => card.id));
				let id = `note-${Math.random().toString(36).slice(2, 8)}`;
				while (taken.has(id)) id = `note-${Math.random().toString(36).slice(2, 8)}`;
				const title = (note.split("\n")[0] ?? note).slice(0, 60);
				host.changeSettings({
					assistantMemory: [
						...cards,
						{
							id,
							title,
							text: note,
							scope: { modes: [], servers: [], roles: [] },
							pinned: false,
							updated: new Date().toISOString().slice(0, 10),
						},
					],
				});
				toast(format(t.memoryRemembered, title));
			},
		},
		{
			name: "compact",
			label: t.assistantCompact,
			async run() {
				if (active.sessionId === null) return;
				try {
					const done = await bridge.assistantCompact(active.sessionId);
					if (done === "cli") showNotice(t.assistantCompactCli);
					else if (done === "done") showNotice(t.assistantCompacted);
				} catch (error) {
					showNotice(format(t.assistantActionFailed, host.errorText(error)));
				}
			},
		},
		{
			name: "stories",
			label: t.slashStories,
			run() {
				setMode("write");
				ask(t.storiesPrompt);
			},
		},
		{
			name: "summarize",
			label: t.assistantSuggestSummary,
			run: () => ask(t.assistantSuggestSummary),
		},
		{
			name: "diagram",
			label: t.slashDiagram,
			argument: t.slashDiagramArgument,
			run: (arg) => ask(arg === "" ? t.assistantSuggestDiagram : format(t.slashDiagramPrompt, arg)),
		},
		{
			name: "improve",
			label: t.assistantSuggestImprove,
			run: () => ask(t.assistantSuggestImprove),
		},
		{ name: "to-table", label: t.assistantSuggestTable, run: () => ask(t.assistantSuggestTable) },
		{
			name: "confluence",
			label: t.slashConfluence,
			argument: t.slashConfluenceArgument,
			run: (arg) => {
				if (arg === "") {
					input.value = "/confluence ";
					input.focus();
				} else ask(format(t.slashConfluencePrompt, arg));
			},
		},
		{
			name: "jira",
			label: t.slashJira,
			argument: t.slashJiraArgument,
			run: (arg) => {
				if (arg === "") {
					input.value = "/jira ";
					input.focus();
				} else ask(format(t.slashJiraPrompt, arg));
			},
		},
		{
			name: "fix",
			label: t.slashFix,
			run: () => ask(host.selection().trim() === "" ? t.assistantSuggestFix : t.assistantPromptFix),
		},
		{ name: "shorten", label: t.slashShorten, run: () => ask(t.assistantPromptShorten) },
		{ name: "explain", label: t.slashExplain, run: () => ask(t.assistantPromptExplain) },
		{
			name: "translate",
			label: t.slashTranslate,
			argument: t.slashTranslateArgument,
			run: (arg) =>
				ask(arg === "" ? t.assistantPromptTranslate : format(t.slashTranslatePrompt, arg)),
		},
		{ name: "apply", label: t.slashApply, run: () => applyLatest() },
		app("save", "save", t.save),
		app("save-as", "save-as", t.saveAs),
		app("export-docx", "export-docx", exportLabel(t.exportDocx)),
		app("export-html", "export-html", exportLabel(t.exportHtml)),
		app("export-confluence", "export-confluence", exportLabel(t.exportConfluence)),
		app("history", "version-history", t.versionHistory),
		app("find", "find", t.find),
		app("replace", "replace", t.replace),
		app("table", "table", t.insertTable),
		app("new-diagram", "diagram", t.diagramInsert),
		app("image", "image", t.image),
		app("source", "source", t.markdownSource),
		app("focus", "focus", t.focusMode),
		app("read-only", "read-only", t.readOnly),
		app("open", "quick-open", t.quickOpen),
		app("search", "search-folder", t.searchFolder),
		app("format-code", "format-all-code", t.formatAllCode),
	];

	// --- Claude Code's own commands: the plugins', the user's, the folders' ------------

	/** Claude Code's slash commands found on this computer; asked for again after a while. */
	let cliList: ChatCommand[] = [];
	let cliAsked = 0;
	let cliKey = "";
	const usesClaudeCode = (): boolean => (status?.provider ?? active.provider) === "claude-code";
	const cliFolders = (): string[] => [
		...new Set([...host.workspaceFolders(), ...(active.folder === null ? [] : [active.folder])]),
	];

	/** Asks for them when the menu opens: the plugins may have changed since. */
	function refreshCliCommands(): void {
		if (!usesClaudeCode()) return;
		const folders = cliFolders();
		const key = folders.join("\n");
		if (key === cliKey && Date.now() - cliAsked < 30_000) return;
		cliAsked = Date.now();
		cliKey = key;
		void bridge
			.assistantCliCommands(folders)
			.then((found) => {
				cliList = found.map((command) => ({
					name: command.name,
					label:
						`${command.description}${command.source === "user" ? "" : ` · ${command.source === "project" ? t.slashCliProject : command.source}`}`.trim(),
					...(command.argument === undefined ? {} : { argument: command.argument }),
					cli: true,
					run: (arg: string) => ask(arg === "" ? `/${command.name}` : `/${command.name} ${arg}`),
				}));
				// The menu open now shows them.
				if (!menu.hidden || slashQuery(input.value) !== null) updateMenu(false);
			})
			.catch(() => {});
	}

	/** Kalem's commands, then Claude Code's: one of Kalem's names keeps its own meaning. */
	const allCommands = (): ChatCommand[] => {
		if (!usesClaudeCode()) return [...commands];
		const own = new Set(commands.map((command) => command.name));
		return [...commands, ...cliList.filter((command) => !own.has(command.name))];
	};

	let menuItems: ChatCommand[] = [];
	let menuIndex = 0;

	function updateMenu(fresh = true): void {
		const query = slashQuery(input.value);
		if (query === null) {
			hideMenu();
			return;
		}
		const keep = menuItems[menuIndex]?.shown ?? menuItems[menuIndex]?.name;
		if (query.complete) {
			// A command whose argument has values to pick from lists them as it is typed.
			const command = findSlash(allCommands(), query.name, host.lang);
			if (command?.choices === undefined) {
				hideMenu();
				return;
			}
			const typed = query.arg.toLocaleLowerCase(host.lang);
			menuItems = command
				.choices()
				.filter(
					(choice) =>
						typed === "" ||
						choice.value.toLocaleLowerCase(host.lang).includes(typed) ||
						choice.label.toLocaleLowerCase(host.lang).includes(typed),
				)
				.map((choice) => ({
					name: command.name,
					shown: `${choice.current === true ? "✓ " : ""}${choice.label}`,
					label: choice.value === choice.label ? "" : choice.value,
					run: () => choice.pick(),
				}));
		} else {
			if (fresh) refreshCliCommands();
			menuItems = matchSlash(allCommands(), query.name, host.lang);
		}
		menuIndex = fresh
			? 0
			: Math.max(
					0,
					menuItems.findIndex((command) => (command.shown ?? command.name) === keep),
				);
		if (menuItems.length === 0) {
			hideMenu();
			return;
		}
		menu.hidden = false;
		input.setAttribute("aria-expanded", "true");
		renderMenu();
	}

	function renderMenu(): void {
		menu.replaceChildren(
			...menuItems.map((command, index) => {
				const item = el("li", {
					class: `assistant-command${command.shown === undefined ? "" : " assistant-command-choice"}`,
					attrs: {
						id: `assistant-command-${index}`,
						role: "option",
						"aria-selected": String(index === menuIndex),
					},
					children: [
						el("span", {
							class: "assistant-command-name",
							text:
								command.shown ??
								`/${command.name}${command.argument === undefined ? "" : ` <${command.argument}>`}`,
						}),
						el("span", { class: "assistant-command-label", text: command.label }),
						...(command.cli === true
							? [el("span", { class: "assistant-command-badge", text: "Claude Code" })]
							: []),
					],
				});
				// Before the input loses focus, so the click is not lost with the menu.
				item.addEventListener("mousedown", (event) => {
					event.preventDefault();
					pick(command);
				});
				return item;
			}),
		);
		input.setAttribute("aria-activedescendant", `assistant-command-${menuIndex}`);
		menu.children[menuIndex]?.scrollIntoView({ block: "nearest" });
	}

	function hideMenu(): void {
		menu.hidden = true;
		menuItems = [];
		input.setAttribute("aria-expanded", "false");
		input.removeAttribute("aria-activedescendant");
	}

	/** A command picked in the menu: one with an argument waits for it, the others run. */
	function pick(command: ChatCommand): void {
		hideMenu();
		if (command.argument !== undefined) {
			input.value = `/${command.name} `;
			input.focus();
			// Its values, if it has some to pick from, are listed at once.
			if (command.choices !== undefined) updateMenu();
			return;
		}
		input.value = "";
		command.run("");
	}

	/**
	 * A command Kalem does not know, already shown as unknown once. Claude
	 * Code may still know it (a plugin's command not found on disk), so
	 * Enter again on the same text sends it as it is. A typo is caught first
	 * instead of going to the model with the document.
	 */
	let unknownShown: string | null = null;

	/** Runs the command typed in the input; `false` when the input is not a command. */
	function runTyped(): boolean {
		const query = slashQuery(input.value);
		if (query === null) return false;
		const command = findSlash(allCommands(), query.name, host.lang);
		if (command === undefined) {
			const typed = input.value.trim();
			if (usesClaudeCode() && unknownShown === typed) {
				unknownShown = null;
				return false;
			}
			unknownShown = typed;
			showNotice(format(usesClaudeCode() ? t.slashUnknownClaude : t.slashUnknown, query.name));
			return true;
		}
		unknownShown = null;
		input.value = "";
		hideMenu();
		command.run(query.arg);
		return true;
	}

	// --- Width ---------------------------------------------------------------------

	/** At most what leaves the document some room. */
	const widest = (): number => Math.max(MIN_ASSISTANT_WIDTH, window.innerWidth - 360);
	const fit = (width: number): number => Math.min(widest(), clampAssistantWidth(width));

	const tallest = (): number => Math.max(MIN_DOCK_SIZE, window.innerHeight - 200);
	const fitHeight = (height: number): number => Math.min(tallest(), clampDockSize(height, 320));

	/** The panel's size where it is: a width at a side, a height under the document. */
	function showWidth(width: number): void {
		const place = host.place();
		element.dataset.place = place;
		if (place === "bottom") {
			const height = fitHeight(host.height());
			element.style.width = "";
			element.style.height = `${height}px`;
			resizer.setAttribute("aria-orientation", "horizontal");
			resizer.setAttribute("aria-valuenow", String(height));
			resizer.setAttribute("aria-valuemax", String(tallest()));
			return;
		}
		element.style.height = "";
		element.style.width = `${width}px`;
		resizer.setAttribute("aria-orientation", "vertical");
		resizer.setAttribute("aria-valuenow", String(width));
		resizer.setAttribute("aria-valuemax", String(widest()));
	}

	resizer.addEventListener("pointerdown", (event) => {
		if (event.button !== 0) return;
		event.preventDefault();
		resizer.setPointerCapture(event.pointerId);
		const box = element.getBoundingClientRect();
		const place = host.place();
		let width = host.width();
		let height = host.height();
		element.classList.add("resizing");
		const move = (moved: PointerEvent): void => {
			if (place === "bottom") {
				height = fitHeight(box.bottom - moved.clientY);
				element.style.height = `${height}px`;
				return;
			}
			width = fit(place === "left" ? moved.clientX - box.left : box.right - moved.clientX);
			showWidth(width);
		};
		const up = (): void => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", up);
			element.classList.remove("resizing");
			if (place === "bottom") host.setHeight(height);
			else host.setWidth(width);
		};
		// On the window, not the handle: the capture above keeps the events
		// coming outside it, but when the system does not give it (it can
		// miss a press made as the window settles) the drag still follows
		// the pointer over the page and ends where it is let go.
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", up);
	});
	resizer.addEventListener("keydown", (event) => {
		const place = host.place();
		if (place === "bottom") {
			const step =
				event.key === "ArrowUp" ? WIDTH_STEP : event.key === "ArrowDown" ? -WIDTH_STEP : 0;
			if (step === 0) return;
			event.preventDefault();
			host.setHeight(fitHeight(host.height() + step));
			return;
		}
		const grow = place === "left" ? "ArrowRight" : "ArrowLeft";
		const shrink = place === "left" ? "ArrowLeft" : "ArrowRight";
		const step = event.key === grow ? WIDTH_STEP : event.key === shrink ? -WIDTH_STEP : 0;
		if (step === 0) return;
		event.preventDefault();
		host.setWidth(fit(host.width() + step));
	});
	resizer.addEventListener("dblclick", () => {
		if (host.place() === "bottom") host.setHeight(DEFAULT_SETTINGS.assistantHeight);
		else host.setWidth(fit(DEFAULT_SETTINGS.assistantWidth));
	});
	window.addEventListener("resize", () => {
		if (!element.hidden) showWidth(fit(host.width()));
	});

	// --- States --------------------------------------------------------------------

	function renderEmpty(): void {
		// What this document has (an issue, an analysis' headings, tables, code) comes first.
		const suggestions = suggestionsFor(host.documentText?.() ?? "", t).map(
			({ text, icon: name }) => {
				const suggestion = el("button", {
					class: "assistant-suggestion",
					attrs: { type: "button" },
					children: [
						el("span", { class: "assistant-suggestion-icon", children: [icon(name)] }),
						el("span", { text }),
					],
				});
				suggestion.addEventListener("click", () => {
					// Offered for this document: it goes with the question.
					if (host.documentId() !== "") active.documents.set(host.documentId(), true);
					renderSources();
					input.value = text;
					void send();
				});
				return suggestion;
			},
		);
		empty.replaceChildren(
			el("div", { class: "assistant-empty-icon", children: [icon("assistant")] }),
			el("p", { class: "assistant-empty-title", text: t.assistantWelcome }),
			el("p", { class: "assistant-empty-hint", text: t.assistantWelcomeHint }),
			el("div", { class: "assistant-suggestions", children: suggestions }),
			recent,
		);
	}

	/** The last chats, under the suggestions of an empty one, so earlier chats are a click away. */
	const recent = el("div", { class: "assistant-recent", attrs: { hidden: "" } });
	const RECENT = 5;

	async function refreshRecent(): Promise<void> {
		const list = (await bridge.assistantChats().catch(() => [])).filter(
			(summary) => summary.id !== active.id,
		);
		recent.hidden = list.length === 0;
		if (list.length === 0) return;
		const all = button(t.assistantAllChats, { class: "assistant-link", icon: "chats" });
		all.addEventListener("click", () => void setView("history"));
		recent.replaceChildren(
			el("p", { class: "assistant-recent-title", text: t.assistantRecentChats }),
			el("ul", {
				class: "assistant-history-list",
				children: list.slice(0, RECENT).map((summary) => {
					const open = el("button", {
						class: "assistant-history-open",
						attrs: { type: "button" },
						children: [
							el("span", {
								class: "assistant-history-title",
								text: summary.title || t.assistantUntitledChat,
							}),
							el("span", {
								class: "assistant-history-meta",
								text: `${dateFormat.format(summary.updated)} · ${providerLabel(t, summary.provider)}`,
							}),
						],
					});
					open.addEventListener("click", () => void openChat(summary.id));
					return el("li", { class: "assistant-history-row", children: [open] });
				}),
			}),
			all,
		);
	}

	// --- Models --------------------------------------------------------------------

	/** The models offered for each service, asked for once. */
	const modelLists = new Map<ProviderId, readonly ModelOption[]>();

	/** The models to pick from with /model: the one in use first, then the service's list. */
	function modelChoices(): CommandChoice[] {
		if (status === null) return [];
		renderModels();
		const now = status.model;
		const provider = status.provider;
		const listed: readonly ModelOption[] = modelLists.get(provider)?.length
			? (modelLists.get(provider) as readonly ModelOption[])
			: (SUGGESTED_MODELS[provider] ?? []).map((id) => ({ id, label: id }));
		const options: ModelOption[] = [
			...(isCli(PROVIDER_INFO[provider]) ? [{ id: "", label: t.assistantDefaultModel }] : []),
			...(now === "" || listed.some((option) => option.id === now)
				? []
				: [{ id: now, label: now }]),
			...listed,
		];
		const choices = options.map((option) => ({
			value: option.id,
			label: option.label,
			current: option.id === now,
			pick: () => void setModel(option.id),
		}));
		return [
			...choices.filter((choice) => choice.current),
			...choices.filter((choice) => !choice.current),
		];
	}

	/** Fills the model picker from the service's list (fetched once), the model in use first. */
	function renderModels(): void {
		if (status === null) return;
		const provider = status.provider;
		const cli = isCli(PROVIDER_INFO[provider]);
		const listed: readonly ModelOption[] =
			modelLists.get(provider) ??
			(SUGGESTED_MODELS[provider] ?? []).map((id) => ({ id, label: id }));
		// The model chosen stays offered, named as the list names it.
		const options = [
			...(status.model === "" || listed.some((option) => option.id === status?.model)
				? []
				: [{ id: status.model, label: status.model }]),
			...listed,
		];
		modelSelect.replaceChildren(
			...(cli ? [el("option", { text: t.assistantDefaultModel, attrs: { value: "" } })] : []),
			...options.map((option) => el("option", { text: option.label, attrs: { value: option.id } })),
			el("option", { text: t.assistantMoreModels, attrs: { value: MORE_MODELS } }),
		);
		modelSelect.value = status.model;
		if (modelLists.has(provider) || !status.ready) return;
		modelLists.set(provider, []);
		let whole = false;
		const show = (found: readonly ModelOption[], complete: boolean): void => {
			// The quick list never replaces the whole one when that came first.
			if (whole) return;
			whole = complete;
			modelLists.set(provider, found);
			if (status?.provider === provider) renderModels();
			// A /model menu open now shows the whole list.
			if (!menu.hidden && slashQuery(input.value)?.complete === true) updateMenu(false);
		};
		// A CLI's account list takes seconds to come (up to half a minute from
		// one that does not answer); its aliases and help are shown meanwhile.
		if (cli) {
			void bridge
				.assistantModels({ provider, baseUrl: "", quick: true })
				.then((found) => show(found, false))
				.catch(() => {});
		}
		void bridge
			.assistantModels({ provider, baseUrl: "" })
			.then((found) => show(found, true))
			.catch(() => {});
	}

	/** What the "not found" view was last drawn for; drawn again only when that changes, so a path being typed stays. */
	let missingFor = "";

	function renderMissing(): void {
		const drawnFor = JSON.stringify([status?.missing, status?.provider, status?.offered ?? []]);
		if (drawnFor === missingFor) return;
		missingFor = drawnFor;
		const setUp = button(t.assistantSetUp, { class: "assistant-primary" });
		setUp.addEventListener("click", () => void setView("settings"));
		if (status?.missing === "setup") {
			missing.replaceChildren(
				el("p", { class: "assistant-empty-title", text: t.assistantSetupTitle }),
				el("p", { class: "assistant-empty-hint", text: t.assistantSetupHint }),
				el("div", { class: "assistant-missing-actions", children: [setUp] }),
			);
			return;
		}
		const copilot = status?.provider === "copilot";
		const install = INSTALL[copilot ? "copilot" : "claude-code"];
		/** Asks the main process, then draws the answer; the view is drawn anew even when nothing changed. */
		const ask = async (request: () => Promise<AssistantStatus>): Promise<void> => {
			try {
				status = await request();
			} catch {
				// The view is drawn again as it was, with its buttons to press again.
			}
			missingFor = "";
			render();
		};
		const guide = button(t.assistantInstall, { class: "assistant-link" });
		guide.addEventListener("click", () => host.openLink(install.url));
		const locate = button(t.assistantLocate);
		locate.addEventListener("click", () => void ask(() => bridge.assistantLocate()));
		const retry = button(t.assistantRetry);
		retry.addEventListener("click", () => {
			retry.disabled = true;
			void ask(() => bridge.assistantStatus(true));
		});
		// Through this computer's folders: where a company's policy hides a drive, the file dialog cannot show the program.
		const search = button(t.assistantSearch, { class: "assistant-primary" });
		search.addEventListener("click", () => {
			search.disabled = true;
			search.textContent = t.assistantSearching;
			void ask(() => bridge.assistantSearch());
		});
		// What going through the folders found; none was started.
		const offered = (status?.offered ?? []).map((path) => {
			const use = button(t.assistantUse);
			use.addEventListener("click", () => {
				use.disabled = true;
				void ask(() => bridge.assistantUseFound(path));
			});
			return el("div", {
				class: "assistant-offered",
				children: [el("code", { class: "assistant-offered-path", text: path }), use],
			});
		});
		const path = el("input", {
			class: "assistant-path",
			attrs: {
				type: "text",
				spellcheck: "false",
				placeholder: t.assistantPathPlaceholder,
				"aria-label": t.assistantPathPlaceholder,
			},
		});
		const usePath = button(t.assistantUse);
		const submit = (): void => {
			const typed = path.value.trim();
			if (typed === "") return;
			usePath.disabled = true;
			void ask(() => bridge.assistantUsePath(typed));
		};
		usePath.addEventListener("click", submit);
		path.addEventListener("keydown", (event) => {
			if (event.key === "Enter") submit();
		});
		const report = button(t.assistantSearchReport, { class: "assistant-link" });
		report.addEventListener("click", () => {
			void bridge
				.assistantSearchReport()
				.then((text) => navigator.clipboard.writeText(text))
				.then(() => {
					report.textContent = t.assistantCopied;
					setTimeout(() => {
						report.textContent = t.assistantSearchReport;
					}, 1200);
				});
		});
		const useApi = button(t.assistantUseApi);
		useApi.addEventListener("click", () => void setView("settings"));
		missing.replaceChildren(
			el("p", {
				class: "assistant-empty-title",
				text: copilot ? t.copilotMissing : t.assistantMissing,
			}),
			...(offered.length === 0
				? []
				: [
						el("p", {
							class: "assistant-empty-hint",
							text: copilot ? t.copilotOffered : t.assistantOffered,
						}),
						el("div", { class: "assistant-offered-list", children: offered }),
					]),
			el("p", {
				class: "assistant-empty-hint",
				text: copilot ? t.copilotMissingHint : t.assistantMissingHint,
			}),
			el("code", { class: "assistant-command", text: install.command }),
			el("p", {
				class: "assistant-empty-hint",
				text: copilot ? t.copilotMissingLogin : t.assistantMissingLogin,
			}),
			el("div", { class: "assistant-missing-actions", children: [guide, retry] }),
			el("p", { class: "assistant-empty-hint", text: t.assistantSearchHint }),
			el("div", { class: "assistant-missing-actions", children: [search, locate] }),
			el("div", { class: "assistant-path-row", children: [path, usePath] }),
			el("div", { class: "assistant-missing-actions", children: [report] }),
			el("p", { class: "assistant-empty-hint", text: t.assistantOrApi }),
			el("div", { class: "assistant-missing-actions", children: [useApi] }),
		);
	}

	/** The send button, and the stop button beside it while a reply runs. */
	function drawSendButton(): void {
		const busy = active.reply !== null;
		stopButton.hidden = !busy;
		// While a reply runs what is typed goes to it: with nothing typed there is nothing to add.
		sendButton.disabled = status?.ready !== true || (busy && input.value.trim() === "");
		const waits = waitingCard(active) !== undefined;
		const label = waits ? t.waitAnswer : busy ? t.assistantSendWhileBusy : t.assistantSend;
		sendButton.title = label;
		sendButton.setAttribute("aria-label", label);
		const placeholder = waits
			? t.waitPlaceholder
			: busy
				? t.assistantPlaceholderBusy
				: t.assistantPlaceholder;
		if (input.placeholder !== placeholder) input.placeholder = placeholder;
	}

	/** What was written while the reply runs, each with a way to take it back. */
	function renderQueue(): void {
		queueList.hidden = active.queued.length === 0;
		queueList.replaceChildren(
			...(active.queued.length === 0
				? []
				: [el("div", { class: "assistant-queue-title", text: t.assistantQueued })]),
			...active.queued.map((item) => {
				const chat = active;
				const back = el("button", {
					class: "assistant-chip-close",
					attrs: { type: "button", title: t.assistantUnqueue, "aria-label": t.assistantUnqueue },
					children: [icon("close")],
				});
				back.addEventListener("click", () => unqueue(chat, item));
				return el("div", {
					class: "assistant-queued",
					attrs: { role: "listitem" },
					children: [el("span", { class: "assistant-queued-text", text: item.text }), back],
				});
			}),
		);
	}

	/** A message written while the reply runs: added to it, without stopping it. */
	function addToReply(chat: Chat, text: string): void {
		const item: Queued = { id: crypto.randomUUID(), text };
		chat.queued.push(item);
		// The answer takes it in when it can; else it is asked once the answer has ended.
		void bridge.assistantSteer(chat.id, item.id, text).catch(() => false);
		if (chat === active) {
			renderQueue();
			drawSendButton();
		}
	}

	/** Takes back a message not taken in yet: it comes back to the box, if the box is empty. */
	function unqueue(chat: Chat, item: Queued): void {
		const at = chat.queued.indexOf(item);
		if (at === -1) return;
		chat.queued.splice(at, 1);
		void bridge.assistantUnsteer(chat.id, item.id).catch(() => false);
		if (chat !== active) return;
		if (input.value.trim() === "") input.value = item.text;
		renderQueue();
		drawSendButton();
		input.focus();
	}

	/** Stops the reply; what was added to it and not taken in comes back to the box. */
	function stopReply(chat: Chat): void {
		if (chat.reply === null) return;
		stopped.add(chat);
		void bridge.assistantStop(chat.id);
	}

	function render(): void {
		refreshEditSummary();
		const ready = status?.ready === true;
		const busy = active.reply !== null;
		host.activity?.(busy);
		const chatting = view === "chat";
		missing.hidden = status === null || ready || !chatting;
		if (!missing.hidden) renderMissing();
		empty.hidden = !ready || active.messages.length > 0 || !chatting;
		log.hidden = active.messages.length === 0 || !chatting;
		history.hidden = view !== "history";
		settings.element.hidden = view !== "settings";
		composer.hidden = !chatting;
		input.disabled = !ready;
		// Asked for while the service was still being looked up: the box takes it now.
		if (focusWanted && ready && chatting && !element.hidden) {
			focusWanted = false;
			input.focus();
		}
		addButton.disabled = !ready;
		for (const item of quick.querySelectorAll("button")) item.disabled = !ready || busy;
		log.classList.toggle("busy", busy);
		updateJump();
		drawSendButton();
		refreshDocumentChip();
		drawModeButton();
		// The service's version is the settings' business (Settings → Assistant): the
		// title says it only while there is something to say, looking or missing.
		subtitle.textContent = status === null ? t.assistantLooking : status.label;
		subtitle.title = status?.detail ?? "";
		subtitle.hidden = ready;
		settingsButton.setAttribute("aria-pressed", String(view === "settings"));
		historyButton.setAttribute("aria-pressed", String(view === "history"));
		newChat.disabled = active.messages.length === 0;
		modelSelect.hidden = !ready;
		modelRow.hidden = !ready;
		if (ready && modelSelect.dataset.for !== `${status?.provider}\u0000${status?.model}`) {
			modelSelect.dataset.for = `${status?.provider}\u0000${status?.model}`;
			renderModels();
		}
	}

	async function setView(next: typeof view): Promise<void> {
		view = next;
		render();
		if (next === "settings") await settings.show();
		else if (next === "history") await renderHistory();
		else if (status?.ready === true) input.focus();
	}

	function refreshSelection(): void {
		// Called on a tab switch too: the document chip follows the active document.
		documentOpen = true;
		refreshDocumentChip();
		const selection = host.selection().trim();
		if (droppedSelection !== null && droppedSelection.trim() !== selection) droppedSelection = null;
		const visible = selection !== "" && droppedSelection === null;
		selectionChip.hidden = !visible;
		context.hidden = !visible;
		if (!visible) return;
		const preview = selection.replace(/\s+/g, " ");
		selectionText.textContent = format(
			t.assistantSelection,
			preview.length > 40 ? `${preview.slice(0, 40)}…` : preview,
		);
		selectionChip.title = selection.slice(0, 1000);
	}

	// --- Chats ---------------------------------------------------------------------

	const dateFormat = new Intl.DateTimeFormat(host.lang, {
		dateStyle: "medium",
		timeStyle: "short",
	});

	async function renderHistory(): Promise<void> {
		let list: readonly ChatSummary[];
		try {
			list = await bridge.assistantChats();
		} catch (error) {
			history.replaceChildren(
				el("p", {
					class: "assistant-error",
					text: format(t.assistantActionFailed, host.errorText(error)),
				}),
			);
			return;
		}
		if (view !== "history") return;
		const start = button(t.assistantNewChat, { class: "assistant-primary", icon: "new" });
		start.addEventListener("click", () => startChat());
		const fold = (text: string): string => text.toLocaleLowerCase(host.lang);
		const search = el("input", {
			class: "assistant-history-search",
			attrs: {
				type: "search",
				placeholder: t.assistantSearchChats,
				"aria-label": t.assistantSearchChats,
				value: historyQuery,
			},
		});
		const results = el("div", { class: "assistant-history-results" });
		const filter = (): void => {
			historyQuery = search.value;
			const query = fold(search.value.trim());
			const shownRows = rows
				.filter(({ title }) => query === "" || fold(title).includes(query))
				.map(({ row }) => row);
			results.replaceChildren(
				list.length === 0
					? el("p", { class: "assistant-empty-hint", text: t.assistantNoChats })
					: shownRows.length === 0
						? el("p", {
								class: "assistant-empty-hint",
								text: format(t.assistantNoMatches, search.value.trim()),
							})
						: el("ul", { class: "assistant-history-list", children: shownRows }),
			);
		};
		search.addEventListener("input", filter);
		const rows = list.map((summary) => {
			const running = chats.get(summary.id)?.reply != null;
			const open = el("button", {
				class: "assistant-history-open",
				attrs: { type: "button", ...(summary.id === active.id ? { "aria-current": "true" } : {}) },
				children: [
					el("span", {
						class: "assistant-history-title",
						text: summary.title || t.assistantUntitledChat,
					}),
					el("span", {
						class: "assistant-history-meta",
						text: [
							dateFormat.format(summary.updated),
							providerLabel(t, summary.provider),
							format(t.assistantMessageCount, summary.count),
							...(running ? [t.assistantRunning] : []),
						].join(" · "),
					}),
				],
			});
			open.addEventListener("click", () => void openChat(summary.id));
			const remove = iconButton(
				"close",
				format(t.assistantDeleteChat, summary.title || t.assistantUntitledChat),
			);
			remove.addEventListener("click", () => void deleteChat(summary));
			return {
				title: summary.title || t.assistantUntitledChat,
				row: el("li", { class: "assistant-history-row", children: [open, remove] }),
			};
		});
		history.replaceChildren(
			el("div", {
				class: "assistant-history-header",
				children: [el("p", { class: "assistant-empty-title", text: t.assistantChats }), start],
			}),
			...(list.length > 0 ? [search] : []),
			results,
		);
		filter();
	}

	/** What the chat list was filtered by, kept while the panel is open. */
	let historyQuery = "";

	/** A new, empty chat; the current one stays in the list. */
	function startChat(): void {
		if (active.messages.length === 0 && active.reply === null) {
			active.provider = status?.provider ?? active.provider;
		} else {
			active = blankChat();
			chats.set(active.id, active);
		}
		void refreshRecent();
		showChat();
		void setView("chat");
	}

	function fromStored(stored: StoredChat): Chat {
		return {
			...stored,
			messages: stored.messages.map((message) => ({
				role: message.role,
				text: message.text,
				error: message.error,
				done: true,
				notes: message.notes,
				...(message.model === undefined ? {} : { model: message.model }),
				...(message.steered === undefined ? {} : { steered: [...message.steered] }),
			})),
			sources: [...(stored.sources ?? [])],
			skipped: [...(stored.skipped ?? [])],
			sent: new Map(),
			reply: null,
			ended: null,
			queued: [],
			documents: new Map(),
		};
	}

	async function openChat(id: string): Promise<void> {
		let chat = chats.get(id);
		if (chat === undefined) {
			const stored = await bridge.assistantChat(id);
			if (stored === null) return;
			chat = fromStored(stored);
			chats.set(id, chat);
		}
		// An empty chat left behind is not kept.
		if (active !== chat && active.messages.length === 0) chats.delete(active.id);
		active = chat;
		showChat();
		void setView("chat");
	}

	async function deleteChat(summary: ChatSummary): Promise<void> {
		if (
			!window.confirm(
				format(t.assistantDeleteChatConfirm, summary.title || t.assistantUntitledChat),
			)
		) {
			return;
		}
		const chat = chats.get(summary.id);
		if (chat !== undefined) stopReply(chat);
		chats.delete(summary.id);
		await bridge.assistantDeleteChat(summary.id);
		if (active.id === summary.id) {
			active = blankChat();
			chats.set(active.id, active);
			showChat();
		}
		await renderHistory();
	}

	function save(chat: Chat): void {
		if (chat.messages.length === 0) return;
		const messages: StoredMessage[] = chat.messages.map(
			({ role, text, error, notes, model, steered }) => ({
				role,
				text,
				error,
				notes,
				...(model === undefined || model === "" ? {} : { model }),
				...(steered === undefined || steered.length === 0 ? {} : { steered }),
			}),
		);
		const stored: StoredChat = {
			id: chat.id,
			title: chat.title,
			provider: chat.provider,
			sessionId: chat.sessionId,
			folder: chat.folder,
			created: chat.created,
			updated: chat.updated,
			messages,
			...(chat.sources.length === 0 ? {} : { sources: chat.sources }),
			...(chat.skipped.length === 0 ? {} : { skipped: chat.skipped }),
		};
		bridge.assistantSaveChat(stored).catch(() => {});
	}

	// --- Messages ------------------------------------------------------------------

	/** Shows the active chat from its messages. */
	function showChat(): void {
		shown.clear();
		log.replaceChildren();
		for (const message of active.messages) appendMessage(message);
		log.scrollTop = log.scrollHeight;
		renderQueue();
		renderSources();
		renderTemplate();
		render();
	}

	function appendMessage(message: Message): void {
		const body = el("div", { class: "assistant-body" });
		const element = el("div", {
			class: `assistant-message assistant-${message.role}`,
			children: [
				...(message.notes.length === 0
					? []
					: [el("div", { class: "assistant-notes", text: message.notes.join(" · ") })]),
				body,
			],
		});
		shown.set(message, { element, body });
		log.append(element);
		if (message.role === "user") {
			body.textContent = message.text;
			element.append(questionTools(message));
		} else renderReply(message);
	}

	function toolButton(name: IconName, label: string): HTMLButtonElement {
		const tool = iconButton(name, label);
		tool.classList.add("assistant-tool");
		return tool;
	}

	/** Under a question: copy it, or put it back in the input to change and ask again. */
	function questionTools(message: Message): HTMLElement {
		const copy = toolButton("copy", t.assistantCopy);
		copy.addEventListener("click", () => {
			void navigator.clipboard.writeText(message.text).then(() => flash(copy));
		});
		const edit = toolButton("pencil", t.assistantEditMessage);
		edit.addEventListener("click", () => {
			if (status?.ready !== true) return;
			input.value = message.text;
			input.focus();
			input.setSelectionRange(input.value.length, input.value.length);
		});
		return el("div", { class: "assistant-message-tools", children: [copy, edit] });
	}

	/** A tool button shows a check for a moment once it has done its work. */
	function flash(tool: HTMLButtonElement): void {
		tool.replaceChildren(icon("check"));
		tool.classList.add("done");
		setTimeout(() => {
			tool.classList.remove("done");
			tool.replaceChildren(icon(tool.dataset.icon as Parameters<typeof icon>[0]));
		}, 1200);
	}

	let renderQueued: Message | null = null;
	function scheduleRender(message: Message): void {
		if (renderQueued === message) return;
		renderQueued = message;
		requestAnimationFrame(() => {
			renderQueued = null;
			renderReply(message);
		});
	}

	function nearBottom(): boolean {
		return log.scrollHeight - log.scrollTop - log.clientHeight < 60;
	}

	/** The button down to the latest message shows while the log is scrolled up. */
	function updateJump(): void {
		jump.hidden = log.hidden || view !== "chat" || nearBottom();
	}
	/** Whether the log was at its end when last scrolled: what grows later keeps it there. */
	let pinned = true;
	/** The log's sizes when last looked at: a scroll that comes with a change in them is the layout's, not the user's. */
	let sizes = "";
	const measure = (): string => `${log.scrollHeight}:${log.clientHeight}:${log.clientWidth}`;
	log.addEventListener(
		"scroll",
		() => {
			const now = measure();
			if (now === sizes) pinned = nearBottom();
			else if (pinned) log.scrollTop = log.scrollHeight;
			sizes = measure();
			updateJump();
		},
		{ passive: true },
	);
	/**
	 * A reply's diagram loads after it is drawn, and a long question grows the
	 * box under the log: either would leave the end of the reply under the box
	 * and the button down to it over the reply's own buttons.
	 */
	function keepAtEnd(): void {
		if (pinned) log.scrollTop = log.scrollHeight;
		sizes = measure();
		updateJump();
	}
	log.addEventListener(
		"load",
		(event) => {
			if (event.target instanceof HTMLImageElement) keepAtEnd();
		},
		true,
	);
	new ResizeObserver(() => keepAtEnd()).observe(log);

	/** The start of a diagram or of actions still coming in: shown as a placeholder, not as JSON. */
	const OPEN_BLOCK =
		/^ {0,3}(?:`{3,}|~{3,})[ \t]*(kalem-diagram|kalem-actions|kalem-confluence|kalem-jira|kalem-tool)[ \t]*$/m;

	/** The field the user types in within an element, to put the caret back after a redraw. */
	function caretIn(parent: HTMLElement): (() => void) | null {
		const field = document.activeElement;
		if (!(field instanceof HTMLElement) || !parent.contains(field)) return null;
		const [start, end] =
			field instanceof HTMLInputElement ? [field.selectionStart, field.selectionEnd] : [null, null];
		return () => {
			if (!field.isConnected) return;
			field.focus({ preventScroll: true });
			if (field instanceof HTMLInputElement && start !== null) field.setSelectionRange(start, end);
		};
	}

	function renderReply(message: Message): void {
		refreshEditSummary();
		const view = shown.get(message);
		if (view === undefined) return;
		const follow = nearBottom();
		// While a reply streams in, a finished diagram already shows; an open one is a placeholder.
		// Confluence look-ups show as steps, not as their requests.
		// Commands and proposed changes show where they came in the text, after
		// what the reply said about them: the text is cut there, each piece drawn alone.
		const placed = placedCards(message);
		const cuts = [...new Set(placed.map((card) => card.at))].sort((a, b) => a - b);
		const pieces: { text: string; parts: ReplyPart[]; cut: number | null }[] = [];
		let from = 0;
		for (const cut of [...cuts, null]) {
			const text = withoutRequests(message.text.slice(from, cut ?? undefined));
			pieces.push({ text, parts: text.trim() === "" ? [] : splitReply(text), cut });
			if (cut !== null) from = cut;
		}
		const lastPiece = pieces[pieces.length - 1] as (typeof pieces)[number];
		const tail = lastPiece.parts;
		let pending: string | null = null;
		const last = tail.at(-1);
		if (!message.done && last?.kind === "markdown") {
			const open = OPEN_BLOCK.exec(last.text);
			if (open !== null) {
				tail.pop();
				const before = last.text.slice(0, open.index);
				if (before.trim() !== "") tail.push({ kind: "markdown", text: before });
				pending =
					open[1] === "kalem-actions"
						? t.assistantPreparing
						: open[1] === "kalem-tool"
							? t.assistantThinking
							: open[1] === "kalem-confluence"
								? t.assistantConfluenceLooking
								: open[1] === "kalem-jira"
									? t.assistantJiraLooking
									: t.assistantDrawing;
			}
		}
		const parts: ReplyPart[] = pieces.flatMap((piece) => piece.parts);
		const nodes: Node[] = [];
		let index = 0;
		for (const piece of pieces) {
			for (const part of piece.parts) {
				nodes.push(
					part.kind === "markdown"
						? markdown(part.text, message.done)
						: part.kind === "diagram"
							? diagramCard(part)
							: actionsCard(part.actions, message, index),
				);
				index++;
			}
			for (const card of placed) {
				if (card.at !== piece.cut) continue;
				if (card.kind === "edit") nodes.push(editCard(card.edit));
				else if (card.kind === "steered") nodes.push(steeredCard(card.text));
				else if (card.kind === "approval") nodes.push(questionCard(card.request, message));
				else nodes.push(commandCard(card.run, message));
			}
		}
		const steps = stepsView(message);
		if (steps !== null) nodes.unshift(steps);
		if (message.plan !== undefined && message.plan.length > 0)
			nodes.unshift(planCard(t, message.plan));
		const review = message.review;
		if (message.checks !== undefined && message.checks.length > 0 && review !== undefined) {
			nodes.unshift(
				checksCard(t, host.lang, {
					checks: message.checks,
					rules: message.rulesRan === true,
					steps: message.stepsRan === true,
					team: message.teamRan === true,
					...(message.teamRan === true ? { watch: () => watchTeam(review, message) } : {}),
					done: message.done,
					now: Date.now(),
					view: checksViewOf(message),
					step: stepLabel,
					retry: (index) => void bridge.assistantRetryCheck(review, index),
				}),
			);
		}
		if (message.findings !== undefined && message.findings.length > 0) {
			nodes.push(
				findingsCard(
					t,
					message.findings,
					(finding) => findingStates.get(finding) ?? "open",
					reviewActions(message),
					viewOf(message),
				),
			);
		}
		for (const change of message.changes ?? []) {
			nodes.push(changeLine(t, change, () => void undoChange(message, change)));
		}
		const undoable = (message.changes ?? []).filter((change) => change.undone !== true);
		if (message.done && undoable.length > 1) {
			const all = el("button", {
				class: "assistant-link",
				text: t.assistantUndoAll,
				attrs: { type: "button" },
			});
			all.addEventListener("click", async () => {
				for (const change of [...undoable].reverse()) await undoChange(message, change);
			});
			nodes.push(
				el("div", {
					class: "assistant-change assistant-change-line assistant-undo-all",
					children: [all],
				}),
			);
		}
		const waitsForUser = (message.approvals ?? []).some(
			(request) =>
				request.choices !== undefined &&
				(approvalStates.get(request.id) ?? "waiting") === "waiting",
		);
		if (!message.done && message.error === null && !waitsForUser) {
			const lastStep = message.lastStep ?? message.steps?.at(-1);
			if (pending !== null) nodes.push(waiting(pending, message));
			else if (message.text === "" || (lastStep !== undefined && message.text.endsWith("\n\n")))
				nodes.push(waiting(lastStep ?? t.assistantThinking, message));
			else nodes.push(el("span", { class: "assistant-typing" }));
		}
		if (message.error !== null) {
			nodes.push(
				el("div", { class: "assistant-error", attrs: { role: "alert" }, text: message.error }),
			);
		}
		if (message.done && (message.text.trim() !== "" || message.error !== null)) {
			nodes.push(replyFooter(message, parts));
		}
		const caret = caretIn(view.body);
		view.body.replaceChildren(...nodes);
		caret?.();
		if (follow) log.scrollTop = log.scrollHeight;
		// What the reply added is not the user scrolling: their next scroll is judged against it.
		sizes = measure();
		updateJump();
	}

	/** One look into the workspace, as the chat says it. */
	function stepLabel(tool: string, detail: string): string {
		// Kalem's own tools, as Claude Code calls them through its MCP server.
		switch (tool.replace(/^mcp__kalem__/, "")) {
			case "search":
			case "Grep":
				return format(t.assistantStepSearch, detail);
			case "read_file":
			case "Read":
				return format(t.assistantStepRead, detail);
			case "propose_edit":
				return format(t.assistantStepEdit, detail);
			case "run_command":
				return format(t.assistantStepTerminal, detail);
			case "confluence_search":
			case "confluence_search_content":
				return format(t.assistantStepConfluenceSearch, detail);
			case "confluence_search_title":
				return format(t.assistantStepConfluenceTitles, detail);
			case "confluence_read_page":
				return format(t.assistantStepConfluenceRead, detail);
			case "confluence_get_attachment":
				return format(t.assistantStepConfluenceAttachment, detail);
			case "confluence_page_history":
				return format(t.assistantStepConfluenceHistory, detail);
			case "confluence_find_user":
				return format(t.assistantStepConfluenceUser, detail);
			case "jira_get_issue":
				return format(t.assistantStepJiraIssue, detail);
			case "jira_search":
				return format(t.assistantStepJiraSearch, detail);
			case "jira_get_attachment":
				return format(t.assistantStepJiraAttachment, detail);
			case "jira_get_history":
				return format(t.assistantStepJiraHistory, detail);
			case "jira_get_comments":
				return format(t.assistantStepJiraComments, detail);
			case "jira_get_worklogs":
				return format(t.assistantStepJiraWorklogs, detail);
			case "jira_get_development":
				return format(t.assistantStepJiraDevelopment, detail);
			case "jira_list_sprints":
				return format(t.assistantStepJiraSprints, detail);
			case "kalem_help":
				return format(t.assistantStepHelp, detail);
			case "settings_find":
			case "extension_settings_find":
				return format(t.assistantStepSettingsFind, detail);
			case "settings_set":
			case "extension_settings_set":
			case "pane_move":
			case "pane_show":
				return detail === "" ? t.assistantStepSettings : format(t.assistantChanged, detail);
			case "app_command":
				return format(t.assistantStepCommand, detail);
			case "document_outline":
				return t.assistantStepOutline;
			case "document_read":
				return format(t.assistantStepDocumentRead, detail);
			case "document_search":
				return format(t.assistantStepDocumentSearch, detail);
			case "document_edit":
				return t.assistantStepDocumentEdit;
			case "ask_form":
			case "app_form":
				return detail === "" ? t.assistantStepAskForm : `${t.assistantStepAskForm}: ${detail}`;
			case "ask_teammate":
				return t.assistantStepAskTeammate;
			case "submit_result":
				return t.assistantStepSubmit;
			case "Bash":
				return format(t.assistantStepTerminal, detail);
			case "WebFetch":
			case "WebSearch":
				return format(t.assistantStepWeb, detail);
			case "list_files":
			case "Glob":
			case "LS":
				return detail === "" ? t.assistantStepListAll : format(t.assistantStepList, detail);
			default: {
				const name = tool
					.replace(/^mcp__kalem__/, "")
					.replace(/^mcp__(.+?)__/, "$1 · ")
					.replaceAll("_", " ");
				return detail === "" ? name : `${name}: ${detail}`;
			}
		}
	}

	/** What became of each proposed change: applied, or set aside. */
	const editStates = new Map<
		string,
		{ kind: "applied" | "discarded" } | { kind: "failed"; text: string }
	>();

	/** What became of a change: the user's answer, else what the main process did with it at once. */
	function editState(
		proposed: ProposedEdit,
	): { kind: "applied" | "discarded" | "auto" } | { kind: "failed"; text: string } | undefined {
		const state = editStates.get(proposed.id);
		if (state !== undefined) return state;
		if (proposed.applied === true) return { kind: "auto" };
		if (proposed.failed !== undefined) return { kind: "failed", text: proposed.failed };
		return undefined;
	}

	/** The changes waiting above the question box: the document's, and the files' still to apply. */

	/** The reply a proposed change came in. */
	const replyOf = (id: string): Message | undefined =>
		active.messages.find((message) => message.edits?.some((proposed) => proposed.id === id));

	/** Draws a reply's cards again, once its changes were applied or set aside from the list. */
	function redrawReplyOf(id: string): void {
		const message = replyOf(id);
		const card = log.querySelector(`[data-edit="${CSS.escape(id)}"]`);
		if (message?.edits !== undefined && card !== null)
			redrawEdits(card.parentElement, message.edits);
		else refreshEditSummary();
	}

	/** The changes the active chat proposed to a file and that wait for the user, in order. */
	function waitingFor(path: string): ProposedEdit[] {
		return active.messages.flatMap((message) =>
			(message.edits ?? []).filter((proposed) => {
				const state = editState(proposed);
				return proposed.path === path && (state === undefined || state.kind === "failed");
			}),
		);
	}

	/**
	 * Opens a file's waiting changes in its tab, a line at a time; what is decided there
	 * comes back to the chat. Resolves `false` when it cannot (a new file, one changed since).
	 */
	async function openFile(path: string): Promise<boolean> {
		const edits = waitingFor(path);
		const first = edits[0];
		if (first === undefined || host.reviewEdits === undefined) return false;
		return host.reviewEdits(edits, (kept) => {
			for (const [index, proposed] of edits.entries()) {
				editStates.set(proposed.id, { kind: kept[index] === true ? "applied" : "discarded" });
			}
			redrawReplyOf(first.id);
		});
	}

	/** The files the active chat proposed to change and that wait for the user, a line for each. */
	function pendingFiles(): FileEdits[] {
		const byPath = new Map<string, ProposedEdit[]>();
		for (const message of active.messages) {
			for (const proposed of message.edits ?? []) {
				const state = editState(proposed);
				if (state !== undefined && state.kind !== "failed") continue;
				byPath.set(proposed.path, [...(byPath.get(proposed.path) ?? []), proposed]);
			}
		}
		return [...byPath.entries()].map(([path, edits]) => {
			let added = 0;
			let removed = 0;
			for (const proposed of edits) {
				for (const line of lineDiff(proposed.oldText, proposed.newText)) {
					if (line.kind === "+") added++;
					else if (line.kind === "-") removed++;
				}
			}
			const first = edits[0] as ProposedEdit;
			// Being reviewed in its tab: what is left of it there.
			const left = host.reviewCounts?.(first.id) ?? null;
			return {
				path,
				added: left?.added ?? added,
				removed: left?.removed ?? removed,
				created: first.oldText === "",
				// In their order: a later change to the file finds the text the earlier one left.
				async apply() {
					if (host.decideReview?.(first.id, true) === true) return;
					for (const proposed of edits) await applyProposed(proposed);
					redrawReplyOf(first.id);
				},
				discard() {
					if (host.decideReview?.(first.id, false) === true) return;
					for (const proposed of edits) editStates.set(proposed.id, { kind: "discarded" });
					redrawReplyOf(first.id);
				},
				// The file opens in its tab with the change a line at a time; else its card shows it.
				show() {
					const card = log.querySelector<HTMLElement>(`[data-edit="${CSS.escape(first.id)}"]`);
					card?.scrollIntoView({ block: "nearest" });
					card?.querySelector<HTMLElement>(".assistant-fold-head")?.click();
				},
			};
		});
	}

	function refreshEditSummary(): void {
		editSummary.update(documentEdits, pendingFiles());
	}

	/** Writes a change; what became of it is kept for its card. */
	async function applyProposed(proposed: ProposedEdit): Promise<void> {
		try {
			await bridge.assistantApplyEdit(proposed.id);
			editStates.set(proposed.id, { kind: "applied" });
		} catch (error) {
			editStates.set(proposed.id, { kind: "failed", text: host.errorText(error) });
		}
	}

	/** A reply's cards of changes, drawn again after one is decided. */
	function redrawEdits(within: Element | null, edits: readonly ProposedEdit[]): void {
		refreshEditSummary();
		if (within === null) return;
		for (const proposed of edits) {
			within
				.querySelector(`[data-edit="${CSS.escape(proposed.id)}"]`)
				?.replaceWith(editCard(proposed));
		}
	}

	/** Which folding cards the user opened: a reply is drawn again with every piece that comes in. */
	const foldOpen = new Map<string, boolean>();

	/**
	 * A card that folds: a head that says what it is at a glance (an icon, a
	 * title, a badge), the line that says why, always shown, and the details
	 * (a diff, what a command printed) that open from the head. Commands and
	 * proposed changes share it.
	 */
	function foldCard(options: {
		readonly key: string;
		readonly kind: "command" | "edit";
		readonly state: string;
		readonly icon: Parameters<typeof icon>[0];
		readonly title: Node[];
		readonly meta: Node[];
		readonly lead: string;
		readonly body: Node[];
		readonly footer: Node[];
		readonly attrs?: Record<string, string>;
		/** Opens it elsewhere instead of unfolding it; resolves `false` when it cannot. */
		readonly open?: () => Promise<boolean>;
	}): HTMLElement {
		const open = foldOpen.get(options.key) ?? false;
		const bodyId = `fold-${options.key.replace(/[^\w-]/g, "_")}`;
		const body = el("div", {
			class: "assistant-fold-body",
			attrs: { id: bodyId },
			children: options.body,
		});
		body.hidden = !open;
		const head = el("button", {
			class: "assistant-fold-head",
			attrs: {
				type: "button",
				"aria-expanded": String(open),
				"aria-controls": bodyId,
				title: open ? t.assistantFoldHide : t.assistantFoldShow,
			},
			children: [
				el("span", { class: "assistant-fold-chevron", children: [icon("chevron")] }),
				el("span", { class: "assistant-fold-icon", children: [icon(options.icon)] }),
				el("span", { class: "assistant-fold-title", children: options.title }),
				el("span", { class: "assistant-fold-meta", children: options.meta }),
			],
		});
		const card = el("div", {
			class: `assistant-fold assistant-fold-${options.kind}${options.kind === "edit" ? " assistant-edit" : ""} ${options.state}${open ? " open" : ""}`,
			attrs: options.attrs ?? {},
			children: [
				head,
				...(options.lead === ""
					? []
					: [el("p", { class: "assistant-fold-lead", text: options.lead })]),
				body,
				...options.footer,
			],
		});
		const toggle = (): void => {
			const now = !card.classList.contains("open");
			body.hidden = !now;
			card.classList.toggle("open", now);
			head.setAttribute("aria-expanded", String(now));
			head.title = now ? t.assistantFoldHide : t.assistantFoldShow;
			foldOpen.set(options.key, now);
		};
		head.addEventListener("click", () => {
			const open = options.open;
			if (open === undefined || card.classList.contains("open")) toggle();
			else
				void open().then((opened) => {
					if (!opened) toggle();
				});
		});
		return card;
	}

	/** The commands and proposed changes of a reply, each where it came in the text. */
	function placedCards(
		message: Message,
	): ({ at: number } & (
		| { kind: "run"; run: CommandRun }
		| { kind: "edit"; edit: ProposedEdit }
		| { kind: "steered"; text: string }
		| { kind: "approval"; request: ApprovalRequest }
	))[] {
		const end = message.text.length;
		const cards: ({ at: number } & (
			| { kind: "run"; run: CommandRun }
			| { kind: "edit"; edit: ProposedEdit }
			| { kind: "steered"; text: string }
			| { kind: "approval"; request: ApprovalRequest }
		))[] = [];
		for (const run of message.runs ?? [])
			cards.push({ at: Math.min(run.at, end), kind: "run", run });
		for (const edit of message.edits ?? []) {
			cards.push({ at: Math.min(message.editAt?.[edit.id] ?? end, end), kind: "edit", edit });
		}
		// What the user added shows where the answer took it in, or, taken in half-way through
		// a paragraph (Claude Code reads it as it comes), after that paragraph.
		for (const steered of message.steered ?? []) {
			const at = Math.min(steered.at, end);
			const between =
				at === 0 || message.text[at - 1] === "\n" || message.text.startsWith("\n", at);
			const paragraph = between ? at : message.text.indexOf("\n\n", at);
			cards.push({ at: paragraph === -1 ? end : paragraph, kind: "steered", text: steered.text });
		}
		// A question shows where it was asked: what the reply says after it comes under it.
		for (const request of message.approvals ?? []) {
			const at = Math.min(message.approvalAt?.[request.id] ?? end, end);
			cards.push({ at, kind: "approval", request });
		}
		// In the order they came, at the same place too.
		return cards
			.map((card, order) => ({ card, order }))
			.sort((a, b) => a.card.at - b.card.at || a.order - b.order)
			.map(({ card }) => card);
	}

	/** A question to the user: to allow a change, a form, or what they are waited for to do. */
	function questionCard(request: ApprovalRequest, message: Message): HTMLElement {
		const waits = !message.done && (approvalStates.get(request.id) ?? "waiting") === "waiting";
		// Drawn once while it waits: the reply is drawn again as it goes, what the user typed stays.
		const kept = waits ? waitingCards.get(request) : undefined;
		if (kept !== undefined) return kept;
		const card = buildQuestion(request, message);
		if (waits) waitingCards.set(request, card);
		else waitingCards.delete(request);
		return card;
	}

	const waitingCards = new WeakMap<ApprovalRequest, HTMLElement>();

	function buildQuestion(request: ApprovalRequest, message: Message): HTMLElement {
		const state = approvalStates.get(request.id) ?? "waiting";
		// A card that waited for the user when the reply ended was not answered.
		const unanswered = request.choices !== undefined && message.done && state === "waiting";
		return approvalCard(
			t,
			request,
			unanswered ? "denied" : state,
			(answer) => {
				if (request.choices !== undefined) {
					answerWait(request, answer);
					return;
				}
				approvalStates.set(request.id, answer.approved ? "allowed" : "denied");
				noteAnswer(request, message, answer);
				void bridge.assistantApprove(request.id, answer);
				renderReply(message);
			},
			approvalChosen.get(request.id),
		);
	}

	/** What the user added while the reply ran, where the answer went on with it. */
	function steeredCard(text: string): HTMLElement {
		return el("div", {
			class: "assistant-steered",
			children: [
				el("div", { class: "assistant-steered-label", text: t.assistantSteered }),
				el("div", { class: "assistant-steered-text", text }),
			],
		});
	}

	/** A command the reply ran in a terminal: its line and why; what it printed opens from it. */
	function commandCard(run: CommandRun, message: Message): HTMLElement {
		const running = !run.done && !message.done && message.error === null;
		const state = running ? "running" : run.failed === true ? "failed" : run.done ? "ok" : "ended";
		const badge =
			state === "running"
				? [
						el("span", { class: "assistant-fold-spinner", attrs: { "aria-hidden": "true" } }),
						document.createTextNode(t.assistantCommandRunning),
					]
				: state === "failed"
					? [
							icon("close"),
							document.createTextNode(
								run.code === null
									? t.assistantCommandStopped
									: run.code === undefined
										? t.assistantCommandFailed
										: format(t.assistantCommandExit, run.code),
							),
						]
					: state === "ok"
						? [
								icon("check"),
								document.createTextNode(
									run.code === undefined || run.code === 0
										? t.assistantCommandOk
										: format(t.assistantCommandExit, String(run.code)),
								),
							]
						: [];
		const output = run.output ?? "";
		const lines = output === "" ? 0 : output.split("\n").length;
		return foldCard({
			key: `run:${run.key}`,
			kind: "command",
			state,
			icon: "terminal",
			title: [
				el("span", { class: "assistant-fold-prompt", text: "$", attrs: { "aria-hidden": "true" } }),
				el("code", { class: "assistant-fold-cmdline", text: run.command.split("\n")[0] ?? "" }),
			],
			meta: [
				...(lines > 0
					? [
							el("span", {
								class: "assistant-fold-count",
								text: format(t.assistantCommandLines, lines),
							}),
						]
					: []),
				...(badge.length === 0
					? []
					: [el("span", { class: `assistant-fold-badge ${state}`, children: badge })]),
			],
			lead: run.reason ?? "",
			body: [
				...(run.command.includes("\n") || run.command.length > 80
					? [el("pre", { class: "assistant-fold-full", text: run.command })]
					: []),
				el("pre", {
					class: `assistant-terminal-output${output === "" ? " empty" : ""}`,
					attrs: { "aria-label": t.assistantCommandOutput },
					text: running ? "…" : output === "" ? t.assistantCommandNoOutput : output,
				}),
			],
			footer: [],
		});
	}

	/** A proposed change to a workspace file: what it takes out and puts in, applied on request. */
	function editCard(proposed: ProposedEdit): HTMLElement {
		const state = editState(proposed);
		const diff = el("pre", { class: "assistant-edit-diff" });
		let added = 0;
		let removed = 0;
		for (const line of lineDiff(proposed.oldText, proposed.newText)) {
			if (line.kind === "+") added++;
			else if (line.kind === "-") removed++;
			diff.append(
				el("span", {
					class: `assistant-diff-line diff-${line.kind === "+" ? "add" : line.kind === "-" ? "remove" : "keep"}`,
					text: `${line.kind} ${line.text}\n`,
				}),
			);
		}
		const status = el("p", { class: "assistant-edit-state", attrs: { role: "status" } });
		const waiting = state === undefined || state.kind === "failed";
		if (state?.kind === "applied")
			status.textContent = format(t.assistantEditApplied, proposed.path);
		else if (state?.kind === "auto")
			status.textContent = format(t.assistantEditAuto, proposed.path);
		else if (state?.kind === "discarded") status.textContent = t.assistantEditDiscarded;
		else if (state?.kind === "failed") {
			status.textContent = format(t.assistantEditFailed, state.text);
			status.classList.add("failed");
		}
		const name = proposed.path.split(/[\\/]/).pop() ?? proposed.path;
		const folder = proposed.path.slice(0, proposed.path.length - name.length);
		const card = foldCard({
			key: `edit:${proposed.id}`,
			kind: "edit",
			state:
				state === undefined || state.kind === "failed"
					? "pending"
					: state.kind === "auto"
						? "applied"
						: state.kind,
			icon: "pencil",
			title: [
				el("span", {
					class: "assistant-edit-path",
					attrs: { title: proposed.path },
					children: [
						...(folder === ""
							? []
							: [el("span", { class: "assistant-edit-folder", text: folder })]),
						document.createTextNode(name),
					],
				}),
				...(proposed.oldText === ""
					? [el("span", { class: "assistant-edit-new", text: t.assistantEditNew })]
					: []),
			],
			meta: [
				el("span", { class: "assistant-diff-count add", text: `+${added}` }),
				el("span", { class: "assistant-diff-count remove", text: `−${removed}` }),
			],
			lead: proposed.summary,
			body: [diff],
			footer: [status],
			attrs: { "data-edit": proposed.id },
			// Waiting: it opens in the editor, decided there or in the list; the diff only when it cannot.
			...(waiting ? { open: () => openFile(proposed.path) } : {}),
		});
		return card;
	}

	/** The looks into the workspace behind a reply, folded away once it is done. */
	function stepsView(message: Message): HTMLElement | null {
		const steps = message.steps ?? [];
		if (steps.length === 0) return null;
		const view = el("details", {
			class: "assistant-steps",
			children: [
				el("summary", { text: format(t.assistantSteps, steps.length) }),
				el("ol", { children: steps.map((step) => el("li", { text: step })) }),
			],
		});
		return view;
	}

	/** When each reply began to be waited for: its clock counts from there. */
	const waitingSince = new WeakMap<Message, number>();
	/** The length of the waiting animations' common loop, in milliseconds. */
	const WAIT_LOOP = 2400;

	/**
	 * What shows while a reply is on its way: moving dots, the step in hand and
	 * the time gone by. A reply is drawn again with every piece that comes in,
	 * so the animations are set to the reply's own clock; started anew each
	 * time, they would stand still on their first frame.
	 */
	function waiting(label: string, message: Message): HTMLElement {
		let since = waitingSince.get(message);
		if (since === undefined) {
			since = Date.now();
			waitingSince.set(message, since);
		}
		const gone = Date.now() - since;
		const view = el("div", {
			class: "assistant-waiting",
			attrs: { role: "status" },
			children: [
				el("span", {
					class: "assistant-dots",
					attrs: { "aria-hidden": "true" },
					children: [el("span"), el("span"), el("span")],
				}),
				el("span", { class: "assistant-wait-label", text: label }),
				el("span", {
					class: "assistant-wait-time",
					text: duration(gone),
					attrs: { "data-started": String(since), "aria-hidden": "true" },
				}),
			],
		});
		view.style.setProperty("--wait-phase", `${-(gone % WAIT_LOOP)}ms`);
		tickWaiting();
		return view;
	}

	/** The waiting clocks count up in place, once a second, while any shows. */
	let waitingTicker: ReturnType<typeof setInterval> | null = null;
	function tickWaiting(): void {
		if (waitingTicker !== null) return;
		waitingTicker = setInterval(() => {
			const times = log.querySelectorAll<HTMLElement>(".assistant-wait-time[data-started]");
			const now = Date.now();
			for (const time of times) time.textContent = duration(now - Number(time.dataset.started));
			if (times.length === 0 && waitingTicker !== null) {
				clearInterval(waitingTicker);
				waitingTicker = null;
			}
		}, 1000);
	}

	function markdown(text: string, done: boolean): HTMLElement {
		const container = el("div", { class: "assistant-markdown" });
		// Without the document class: a reply is set in the panel's type, not the page's.
		renderToDOM(parse(literalMath(text)), container, { containerClass: false });
		if (done) {
			void drawMath(container);
			for (const code of container.querySelectorAll<HTMLElement>("pre > code.language-mermaid")) {
				void mermaidPreview(code);
			}
			for (const pre of container.querySelectorAll<HTMLElement>("pre")) {
				const copy = toolButton("copy", t.assistantCopyCode);
				copy.classList.add("assistant-code-copy");
				copy.addEventListener("click", () => {
					const code = pre.querySelector("code") ?? pre;
					void navigator.clipboard.writeText(code.textContent ?? "").then(() => flash(copy));
				});
				pre.append(copy);
			}
		}
		return container;
	}

	async function drawMath(container: HTMLElement): Promise<void> {
		const sources = new Set(mathSpans(container.textContent ?? "").map((span) => span.source));
		if (sources.size === 0) return;
		await Promise.all([...sources].map((source) => host.previews.get("inline", source)));
		dressMath(container, host.previews);
	}

	async function mermaidPreview(code: HTMLElement): Promise<void> {
		const outcome = await host.previews.get("mermaid", code.textContent ?? "");
		const pre = code.parentElement;
		if (!outcome.ok || pre === null) return;
		const image = el("img", {
			class: "assistant-preview",
			attrs: {
				alt: "",
				src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(outcome.value.image)}`,
			},
		});
		pre.after(image);
	}

	function run(action: HTMLButtonElement, work: () => Promise<void>, doneLabel?: string): void {
		action.addEventListener("click", async () => {
			const label = action.lastChild?.textContent ?? "";
			action.disabled = true;
			try {
				await work();
				if (doneLabel !== undefined && action.lastChild !== null) {
					action.lastChild.textContent = doneLabel;
					setTimeout(() => {
						if (action.lastChild !== null) action.lastChild.textContent = label;
					}, 1500);
				}
			} catch (error) {
				showNotice(format(t.assistantActionFailed, host.errorText(error)));
			} finally {
				action.disabled = false;
			}
		});
	}

	function diagramCard(part: ReplyDiagram & { source: string }): HTMLElement {
		const { svg } = diagramSvg(part.diagram);
		const title = part.title === "" ? t.diagramDefaultName : part.title;
		const insert = button(t.assistantInsertDiagram, { icon: "diagram" });
		run(insert, () => host.insertDiagram(part), t.assistantInserted);
		const edit = button(t.assistantOpenDiagram);
		edit.addEventListener("click", () => host.openDiagram(part));
		const actions: HTMLElement[] = [insert, edit];
		const src = part.src;
		if (src !== null && host.hasDiagram(src)) {
			const update = button(t.assistantUpdateDiagram);
			run(update, () => host.updateDiagram(src, part), t.assistantUpdated);
			actions.unshift(update);
		}
		return el("figure", {
			class: "assistant-diagram",
			children: [
				el("img", {
					attrs: {
						alt: title,
						src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup(svg))}`,
					},
				}),
				el("figcaption", { text: title }),
				el("div", { class: "assistant-actions", children: actions }),
			],
		});
	}

	// --- Proposed changes ------------------------------------------------------------

	/** The changes of each reply that were applied, by the card's place in the reply. */
	const applied = new WeakMap<Message, Set<number>>();

	const clipped = (text: string, max = 600): string =>
		text.length > max ? `${text.slice(0, max)}…` : text;

	function changeView(action: DocumentAction): HTMLElement {
		switch (action.type) {
			case "replace":
				return el("li", {
					class: "assistant-change assistant-change-item",
					children: [
						...(action.all
							? [el("span", { class: "assistant-change-badge", text: t.assistantChangeAll })]
							: []),
						el("del", { text: clipped(action.find) }),
						...(action.replace === "" ? [] : [el("ins", { text: clipped(action.replace) })]),
					],
				});
			case "insert":
				return el("li", {
					class: "assistant-change assistant-change-item",
					children: [
						el("span", {
							class: "assistant-change-label",
							text:
								action.at === "start"
									? t.assistantChangeInsertStart
									: action.at === "end"
										? t.assistantChangeInsertEnd
										: t.assistantChangeInsertCursor,
						}),
						el("ins", { text: clipped(action.text) }),
					],
				});
			case "document":
				return el("li", {
					class: "assistant-change assistant-change-item",
					children: [
						el("span", { class: "assistant-change-label", text: t.assistantChangeDocument }),
						el("ins", { text: clipped(action.text, 400) }),
					],
				});
		}
	}

	function actionsCard(
		actions: readonly AssistantAction[],
		message: Message,
		index: number,
	): HTMLElement {
		const changes = actions.filter(isDocumentAction);
		const commandsToRun = actions.flatMap((action) =>
			action.type === "command" ? [action.command] : [],
		);
		const done = applied.get(message) ?? new Set<number>();
		applied.set(message, done);
		const children: HTMLElement[] = [];
		if (changes.length > 0) {
			const state = el("p", { class: "assistant-changes-state", attrs: { role: "status" } });
			const apply = button(t.assistantApply, {
				class: "assistant-primary assistant-apply",
				icon: "check",
			});
			const undo = button(t.assistantUndo, { icon: "undo" });
			const show = (isApplied: boolean, count?: number): void => {
				apply.disabled = isApplied;
				if (apply.lastChild !== null) {
					apply.lastChild.textContent = isApplied ? t.assistantApplied : t.assistantApply;
				}
				undo.hidden = !isApplied;
				state.hidden = count === undefined;
				state.textContent = count === undefined ? "" : format(t.assistantAppliedCount, count);
				card.classList.toggle("applied", isApplied);
			};
			apply.addEventListener("click", async () => {
				apply.disabled = true;
				try {
					const count = await host.applyActions(changes);
					done.add(index);
					show(true, count);
				} catch (error) {
					apply.disabled = false;
					showNotice(format(t.assistantActionFailed, host.errorText(error)));
				}
			});
			undo.addEventListener("click", () => {
				host.runCommand("undo");
				done.delete(index);
				show(false);
			});
			const card = el("div", {
				class: "assistant-changes-block",
				children: [
					el("div", {
						class: "assistant-changes-head",
						children: [icon("pencil"), el("span", { text: t.assistantChanges })],
					}),
					el("ul", { class: "assistant-change-list", children: changes.map(changeView) }),
					el("div", { class: "assistant-actions", children: [apply, undo] }),
					state,
				],
			});
			show(done.has(index));
			children.push(card);
		}
		for (const command of commandsToRun) {
			const label = commandLabel(t, command);
			const go = button(t.assistantRun, { icon: "chevron", title: label });
			go.addEventListener("click", () => host.runCommand(command));
			children.push(
				el("div", {
					class: "assistant-command-row",
					children: [
						el("span", {
							class: "assistant-command-text",
							text: format(t.assistantChangeCommand, label),
						}),
						go,
					],
				}),
			);
		}
		return el("div", { class: "assistant-changes", children });
	}

	/** Applies the changes of the latest reply that proposes some (`/apply`). */
	function applyLatest(): void {
		const replies = [...log.querySelectorAll<HTMLButtonElement>(".assistant-apply")];
		const latest = replies.at(-1);
		if (latest === undefined) showNotice(t.assistantNothingToApply);
		else if (!latest.disabled) latest.click();
	}

	// --- Under a reply ---------------------------------------------------------------

	function replyFooter(message: Message, parts: readonly ReplyPart[]): HTMLElement {
		const buttons: HTMLElement[] = [];
		// Around proposed changes the text only explains them: there is nothing to insert.
		const proposes = parts.some((part) => part.kind === "actions");
		const insertable = parts.some(
			(part) => part.kind === "diagram" || (part.kind === "markdown" && !proposes),
		);
		if (message.error === null && insertable) {
			const insert = button(t.assistantInsert, { icon: "paste" });
			run(insert, () => host.insert(withoutRequests(message.text)), t.assistantInserted);
			buttons.push(insert);
		}
		if (message.text.trim() !== "") {
			const copy = button(t.assistantCopy, { icon: "copy" });
			run(
				copy,
				() => navigator.clipboard.writeText(withoutRequests(message.text).trim()),
				t.assistantCopied,
			);
			buttons.push(copy);
		}
		const again = toolButton(
			"refresh",
			message.error === null ? t.assistantRegenerate : t.assistantRetry,
		);
		again.classList.add("assistant-regenerate");
		again.addEventListener("click", () => regenerate(message));
		buttons.push(again);
		return el("div", {
			class: "assistant-reply-footer",
			children: [
				el("div", { class: "assistant-actions", children: buttons }),
				...(message.model !== undefined && message.model !== ""
					? [el("span", { class: "assistant-reply-model", text: message.model })]
					: []),
				...(message.usage === undefined
					? []
					: [
							el("span", {
								class: "assistant-reply-usage",
								text: usageText(t, host.lang, message.usage),
							}),
						]),
			],
		});
	}

	/** Asks the last question again in place of its reply. */
	function regenerate(message: Message): void {
		const chat = active;
		const count = chat.messages.length;
		const question = chat.messages[count - 2];
		if (chat.reply !== null || chat.messages[count - 1] !== message || question?.role !== "user") {
			return;
		}
		chat.messages.splice(count - 2, 2);
		for (const gone of [question, message]) {
			shown.get(gone)?.element.remove();
			shown.delete(gone);
		}
		// An API is sent the chat without the old answer; a CLI keeps its conversation.
		if (!isCli(PROVIDER_INFO[chat.provider])) chat.sessionId = null;
		input.value = question.text;
		void send();
	}

	function showNotice(text: string): void {
		log.append(el("div", { class: "assistant-error", attrs: { role: "alert" }, text }));
		log.hidden = false;
		log.scrollTop = log.scrollHeight;
	}

	// --- Asking --------------------------------------------------------------------

	/** The reply that ran a review: it keeps its events after it ended (a check run again). */
	function reviewReply(chat: Chat, review: string): Message | null {
		for (let i = chat.messages.length - 1; i >= 0; i--) {
			const message = chat.messages[i] as Message;
			if (message.review === review) return message;
		}
		if (chat.reply !== null && chat.reply.review === undefined) {
			chat.reply.review = review;
			return chat.reply;
		}
		return null;
	}

	/** The live views open, by the team run they show; each follows its reply as it changes. */
	const liveViews = new Map<string, { view: TeamLive; message: Message; done: boolean }>();
	const liveState = (message: Message, done: boolean): TeamLiveState => ({
		checks: message.checks ?? [],
		graph: message.teamGraph,
		messages: message.teamMessages ?? [],
		transcripts: message.teamTranscripts ?? [],
		activity: message.teamActivity ?? new Map(),
		questions:
			done || message.done
				? []
				: (message.approvals ?? []).filter(
						(request) => (approvalStates.get(request.id) ?? "waiting") === "waiting",
					),
		done: done || message.done,
		summary: message.text,
	});
	function refreshLive(message: Message): void {
		for (const entry of liveViews.values())
			if (entry.message === message)
				queueMicrotask(() => entry.view.update(liveState(message, entry.done)));
	}
	function watchTeam(review: string, message: Message): void {
		liveViews.get(review)?.view.close();
		const entry = {
			message,
			done: message.done,
			view: openTeamLive(t, {
				lang: host.lang,
				first: liveState(message, message.done),
				step: stepLabel,
				question: (request) => buildQuestion(request, message),
				onClose: () => {
					if (liveViews.get(review) === entry) liveViews.delete(review);
				},
			}),
		};
		liveViews.set(review, entry);
	}
	bridge.onAssistantEvent((id, event: ClaudeEvent) => {
		if (liveViews.size === 0) return;
		const reply = chats.get(id)?.reply;
		for (const entry of liveViews.values()) {
			const ofRun =
				(event.kind === "checks" ||
					event.kind === "team-message" ||
					event.kind === "team-activity" ||
					event.kind === "team-transcript") &&
				entry.message.review === event.review;
			if (entry.message !== reply && !ofRun) continue;
			if (event.kind === "done" || event.kind === "error") entry.done = true;
			queueMicrotask(() => entry.view.update(liveState(entry.message, entry.done)));
		}
	});

	bridge.onAssistantEvent((id, event: ClaudeEvent) => {
		const chat = chats.get(id);
		if (chat === undefined) return;
		if (event.kind === "team-activity") {
			const ran = reviewReply(chat, event.review);
			if (ran === null) return;
			ran.teamActivity ??= new Map();
			const log = ran.teamActivity.get(event.index) ?? newActivityLog();
			ran.teamActivity.set(event.index, log);
			addActivity(log, event.at, event.activity);
			return;
		}
		if (event.kind === "team-message" || event.kind === "team-transcript") {
			const ran = reviewReply(chat, event.review);
			if (ran === null) return;
			if (event.kind === "team-message")
				ran.teamMessages = [...(ran.teamMessages ?? []), event.message];
			else {
				const transcripts = [...(ran.teamTranscripts ?? [])];
				transcripts[event.index] = { prompt: event.prompt, reply: event.reply };
				ran.teamTranscripts = transcripts;
			}
			return;
		}
		if (event.kind === "checks" || (event.kind === "findings" && event.review !== undefined)) {
			const ran = reviewReply(chat, event.review as string);
			if (ran === null) return;
			if (event.kind === "findings") onFindings(chat.id, ran, event.findings);
			else {
				ran.checks = event.checks;
				ran.rulesRan = event.rules;
				if (event.steps === true) ran.stepsRan = true;
				if (event.team === true) ran.teamRan = true;
				if (event.graph !== undefined) ran.teamGraph = event.graph;
				if (event.checks.some((check) => check.status === "running")) tickChecks();
				if (chat === active) scheduleRender(ran);
			}
			return;
		}
		const reply = chat.reply;
		if (reply == null) return;
		switch (event.kind) {
			case "session":
				chat.sessionId = event.id;
				if (event.folder !== undefined) chat.folder = event.folder;
				return;
			case "text":
				reply.text += event.text;
				if (chat === active) scheduleRender(reply);
				return;
			case "error":
				reply.error = event.message;
				if (chat === active) scheduleRender(reply);
				chat.ended?.();
				return;
			case "reset":
				reply.text = "";
				reply.steps = [];
				reply.runs = [];
				reply.edits = [];
				reply.editAt = {};
				delete reply.lastStep;
				if (chat === active) scheduleRender(reply);
				return;
			case "edit":
				reply.edits = [...(reply.edits ?? []), event.edit];
				reply.editAt = { ...reply.editAt, [event.edit.id]: reply.text.length };
				if (chat === active) scheduleRender(reply);
				return;
			case "step": {
				const label = stepLabel(event.tool, event.detail);
				reply.lastStep = label;
				if (event.command !== undefined) {
					// A command: a card of its own, where the reply ran it, not a line among the look-ups.
					const runs = reply.runs ?? [];
					reply.runs = [
						...runs,
						{
							key: event.id ?? `run-${runs.length}`,
							...(event.id === undefined ? {} : { id: event.id }),
							at: reply.text.length,
							command: event.command,
							...(event.reason === undefined ? {} : { reason: event.reason }),
							done: false,
						},
					];
				} else reply.steps = [...(reply.steps ?? []), label];
				if (chat === active) scheduleRender(reply);
				return;
			}
			case "step-output": {
				const run = reply.runs?.find((candidate) => candidate.id === event.id);
				if (run === undefined) return;
				run.done = true;
				run.output = event.output;
				run.failed = event.failed;
				if (event.code !== undefined) run.code = event.code;
				if (chat === active) scheduleRender(reply);
				return;
			}
			case "plan":
				reply.plan = event.steps;
				if (chat === active) scheduleRender(reply);
				return;
			case "changed":
				reply.changes = [...(reply.changes ?? []), { label: event.label, settings: event.undo }];
				if (chat === active) scheduleRender(reply);
				return;
			case "model": {
				// The CLI said which model answered: the reply names it ("opus · Opus 5.5").
				const name = claudeModelName(event.model);
				const alias = reply.model ?? "";
				reply.model = alias === "" || alias === event.model ? name : `${alias} · ${name}`;
				// The picker names the alias by it too, the next time it is drawn.
				modelLists.delete(status?.provider ?? "claude-code");
				if (chat === active) scheduleRender(reply);
				return;
			}
			case "usage": {
				const before = reply.usage ?? { input: 0, output: 0, cached: 0 };
				reply.usage = {
					input: before.input + event.input,
					output: before.output + event.output,
					cached: before.cached + event.cached,
				};
				return;
			}
			case "findings":
				onFindings(chat.id, reply, event.findings);
				return;
			case "steered": {
				// Taken in: it leaves the waiting list and shows in the reply, where the answer went on with it.
				const ids = new Set(event.messages.map((message) => message.id));
				chat.queued = chat.queued.filter((item) => !ids.has(item.id));
				reply.steered = [
					...(reply.steered ?? []),
					...event.messages.map((message) => ({ at: reply.text.length, text: message.text })),
				];
				if (chat === active) {
					renderQueue();
					scheduleRender(reply);
				}
				return;
			}
			case "done":
				chat.ended?.();
				return;
		}
	});

	/** A review's findings came: kept with the reply, shown in the review list, marked in the document. */
	function onFindings(_chatId: string, reply: Message, findings: readonly Finding[]): void {
		reply.findings = [...(reply.findings ?? []), ...findings];
		markOpen(reply);
		scheduleRender(reply);
	}

	/** Whether each finished review's checks are shown opened. */
	const checksViews = new WeakMap<Message, ChecksView>();
	const checksViewOf = (message: Message): ChecksView => {
		let view = checksViews.get(message);
		if (view === undefined) {
			view = { open: null };
			checksViews.set(message, view);
		}
		return view;
	};

	/**
	 * The running checks' times count up in place, once a second, without
	 * drawing the reply again (which would take a click half-way).
	 */
	let checksTicker: ReturnType<typeof setInterval> | null = null;
	function tickChecks(): void {
		if (checksTicker !== null) return;
		checksTicker = setInterval(() => {
			const times = log.querySelectorAll<HTMLElement>(".assistant-check-time[data-started]");
			const now = Date.now();
			for (const time of times) time.textContent = duration(now - Number(time.dataset.started));
			const running = [...chats.values()].some((chat) =>
				chat.messages.some((message) =>
					(message.checks ?? []).some((check) => check.status === "running"),
				),
			);
			if (!running && checksTicker !== null) {
				clearInterval(checksTicker);
				checksTicker = null;
			}
		}, 1000);
	}

	/** What became of each finding, for this run. */
	const findingStates = new WeakMap<Finding, FindingState>();
	/** How each reply's findings are shown: the filters, what is opened. */
	const reviewViews = new WeakMap<Message, ReviewView>();
	const viewOf = (message: Message): ReviewView => {
		let view = reviewViews.get(message);
		if (view === undefined) {
			view = reviewView();
			reviewViews.set(message, view);
		}
		return view;
	};

	const openFindings = (message: Message): Finding[] =>
		(message.findings ?? []).filter((finding) => (findingStates.get(finding) ?? "open") === "open");

	function markOpen(message: Message): number {
		return host.markQuotes(
			openFindings(message).flatMap((finding) => (finding.quote === "" ? [] : [finding.quote])),
		);
	}

	/** What a finding's button changed, to take it back on its own. */
	interface FindingRecord {
		readonly edit: FindingEdit;
		readonly change: MadeChange;
		readonly tabId: string;
		/** The document before and after; the whole text goes back when nothing else changed since. */
		readonly before: string;
		readonly after: string;
	}
	const findingRecords = new WeakMap<Finding, FindingRecord>();
	/** The findings a change of the reply was made for: undoing it reopens them. */
	const changeFindings = new WeakMap<MadeChange, Finding[]>();

	/** Changes the document as the user asked from a finding; the change can be undone. */
	async function changeDocument(
		message: Message,
		label: string,
		change: (text: string) => DocumentAction[] | null,
	): Promise<{ change: MadeChange; tabId: string; before: string; after: string } | null> {
		try {
			const before = await host.context();
			const actions = change(before.text);
			if (actions === null) {
				showNotice(t.reviewNotFound);
				return null;
			}
			const made = await host.applyActions(actions);
			if (made === 0) {
				showNotice(t.reviewNotFound);
				return null;
			}
			const record: MadeChange = { label, document: { tabId: before.tabId, text: before.text } };
			message.changes = [...(message.changes ?? []), record];
			const after = await host.context();
			return { change: record, tabId: before.tabId, before: before.text, after: after.text };
		} catch (error) {
			showNotice(format(t.assistantActionFailed, host.errorText(error)));
			return null;
		}
	}

	/** Where the finding is in the document now: its quote, or what was put there for it. */
	function findingTarget(finding: Finding): string {
		const record = findingRecords.get(finding);
		const state = findingStates.get(finding) ?? "open";
		if (record === undefined || state === "open" || state === "dismissed") return finding.quote;
		switch (record.edit.kind) {
			case "fixed":
				return record.edit.suggestion;
			case "noted":
				return (record.edit.note.split("\n")[0] ?? "").replace(/^>\s*/, "");
			case "asked":
				return record.edit.line.replace(/^-\s*\[ \]\s*/, "");
			case "added":
				return record.edit.heading.replace(/^#{1,6}\s+/, "");
		}
	}

	/** Shows the finding in the document, after the editor has drawn a change made for it. */
	function revealFinding(finding: Finding): void {
		requestAnimationFrame(() => {
			if (!host.revealQuote(findingTarget(finding))) showNotice(t.reviewNotFound);
		});
	}

	/**
	 * Takes back what was done for a finding: its own change in the
	 * document (later edits stay), and the finding is open again. When the
	 * user took the change back in the document already, it is only reopened.
	 */
	async function undoFinding(message: Message, finding: Finding): Promise<boolean> {
		const record = findingRecords.get(finding);
		const state = findingStates.get(finding) ?? "open";
		if (state === "open") return true;
		if (record !== undefined && state !== "dismissed") {
			try {
				const now = await host.context();
				if (now.tabId !== record.tabId) {
					showNotice(format(t.reviewUndoOtherTab, finding.id));
					return false;
				}
				const shared = (changeFindings.get(record.change) ?? []).filter(
					(other) => (findingStates.get(other) ?? "open") !== "open",
				);
				// Nothing changed since, and the change was for this finding alone: the old text back.
				const next =
					now.text === record.after && shared.length <= 1
						? record.before
						: revertFindingEdit(now.text, record.edit);
				if (next === null) showNotice(format(t.reviewReopened, finding.id));
				else await host.applyActions([{ type: "document", text: next }]);
			} catch (error) {
				showNotice(format(t.assistantActionFailed, host.errorText(error)));
				return false;
			}
			findingRecords.delete(finding);
		}
		findingStates.set(finding, "open");
		// A change all of whose findings are open again is undone.
		if (record !== undefined) {
			const all = changeFindings.get(record.change) ?? [];
			if (all.every((other) => (findingStates.get(other) ?? "open") === "open")) {
				record.change.undone = true;
			}
		}
		markOpen(message);
		renderReply(message);
		return true;
	}

	function reviewActions(message: Message) {
		const settle = (finding: Finding, state: FindingState): void => {
			findingStates.set(finding, state);
			markOpen(message);
			renderReply(message);
		};
		const remember = (
			findings: readonly Finding[],
			made: { change: MadeChange; tabId: string; before: string; after: string },
			edit: (finding: Finding) => FindingEdit,
		): void => {
			changeFindings.set(made.change, [...findings]);
			for (const finding of findings) {
				findingRecords.set(finding, {
					edit: edit(finding),
					change: made.change,
					tabId: made.tabId,
					before: made.before,
					after: made.after,
				});
			}
		};
		const asked = (finding: Finding, text: string): FindingEdit => ({
			kind: "asked",
			line: questionLine(finding),
			heading: t.reviewQuestionsHeading,
			madeHeading: !hasQuestions(text),
		});
		return {
			show(finding: Finding) {
				if (!host.revealQuote(findingTarget(finding))) showNotice(t.reviewNotFound);
			},
			async fix(finding: Finding) {
				const made = await changeDocument(message, `${finding.id}: ${t.reviewFix}`, () => [
					{ type: "replace", find: finding.quote, replace: finding.suggestion, all: false },
				]);
				if (made === null) return;
				remember([finding], made, () => ({
					kind: "fixed",
					quote: finding.quote,
					suggestion: finding.suggestion,
					at: Math.max(0, made.before.indexOf(finding.quote)),
				}));
				settle(finding, "fixed");
				revealFinding(finding);
			},
			async ask(finding: Finding) {
				const made = await changeDocument(message, `${finding.id}: ${t.reviewAsk}`, (text) => [
					{
						type: "document",
						text: addToQuestions(text, questionLine(finding), t.reviewQuestionsHeading),
					},
				]);
				if (made === null) return;
				remember([finding], made, () => asked(finding, made.before));
				settle(finding, "asked");
				revealFinding(finding);
			},
			async note(finding: Finding) {
				const note = noteBlock(finding, t.reviewNoteLabel);
				const made = await changeDocument(message, `${finding.id}: ${t.reviewNote}`, (text) => {
					const next = withNoteAfter(text, finding.quote, note);
					return next === null ? null : [{ type: "document", text: next }];
				});
				if (made === null) return;
				remember([finding], made, () => ({ kind: "noted", note }));
				settle(finding, "noted");
				// The note is under the quoted paragraph: it is brought into view.
				revealFinding(finding);
			},
			dismiss(finding: Finding) {
				settle(finding, "dismissed");
			},
			async addSections(findings: readonly Finding[]) {
				const adding = findings.filter(
					(finding) =>
						finding.missingSection !== undefined &&
						(findingStates.get(finding) ?? "open") === "open",
				);
				if (adding.length === 0) return;
				const names = adding.map((finding) => finding.missingSection as string);
				const label =
					adding.length === 1 ? `${adding[0]?.id}: ${t.reviewAddSection}` : t.reviewAddSections;
				// A section the document has by now is not added again, nor taken away on undo.
				let text: string;
				try {
					text = (await host.context()).text;
				} catch (error) {
					showNotice(format(t.assistantActionFailed, host.errorText(error)));
					return;
				}
				const added = adding.filter(
					(finding) => !hasSection(text, finding.missingSection as string),
				);
				if (added.length > 0) {
					const made = await changeDocument(message, label, (now) => [
						{ type: "document", text: withSections(now, names) },
					]);
					if (made === null) return;
					remember(added, made, (finding) => ({
						kind: "added",
						heading: sectionHeading(finding.missingSection as string),
					}));
				}
				for (const finding of adding) findingStates.set(finding, "fixed");
				markOpen(message);
				renderReply(message);
				const first = adding[0];
				if (first !== undefined) revealFinding(first);
			},
			redraw() {
				renderReply(message);
			},
			undo(finding: Finding) {
				void undoFinding(message, finding);
			},
			markAll() {
				showNotice(format(t.reviewMarked, markOpen(message)));
			},
			async askAll() {
				const open = openFindings(message);
				if (open.length === 0) return;
				const made = await changeDocument(message, t.reviewAskAll, (text) => [
					{
						type: "document",
						text: open.reduce(
							(next, finding) =>
								addToQuestions(next, questionLine(finding), t.reviewQuestionsHeading),
							text,
						),
					},
				]);
				if (made !== null) {
					// The section is made once, for the first: undoing that one takes it away when it is empty.
					const madeHeading = !hasQuestions(made.before);
					remember(open, made, (finding) => ({
						...(asked(finding, made.before) as Extract<FindingEdit, { kind: "asked" }>),
						madeHeading,
					}));
					for (const finding of open) findingStates.set(finding, "asked");
				}
				markOpen(message);
				renderReply(message);
			},
		};
	}

	/** What became of each question the user was asked. */
	const approvalStates = new Map<string, ApprovalState>();
	/** What the user chose on a card that waited for them, or what they wrote. */
	const approvalChosen = new Map<string, string>();

	/** The card the chat's reply waits on the user with, while it waits. */
	function waitingCard(chat: Chat): ApprovalRequest | undefined {
		return (chat.reply?.approvals ?? []).find(
			(request) =>
				request.choices !== undefined &&
				(approvalStates.get(request.id) ?? "waiting") === "waiting",
		);
	}

	/** Answers a card that waits for the user: a choice, or their own words; the answer goes on. */
	function answerWait(request: ApprovalRequest, answer: ApprovalAnswer): void {
		approvalStates.set(request.id, "allowed");
		approvalChosen.set(request.id, answer.text ?? request.choices?.[answer.choice ?? 0] ?? "");
		const chat = chats.get(request.chatId);
		if (chat?.reply != null) noteAnswer(request, chat.reply, answer);
		void bridge.assistantApprove(request.id, answer);
		if (chat?.reply != null && chat === active) renderReply(chat.reply);
		drawSendButton();
		if (liveViews.size === 0) input.focus();
	}

	/** A team's question to the user, or their answer, among what its agents say to each other. */
	function noteTeamTalk(
		request: ApprovalRequest,
		message: Message,
		kind: "question" | "answer",
		text: string,
	): void {
		if (message.teamRan !== true) return;
		const who = request.asker?.role ?? message.teamGraph?.lead ?? "Kalem";
		message.teamMessages = [
			...(message.teamMessages ?? []),
			{
				id: `${request.id}-${kind}`,
				at: Date.now(),
				kind,
				from: kind === "question" ? who : t.teamLiveYou,
				to: kind === "question" ? t.teamLiveYou : who,
				text,
			},
		];
		refreshLive(message);
	}

	/** What the user answered, in words; a password is not said. */
	function noteAnswer(request: ApprovalRequest, message: Message, answer: ApprovalAnswer): void {
		const values = (request.fields ?? []).flatMap((field) => {
			const value = answer.values?.[field.name];
			if (value === undefined || value === "" || field.type === "secret") return [];
			const shown =
				typeof value === "boolean"
					? value
						? "✓"
						: "✗"
					: (field.options?.find((option) => option.value === value)?.label ?? String(value));
			return [`${field.label}: ${shown}`];
		});
		const text = !answer.approved
			? request.fields === undefined
				? t.approvalDenied
				: t.formCancelled
			: (answer.text ??
				request.choices?.[answer.choice ?? 0] ??
				(request.fields === undefined ? t.approvalAllowed : t.formSubmitted));
		noteTeamTalk(request, message, "answer", [text, ...values].join("\n"));
	}

	bridge.onAssistantApproval((request) => {
		const chat = chats.get(request.chatId);
		const reply = chat?.reply;
		if (chat === undefined || reply == null) {
			void bridge.assistantApprove(request.id, { approved: false, scope: "once" });
			return;
		}
		reply.approvals = [...(reply.approvals ?? []), request];
		reply.approvalAt = { ...reply.approvalAt, [request.id]: reply.text.length };
		noteTeamTalk(
			request,
			reply,
			"question",
			[
				request.title,
				...request.lines,
				...(request.fields ?? []).map((field) => `• ${field.label}`),
			].join("\n"),
		);
		const waits = request.choices !== undefined;
		// Waiting for the user to do something: the window says so even when it is not in front.
		if (waits) bridge.assistantAttention(format(t.waitNotice, request.title));
		if (chat === active) {
			// The question waits for the user: it is brought into view.
			renderReply(reply);
			shown
				.get(reply)
				?.element.querySelector(".assistant-approval:last-of-type")
				?.scrollIntoView({ block: "nearest" });
			log.scrollTop = log.scrollHeight;
			// A card that waits for the user is answered from the box too: it keeps the caret.
			if (!element.hidden && !waits) input.blur();
			drawSendButton();
		}
		if (chat !== active || element.hidden) showNotice(t.approvalWaiting);
	});

	/** A tool's part that works on the window: a command, a change to the document. */
	bridge.onAssistantToolCall(async (call) => {
		const answer = (ok: boolean, text: string, document?: string): void => {
			void bridge.assistantToolResult(call.id, {
				ok,
				text,
				...(document === undefined ? {} : { document }),
			});
		};
		const input = (
			typeof call.input === "object" && call.input !== null ? call.input : {}
		) as Record<string, unknown>;
		try {
			if (call.name === "accounts_changed") {
				host.accountsChanged();
				answer(true, "");
				return;
			}
			if (call.name === "open_path" && typeof input.path === "string") {
				await bridge.openPath(input.path);
				answer(true, "");
				return;
			}
			if (call.name === "app_command" && typeof input.command === "string") {
				host.runCommand(input.command as Command);
				answer(true, "");
				return;
			}
			if (call.name === "document_edit" && Array.isArray(input.actions)) {
				const before = await host.context();
				if (typeof input.tabId === "string" && input.tabId !== before.tabId) {
					answer(false, "the user switched to another document; ask them to go back to it");
					return;
				}
				const made = await host.applyActions(
					input.actions as DocumentAction[],
					input.review === true,
				);
				const after = await host.context();
				const reply = chats.get(call.chatId)?.reply;
				if (reply != null) {
					reply.changes = [
						...(reply.changes ?? []),
						{
							label: format(t.approvalChanges, made),
							document: { tabId: before.tabId, text: before.text },
							// A text file is changed at once even then: only a review that started is "proposed".
							review: input.review === true && documentEdits !== null,
						},
					];
					scheduleRender(reply);
				}
				answer(true, `${made} changes`, after.text);
				return;
			}
			answer(false, `the window cannot run ${call.name}`);
		} catch (error) {
			answer(false, host.errorText(error));
		}
	});

	/** Puts back what the assistant changed. */
	async function undoChange(message: Message, change: MadeChange): Promise<void> {
		if (change.undone === true) return;
		// A finding's change: taken back as the finding's undo does, and the finding reopens.
		const findings = changeFindings.get(change);
		if (findings !== undefined) {
			for (const finding of [...findings].reverse()) {
				if (!(await undoFinding(message, finding))) return;
			}
			change.undone = true;
			renderReply(message);
			return;
		}
		try {
			if (change.settings !== undefined) host.changeSettings(change.settings as Partial<Settings>);
			if (change.document !== undefined) {
				const now = await host.context();
				if (now.tabId !== change.document.tabId) {
					showNotice(t.assistantUndoOtherTab);
					return;
				}
				await host.applyActions([{ type: "document", text: change.document.text }]);
			}
			change.undone = true;
			renderReply(message);
		} catch (error) {
			showNotice(format(t.assistantActionFailed, host.errorText(error)));
		}
	}

	/**
	 * Asks the question in the box; while the chat's reply runs, adds it to the
	 * reply instead, which goes on. `queued` is what was added to an earlier
	 * reply that it never took in: asked on its own, without what the box holds.
	 */
	async function send(queued?: { readonly chat: Chat; readonly text: string }): Promise<void> {
		const chat = queued?.chat ?? active;
		const question = (queued?.text ?? input.value).trim();
		if (question === "" || status?.ready !== true) return;
		if (chat.reply !== null) {
			if (queued === undefined) input.value = "";
			// The reply waits for the user: what they write answers it.
			const waiting = queued === undefined ? waitingCard(chat) : undefined;
			if (waiting !== undefined) {
				answerWait(waiting, { approved: true, scope: "once", text: question });
				return;
			}
			addToReply(chat, question);
			return;
		}
		stopped.delete(chat);
		const provider = status.provider;
		// A chat picked up with another service goes on there as a new conversation.
		if (chat.provider !== provider) {
			chat.provider = provider;
			chat.sessionId = null;
			chat.folder = null;
			chat.sent.clear();
		}
		const reply: Message = {
			role: "assistant",
			text: "",
			error: null,
			done: false,
			notes: [],
			model: status.model,
		};
		chat.reply = reply;
		if (queued === undefined) input.value = "";
		render();

		const notes: string[] = [];
		/** The mode this question is asked in: the one picked, or the one chosen for it. */
		let usedMode: ModeChoice = mode === "auto" ? "ask" : mode;
		/** Every mode the automatic choice found the question asks for; the picker stays on "auto". */
		let usedModes: readonly ModeChoice[] = [];
		/** The document template the question is asked by, whatever the mode. */
		const usedTemplate = pickedTemplate;
		/** The pictures pasted for this question: they go with it, and are not kept for the next. */
		const usedPictures =
			queued === undefined
				? pasted.map(({ label, mediaType, data }) => ({ label, mediaType, data }))
				: [];
		let prompt: string;
		// The sections added with "@" go with the question, whether or not the document is shared.
		let withSections = question;
		let tabId: string | null = null;
		let images: DocumentImage[] = [];
		let fullPrompt: string | undefined;
		let reviewPrompt: string | undefined;
		if (queued === undefined && references.length > 0) {
			const parts = references.map(
				({ name, label, text }) =>
					`<reference from="${name.replace(/"/g, "&quot;")}" name="${label.replace(/"/g, "&quot;")}">\n${text}\n</reference>`,
			);
			withSections = `${parts.join("\n\n")}\n\n${question}`;
			notes.push(
				format(t.assistantMentioned, references.map(({ label }) => `@ ${label}`).join(", ")),
			);
			references = [];
			renderMentions();
		}
		let documentSnapshot:
			| { tabId: string; name: string; text: string; selection: string }
			| undefined;
		try {
			const context = await host.context();
			tabId = context.tabId;
			if (queued === undefined && mentions.length > 0) {
				const lines = context.text.split("\n");
				const sections = mentions.flatMap((heading) => {
					const found = findHeading(context.text, heading);
					if (found === null) return [];
					const body = lines.slice(found.line - 1, found.end).join("\n");
					return [`<section heading="${heading.replace(/"/g, "&quot;")}">\n${body}\n</section>`];
				});
				if (sections.length > 0) {
					withSections = `${sections.join("\n\n")}\n\n${withSections}`;
					notes.push(
						format(t.assistantMentioned, mentions.map((heading) => `§ ${heading}`).join(", ")),
					);
				}
				mentions = [];
				renderMentions();
			}
			if (usedPictures.length > 0) {
				withSections = `<pictures>The user attached ${usedPictures.length === 1 ? "a picture" : "pictures"} to this question (a screenshot, mostly): ${usedPictures.length === 1 ? "it comes" : "they come"} attached to this message, each after its name: ${usedPictures.map(({ label }) => label).join(", ")}</pictures>\n\n${withSections}`;
				notes.push(
					usedPictures.length === 1
						? t.assistantSharedPicture
						: format(t.assistantSharedPictures, usedPictures.length),
				);
				pasted = [];
				renderSources();
			}
			const selection = droppedSelection === null ? host.selection() : "";
			const sharing = chat.documents.get(context.tabId) ?? host.autoDocument();
			// A team's agents keep no conversation: the document goes every time.
			const unchanged =
				sharing &&
				!isTeamChoice(mode) &&
				chat.sessionId !== null &&
				chat.sent.get(context.tabId) === context.text;
			if (sharing) notes.push(format(t.assistantSharedDocument, context.name));
			// The documents added from other tabs go too: each once, until it changes.
			const others = chatDocuments(chat)
				.filter((id) => id !== context.tabId)
				.flatMap((id) => {
					const doc = host.documentOf(id);
					if (doc === null) return [];
					const text = doc.text();
					const same = chat.sessionId !== null && chat.sent.get(id) === text;
					return [{ id, name: doc.name, text, unchanged: same }];
				});
			for (const other of others) notes.push(format(t.assistantSharedDocument, other.name));
			const otherDocuments =
				others.length === 0
					? {}
					: { others: others.map(({ name, text, unchanged }) => ({ name, text, unchanged })) };
			if (selection.trim() !== "") notes.push(t.assistantSharedSelection);
			const sources = chatSources(chat);
			if (mode === "auto") {
				const detected = detectMode(
					question,
					{
						hasDocument: sharing || others.length > 0,
						hasWorkspace: sources.length > 0 || chat.folder !== null,
					},
					host.modes(),
					host.customModes(),
				);
				usedMode = detected.mode;
				usedModes = detected.modes;
				// A plain question stays a question: only the modes chosen for it are said.
				if (usedMode !== "ask") {
					notes.push(format(t.modeChosen, usedModes.map(modeLabel).join(" + ")));
				}
			}
			if (sources.length > 0) {
				notes.push(
					sources.length === 1
						? format(t.assistantSharedDocument, baseName(sources[0] as string))
						: format(t.assistantSharedSources, sources.length),
				);
			}
			// The pictures go with the document; an API, which keeps none, gets them every time.
			const cli = isCli(PROVIDER_INFO[provider]);
			if (sharing && (!unchanged || !cli)) images = await host.images();
			documentSnapshot = sharing
				? { tabId: context.tabId, name: context.name, text: context.text, selection }
				: undefined;
			// A long document goes as its outline: the model reads the parts it needs with the tools.
			if (sharing && !unchanged && context.text.length > LARGE_DOCUMENT) {
				fullPrompt = composePrompt({
					question: withSections,
					document: { name: context.name, text: context.text },
					diagrams: context.diagrams,
					images,
					selection,
					...otherDocuments,
				});
				// The document's own note says it went as its outline (the sections' note, if any, stays).
				const noted = notes.indexOf(format(t.assistantSharedDocument, context.name));
				if (noted !== -1) {
					notes[noted] = format(
						t.assistantSharedDocument,
						format(t.assistantDocumentOutline, context.name),
					);
				}
				prompt = composePrompt({
					question: withSections,
					outline: { name: context.name, text: outlineText(context.text) },
					diagrams: context.diagrams,
					selection,
					...otherDocuments,
				});
				images = [];
			} else
				prompt = composePrompt({
					question: withSections,
					...(sharing && !unchanged
						? {
								document: { name: context.name, text: context.text },
								diagrams: context.diagrams,
								images,
							}
						: {}),
					documentUnchanged: unchanged,
					selection,
					...otherDocuments,
				});
			// What went with a question stays in the chat, whichever tab is opened next.
			if (sharing) {
				chat.sent.set(context.tabId, context.text);
				chat.documents.set(context.tabId, true);
			}
			for (const other of others) chat.sent.set(other.id, other.text);
			// A review, or a mode's steps, asked for now (not a question about an earlier answer)
			// may run by workers: the review's checks, or the steps marked parallel at once.
			const workspace = sources.length > 0 || chat.folder !== null;
			if (
				usedModes.length <= 1 &&
				(isCli(PROVIDER_INFO[provider]) ||
					hasBoundSteps(usedMode, host.modes(), host.customModes())) &&
				(usedMode !== "review" || sharing) &&
				runsByWorkers(usedMode, host.modes(), host.customModes()) &&
				(chat.sessionId === null ||
					detectMode(
						question,
						usedMode === "review"
							? { hasDocument: true, hasWorkspace: false }
							: { hasDocument: sharing, hasWorkspace: workspace },
						host.modes(),
						host.customModes(),
					).mode === usedMode)
			) {
				reviewPrompt = !sharing
					? prompt
					: (fullPrompt ??
						(unchanged
							? composePrompt({
									question: withSections,
									document: { name: context.name, text: context.text },
									diagrams: context.diagrams,
									selection,
									...otherDocuments,
								})
							: prompt));
			}
		} catch (error) {
			chat.reply = null;
			if (queued === undefined || input.value.trim() === "") input.value = question;
			render();
			showNotice(format(t.assistantActionFailed, host.errorText(error)));
			return;
		}

		// What an API is sent again when this run has not seen the chat (picked up from disk).
		const earlier = isCli(PROVIDER_INFO[provider]) ? [] : historyOf(chat.messages);
		if (usedTemplate !== null) notes.push(format(t.assistantTemplateUsed, usedTemplate.name));
		if (queued !== undefined) notes.push(t.assistantQueuedAsked);
		const asked: Message = { role: "user", text: question, error: null, done: true, notes };
		chat.messages.push(asked, reply);
		if (chat.title === "") chat.title = chatTitle(question);
		chat.updated = Date.now();
		if (chat === active) {
			appendMessage(asked);
			appendMessage(reply);
			log.scrollTop = log.scrollHeight;
			render();
		}
		// The reply's events and the request's own answer travel separately and
		// may arrive in either order: the reply has ended with its last event.
		const ask = async (session: string | null): Promise<void> => {
			const last = new Promise<void>((resolve) => {
				chat.ended = resolve;
			});
			try {
				await bridge.assistantAsk({
					chatId: chat.id,
					prompt,
					sessionId: session,
					tabId,
					folder: chat.folder,
					history: earlier,
					// The pasted pictures first: the limit leaves out the document's, not the user's.
					images: [
						...usedPictures,
						...images.map(({ label, mediaType, data }) => ({ label, mediaType, data })),
					].slice(0, MAX_PROMPT_IMAGES),
					sources: chatSources(chat),
					mode: usedMode,
					...(usedModes.length > 1 ? { modes: usedModes } : {}),
					...(mode === "auto" ? { auto: true } : {}),
					...(isTeamChoice(usedMode) ? { goal: question } : {}),
					...(usedTemplate === null ? {} : { template: usedTemplate.id }),
					...(fullPrompt === undefined ? {} : { fullPrompt }),
					...(reviewPrompt === undefined ? {} : { reviewPrompt }),
					...(documentSnapshot === undefined ? {} : { document: documentSnapshot }),
				});
				await Promise.race([last, new Promise((resolve) => setTimeout(resolve, 5000))]);
			} catch (error) {
				reply.error = host.errorText(error);
			} finally {
				chat.ended = null;
			}
		};
		await ask(chat.sessionId);
		// A conversation the CLI no longer has (cleared, or another computer): start again.
		if (reply.text === "" && reply.error !== null && /no conversation found/i.test(reply.error)) {
			chat.sessionId = null;
			reply.error = null;
			await ask(null);
		}
		chat.reply = null;
		reply.done = true;
		chat.updated = Date.now();
		save(chat);
		if (chat === active) {
			renderReply(reply);
			render();
			input.focus();
		}
		if (view === "history") void renderHistory();
		// What was added to the reply too late for it to take in is asked now, on its own.
		// A reply the user stopped, or one that failed in sight, leaves it in the box instead.
		const left = chat.queued.splice(0);
		if (left.length === 0) return;
		const text = left.map((item) => item.text).join("\n\n");
		if (stopped.has(chat) || (reply.error !== null && chat === active)) {
			input.value = [text, input.value.trim()].filter((part) => part !== "").join("\n\n");
			if (chat === active) renderQueue();
			drawSendButton();
			return;
		}
		if (chat === active) renderQueue();
		await send({ chat, text });
	}

	/** The most recent chat comes back when the panel first shows. */
	async function restore(): Promise<void> {
		restored = true;
		void refreshRecent();
		const [latest] = await bridge.assistantChats().catch(() => []);
		if (latest !== undefined && active.messages.length === 0) await openChat(latest.id);
	}

	renderEmpty();
	render();

	return {
		element,
		show() {
			showWidth(fit(host.width()));
			render();
			refreshSelection();
			if (!restored) void restore();
			if (status !== null) return;
			void bridge.assistantStatus().then((found) => {
				status = found;
				if (active.messages.length === 0) active.provider = found.provider;
				render();
			});
		},
		focus() {
			if (view !== "chat") void setView("chat");
			input.focus();
			// A box still disabled (the service not known yet) cannot take it: it does once it is ready.
			focusWanted = document.activeElement !== input;
		},
		refreshSelection,
		workspaceChanged: () => renderSources(),
		configured,
		settingsChanged() {
			drawModeButton();
			refreshDocumentChip();
		},
		documentEdits(edits) {
			documentEdits = edits;
			refreshEditSummary();
		},
		editsChanged() {
			refreshEditSummary();
		},
		documentChanged() {
			if (active.messages.length === 0) renderEmpty();
		},
		refer(reference) {
			addReference(reference);
			this.focus();
		},
		ask(question, options) {
			if (view !== "chat") void setView("chat");
			if (options?.document === true && host.documentId() !== "") {
				active.documents.set(host.documentId(), true);
				renderSources();
			}
			input.value = question;
			if (status?.ready === true && active.reply === null) void send();
			else input.focus();
		},
	};
}
