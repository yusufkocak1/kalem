import { el } from "./dom.js";
import { fileType } from "./file-types.js";
import type { IconName } from "./icons.js";
import { icon } from "./icons.js";
import { TAB_DRAG } from "./split-view.js";

export interface TabStripOptions {
	readonly label: string;
	readonly newTabLabel: string;
	readonly closeLabel: string;
	onSelect(id: string): void;
	onClose(id: string): void;
	onNew(): void;
	onContextMenu(id: string, x: number, y: number): void;
	/** The tab was dragged and dropped outside the window, at this screen point. */
	onDragOut(id: string, screenX: number, screenY: number): void;
}

export interface TabInfo {
	readonly title: string;
	readonly dirty: boolean;
	/** Full path of the document, shown as a tooltip. */
	readonly path: string | null;
	/** What was found on Confluence since: the tab's mark and what it means. */
	readonly remote: { readonly kind: string; readonly text: string } | null;
}

export interface TabStrip {
	readonly element: HTMLElement;
	add(id: string): void;
	remove(id: string): void;
	update(id: string, info: TabInfo): void;
	select(id: string): void;
	/** The document shown beside the active one is marked. */
	beside(id: string | null): void;
	/** Tab ids in display order. */
	order(): string[];
	/**
	 * A tab that is not a document (Settings): after the documents', with its
	 * own icon, never saved with the session. `null` hides it.
	 */
	page(page: PageTab | null): void;
	/** Another tab that is not a document (an extension's editor), after the documents'. */
	addPage(page: PageTab): void;
	removePage(id: string): void;
}

export interface PageTab {
	readonly id: string;
	readonly title: string;
	readonly icon: IconName;
	readonly tooltip?: string;
	onSelect(): void;
	onClose(): void;
}

