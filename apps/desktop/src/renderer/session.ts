import type { Root } from "@kalem-editor/core";
import { parse, serialize } from "@kalem-editor/core";
import type { Caret, ClipboardPayload, EditResult, PasteInput } from "@kalem-editor/editor";
import { detectPasteSource, Editor } from "@kalem-editor/editor";
import { autosavePlugin } from "@kalem-editor/plugin-autosave";
import { codeHighlightPlugin } from "@kalem-editor/plugin-code-highlight";
import type { FindReplacePlugin } from "@kalem-editor/plugin-find-replace";
import { findReplacePlugin } from "@kalem-editor/plugin-find-replace";
import type { ImageUploadPlugin } from "@kalem-editor/plugin-image-upload";
import {
	altFromFilename,
	imageAltAt,
	imageUploadPlugin,
	imageUrls,
	insertImage,
	replaceImageUrl,
} from "@kalem-editor/plugin-image-upload";
import type { OutlineItem, OutlinePlugin } from "@kalem-editor/plugin-outline";
import { outlinePlugin } from "@kalem-editor/plugin-outline";
import type { SourceModePlugin } from "@kalem-editor/plugin-source-mode";
import { sourceModePlugin } from "@kalem-editor/plugin-source-mode";
import type { Counts, WordCountPlugin } from "@kalem-editor/plugin-word-count";
import { wordCountPlugin } from "@kalem-editor/plugin-word-count";
import type { Ui } from "@kalem-editor/ui";
import { labelsFor, mountUi } from "@kalem-editor/ui";
import type {
	ConfluencePageContent,
	ConfluenceVersionContent,
	DocumentPayload,
	ImageFile,
	KalemBridge,
	RemotePage,
	Settings,
} from "../shared/bridge.js";
import { confluenceToMarkdown } from "../shared/confluence.js";
import { fileUrl } from "../shared/confluence-common.js";
import { insertedAtomXml } from "../shared/confluence-insert.js";
import type { BlockMerge } from "../shared/confluence-merge.js";
import { mergeBlocks } from "../shared/confluence-merge.js";
import { atomsOf, commonBlocks, exportPage, importPage } from "../shared/confluence-sync.js";
import type { TextFormat } from "../shared/encoding.js";
import { DEFAULT_FORMAT, formatLabel, willConvertToUtf8 } from "../shared/encoding.js";
import type { Lang, Strings } from "../shared/i18n.js";
import { format, lossLabel } from "../shared/i18n.js";
import { IMAGE_EXTENSIONS, isEmbeddedImage, parseDataUrl, toDataUrl } from "../shared/images.js";
import { literalMath, plainMath } from "../shared/inline-math.js";
import { repairMarkdownLinks, repairStorageLinks } from "../shared/link-repair.js";
import type { Rename } from "../shared/moved-links.js";
import { relinkMarkdown } from "../shared/moved-links.js";
import {
	documentBaseUrl,
	extension,
	fileName,
	isPackagePath,
	opensAsText,
	stripExtension,
	TEXT_EXTENSIONS,
} from "../shared/paths.js";
import type { TableStyle } from "../shared/table-style.js";
import {
	extractTableStyles,
	hasTableDirective,
	injectTableStyles,
	isPlain,
	renderStyledHtml,
} from "../shared/table-style.js";
import { headingsOf, type TocHeading, withFreshToc } from "../shared/toc.js";
import type { AtomPicker, PickerConnections } from "./atom-picker.js";
import { createAtomPicker, pickerSlashItems } from "./atom-picker.js";
import { decorateLocked } from "./confluence-locked.js";
import { insertImageBlock, insertLink, insertTable } from "./edits.js";
import type { Notices } from "./notices.js";
import type { Previews } from "./previews.js";
import { insertReplyFragment } from "./reply-insert.js";
import { insertSlashItems, type SlashActions } from "./slash-items.js";
import { TableStyles } from "./table-styles.js";
import type { TextView } from "./text-view.js";
import { createTextView } from "./text-view.js";
import { welcomeDocument } from "./welcome.js";
import { wordHtmlToMarkdown } from "./word.js";

export type SaveStatus = "new" | "saved" | "unsaved" | "saving" | "error";

export interface SessionOptions {
	/** The tab this document lives in; the main process knows it by the same id. */
	readonly id: string;
	readonly bridge: KalemBridge;
	readonly t: Strings;
	readonly language: Lang;
	readonly documentScheme: string;
	readonly canvas: HTMLElement;
	readonly outline: HTMLElement;
	readonly wordCount: HTMLElement;
	readonly notices: Notices;
	/** Diagram and math previews; shared by the window's tabs. */
	readonly previews: Previews;
	settings(): Settings;
	/** Which services are connected: mentions need Confluence, Jira issues Confluence or Jira. */
	connections(): PickerConnections;
	/** Name, path, format or save status changed. */
	onStateChange(): void;
	readonly mac: boolean;
	/** A name in a code file is to be followed to its declaration or its uses. */
	onFollow(offset: number): void;
	/** Back to where a name was followed from, or forward again. */
	onTravel(direction: "back" | "forward"): void;
	/** Selection or content changed. */
	onEditorChange(): void;
	/** A new editor's selection bubble: the app adds its own buttons to it. */
	decorateBubble?(bubble: HTMLElement): void;
	/** What the `/` menu's items start. */
	readonly slash: SlashActions;
	/** Saving found a newer version of the page on Confluence: the user may merge the two. */
	onConfluenceMerge?(): void;
}

/** A merge of the tab's edits with the newer version of its page, before anything is decided. */
export interface ConfluenceMergePlan {
	readonly merge: BlockMerge;
	readonly latest: ConfluencePageContent;
	/** The tab's text the merge was made from. */
	readonly yours: string;
	/** The storage that text was based on. */
	readonly storage: string;
}

/**
 * What the automatic fetch found on Confluence since the tab was last looked at: the tab was brought up to
 * date (`updated`), or it has edits a newer version does not touch (`changed`) or does (`conflict`).
 */
export interface RemoteChange {
	readonly kind: "updated" | "changed" | "conflict";
	readonly version: number;
}

const MAX_UPLOAD_SIZE = 32 * 1024 * 1024;
const AUTOSAVE_DELAY = 1500;
/** The table of contents follows the headings once typing pauses. */
const TOC_DELAY = 800;

export function ipcErrorMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, "");
}

/** One open document: the Kalem editor, its plugins and the save state. */
export class Session {
	readonly #o: SessionOptions;
	#editor: Editor | null = null;
	#ui: Ui | null = null;
	#find: FindReplacePlugin | null = null;
	#source: SourceModePlugin | null = null;
	#images: ImageUploadPlugin | null = null;
	#outline: OutlinePlugin | null = null;
	#wordCount: WordCountPlugin | null = null;
	/** The `@` mention box and the Jira issue box of the `/` menu. */
	#picker: AtomPicker | null = null;
	/** The `/` menu items of the picker already in this editor's menu. */
	readonly #pickerItems = new Set<string>();
	/**
	 * A text file that is not Markdown is shown here, as it is; the editor
	 * is then empty, read only and out of sight, so the app's commands find
	 * one and do nothing.
	 */
	#textView: TextView | null = null;
	#autosaveTimer: ReturnType<typeof setTimeout> | undefined;

