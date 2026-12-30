import type { KalemBridge } from "../shared/bridge.js";
import { pageAddress } from "../shared/confluence-tool.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { issueUrl } from "../shared/jira.js";
import type { LinkedItem } from "../shared/linked-item.js";
import { itemFromText } from "../shared/linked-item.js";
import { closeButton, dialogHead } from "./controls.js";
import { el } from "./dom.js";

export interface LinkPickerOptions {
	readonly t: Strings;
	readonly bridge: KalemBridge;
	readonly errorText: (error: unknown) => string;
}

export interface LinkPicker {
	/** Asks for a Jira issue or a Confluence page; `null` when the user picks none. */
	pick(purpose: string): Promise<LinkedItem | null>;
}

const SEARCH_DELAY = 250;
const MAX_EACH = 12;

const nameOf = (item: LinkedItem): string =>
	item.kind === "jira" ? `${item.key} ${item.title}`.trim() : item.title || item.url;

/** Searches the connected Jira and Confluence together; a pasted key or address is taken as it is. */
export function createLinkPicker({ t, bridge, errorText }: LinkPickerOptions): LinkPicker {
	const note = el("p", { class: "confluence-site" });
	const query = el("input", {
		class: "field quick-open-input",
		attrs: {
			type: "search",
			placeholder: t.linkPickerPlaceholder,
			"aria-label": t.linkPickerPlaceholder,
		},
	});
	const empty = el("p", { class: "quick-open-empty" });
	const list = el("ul", { class: "quick-open-list", attrs: { role: "listbox" } });
	const dialog = el("dialog", {
		class: "dialog link-picker",
		attrs: { "aria-label": t.linkPickerTitle },
		children: [
			dialogHead({
				title: el("h2", { text: t.linkPickerTitle }),
				note,
				icon: "link",
				close: closeButton(t.close, () => dialog.close()),
			}),
			el("div", { class: "dialog-body confluence-browser", children: [query, empty, list] }),
		],
	});
	document.body.append(dialog);

	let choices: { item: LinkedItem; detail: string }[] = [];
	let selected = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let searchId = 0;
	let sites: { jira: string | null; confluence: string | null } = { jira: null, confluence: null };
	let settle: (item: LinkedItem | null) => void = () => {};

	function say(text: string): void {
		empty.textContent = text;
		empty.hidden = text === "";
	}

	function render(): void {
		selected = Math.min(selected, Math.max(0, choices.length - 1));
		list.replaceChildren(
			...choices.map(({ item, detail }, index) => {
				const row = el("li", {
					class: "quick-open-item",
					attrs: {
						role: "option",
						"aria-selected": String(index === selected),
						"data-kind": item.kind,
					},
					children: [
						el("span", { class: "quick-open-name", text: nameOf(item) }),
						el("span", { class: "quick-open-path", text: detail }),
					],
				});
				row.addEventListener("mousedown", (event) => event.preventDefault());
				row.addEventListener("click", () => take(index));
				return row;
			}),
		);
		list.children[selected]?.scrollIntoView({ block: "nearest" });
	}

	function take(index: number): void {
		const choice = choices[index];
		if (choice === undefined) return;
		settle(choice.item);
		dialog.close();
	}

	async function search(): Promise<void> {
		const id = ++searchId;
		const words = query.value.trim();
		const typed = itemFromText(words);
		const asTyped = typed === null ? [] : [{ item: typed, detail: t.linkPickerAsTyped }];
		choices = asTyped;
		selected = 0;
		render();
		const { jira, confluence } = sites;
		if (jira === null && confluence === null) {
			say(typed === null ? t.linkPickerNotConnected : "");
			return;
		}
		say(t.confluenceLoading);
		const failed: string[] = [];
		const found = <T>(
			site: string | null,
			wanted: boolean,
			ask: () => Promise<T[]>,
		): Promise<T[]> =>
			site === null || !wanted
				? Promise.resolve([])
				: ask().catch((error) => {
						failed.push(errorText(error));
						return [];
					});
		const [issues, pages] = await Promise.all([
			found(jira, typed?.kind !== "confluence", async () =>
				(await bridge.jiraSearch(words, null)).issues.slice(0, MAX_EACH).map((issue) => ({
					item: {
						kind: "jira" as const,
						key: issue.key,
						title: issue.summary,
						url: issueUrl(jira ?? "", issue.key),
					},
					detail: ["Jira", issue.status].filter(Boolean).join(" · "),
				})),
			),
			found(confluence, typed?.kind !== "jira", async () =>
				(await bridge.confluenceSearch(words, null)).slice(0, MAX_EACH).map((page) => ({
					item: {
						kind: "confluence" as const,
						id: page.id,
						title: page.title,
						url: pageAddress(confluence ?? "", page.id),
					},
					detail: ["Confluence", page.spaceName].filter(Boolean).join(" · "),
				})),
			),
		]);
		if (id !== searchId) return;
		const all = [...issues, ...pages];
		choices = all.length > 0 && typed !== null ? all : [...asTyped, ...all];
		render();
		say(
			failed.length > 0
				? format(t.confluenceRequestFailed, failed.join(" · "))
				: choices.length === 0
					? t.linkPickerNone
					: "",
		);
	}

	query.addEventListener("input", () => {
		clearTimeout(timer);
		timer = setTimeout(() => void search(), SEARCH_DELAY);
	});
	query.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			selected = (selected + step + choices.length) % Math.max(1, choices.length);
			render();
		} else if (event.key === "Enter") {
			event.preventDefault();
			take(selected);
		}
	});
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});
	dialog.addEventListener("close", () => {
		clearTimeout(timer);
		searchId++;
		settle(null);
	});

	return {
		async pick(purpose) {
			settle(null);
			const picked = new Promise<LinkedItem | null>((resolve) => {
				settle = resolve;
			});
			const [jira, confluence] = await Promise.all([
				bridge.jiraAccount().catch(() => null),
				bridge.confluenceAccount().catch(() => null),
			]);
			sites = { jira: jira?.site ?? null, confluence: confluence?.site ?? null };
			note.textContent = purpose;
			query.value = "";
			if (!dialog.open) dialog.showModal();
			query.focus();
			void search();
			return picked;
		},
	};
}
