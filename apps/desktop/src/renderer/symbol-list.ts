/** Where a followed name leads when there is more than one place: a list to choose from, with the code around each. */
import type { SymbolResult } from "../shared/code-navigation.js";
import type { FilePreview, FindMatch } from "../shared/find.js";
import { lineMatcher } from "../shared/find.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { el } from "./dom.js";
import { createMatchPreview, matchRow } from "./match-list.js";

export interface SymbolListOptions {
	readonly t: Strings;
	readonly lang: string;
	preview(path: string, line: number): Promise<FilePreview | null>;
	open(match: FindMatch): void;
}

export function createSymbolList(options: SymbolListOptions): { show(result: SymbolResult): void } {
	const { t } = options;
	const title = el("strong", { class: "fif-title" });
	const summary = el("span", { class: "fif-summary" });
	const list = el("ul", {
		class: "fif-list",
		attrs: { role: "listbox", tabindex: "0", "aria-label": t.codePlaces },
	});
	const preview = createMatchPreview(options.preview);
	const dialog = el("dialog", {
		class: "symbol-list",
		attrs: { "aria-label": t.codePlaces },
		children: [
			el("div", { class: "fif-head", children: [title, summary] }),
			el("div", { class: "fif-results", children: [list] }),
			preview.element,
			el("p", { class: "fif-hints", text: t.findHints }),
		],
	});
	document.body.append(dialog);

	let result: SymbolResult | null = null;
	let selected = 0;

	function select(index: number): void {
		if (result === null || result.matches.length === 0) return;
		list.children[selected]?.setAttribute("aria-selected", "false");
		selected = Math.max(0, Math.min(result.matches.length - 1, index));
		const item = list.children[selected];
		item?.setAttribute("aria-selected", "true");
		item?.scrollIntoView({ block: "nearest" });
		list.setAttribute("aria-activedescendant", `symbol-${selected}`);
		const matcher = lineMatcher(
			{ text: result.name, matchCase: true, wholeWords: true, regex: false, mask: "" },
			options.lang,
		);
		void preview.show(result.matches[selected], (line) =>
			typeof matcher === "string" ? [] : matcher(line),
		);
	}

	function choose(index: number): void {
		const match = result?.matches[index];
		if (match === undefined) return;
		dialog.close();
		options.open(match);
	}

	list.addEventListener("keydown", (event) => {
		const page = Math.max(1, Math.floor(list.clientHeight / 26) - 1);
		const moves: Readonly<Record<string, number>> = {
			ArrowDown: selected + 1,
			ArrowUp: selected - 1,
			PageDown: selected + page,
			PageUp: selected - page,
			Home: 0,
			End: Number.MAX_SAFE_INTEGER,
		};
		const next = moves[event.key];
		if (next !== undefined) {
			event.preventDefault();
			select(next);
		} else if (event.key === "Enter") {
			event.preventDefault();
			choose(selected);
		}
	});
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	return {
		show(next) {
			result = next;
			selected = 0;
			title.textContent = format(
				next.kind === "usages" ? t.codeUsagesOf : t.codeDeclarationsOf,
				next.name,
			);
			summary.textContent = format(
				next.truncated ? t.findSummaryTruncated : t.findSummary,
				next.matches.length,
				new Set(next.matches.map((match) => match.path)).size,
			);
			preview.clear();
			list.replaceChildren(
				...next.matches.map((match, index) => {
					const item = matchRow(match, `symbol-${index}`, index === 0);
					// One click is enough here: the list was asked for to go somewhere.
					item.addEventListener("click", () => choose(index));
					item.addEventListener("mousemove", () => {
						if (index !== selected) select(index);
					});
					return item;
				}),
			);
			if (!dialog.open) dialog.showModal();
			list.focus();
			select(0);
		},
	};
}