/** The row of open documents. Tabs are identified by `data-document`. */
export function createTabStrip(options: TabStripOptions): TabStrip {
	const tabs = new Map<
		string,
		{ tab: HTMLElement; title: HTMLElement; mark: HTMLElement; kind: string }
	>();

	const list = el("div", {
		class: "doc-tabs",
		attrs: { role: "tablist", "aria-label": options.label },
	});
	const newTab = el("button", {
		class: "doc-tab-new",
		attrs: {
			type: "button",
			"aria-label": options.newTabLabel,
			title: options.newTabLabel,
			"data-command": "new-tab",
		},
		children: [icon("plus")],
	});
	newTab.addEventListener("click", () => options.onNew());
	/** The tabs that are not documents, while they are open; Settings' id is `settings`. */
	const pageTabs = new Map<string, HTMLElement>();
	const firstPage = (): HTMLElement | undefined => pageTabs.values().next().value;

	function pageElement(page: PageTab): HTMLElement {
		const close = el("button", {
			class: "doc-tab-close",
			attrs: { type: "button", "aria-label": options.closeLabel, title: options.closeLabel },
			children: [icon("close")],
		});
		close.addEventListener("click", (event) => {
			event.stopPropagation();
			page.onClose();
		});
		const tab = el("div", {
			class: "doc-tab doc-tab-page",
			attrs: { role: "tab", "data-page": page.id, "aria-selected": "false", tabindex: "-1" },
			children: [
				el("span", {
					class: "doc-tab-icon",
					attrs: { "aria-hidden": "true" },
					children: [icon(page.icon)],
				}),
				el("span", { class: "doc-tab-title", text: page.title }),
				close,
			],
		});
		tab.title = page.tooltip ?? page.title;
		tab.addEventListener("click", () => page.onSelect());
		tab.addEventListener("keydown", (event) => {
			if (event.target !== tab || (event.key !== "Enter" && event.key !== " ")) return;
			event.preventDefault();
			page.onSelect();
		});
		tab.addEventListener("auxclick", (event) => {
			if (event.button === 1) page.onClose();
		});
		return tab;
	}

	function putPage(page: PageTab): void {
		const tab = pageElement(page);
		const known = pageTabs.get(page.id);
		if (known !== undefined) {
			tab.setAttribute("aria-selected", known.getAttribute("aria-selected") ?? "false");
			tab.tabIndex = known.tabIndex;
			known.replaceWith(tab);
		} else {
			list.append(tab);
		}
		pageTabs.set(page.id, tab);
	}

	// Arrow keys move between tabs; the list is a single Tab stop.
	list.addEventListener("keydown", (event) => {
		if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
		const ids = [...tabs.keys()];
		const current = ids.findIndex((id) => tabs.get(id)?.tab === document.activeElement);
		if (current < 0) return;
		event.preventDefault();
		const step = event.key === "ArrowRight" ? 1 : -1;
		const target = ids[(current + step + ids.length) % ids.length];
		if (target === undefined) return;
		options.onSelect(target);
		tabs.get(target)?.tab.focus();
	});

	return {
		element: el("div", { class: "tabstrip", children: [list, newTab] }),

		add(id) {
			const title = el("span", { class: "doc-tab-title" });
			// The kind of file, as the Files pane draws it: Markdown until a path says otherwise.
			const mark = el("span", {
				class: "doc-tab-icon files-icon",
				attrs: { "aria-hidden": "true" },
			});
			const close = el("button", {
				class: "doc-tab-close",
				attrs: { type: "button", "aria-label": options.closeLabel, title: options.closeLabel },
				children: [icon("close")],
			});
			close.addEventListener("click", (event) => {
				event.stopPropagation();
				options.onClose(id);
			});

			const tab = el("div", {
				class: "doc-tab",
				attrs: {
					role: "tab",
					"data-document": id,
					"aria-selected": "false",
					tabindex: "-1",
					draggable: "true",
				},
				children: [mark, title, close],
			});
			tab.addEventListener("contextmenu", (event) => {
				event.preventDefault();
				options.onContextMenu(id, event.clientX, event.clientY);
			});
			tab.addEventListener("dragstart", (event) => {
				event.dataTransfer?.setData(TAB_DRAG, id);
				if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = "move";
			});
			tab.addEventListener("dragend", (event) => {
				const outside =
					event.screenX < window.screenX ||
					event.screenX > window.screenX + window.outerWidth ||
					event.screenY < window.screenY ||
					event.screenY > window.screenY + window.outerHeight;
				if (outside && event.dataTransfer?.dropEffect === "none") {
					options.onDragOut(id, event.screenX, event.screenY);
				}
			});
			tab.addEventListener("click", () => options.onSelect(id));
			tab.addEventListener("keydown", (event) => {
				if (event.target !== tab || (event.key !== "Enter" && event.key !== " ")) return;
				event.preventDefault();
				options.onSelect(id);
			});
			// Middle click closes, as in browsers.
			tab.addEventListener("auxclick", (event) => {
				if (event.button === 1) options.onClose(id);
			});

			tabs.set(id, { tab, title, mark, kind: "" });
			// The documents first; Settings and the extensions' editors stay after them.
			const page = firstPage();
			if (page === undefined) list.append(tab);
			else page.before(tab);
		},

		remove(id) {
			tabs.get(id)?.tab.remove();
			tabs.delete(id);
		},

		update(id, info) {
			const entry = tabs.get(id);
			if (entry === undefined) return;
			entry.title.textContent = info.title;
			const type = fileType(info.path ?? "untitled.md");
			const kind = `${type.icon} ${type.tone}`;
			if (entry.kind !== kind) {
				entry.mark.className = `doc-tab-icon files-icon tone-${type.tone}`;
				entry.mark.replaceChildren(icon(type.icon));
				tabs.set(id, { ...entry, kind });
			}
			const name = info.path ?? info.title;
			entry.tab.title = info.remote === null ? name : `${name}\n${info.remote.text}`;
			if (info.remote === null) delete entry.tab.dataset.remote;
			else entry.tab.dataset.remote = info.remote.kind;
			entry.tab.toggleAttribute("data-dirty", info.dirty);
		},

		select(id) {
			const all = [...[...tabs].map(([tabId, { tab }]) => [tabId, tab] as const)];
			for (const [pageId, tab] of pageTabs) all.push([pageId, tab]);
			for (const [tabId, tab] of all) {
				const active = tabId === id;
				tab.setAttribute("aria-selected", String(active));
				tab.tabIndex = active ? 0 : -1;
				if (active) tab.scrollIntoView({ block: "nearest", inline: "nearest" });
			}
		},

		beside(id) {
			for (const [tabId, { tab }] of tabs) tab.toggleAttribute("data-beside", tabId === id);
		},

		order: () => [...tabs.keys()],

		page(page) {
			if (page === null) {
				pageTabs.get("settings")?.remove();
				pageTabs.delete("settings");
				return;
			}
			putPage(page);
		},

		addPage: putPage,

		removePage(id) {
			pageTabs.get(id)?.remove();
			pageTabs.delete(id);
		},
	};
}
