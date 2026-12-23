import type { ConfluenceAccount, ConfluencePageSummary, KalemBridge } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { createComboBox } from "./combo-box.js";
import { closeButton, dialogHead } from "./controls.js";
import { el } from "./dom.js";
import { createLoginForm } from "./login-form.js";

export interface ConfluenceDialogOptions {
	readonly t: Strings;
	readonly lang: string;
	readonly bridge: KalemBridge;
	/** After a login or a disconnect. */
	onAccountChange?(): void;
}

const SEARCH_DELAY = 250;

function errorText(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

/** Connects to Confluence, then lists its pages; choosing one opens it in a tab. */
export function createConfluenceDialog(options: ConfluenceDialogOptions): {
	show(): Promise<void>;
} {
	const { t, bridge } = options;

	// --- Login --------------------------------------------------------------
	const login = createLoginForm({
		t,
		siteLabel: t.confluenceSite,
		sitePlaceholder: "https://acme.atlassian.net",
		hint: t.confluenceLoginHint,
		submit: t.confluenceConnect,
		submitting: t.confluenceConnecting,
		failed: t.confluenceConnectFailed,
		errorText,
		async connect(credentials) {
			const account = await bridge.confluenceConnect(credentials);
			options.onAccountChange?.();
			await showBrowser(account);
		},
	});

	// --- Browser ------------------------------------------------------------
	const title = el("h2");
	const siteLabel = el("p", { class: "confluence-site" });
	const disconnect = el("button", {
		class: "button quiet small",
		text: t.confluenceDisconnect,
		attrs: { type: "button" },
	});
	const query = el("input", {
		class: "field quick-open-input",
		attrs: {
			type: "search",
			placeholder: t.confluenceSearchPlaceholder,
			"aria-label": t.confluenceSearchPlaceholder,
		},
	});
	const allSpaces = { value: "", name: t.confluenceAllSpaces };
	const space = createComboBox({
		options: [allSpaces],
		value: "",
		placeholder: t.confluenceAllSpaces,
		empty: t.confluenceNoSpaceMatch,
		lang: options.lang,
		inputClass: "field confluence-space",
		onChange: () => void search(),
	});
	space.element.classList.add("confluence-space-combo");
	space.input.setAttribute("aria-label", t.confluencePickSpace);
	const empty = el("p", { class: "quick-open-empty" });
	const list = el("ul", { class: "quick-open-list", attrs: { role: "listbox" } });
	const browser = el("div", {
		class: "dialog-body confluence-browser",
		children: [
			el("div", { class: "confluence-filters", children: [query, space.element] }),
			empty,
			list,
		],
	});

	const dialog = el("dialog", {
		class: "dialog confluence-dialog",
		attrs: { "aria-label": "Confluence" },
		children: [
			dialogHead({
				title,
				note: siteLabel,
				icon: "confluence",
				extras: [disconnect],
				close: closeButton(t.close, () => dialog.close()),
			}),
			login.element,
			browser,
		],
	});
	document.body.append(dialog);

	let pages: readonly ConfluencePageSummary[] = [];
	let selected = 0;
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	/** Answers of older searches are dropped. */
	let searchId = 0;

	const dateFormat = new Intl.DateTimeFormat(options.lang, { dateStyle: "medium" });
	const describe = (page: ConfluencePageSummary): string => {
		const date = page.modified === null ? null : new Date(page.modified);
		const when = date === null || Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
		return [page.spaceName, when].filter((part) => part !== "").join(" · ");
	};

	function showMessage(text: string): void {
		empty.textContent = text;
		empty.hidden = text === "";
	}

	function render(): void {
		selected = Math.min(selected, Math.max(0, pages.length - 1));
		list.replaceChildren(
			...pages.map((page, i) => {
				const option = el("li", {
					class: "quick-open-item",
					attrs: { role: "option", "aria-selected": String(i === selected), "data-page": page.id },
					children: [
						el("span", { class: "quick-open-name", text: page.title }),
						el("span", { class: "quick-open-path", text: describe(page) }),
					],
				});
				option.addEventListener("mousedown", (event) => event.preventDefault());
				option.addEventListener("click", () => void choose(i));
				return option;
			}),
		);
		list.children[selected]?.scrollIntoView({ block: "nearest" });
	}

	async function search(): Promise<void> {
		const id = ++searchId;
		showMessage(t.confluenceLoading);
		try {
			const found = await bridge.confluenceSearch(
				query.value,
				space.value === "" ? null : space.value,
			);
			if (id !== searchId) return;
			pages = found;
			selected = 0;
			render();
			showMessage(found.length === 0 ? t.confluenceNoPages : "");
		} catch (error) {
			if (id !== searchId) return;
			pages = [];
			render();
			showMessage(format(t.confluenceRequestFailed, errorText(error)));
		}
	}

	async function choose(index: number): Promise<void> {
		const page = pages[index];
		if (page === undefined) return;
		showMessage(t.confluenceLoading);
		try {
			await bridge.confluenceOpenPage(page.id);
			dialog.close();
		} catch (error) {
			showMessage(`${t.confluenceOpenFailed}: ${errorText(error)}`);
		}
	}

	async function showBrowser(account: ConfluenceAccount): Promise<void> {
		login.element.hidden = true;
		browser.hidden = false;
		disconnect.hidden = false;
		title.textContent = "Confluence";
		siteLabel.textContent =
			account.username === "" ? account.site : `${account.username} · ${account.site}`;
		query.value = "";
		pages = [];
		render();
		query.focus();
		space.setOptions([allSpaces]);
		space.setValue("");
		void bridge
			.confluenceSpaces()
			.then((spaces) => {
				space.setOptions([
					allSpaces,
					...spaces.map((item) => ({ value: item.key, name: `${item.name} (${item.key})` })),
				]);
			})
			.catch(() => {});
		await search();
	}

	function showLogin(): void {
		browser.hidden = true;
		disconnect.hidden = true;
		siteLabel.textContent = "";
		title.textContent = t.confluenceConnectTitle;
		login.element.hidden = false;
		login.fill({});
		login.focus();
	}

	disconnect.addEventListener("click", () => {
		void bridge.confluenceDisconnect().then(() => {
			options.onAccountChange?.();
			showLogin();
		});
	});

	query.addEventListener("input", () => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => void search(), SEARCH_DELAY);
	});
	query.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			selected = (selected + step + pages.length) % Math.max(1, pages.length);
			render();
		} else if (event.key === "Enter") {
			event.preventDefault();
			void choose(selected);
		}
	});
	// A click on the backdrop lands on the dialog element itself.
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	return {
		async show() {
			const account = await bridge.confluenceAccount().catch(() => null);
			if (!dialog.open) dialog.showModal();
			if (account === null) showLogin();
			else await showBrowser(account);
		},
	};
}