	#path: string | null = null;
	/** The Confluence page this tab saves to; then `#path` is `null`. */
	#remote: RemotePage | null = null;
	#remoteChange: RemoteChange | null = null;
	/** Page content the Markdown could not hold; saving asks before dropping it. */
	#losses: string[] = [];
	/**
	 * The page's storage the text was made from: on save, parts the user did
	 * not change are written back from it as they were (`confluence-sync.ts`).
	 */
	#storage: string | null = null;
	/**
	 * Older storages of the page the text was also made from: after a merge,
	 * the user's own blocks may still hold their mentions and macros.
	 */
	#earlier: string[] = [];
	/** The names of the people the page mentions, so a mention shows a name, not a key. */
	#users: Readonly<Record<string, string>> = {};
	/** What relative links resolve against: the path, or a package's unpacked text. */
	#base: string | null = null;
	#name = "";
	#format: TextFormat = DEFAULT_FORMAT;
	/** Text as last saved; `null` when the document has never matched a file. */
	#savedText: string | null = null;
	/** New documents end with a newline; a file that had none keeps its ending. */
	#finalNewline = true;
	#dirty = false;
	#saving = false;
	#saveFailed = false;
	#reported: { name: string; dirty: boolean } | null = null;
	#saveQueue: Promise<unknown> = Promise.resolve();
	readonly #tables = new TableStyles();
	/** Whether this is the visible tab; only that one owns `<base>` and `#editor`. */
	#active = false;

