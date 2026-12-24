/**
 * A Confluence page's history, read as git's: the versions with who saved
 * them, when and why, what each one changed, and the difference between
 * any two. A version can also be seen as the page it was, and put back in
 * the editor.
 */
import { parse } from "@kalem-editor/core";
import { renderToDOM } from "@kalem-editor/viewer";
import type { ConfluenceVersion, ConfluenceVersionContent } from "../shared/bridge.js";
import { atomsAsText } from "../shared/confluence-storage.js";
import { importPage } from "../shared/confluence-sync.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { extractTableStyles } from "../shared/table-style.js";
import { diffText } from "../shared/text-diff.js";
import { closeButton, dialogHead } from "./controls.js";
import type { DiffLayout } from "./diff-view.js";
import { diffColumns, hunkView } from "./diff-view.js";
import { el } from "./dom.js";

export interface PageHistorySource {
	readonly title: string;
	/** The newest first. */
	list(): Promise<readonly ConfluenceVersion[]>;
	read(version: number): Promise<ConfluenceVersionContent>;
	/** Puts a version in the editor; `null` when the page is not the active tab. */
	readonly restore: ((version: number, content: ConfluenceVersionContent) => boolean) | null;
}

interface ReadVersion {
	readonly content: ConfluenceVersionContent;
	readonly markdown: string;
}

/** What comes before a page's first version. */
const NOTHING = 0;
const EMPTY: ReadVersion = {
	content: { title: "", storage: "", users: {} },
	markdown: "",
};

export function createPageHistory(options: {
	readonly t: Strings;
	readonly lang: string;
	/** The key held to pick a second version, as this system names it. */
	readonly modifier: string;
	errorText(error: unknown): string;
}): { show(source: PageHistorySource): Promise<void> } {
	const { t } = options;
	const dates = new Intl.DateTimeFormat(options.lang, { dateStyle: "medium", timeStyle: "short" });

	const title = el("h2", { class: "changes-title" });
	const summary = el("p", { class: "changes-summary", attrs: { role: "status" } });
	const close = closeButton(t.close);
	const list = el("ul", {
		class: "versions-list page-history-list",
		attrs: { role: "listbox", "aria-label": t.pageHistoryVersions },
	});
	const fromBox = el("select", {
		class: "field small",
		attrs: { "aria-label": t.pageHistoryFrom },
	});
	const toBox = el("select", { class: "field small", attrs: { "aria-label": t.pageHistoryTo } });
	const body = el("div", { class: "changes-body", attrs: { tabindex: "0" } });
	const restore = el("button", { class: "button", attrs: { type: "button" } });
	const views = (
		[
			["unified", t.changesUnified],
			["split", t.changesSplit],
			["page", t.pageHistoryPage],
		] as const
	).map(([view, text]) => ({
		view,
		button: el("button", { class: "segment", text, attrs: { type: "button" } }),
	}));
	const dialog = el("dialog", {
		class: "dialog page-history",
		attrs: { "aria-labelledby": "page-history-title" },
		children: [
			dialogHead({
				title,
				note: summary,
				extras: [
					el("div", {
						class: "page-history-range",
						children: [fromBox, el("span", { text: "→", attrs: { "aria-hidden": "true" } }), toBox],
					}),
					el("div", {
						class: "segmented",
						attrs: { role: "group", "aria-label": t.changesButton },
						children: views.map(({ button }) => button),
					}),
				],
				close,
			}),
			el("div", { class: "page-history-body", children: [list, body] }),
			el("div", {
				class: "dialog-foot",
				children: [
					el("p", {
						class: "changes-status start",
						text: format(t.pageHistoryHint, options.modifier),
					}),
					restore,
				],
			}),
		],
	});
	title.id = "page-history-title";
	document.body.append(dialog);

	let source: PageHistorySource | null = null;
	let versions: readonly ConfluenceVersion[] = [];
	let from = NOTHING;
	let to = NOTHING;
	let view: DiffLayout | "page" = "unified";
	let read = new Map<number, Promise<ReadVersion>>();
	/** Grows with each thing shown: an answer that comes late is dropped. */
	let turn = 0;

	close.addEventListener("click", () => dialog.close());
	dialog.addEventListener("close", () => {
		turn++;
		source = null;
	});
	for (const { view: value, button } of views) {
		button.addEventListener("click", () => {
			view = value;
			void render();
		});
	}
	for (const box of [fromBox, toBox]) {
		box.addEventListener("change", () => compare(Number(fromBox.value), Number(toBox.value)));
	}
	restore.addEventListener("click", async () => {
		const page = source;
		if (page === null || page.restore === null) return;
		const { content } = await versionText(to);
		if (source !== page) return;
		if (page.restore(to, content)) dialog.close();
		else summary.textContent = t.pageHistoryReadOnly;
	});

	const name = (version: number): string =>
		version === NOTHING ? t.pageHistoryEmptyPage : format(t.pageHistoryVersion, version);

	/** The version saved before one: the next in the list, for one may have been deleted. */
	function before(version: number): number {
		const index = versions.findIndex((each) => each.number === version);
		return versions[index + 1]?.number ?? NOTHING;
	}

	/** The older of the two is always the one compared from. */
	function compare(one: number, other: number): void {
		from = Math.min(one, other);
		to = Math.max(one, other);
		void render();
	}

	function versionText(version: number): Promise<ReadVersion> {
		if (version === NOTHING || source === null) return Promise.resolve(EMPTY);
		let text = read.get(version);
		if (text === undefined) {
			const asked = read;
			text = source
				.read(version)
				.then((content) => ({
					content,
					markdown: importPage(content.storage, content.users).markdown,
				}))
				.catch((error: unknown) => {
					// Asked again the next time it is shown.
					asked.delete(version);
					throw error;
				});
			asked.set(version, text);
		}
		return text;
	}

	function mark(): void {
		fromBox.value = String(from);
		toBox.value = String(to);
		for (const item of list.children) {
			const version = Number((item as HTMLElement).dataset.version);
			item.setAttribute("aria-selected", String(version === to));
			item.classList.toggle("from", version === from);
			item.classList.toggle("between", version > from && version < to);
		}
		for (const { view: value, button } of views) {
			button.setAttribute("aria-pressed", String(view === value));
		}
		restore.hidden = source?.restore == null;
		restore.textContent = format(t.pageHistoryRestore, to);
	}

	function say(text: string): void {
		body.replaceChildren(el("p", { class: "changes-empty", text }));
	}

	async function render(): Promise<void> {
		const mine = ++turn;
		mark();
		restore.disabled = true;
		// A version read before is shown at once, without the word flashing by.
		const wait = setTimeout(() => {
			if (mine !== turn) return;
			summary.textContent = "";
			say(t.pageHistoryLoading);
		}, 150);
		let older: ReadVersion;
		let newer: ReadVersion;
		try {
			[older, newer] = await Promise.all([versionText(from), versionText(to)]);
		} catch (error) {
			if (mine !== turn) return;
			summary.textContent = "";
			say(format(t.pageHistoryFailed, options.errorText(error)));
			return;
		} finally {
			clearTimeout(wait);
		}
		if (mine !== turn) return;
		// The current version is what the page is already.
		restore.disabled = to === versions[0]?.number;
		const diff = diffText(older.markdown, newer.markdown);
		const renamed =
			from !== NOTHING && older.content.title !== newer.content.title
				? format(t.pageHistoryRenamed, older.content.title, newer.content.title)
				: null;
		summary.textContent = [
			format(t.changesSummary, diff.added, diff.removed, diff.hunks.length),
			...(renamed === null ? [] : [renamed]),
		].join(" · ");
		body.scrollTop = 0;
		if (view === "page") {
			const page = el("div", { class: "page-history-page kalem-theme" });
			renderToDOM(parse(extractTableStyles(atomsAsText(newer.markdown)).markdown), page);
			body.replaceChildren(page);
			return;
		}
		if (diff.hunks.length === 0) {
			say(t.pageHistorySame);
			return;
		}
		const layout = view;
		body.replaceChildren(
			diffColumns(layout, name(from), name(to)),
			...diff.hunks.map((hunk) => hunkView(hunk, layout)),
		);
	}

	function versionItem(version: ConfluenceVersion, current: boolean): HTMLElement {
		const tag = (text: string): HTMLElement => el("span", { class: "versions-kind", text });
		const when = version.when === null ? Number.NaN : Date.parse(version.when);
		const item = el("li", {
			class: "versions-item page-history-item",
			attrs: { role: "option", tabindex: "-1", "data-version": String(version.number) },
			children: [
				el("span", {
					class: "page-history-line",
					children: [
						el("strong", { text: name(version.number) }),
						...(current ? [tag(t.pageHistoryCurrent)] : []),
						...(version.minor ? [tag(t.pageHistoryMinor)] : []),
						el("span", { class: "page-history-by", text: version.by }),
					],
				}),
				...(version.message === ""
					? []
					: [el("span", { class: "page-history-message", text: version.message })]),
				...(Number.isNaN(when) ? [] : [el("time", { text: dates.format(when) })]),
			],
		});
		item.addEventListener("click", (event) => {
			item.focus();
			if ((event.ctrlKey || event.metaKey || event.shiftKey) && version.number !== to) {
				compare(version.number, to);
			} else {
				from = before(version.number);
				to = version.number;
				void render();
			}
		});
		return item;
	}

	list.addEventListener("keydown", (event) => {
		const items = [...list.children] as HTMLElement[];
		const index = items.indexOf(document.activeElement as HTMLElement);
		const next =
			event.key === "ArrowDown"
				? index + 1
				: event.key === "ArrowUp"
					? index - 1
					: event.key === "Home"
						? 0
						: event.key === "End"
							? items.length - 1
							: null;
		if (next === null) return;
		event.preventDefault();
		items[Math.min(items.length - 1, Math.max(0, next))]?.click();
	});

	return {
		async show(next) {
			source = next;
			versions = [];
			read = new Map();
			from = NOTHING;
			to = NOTHING;
			const mine = ++turn;
			title.textContent = format(t.pageHistoryTitle, next.title);
			summary.textContent = "";
			list.replaceChildren();
			fromBox.replaceChildren();
			toBox.replaceChildren();
			mark();
			dialog.classList.add("waiting");
			say(t.pageHistoryLoading);
			if (!dialog.open) dialog.showModal();
			let found: readonly ConfluenceVersion[];
			try {
				found = await next.list();
			} catch (error) {
				if (mine === turn) say(format(t.pageHistoryFailed, options.errorText(error)));
				return;
			}
			if (mine !== turn) return;
			const newest = found[0];
			if (newest === undefined) {
				say(t.pageHistoryNone);
				return;
			}
			versions = found;
			dialog.classList.remove("waiting");
			list.append(...found.map((version, index) => versionItem(version, index === 0)));
			const choices = (all: readonly number[]): HTMLElement[] =>
				all.map((number) => el("option", { text: name(number), attrs: { value: String(number) } }));
			const numbers = found.map((version) => version.number);
			fromBox.append(...choices([...numbers, NOTHING]));
			toBox.append(...choices(numbers));
			(list.firstElementChild as HTMLElement).tabIndex = 0;
			(list.firstElementChild as HTMLElement).click();
		},
	};
}