	constructor(options: SessionOptions) {
		this.#o = options;
		this.#name = options.t.untitled;
		// An input method's word is not written over; its end is a change, which waits anew.
		options.canvas.addEventListener("compositionstart", () => clearTimeout(this.#tocTimer));
	}

	/** The document's headings, as the headings pane lists them; none for a text file. */
	headings(): readonly OutlineItem[] {
		return this.isText ? [] : (this.#outline?.items() ?? []);
	}

	/** The document's counts as the status bar shows them; `null` for a text file. */
	wordCounts(): Counts | null {
		return this.isText ? null : (this.#wordCount?.counts() ?? null);
	}

	/** Moves the caret to a heading of `headings()` and brings it into view. */
	goToHeading(index: number): void {
		this.#outline?.goTo(index);
	}

	/** Whether this tab shows a text file as plain text rather than a Markdown document. */
	get isText(): boolean {
		return this.#textView !== null;
	}

	get textView(): TextView | null {
		return this.#textView;
	}

	/** Whether the document can be changed: the text box, or the Markdown editor. */
	get readOnly(): boolean {
		return this.#textView?.readOnly() ?? this.editor.isReadOnly();
	}

	toggleReadOnly(): void {
		const view = this.#textView;
		if (view === null) {
			this.editor.setReadOnly(!this.editor.isReadOnly());
			return;
		}
		view.setReadOnly(!view.readOnly());
		this.#o.onEditorChange();
		this.#o.onStateChange();
	}

	focus(): void {
		if (this.#textView !== null) this.#textView.focus();
		else this.editor.focus();
	}

	get editor(): Editor {
		if (this.#editor === null) throw new Error("No document is loaded");
		return this.#editor;
	}

	get id(): string {
		return this.#o.id;
	}

	get notices(): Notices {
		return this.#o.notices;
	}

	get ui(): Ui | null {
		return this.#ui;
	}

	get find(): FindReplacePlugin | null {
		return this.#find;
	}

	get source(): SourceModePlugin | null {
		return this.#source;
	}

	/** The document as it is saved and the editor's blocks, for the line numbers; `null` for a text file. */
	lineSnapshot(): { markdown: string; blocks: { id: string; type: string }[] } | null {
		if (this.#textView !== null || this.#editor === null) return null;
		return {
			markdown: this.#text(),
			blocks: this.#editor.getDocument().children.map((block) => ({
				id: block.id ?? "",
				type: block.type,
			})),
		};
	}

	get path(): string | null {
		return this.#path;
	}

	get name(): string {
		return this.#name;
	}

	get remote(): RemotePage | null {
		return this.#remote;
	}

	get remoteChange(): RemoteChange | null {
		return this.#remoteChange;
	}

	get format(): TextFormat {
		return this.#format;
	}

	get formatLabel(): string {
		return formatLabel(this.#format);
	}

	get dirty(): boolean {
		return this.#dirty;
	}

	get status(): SaveStatus {
		if (this.#saving) return "saving";
		if (this.#dirty) return this.#saveFailed ? "error" : "unsaved";
		return this.#path === null && this.#remote === null ? "new" : "saved";
	}

	/** Confluence or Jira was connected: the `/` menu offers mentions and Jira issues from then on. */
	connectionsChanged(): void {
		const menu = this.#ui?.slashMenu;
		if (menu === null || menu === undefined) return;
		for (const item of pickerSlashItems(() => this.#picker, this.#o.t, this.#o.connections())) {
			if (this.#pickerItems.has(item.id)) continue;
			this.#pickerItems.add(item.id);
			menu.register(item);
		}
	}

	/** The XML of a kept Confluence atom by its link; `null` when this page has none such. */
	atomSource(href: string): string | null {
		// A mention or Jira issue added while writing names its own XML.
		const inserted = insertedAtomXml(href);
		if (inserted !== null) return inserted;
		if (this.#storage === null) return null;
		if (this.#atoms?.storage !== this.#storage) {
			const map = new Map<string, string>();
			for (const storage of [...this.#earlier, this.#storage]) {
				for (const [link, xml] of atomsOf(storage)) map.set(link, xml);
			}
			this.#atoms = { storage: this.#storage, map };
		}
		return this.#atoms.map.get(href) ?? null;
	}

	#atoms: { readonly storage: string; readonly map: ReadonlyMap<string, string> } | null = null;

	/**
	 * A Confluence page's text as it was opened or last saved: what its
	 * changes are measured against. `null` for a tab that is not a page.
	 */
	remoteBaseline(): string | null {
		if (this.#remote === null) return null;
		if (this.#savedText !== null) return this.#savedText;
		// A recovered draft: the page as it was stored when the draft was made.
		return this.#storage === null ? null : importPage(this.#storage, this.#users).markdown;
	}

	/** The document with its table style comments; in source mode, the source text. */
	styledMarkdown(): string {
		return this.#source?.isSource() === true ? this.#source.text() : this.#text();
	}

	/** The document as written to disk: the editor's Markdown plus table style comments, or a text file's text. */
	#text(): string {
		if (this.#textView !== null) return this.#textView.value();
		const editor = this.editor;
		return plainMath(
			this.#tables.isEmpty
				? editor.getValue()
				: serialize(injectTableStyles(editor.getDocument(), this.#tables.styleOf)),
		);
	}

	tableStyle(id: string): TableStyle {
		return this.#tables.get(id);
	}

	/** `commit: false` only repaints, for the steps of a drag that has not ended yet. */
	setTableStyle(id: string, style: TableStyle, commit = true): void {
		this.#tables.set(id, style);
		this.#tables.decorate(this.editor);
		if (!commit) return;

		// A copy of the document is a new history state; `reconcile` ties the new styles to it.
		const doc = this.editor.getDocument();
		if (!this.editor.applyEdit({ doc: { ...doc }, caret: null })) {
			this.#refreshDirty(this.#text());
			this.#o.onEditorChange();
		}
	}

	/** Puts `text` in place of the document as one edit, so undo brings the old text back. */
	replaceText(text: string): boolean {
		if (this.#textView !== null) return this.#textView.replaceAll(text);
		const editor = this.editor;
		if (editor.isReadOnly() || this.#source?.isSource() === true) return false;
		const extracted = extractTableStyles(text);
		// Every table of the new document is new; their styles go in by position.
		this.#tables.expectPaste(extracted.styles);
		const replaced = editor.applyEdit({ doc: parse(extracted.markdown), caret: null });
		this.#tables.expectPaste(null);
		return replaced;
	}

	/**
	 * Puts the assistant's Markdown (table style comments included) at
	 * `caret`, or at the end when there is none or it no longer fits the
	 * document: a reply of several blocks as blocks of its own. Resolves with
	 * the caret after it; `null` when nothing was inserted.
	 */
	insertMarkdown(markdown: string, caret: Caret | null): Caret | null {
		// A text file takes the text as it is, at its caret.
		if (this.#textView !== null) {
			this.#textView.insert(markdown);
			return null;
		}
		const editor = this.editor;
		if (editor.isReadOnly() || this.#source?.isSource() === true) return null;
		const extracted = extractTableStyles(markdown);
		const fragment = parse(extracted.markdown);
		if (fragment.children.length === 0) return null;
		const doc = editor.getDocument();
		let result: EditResult | null = null;
		try {
			result = caret === null ? null : insertReplyFragment(doc, caret, fragment);
		} catch {
			// The caret was in a part of the document that has since changed.
		}
		result ??= {
			doc: { ...doc, children: [...doc.children, ...fragment.children] as Root["children"] },
			caret: null,
		};
		this.#tables.expectPaste(extracted.styles);
		const inserted = editor.applyEdit(result);
		this.#tables.expectPaste(null);
		return inserted ? (result.caret ?? editor.getCaret()) : null;
	}

	// --- Loading ------------------------------------------------------------

	load(payload: DocumentPayload): void {
		const { t, notices, language } = this.#o;
		notices.clear();
		this.#saveFailed = false;
		this.#path = null;
		this.#remote = null;
		this.#remoteChange = null;
		this.#losses = [];
		this.#storage = null;
		this.#earlier = [];
		this.#users = {};
		this.#base = null;
		this.#name = t.untitled;
		this.#format = DEFAULT_FORMAT;
		this.#finalNewline = true;

		let text = "";
		let clean = true;
		let repairedLinks = 0;

		switch (payload.kind) {
			case "file": {
				const { file } = payload;
				text = file.text;
				this.#path = file.path;
				this.#base = file.base ?? file.path;
				this.#name = stripExtension(file.name);
				this.#format = file.format;
				this.#finalNewline = file.text === "" || file.text.endsWith("\n");
				if (willConvertToUtf8(file.format)) {
					notices.show({
						id: "encoding",
						kind: "warning",
						text: format(t.encodingWarning, formatLabel(file.format).split(" · ")[0] ?? ""),
					});
				}
				break;
			}
			case "word": {
				const { word } = payload;
				text = wordHtmlToMarkdown(word.html);
				this.#name = word.name;
				clean = false;
				const issues = [
					...(word.skippedImages > 0 ? [format(t.wordImagesSkipped, word.skippedImages)] : []),
					...word.warnings.slice(0, 3),
				];
				notices.show(
					issues.length === 0
						? { id: "word", text: format(t.wordImported, word.name) }
						: {
								id: "word",
								kind: "warning",
								text: format(t.wordPartial, word.name, issues.join("; ")),
							},
				);
				break;
			}
			case "confluence": {
				const { confluence } = payload;
				text = confluenceToMarkdown(confluence.text);
				this.#name = confluence.name;
				clean = false;
				notices.show({ id: "word", text: format(t.confluenceImported, confluence.name) });
				break;
			}
			case "confluence-page": {
				const { page, storage } = payload.content;
				this.#users = payload.content.users ?? {};
				const imported = importPage(storage, this.#users);
				text = imported.markdown;
				repairedLinks = repairStorageLinks(storage).links;
				this.#remote = page;
				this.#storage = storage;
				this.#name = page.title;
				this.#losses = imported.losses;
				if (this.#losses.length > 0) {
					notices.show({
						id: "confluence-loss",
						kind: "warning",
						text: format(
							t.confluenceLossNotice,
							this.#losses.map((loss) => lossLabel(t, loss)).join(", "),
						),
					});
				}
				break;
			}
			case "draft": {
				const { draft } = payload;
				this.#remote = draft.remote ?? null;
				this.#storage = this.#remote === null ? null : (draft.storage ?? null);
				this.#users = draft.users ?? {};
				text = draft.text;
				this.#path = draft.path;
				this.#base = draft.base ?? draft.path;
				this.#name = draft.name === "" ? t.untitled : draft.name;
				this.#format = draft.format;
				clean = false;
				// Kept on purpose when the app closed: no warning, it is just still unsaved.
				if (payload.restored !== true) {
					notices.show({ id: "recovered", kind: "warning", text: t.recovered });
				}
				break;
			}
			case "new-file":
				this.#path = payload.path;
				this.#base = payload.path;
				this.#name = payload.name;
				break;
			case "moved": {
				const { draft } = payload;
				this.#remote = draft.remote ?? null;
				this.#storage = this.#remote === null ? null : (draft.storage ?? null);
				this.#users = draft.users ?? {};
				text = draft.text;
				this.#path = draft.path;
				this.#base = draft.base ?? draft.path;
				this.#name = draft.name === "" ? t.untitled : draft.name;
				this.#format = draft.format;
				clean = !payload.dirty;
				break;
			}
			case "welcome":
				text = welcomeDocument(language);
				this.#name = t.welcomeDocument;
				break;
			default:
				break;
		}

		// A text file that is not Markdown keeps its whole name and is shown as it is.
		const textFile = this.#remote === null && this.#path !== null && opensAsText(this.#path);
		if (textFile && this.#path !== null) this.#name = fileName(this.#path);

		this.#updateBase();
		if (textFile) {
			this.#mountText(text);
		} else {
			const repaired = repairMarkdownLinks(text);
			text = repaired.text;
			repairedLinks += repaired.links;
			// The editor gets plain tables; their styles are kept beside it.
			const extracted = extractTableStyles(text);
			this.#mount(extracted.markdown);
			this.#tables.reset(this.editor.getDocument(), extracted.styles);
			this.#tables.decorate(this.editor);
			this.#headings = headingsOf(this.editor.getDocument());
			this.#o.previews.decorate(this.#o.canvas);
			decorateLocked(this.#o.canvas, this.#o.t);
		}
		// The baseline is what the editor serializes, not the file text: a file
		// that does not round-trip byte for byte must not open as "modified".
		this.#savedText = clean ? this.#text() : null;
		this.#dirty = !clean;
		if (repairedLinks > 0) this.#showRepairedLinks(repairedLinks);
		this.#reported = null;
		this.#report();
		this.#o.onStateChange();
		this.#o.onEditorChange();
		this.focus();

		// An imported document exists nowhere on disk until it is edited or saved.
		if (payload.kind === "word" || payload.kind === "confluence") void this.#writeDraft(text);
	}

	#showRepairedLinks(count: number): void {
		const { t, notices } = this.#o;
		notices.show({
			id: "links",
			text: format(this.#remote === null ? t.linksRepaired : t.pageLinksRepaired, count),
			actions: [
				{
					label: t.save,
					run: () => {
						// The repair is not an edit, so there is nothing to save until it is asked for.
						this.#savedText = null;
						this.#refreshDirty(this.#text());
						void this.save();
					},
				},
			],
		});
	}

	/**
	 * Relative image URLs must stay relative in the editor DOM (Kalem reads
	 * inline content back from the DOM), so they are resolved through `<base>`.
	 */
	#updateBase(): void {
		// Plain text files show their line breaks as written (see style.css).
		const plainText = this.#path !== null && TEXT_EXTENSIONS.includes(extension(this.#path));
		this.#o.canvas.toggleAttribute("data-plain-text", plainText);
		if (!this.#active) return;

		// An untitled document has no folder; it gets a base that resolves to nothing.
		// The element is never removed or left without an href: Chromium reports
		// both as a violation of the `base-uri` policy.
		const scheme = this.#o.documentScheme;
		const href =
			this.#remote !== null
				? `${scheme}://confluence/${this.#remote.id}/`
				: this.#base === null
					? `${scheme}://local/`
					: documentBaseUrl(scheme, this.#base);
		const existing = document.querySelector("base");
		if (existing !== null) {
			existing.href = href;
			return;
		}
		const base = document.createElement("base");
		base.href = href;
		document.head.prepend(base);
	}

	/** Called when this tab becomes the visible one. */
	activate(): void {
		this.#active = true;
		// The page brought up to date is seen now.
		if (this.#remoteChange?.kind === "updated") this.#markRemote(null);
		this.#o.canvas.id = "editor";
		this.#updateBase();
	}

	deactivate(): void {
		this.#active = false;
		this.#o.canvas.removeAttribute("id");
		// The find panel floats over the window; it must not outlive its tab.
		this.#find?.close();
	}

	dispose(): void {
		this.#unmount();
	}

	// A fresh editor per document: `setValue` would make the autosave plugin
	// treat the newly opened text as an edit and write it straight back.
	#mount(text: string): void {
		this.#unmount();
		const { canvas, outline, wordCount, t, language, notices } = this.#o;

		const editor = new Editor(canvas, {
			value: text,
			lang: language,
			label: t.document,
			onChange: (value) => this.#handleChange(value),
			onSelectionChange: () => this.#o.onEditorChange(),
			transformCopy: (payload, fragment) => this.#copyTables(payload, fragment),
			transformPaste: (fragment, input, plain) => this.#pasteTables(fragment, input, plain),
		});

		const find = findReplacePlugin();
		const source = sourceModePlugin({
			onModeChange: () => this.#o.onEditorChange(),
			toSource: plainMath,
			fromSource: literalMath,
		});
		const images = imageUploadPlugin({
			accept: Object.keys(IMAGE_EXTENSIONS),
			maxSize: MAX_UPLOAD_SIZE,
			upload: ({ file }) => this.#upload(file),
			onError: (error) => {
				notices.show({
					id: "image",
					kind: "error",
					text: format(t.imageError, ipcErrorMessage(error)),
				});
			},
		});

		this.#outline = outlinePlugin({ container: outline });
		this.#wordCount = wordCountPlugin({ container: wordCount });
		const plugins = [
			codeHighlightPlugin(),
			find,
			this.#outline,
			this.#wordCount,
			source,
			images,
			autosavePlugin({ delay: AUTOSAVE_DELAY, save: () => this.#autoSave() }),
		];
		for (const plugin of plugins) editor.addPlugin(plugin);

		this.#ui = mountUi(editor, {
			toolbar: "bubble",
			slashItems: [
				{
					id: "table",
					label: t.table,
					group: labelsFor(language).blockType,
					glyph: "▦",
					apply: (doc, caret) => insertTable(doc, caret, 3, 3),
				},
				...insertSlashItems(t, language, this.#o.slash),
			],
		});
		const bubble = this.#ui.bubbleToolbar?.element;
		if (bubble !== undefined) this.#o.decorateBubble?.(bubble);
		this.#pickerItems.clear();
		this.connectionsChanged();
		this.#picker = createAtomPicker({
			editor,
			bridge: this.#o.bridge,
			t,
			connections: () => this.#o.connections(),
			errorText: ipcErrorMessage,
		});
		editor.on("readonlychange", () => {
			this.#o.onEditorChange();
			this.#o.onStateChange();
		});

		this.#editor = editor;
		this.#find = find;
		this.#source = source;
		this.#images = images;
	}

	/** A text file in a plain text box; the editor stays, empty and read only, out of sight. */
	#mountText(text: string): void {
		this.#unmount();
		const { canvas, wordCount, t, language, notices } = this.#o;
		const host = document.createElement("div");
		host.hidden = true;
		canvas.append(host);
		this.#editor = new Editor(host, {
			value: "",
			lang: language,
			label: t.document,
			readOnly: true,
			plugins: [],
		});
		const view = createTextView({
			t,
			lang: language,
			text,
			path: this.#path ?? "",
			lineNumbers: this.#o.settings().codeLineNumbers,
			onChange: () => this.#textChanged(),
			onCaret: (line, column) => {
				wordCount.textContent = format(t.textPosition, line, column);
			},
			mac: this.#o.mac,
			onFollow: (offset) => this.#o.onFollow(offset),
			onTravel: (direction) => this.#o.onTravel(direction),
			notify: (message, kind) => notices.show({ id: "text", kind, text: message }),
		});
		canvas.append(view.element);
		canvas.toggleAttribute("data-text-file", true);
		canvas.parentElement?.classList.add("text-page");
		this.#textView = view;
	}

	#textChanged(): void {
		this.#refreshDirty(this.#text());
		this.#o.onEditorChange();
		// As the autosave plugin does for documents: a draft, or the file when autosave is on.
		clearTimeout(this.#autosaveTimer);
		this.#autosaveTimer = setTimeout(() => void this.#autoSave().catch(() => {}), AUTOSAVE_DELAY);
	}

	#unmount(): void {
		clearTimeout(this.#autosaveTimer);
		clearTimeout(this.#tocTimer);
		this.#textView?.destroy();
		this.#textView = null;
		this.#o.canvas.removeAttribute("data-text-file");
		this.#o.canvas.parentElement?.classList.remove("text-page");
		this.#o.wordCount.textContent = "";
		this.#picker?.destroy();
		this.#picker = null;
		// UI first: it removes its own shortcut plugin from the editor.
		this.#ui?.destroy();
		this.#editor?.destroy();
		this.#o.canvas.replaceChildren();
		this.#ui = null;
		this.#editor = null;
		this.#find = null;
		this.#source = null;
		this.#images = null;
	}

	/** Copied tables take their styles along, as comments in the Markdown and inline in the HTML; the plain text has none. */
	#copyTables(payload: ClipboardPayload, fragment: Root): ClipboardPayload {
		const styleOf = this.#tables.styleOf;
		const styled = fragment.children.some((block) => {
			const style = block.type === "table" ? styleOf(block) : undefined;
			return style !== undefined && !isPlain(style);
		});
		if (!styled) {
			const { markdown } = payload;
			return markdown === undefined ? payload : { ...payload, markdown: plainMath(markdown) };
		}
		return {
			text: payload.text,
			markdown: plainMath(serialize(injectTableStyles(fragment, styleOf))).replace(/\n$/, ""),
			html: renderStyledHtml(fragment, styleOf),
		};
	}

	/**
	 * Markdown with table style comments (copied from Kalem, or from a styled
	 * file) is pasted from its text, which is lossless; the styles go to the
	 * tables the paste inserts.
	 */
	#pasteTables(fragment: Root, input: PasteInput, plain: boolean): Root {
		const markdown =
			input.markdown !== undefined && input.markdown !== "" ? input.markdown : input.text;
		if (plain) return fragment;
		if (!hasTableDirective(markdown)) {
			// Its formulas as they were written; the parser would take escapes out of them.
			const source = detectPasteSource(input);
			const literal = source === "markdown" || input.markdown ? literalMath(markdown) : markdown;
			return literal === markdown ? fragment : parse(literal);
		}
		const extracted = extractTableStyles(markdown);
		this.#tables.expectPaste(extracted.styles);
		// The paste's change arrives synchronously; a paste that changes nothing must not leave them behind.
		queueMicrotask(() => this.#tables.expectPaste(null));
		return parse(extracted.markdown);
	}

	#handleChange(value: string): void {
		const editor = this.#editor;
		if (editor === null) return;
		this.#tables.reconcile(editor.getDocument());
		this.#tables.decorate(editor);
		this.#o.previews.decorate(this.#o.canvas);
		decorateLocked(this.#o.canvas, this.#o.t);
		this.#refreshDirty(this.#tables.isEmpty ? plainMath(value) : this.#text());
		clearTimeout(this.#tocTimer);
		this.#tocTimer = setTimeout(() => this.#refreshToc(), TOC_DELAY);
		this.#o.onEditorChange();
	}

	#headings: readonly TocHeading[] = [];
	#tocTimer: ReturnType<typeof setTimeout> | undefined;

	/** A table of contents that listed the headings as they were lists them as they are. */
	#refreshToc(): void {
		clearTimeout(this.#tocTimer);
		const editor = this.#editor;
		if (editor === null || this.#textView !== null || editor.isReadOnly()) return;
		if (this.#source?.isSource() === true) return;
		const doc = editor.getDocument();
		const before = this.#headings;
		this.#headings = headingsOf(doc);
		const fresh = withFreshToc(doc, before);
		if (fresh !== null) editor.applyEdit({ doc: fresh, caret: null });
	}

	#refreshDirty(text: string): void {
		const dirty = this.#savedText === null || text !== this.#savedText;
		if (dirty !== this.#dirty) {
			this.#dirty = dirty;
			// Back to the saved text (e.g. by undo): nothing left to recover.
			if (!dirty) void this.#o.bridge.deleteDraft(this.id).catch(() => {});
			this.#report();
			this.#o.onStateChange();
		}
	}

	#report(): void {
		const state = { name: this.#name, dirty: this.#dirty };
		if (this.#reported?.name === state.name && this.#reported.dirty === state.dirty) return;
		this.#reported = state;
		this.#o.bridge.reportState(this.id, state);
	}

	// --- Saving -------------------------------------------------------------

	/** Saves are serialized: autosave and Ctrl+S must not write concurrently. */
	save(saveAs = false, kind?: "package"): Promise<boolean> {
		return this.#enqueue(() =>
			this.#remote !== null && !saveAs ? this.#saveRemote(false) : this.#save(saveAs, kind),
		);
	}

	/** Saves a Confluence page from its changes' view: the changes were seen, so it is not asked again. */
	saveReviewed(): Promise<boolean> {
		return this.#enqueue(() =>
			this.#remote !== null ? this.#saveRemote(false, true) : this.#save(false),
		);
	}

	#enqueue(task: () => Promise<boolean>): Promise<boolean> {
		const result = this.#saveQueue.then(task);
		this.#saveQueue = result.catch(() => false);
		return result;
	}

	async #save(saveAs: boolean, kind?: "package"): Promise<boolean> {
		const { bridge, t, notices } = this.#o;
		const editor = this.editor;

		if (this.#source?.isSource() === true) this.#source.exit();
		this.#refreshToc();
		if ((this.#images?.pendingUploads().length ?? 0) > 0) {
			notices.show({ id: "save", kind: "warning", text: t.uploadPending });
			return false;
		}

		let path = this.#path;
		if (path === null || saveAs) {
			path = await bridge.chooseSavePath(
				this.id,
				this.#name,
				this.#textView === null ? kind : "text",
			);
			if (path === null) return false;
		} else if (!this.#dirty) {
			return true;
		}
		// Another document was loaded into this window while the dialog was open.
		if (this.#editor !== editor) return false;

		this.#saving = true;
		this.#o.onStateChange();
		try {
			if (path !== this.#path) {
				this.#path = path;
				// Saved as a file: the tab no longer writes to Confluence.
				this.#remote = null;
				this.#losses = [];
				this.#storage = null;
				this.#name = this.#textView === null ? stripExtension(fileName(path)) : fileName(path);
				// A package's links resolve inside it; the save result brings that base.
				if (!isPackagePath(path)) {
					this.#base = path;
					this.#updateBase();
				}
			}
			const documentPath = path;
			// A text file is written as it is: no pictures pulled out, no newline added.
			if (this.#textView === null) {
				await this.#extractEmbeddedImages(editor, (image) =>
					bridge.writeImage(documentPath, image),
				);
			}

			const text = this.#text();
			const target: TextFormat = willConvertToUtf8(this.#format)
				? { ...this.#format, encoding: "utf-8" }
				: this.#format;
			const needsNewline =
				this.#textView === null && this.#finalNewline && text !== "" && !text.endsWith("\n");
			const output = needsNewline ? `${text}\n` : text;
			const result = await bridge.writeDocument(this.id, path, output, target);
			if (result.file !== undefined) {
				// Links were moved with their files: show the document as it was written.
				this.load({ kind: "file", file: result.file });
				return true;
			}

			this.#format = target;
			this.#savedText = text;
			this.#saveFailed = false;
			this.#dirty = this.#text() !== text;
			for (const id of ["save", "encoding", "recovered", "word", "external", "links"]) {
				notices.dismiss(id);
			}
			return true;
		} catch (error) {
			this.#saveFailed = true;
			notices.show({
				id: "save",
				kind: "error",
				text: format(t.saveError, ipcErrorMessage(error)),
			});
			return false;
		} finally {
			this.#saving = false;
			this.#report();
			this.#o.onStateChange();
		}
	}

	/** Writes the tab to its Confluence page as a new version. */
	async #saveRemote(overwrite: boolean, reviewed = false): Promise<boolean> {
		const { bridge, t, notices } = this.#o;
		const editor = this.editor;
		if (this.#source?.isSource() === true) this.#source.exit();
		if ((this.#images?.pendingUploads().length ?? 0) > 0) {
			notices.show({ id: "save", kind: "warning", text: t.uploadPending });
			return false;
		}
		if (this.#remote === null || (!this.#dirty && !overwrite)) return true;

		this.#saving = true;
		this.#o.onStateChange();
		try {
			await this.#extractEmbeddedImages(editor, async (image) =>
				fileUrl(await bridge.confluenceAttachImage(this.id, image)),
			);
			const remote = this.#remote;
			if (this.#editor !== editor || remote === null) return false;
			const text = this.#text();
			const exported = exportPage(text, this.#storage, this.#earlier, this.#users);
			const result = await bridge.confluenceSavePage(this.id, {
				storage: exported.storage,
				version: remote.version,
				losses: exported.losses,
				overwrite,
				reviewed,
			});
			if (!result.ok) {
				if (result.reason === "conflict") {
					this.#saveFailed = true;
					notices.show({
						id: "save",
						kind: "warning",
						text: t.confluenceConflict,
						actions: [
							...(this.#o.onConfluenceMerge === undefined
								? []
								: [{ label: t.mergeAction, run: () => this.#o.onConfluenceMerge?.() }]),
							{ label: t.confluenceLoadTheirs, run: () => void this.reloadRemote() },
							{
								label: t.confluenceOverwrite,
								run: () => void this.#enqueue(() => this.#saveRemote(true)),
							},
						],
					});
				}
				return false;
			}
			this.#remote = result.page;
			this.#remoteChange = null;
			this.#storage = exported.storage;
			this.#earlier = [];
			this.#name = result.page.title;
			this.#losses = [];
			this.#savedText = text;
			this.#saveFailed = false;
			this.#dirty = this.#text() !== text;
			for (const id of ["save", "recovered", "confluence-loss", "links", "remote"])
				notices.dismiss(id);
			return true;
		} catch (error) {
			this.#saveFailed = true;
			notices.show({
				id: "save",
				kind: "error",
				text: format(t.saveError, ipcErrorMessage(error)),
			});
			return false;
		} finally {
			this.#saving = false;
			this.#report();
			this.#o.onStateChange();
		}
	}

	/**
	 * Fetches the page as it is on Confluence now and merges the tab's edits
	 * with it a block at a time. `null` when the page is too big to compare.
	 */
	async confluenceMergePlan(): Promise<ConfluenceMergePlan | null> {
		const storage = this.#storage;
		if (this.#remote === null || storage === null) return null;
		const latest = await this.#o.bridge.confluenceLatestPage(this.id);
		const yours = this.#text();
		const merge = this.#mergeWith(latest, storage, yours);
		return merge === null ? null : { merge, latest, yours, storage };
	}

	#mergeWith(latest: ConfluencePageContent, storage: string, yours: string): BlockMerge | null {
		const users = { ...this.#users, ...latest.users };
		return mergeBlocks(
			importPage(storage, users).markdown,
			yours,
			importPage(latest.storage, users).markdown,
		);
	}

	/**
	 * Looks on Confluence for a newer version, as the automatic fetch does: a tab without edits becomes that
	 * version, one with edits is only marked. Says nothing when Confluence cannot be reached: it is tried again.
	 */
	async fetchRemote(): Promise<void> {
		const remote = this.#remote;
		const storage = this.#storage;
		if (remote === null || storage === null || this.#saving) return;
		const left = (): boolean =>
			this.#remote !== remote || this.#storage !== storage || this.#saving;
		try {
			const latest = await this.#o.bridge.confluenceLatestPage(this.id);
			const { version } = latest.page;
			if (left()) return;
			if (version <= remote.version) {
				this.#markRemote(null);
				return;
			}
			if (this.#dirty || this.#source?.isSource() === true) {
				const merge = this.#mergeWith(latest, storage, this.#text());
				const kind = merge === null || merge.conflicts > 0 ? "conflict" : "changed";
				this.#markRemote({ kind, version });
				return;
			}
			if (!(await this.#o.bridge.confluenceRebasePage(this.id, version))) return;
			if (left() || this.#dirty || this.#source?.isSource() === true) return;
			this.#becomeVersion(latest);
			this.#markRemote(this.#active ? null : { kind: "updated", version });
			this.#o.notices.show({ id: "pull", text: format(this.#o.t.confluencePulled, version) });
		} catch {
			// Offline, signed out, or the tab was closed meanwhile.
		}
	}

	/** Marks the tab, and says why when something is left to the user. */
	#markRemote(change: RemoteChange | null): void {
		const before = this.#remoteChange;
		if (before?.kind === change?.kind && before?.version === change?.version) return;
		this.#remoteChange = change;
		const { t, notices } = this.#o;
		notices.dismiss("remote");
		if (change !== null && change.kind !== "updated") {
			notices.dismiss("pull");
			const conflict = change.kind === "conflict";
			notices.show({
				id: "remote",
				kind: conflict ? "error" : "warning",
				text: format(
					conflict ? t.confluenceFetchConflict : t.confluenceFetchChanged,
					change.version,
				),
				actions: [{ label: t.mergeAction, run: () => this.#o.onConfluenceMerge?.() }],
			});
		}
		this.#o.onStateChange();
	}

	/** The unedited tab as the page's newer version, in place: the reader's scroll and caret stay. */
	#becomeVersion({ page, storage, users }: ConfluencePageContent): void {
		this.#users = { ...this.#users, ...users };
		const imported = importPage(storage, this.#users);
		const editor = this.editor;
		const readOnly = editor.isReadOnly();
		this.#remote = page;
		this.#storage = storage;
		this.#earlier = [];
		this.#atoms = null;
		this.#name = page.title;
		this.#losses = imported.losses;
		this.#savedText = imported.markdown;

		const extracted = extractTableStyles(imported.markdown);
		const old = editor.getDocument().children;
		const next = parse(extracted.markdown);
		// Tables are taken as new ones: their styles go in by position.
		const textOf = (block: Root["children"][number], side: string): string =>
			JSON.stringify(block).includes('"type":"table"')
				? `${side} ${old.indexOf(block)}`
				: serialize({ type: "root", children: [block] });
		const kept = new Map(
			commonBlocks(
				old.map((block) => textOf(block, "old")),
				next.children.map((block) => textOf(block, "new")),
			),
		);
		const children = [...next.children];
		// Known again by its id, an unchanged block stays on the screen; its place in the text is the new one.
		for (const [from, to] of kept) {
			const id = old[from]?.id;
			const block = children[to];
			if (id !== undefined && block !== undefined) children[to] = { ...block, id };
		}
		const caret = this.#o.canvas.contains(document.activeElement) ? editor.getCaret() : null;
		const blockIndex = caret === null ? undefined : kept.get(caret.blockIndex);

		if (readOnly) editor.setReadOnly(false);
		this.#tables.expectPaste(extracted.styles);
		editor.applyEdit({
			doc: { ...next, children },
			caret: caret === null || blockIndex === undefined ? null : { ...caret, blockIndex },
		});
		this.#tables.expectPaste(null);
		if (readOnly) editor.setReadOnly(true);
		// What the editor writes is the baseline, as when the page is opened.
		this.#savedText = this.#text();
		this.#refreshDirty(this.#savedText);
		this.#report();
	}

	/**
	 * Puts the merged `text` in the editor as one edit (undo brings the
	 * user's own text back) and makes the newer version the one the tab is
	 * based on, so the next save builds on it. Resolves to why it could not:
	 * `"edited"` when the text or the page's base changed since the plan was
	 * made, `"read-only"` when the text cannot be changed, `"stale"` when the
	 * page's newest version is no longer the one merged with.
	 */
	async applyConfluenceMerge(
		plan: ConfluenceMergePlan,
		text: string,
	): Promise<"ok" | "edited" | "read-only" | "stale"> {
		if (this.#remote === null || this.#storage !== plan.storage || this.#text() !== plan.yours) {
			return "edited";
		}
		if (this.readOnly || this.#source?.isSource() === true) return "read-only";
		if (!(await this.#o.bridge.confluenceRebasePage(this.id, plan.latest.page.version))) {
			return "stale";
		}
		if (this.#storage !== plan.storage || this.#text() !== plan.yours) return "edited";
		const { page, storage } = plan.latest;
		this.#users = { ...this.#users, ...plan.latest.users };
		const imported = importPage(storage, this.#users);
		this.#earlier = [...this.#earlier, plan.storage];
		this.#remote = page;
		this.#storage = storage;
		this.#name = page.title;
		this.#losses = imported.losses;
		this.#savedText = imported.markdown;
		this.#saveFailed = false;
		this.#remoteChange = null;
		this.#o.notices.dismiss("save");
		this.#o.notices.dismiss("remote");
		if (text !== plan.yours) this.replaceText(text);
		this.#refreshDirty(this.#text());
		this.#report();
		this.#o.onStateChange();
		return "ok";
	}

	/**
	 * Puts an earlier version of the page in the editor as one edit; saving
	 * makes it the newest. Its mentions and macros are written back from its
	 * own storage. `false` when the text cannot be changed.
	 */
	restoreVersion(version: ConfluenceVersionContent): boolean {
		if (this.#remote === null) return false;
		this.#users = { ...this.#users, ...version.users };
		this.#earlier = [...this.#earlier, version.storage];
		this.#atoms = null;
		return this.replaceText(importPage(version.storage, this.#users).markdown);
	}

	/**
	 * Brings the page as it is on Confluence now into the tab. A tab without
	 * edits takes it as it is (`"updated"`); one with edits needs a merge
	 * (`"merge"`). `"up-to-date"` when no one saved a newer version.
	 */
	async pullRemote(): Promise<"up-to-date" | "updated" | "merge"> {
		const remote = this.#remote;
		if (remote === null) return "up-to-date";
		const latest = await this.#o.bridge.confluenceLatestPage(this.id);
		if (latest.page.version <= remote.version) return "up-to-date";
		if (this.#dirty || this.#remote !== remote) return "merge";
		if (!(await this.#o.bridge.confluenceRebasePage(this.id, latest.page.version))) return "merge";
		if (this.#dirty || this.#remote !== remote) return "merge";
		this.load({ kind: "confluence-page", content: latest });
		return "updated";
	}

	/** Replaces the tab's text with the page as it is on Confluence now. */
	async reloadRemote(): Promise<void> {
		const { bridge, t, notices } = this.#o;
		try {
			this.load({ kind: "confluence-page", content: await bridge.confluenceReloadPage(this.id) });
		} catch (error) {
			notices.show({
				id: "save",
				kind: "error",
				text: format(t.confluenceRequestFailed, ipcErrorMessage(error)),
			});
		}
	}

	/**
	 * Images added before the first save live in the document as `data:` URLs.
	 * On save they are written next to the file (or attached to the page) and relinked.
	 */
	async #extractEmbeddedImages(
		editor: Editor,
		write: (image: ImageFile) => Promise<string>,
	): Promise<void> {
		if (editor.isReadOnly()) return;
		const snapshot = editor.getDocument();
		const seen = new Set<string>();

		for (const [index, url] of imageUrls(snapshot).entries()) {
			if (!isEmbeddedImage(url) || seen.has(url)) continue;
			seen.add(url);
			const data = parseDataUrl(url);
			const ext = data === null ? undefined : IMAGE_EXTENSIONS[data.type];
			if (data === null || ext === undefined) continue;

			const alt = (imageAltAt(snapshot, index) ?? "").trim();
			const relative = await write({
				name: `${alt === "" ? "image" : alt}.${ext}`,
				type: data.type,
				bytes: data.bytes,
			});
			const next = replaceImageUrl(editor.getDocument(), url, { url: relative });
			if (next !== null) editor.applyEdit({ doc: next, caret: null });
		}
	}

	async #autoSave(): Promise<void> {
		if (!this.#dirty) {
			await this.#o.bridge.deleteDraft(this.id);
			return;
		}
		const canWriteFile =
			this.#o.settings().autoSave && this.#path !== null && this.#editor !== null && !this.readOnly;
		if (canWriteFile) {
			if (!(await this.save())) throw new Error("Autosave failed");
			return;
		}
		await this.#writeDraft(this.#text());
	}

	#writeDraft(text: string): Promise<void> {
		return this.#o.bridge.writeDraft(this.id, { name: this.#name, text, format: this.#format });
	}

	// --- Images -------------------------------------------------------------

	async #upload(file: File): Promise<string> {
		const bytes = new Uint8Array(await file.arrayBuffer());
		// kalem-locale-ok: MIME types are ASCII
		const type = file.type.toLowerCase();
		if (this.#path === null) return toDataUrl(type, bytes);
		return this.#o.bridge.writeImage(this.#path, { name: file.name, type, bytes });
	}

	async insertImages(): Promise<void> {
		const { bridge, t, notices } = this.#o;
		const editor = this.editor;
		if (editor.isReadOnly()) {
			notices.show({ id: "edit", kind: "warning", text: t.readOnlyBlocked });
			return;
		}

		const caretBefore = editor.getCaret();
		const files = await bridge.pickImages();
		if (this.#editor !== editor) return;

		for (const file of files) {
			try {
				const url =
					this.#path === null
						? toDataUrl(file.type, file.bytes)
						: await bridge.writeImage(this.#path, file);
				editor.applyEdit(
					insertImage(editor.getDocument(), editor.getCaret() ?? caretBefore, {
						type: "image",
						url,
						alt: altFromFilename(file.name),
						title: null,
					}),
				);
			} catch (error) {
				notices.show({
					id: "image",
					kind: "error",
					text: format(t.imageError, ipcErrorMessage(error)),
				});
			}
		}
	}

	// --- Attachments --------------------------------------------------------

	/**
	 * Copies files next to the document and links them. Without `paths` the
	 * user picks the files. An unsaved document has no folder to copy into,
	 * so it is saved first. A Confluence page uploads them as its attachments.
	 */
	async attachFiles(paths?: readonly string[]): Promise<void> {
		const { bridge, t, notices } = this.#o;
		const editor = this.editor;
		if (editor.isReadOnly()) {
			notices.show({ id: "edit", kind: "warning", text: t.readOnlyBlocked });
			return;
		}

		const caretBefore = editor.getCaret();
		if (this.#remote !== null) {
			// A Confluence page keeps its files as attachments of the page.
			try {
				const uploads = await bridge.confluenceUploadFiles(this.id, paths);
				for (const upload of uploads) this.insertAttachment(upload, caretBefore);
			} catch (error) {
				notices.show({
					id: "attach",
					kind: "error",
					text: `${t.confluenceUploadFailed}: ${ipcErrorMessage(error)}`,
				});
			}
			return;
		}
		if (this.#path === null) await this.save();
		const documentPath = this.#path;
		if (documentPath === null || this.#editor !== editor) {
			notices.show({ id: "edit", kind: "warning", text: t.attachNeedsSave });
			return;
		}
		notices.dismiss("edit");

		try {
			const attachments =
				paths === undefined
					? await bridge.pickAttachments(documentPath)
					: await bridge.attachPaths(documentPath, paths);
			if (this.#editor !== editor) return;
			for (const { name, url } of attachments) {
				const caret = editor.getCaret() ?? caretBefore;
				editor.applyEdit(insertLink(editor.getDocument(), caret, name, url));
			}
		} catch (error) {
			notices.show({
				id: "attach",
				kind: "error",
				text: `${t.attachFailed}: ${ipcErrorMessage(error)}`,
			});
		}
	}

	/**
	 * A file inside the package changed without the text changing (an edited
	 * diagram): the package needs saving to keep it.
	 */
	markAssetsChanged(): void {
		this.#savedText = null;
		this.#refreshDirty(this.#text());
	}

	/** Puts a diagram's picture below the caret's block; `false` when read only. */
	insertDiagram(alt: string, url: string, fallback: Caret | null = null): boolean {
		const editor = this.editor;
		if (editor.isReadOnly()) {
			this.#o.notices.show({ id: "edit", kind: "warning", text: this.#o.t.readOnlyBlocked });
			return false;
		}
		editor.applyEdit(
			insertImageBlock(editor.getDocument(), editor.getCaret() ?? fallback, alt, url),
		);
		return true;
	}

	/** Links a page attachment at the caret, or shows it when it is an image; `false` when read only. */
	insertAttachment(
		attachment: { readonly name: string; readonly url: string; readonly image: boolean },
		fallback: Caret | null = null,
	): boolean {
		const editor = this.editor;
		if (editor.isReadOnly()) {
			this.#o.notices.show({ id: "edit", kind: "warning", text: this.#o.t.readOnlyBlocked });
			return false;
		}
		const caret = editor.getCaret() ?? fallback;
		const { name, url, image } = attachment;
		editor.applyEdit(insertLink(editor.getDocument(), caret, name, url, image));
		return true;
	}

	/** The file was renamed from the Files pane (or its folder was): the tab now saves there. */
	movedTo(path: string): void {
		const old = this.#path;
		if (old === null) return;
		if (this.#base === old) this.#base = path;
		this.#path = path;
		this.#name = this.#textView === null ? stripExtension(fileName(path)) : fileName(path);
		this.#updateBase();
		this.#report();
		this.#o.onStateChange();
	}

	/** The unsaved text's links to a renamed file follow it, as one edit. */
	relink(before: string, moves: readonly Rename[]): void {
		if (this.#textView !== null || this.readOnly) return;
		if (this.#source?.isSource() === true) this.#source.exit();
		const { text, count } = relinkMarkdown(this.#text(), before, moves);
		if (count > 0) this.replaceText(text);
	}

	// --- External changes ---------------------------------------------------

	async handleExternalChange(): Promise<void> {
		const { t, notices } = this.#o;
		if (this.#path === null) return;
		if (!this.#dirty) {
			await this.reloadFromDisk();
			return;
		}
		notices.show({
			id: "external",
			kind: "warning",
			text: t.externalChange,
			actions: [
				{ label: t.reload, run: () => void this.reloadFromDisk() },
				{ label: t.keepMine, run: () => {} },
			],
		});
	}

	async reloadFromDisk(): Promise<void> {
		const { bridge, t, notices } = this.#o;
		try {
			const file = await bridge.reloadDocument(this.id);
			if (file !== null) this.load({ kind: "file", file });
		} catch (error) {
			notices.show({
				id: "external",
				kind: "error",
				text: `${t.openFailed}: ${ipcErrorMessage(error)}`,
			});
		}
	}
}
