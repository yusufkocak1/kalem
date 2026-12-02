import type { PaletteCommand } from "../shared/bridge.js";
import type {
	FindMatch,
	FindQuery,
	FindResult,
	WorkspaceFile,
	WorkspaceHeading,
} from "../shared/find.js";
import type { FuzzyMatch, MatchRange } from "../shared/fuzzy.js";
import { fuzzyRank } from "../shared/fuzzy.js";
import type { Strings } from "../shared/i18n.js";
import { fileName } from "../shared/paths.js";
import { paletteIcon } from "./command-palette.js";
import { el } from "./dom.js";
import { fileType } from "./file-types.js";
import type { IconName } from "./icons.js";
import { icon } from "./icons.js";
import { markedText } from "./marked.js";
import { splitPath } from "./start-page.js";

export type EverywhereTab = "all" | "files" | "headings" | "actions" | "text";

export const EVERYWHERE_TABS: readonly EverywhereTab[] = [
	"all",
	"files",
	"headings",
	"actions",
	"text",
];

export interface SearchEverywhereOptions {
	readonly t: Strings;
	readonly lang: string;
	files(): Promise<readonly WorkspaceFile[]>;
	headings(): Promise<readonly WorkspaceHeading[]>;
	/** The active document's headings, and its path (its headings in the folder are left out). */
	documentHeadings(): readonly { readonly text: string; readonly level: number }[];
	documentPath(): string | null;
	commands(): Promise<readonly PaletteCommand[]>;
	findText(query: FindQuery): Promise<FindResult>;
	openFile(path: string): void;
	openHeading(heading: WorkspaceHeading): void;
	goToHeading(index: number): void;
	run(id: string): void;
	openMatch(match: FindMatch): void;
}

export interface SearchEverywhere {
	show(tab?: EverywhereTab): Promise<void>;
	/** A second double Shift while it is open goes back to All, as in IntelliJ. */
	doubleShift(): void;
	readonly isOpen: boolean;
}

interface DocumentHeading {
	readonly text: string;
	readonly level: number;
	readonly index: number;
}

type Entry =
	| {
			readonly kind: "file";
			readonly file: WorkspaceFile;
			readonly match: FuzzyMatch;
			readonly onPath: boolean;
	  }
	| { readonly kind: "recent"; readonly command: PaletteCommand }
	| { readonly kind: "heading"; readonly heading: WorkspaceHeading; readonly match: FuzzyMatch }
	| { readonly kind: "own-heading"; readonly heading: DocumentHeading; readonly match: FuzzyMatch }
	| { readonly kind: "action"; readonly command: PaletteCommand; readonly match: FuzzyMatch }
	| { readonly kind: "text"; readonly match: FindMatch }
	| { readonly kind: "more"; readonly tab: EverywhereTab };

interface Section {
	readonly tab: EverywhereTab;
	readonly entries: readonly Entry[];
}

const PER_SECTION: Readonly<Record<EverywhereTab, number>> = {
	all: 0,
	files: 8,
	headings: 5,
	actions: 5,
	text: 5,
};
const MAX_RESULTS = 100;
const TEXT_DELAY = 220;
const MIN_TEXT_QUERY = 2;

function shift(ranges: readonly MatchRange[], by: number): MatchRange[] {
	return ranges.map(([start, end]) => [start + by, end + by] as const);
}

/** IntelliJ's Search Everywhere: files, headings, actions and text, best matches first, in tabs. */
export function createSearchEverywhere(options: SearchEverywhereOptions): SearchEverywhere {
	const { t } = options;
	const labels: Readonly<Record<EverywhereTab, string>> = {
		all: t.everywhereAll,
		files: t.everywhereFiles,
		headings: t.everywhereHeadings,
		actions: t.everywhereActions,
		text: t.everywhereText,
	};
	const tabButtons = EVERYWHERE_TABS.map((tab) => {
		const button = el("button", {
			class: "se-tab",
			text: labels[tab],
			attrs: {
				type: "button",
				role: "tab",
				"data-tab": tab,
				"aria-selected": "false",
				tabindex: "-1",
			},
		});
		button.addEventListener("mousedown", (event) => event.preventDefault());
		button.addEventListener("click", () => switchTab(tab));
		return button;
	});
	const input = el("input", {
		class: "palette-input",
		attrs: {
			type: "text",
			placeholder: t.everywherePlaceholder,
			"aria-label": t.everywhereLabel,
			"aria-controls": "se-list",
			spellcheck: "false",
		},
	});
	const list = el("ul", {
		class: "palette-list se-list",
		attrs: { role: "listbox", id: "se-list", "aria-label": t.everywhereLabel },
	});
	const empty = el("p", { class: "palette-empty" });
	const status = el("span", { class: "se-status" });
	const dialog = el("dialog", {
		class: "command-palette search-everywhere",
		attrs: { "aria-label": t.everywhereLabel },
		children: [
			el("div", { class: "se-tabs", attrs: { role: "tablist" }, children: tabButtons }),
			el("label", {
				class: "palette-field",
				children: [
					el("span", {
						class: "fif-field-icon",
						attrs: { "aria-hidden": "true" },
						children: [icon("find")],
					}),
					input,
					status,
				],
			}),
			empty,
			list,
			el("p", { class: "palette-hints", text: t.everywhereHints }),
		],
	});
	document.body.append(dialog);

	let tab: EverywhereTab = "all";
	let files: readonly WorkspaceFile[] = [];
	let headings: readonly WorkspaceHeading[] = [];
	let commands: readonly PaletteCommand[] = [];
	let textMatches: readonly FindMatch[] = [];
	let textFor = "";
	let textRun = 0;
	let textTimer: ReturnType<typeof setTimeout> | undefined;
	let shown: Entry[] = [];
	let selected = 0;

	function fileEntries(text: string): Entry[] {
		if (text === "") {
			return commands
				.filter((command) => command.path !== null)
				.slice(0, MAX_RESULTS)
				.map((command) => ({ kind: "recent", command }));
		}
		const onPath = /[\\/\s]/.test(text);
		return fuzzyRank(
			files,
			text.replace(/\\/g, "/"),
			(file) => (onPath ? file.relative : file.name),
			options.lang,
			MAX_RESULTS,
		).map(({ item, match }) => ({ kind: "file", file: item, match, onPath }));
	}

	function headingEntries(text: string): Entry[] {
		if (text === "") return [];
		const own: DocumentHeading[] = options
			.documentHeadings()
			.map((heading, index) => ({ ...heading, index }))
			.filter((heading) => heading.text.trim() !== "");
		const path = options.documentPath();
		const others = headings.filter((heading) => heading.path !== path);
		return [
			...fuzzyRank(own, text, (heading) => heading.text, options.lang, MAX_RESULTS).map(
				({ item, match }): Entry => ({ kind: "own-heading", heading: item, match }),
			),
			...fuzzyRank(others, text, (heading) => heading.text, options.lang, MAX_RESULTS).map(
				({ item, match }): Entry => ({ kind: "heading", heading: item, match }),
			),
		].slice(0, MAX_RESULTS);
	}

	function actionEntries(text: string): Entry[] {
		const actions = commands.filter((command) => command.path === null);
		if (text === "")
			return tab === "actions"
				? actions
						.slice(0, MAX_RESULTS)
						.map((command) => ({ kind: "action", command, match: { score: 0, ranges: [] } }))
				: [];
		return fuzzyRank(actions, text, (command) => command.label, options.lang, MAX_RESULTS).map(
			({ item, match }) => ({ kind: "action", command: item, match }),
		);
	}

	function textEntries(text: string): Entry[] {
		return text === textFor
			? textMatches.slice(0, MAX_RESULTS).map((match) => ({ kind: "text", match }))
			: [];
	}

	function sections(): Section[] {
		const text = input.value.trim();
		const of: Readonly<Record<Exclude<EverywhereTab, "all">, () => Entry[]>> = {
			files: () => fileEntries(text),
			headings: () => headingEntries(text),
			actions: () => actionEntries(text),
			text: () => textEntries(text),
		};
		if (tab !== "all") return [{ tab, entries: of[tab]() }];
		return (["files", "headings", "actions", "text"] as const).map((kind) => {
			const entries = of[kind]();
			const limit = PER_SECTION[kind];
			return {
				tab: kind,
				entries:
					entries.length > limit
						? [...entries.slice(0, limit), { kind: "more", tab: kind } as const]
						: entries,
			};
		});
	}

	function iconSlot(name: IconName | null, tone: string | null = null): HTMLElement {
		return el("span", {
			class: `palette-icon${tone === null ? "" : ` files-icon tone-${tone}`}`,
			attrs: { "aria-hidden": "true" },
			children: name === null ? [] : [icon(name)],
		});
	}

	function content(entry: Entry): HTMLElement[] {
		switch (entry.kind) {
			case "file": {
				const type = fileType(entry.file.path);
				const { name, relative } = entry.file;
				const nameStart = relative.length - name.length;
				const folder = relative.slice(0, Math.max(0, nameStart - 1));
				const ranges = entry.match.ranges;
				return [
					iconSlot(type.icon, type.tone),
					markedText(name, entry.onPath ? shift(ranges, -nameStart) : ranges, "palette-name"),
					markedText(folder, entry.onPath ? ranges : [], "palette-group"),
				];
			}
			case "recent": {
				const path = entry.command.path ?? "";
				const type = fileType(path);
				return [
					iconSlot(type.icon, type.tone),
					el("span", { class: "palette-name", text: splitPath(path).name }),
					el("span", { class: "palette-group", text: splitPath(path).folder }),
				];
			}
			case "heading":
				return [
					iconSlot("navigation"),
					markedText(entry.heading.text, entry.match.ranges, "palette-name"),
					el("span", {
						class: "palette-group",
						text: `${entry.heading.relative}:${entry.heading.line} · H${entry.heading.level}`,
					}),
				];
			case "own-heading":
				return [
					iconSlot("navigation"),
					markedText(entry.heading.text, entry.match.ranges, "palette-name"),
					el("span", {
						class: "palette-group",
						text: `${t.everywhereThisDocument} · H${entry.heading.level}`,
					}),
				];
			case "action": {
				const found = paletteIcon(entry.command);
				return [
					iconSlot(found?.name ?? null, found?.tone ?? null),
					markedText(entry.command.label, entry.match.ranges, "palette-name"),
					el("span", { class: "palette-group", text: entry.command.group }),
					...(entry.command.accelerator === ""
						? []
						: [el("kbd", { class: "palette-key", text: entry.command.accelerator })]),
				];
			}
			case "text": {
				const { match } = entry;
				const start = match.column - match.offset;
				const lead = match.text.length - match.text.trimStart().length;
				return [
					iconSlot("find"),
					markedText(
						match.text.trim(),
						[[start - lead, start - lead + match.length]],
						"palette-name se-text-line",
					),
					el("span", {
						class: "palette-group se-text-where",
						text: `${fileName(match.relative)}:${match.line}`,
					}),
				];
			}
			case "more":
				return [
					iconSlot(null),
					el("span", { class: "palette-group se-more", text: t.everywhereMore }),
				];
		}
	}

	function option(entry: Entry, index: number): HTMLElement {
		const item = el("li", {
			class: `palette-item se-${entry.kind}`,
			attrs: { role: "option", id: `se-${index}`, "aria-selected": String(index === selected) },
			children: content(entry),
		});
		item.addEventListener("mousedown", (event) => event.preventDefault());
		item.addEventListener("click", () => choose(index));
		return item;
	}

	function render(): void {
		for (const button of tabButtons) {
			button.setAttribute("aria-selected", String(button.dataset.tab === tab));
		}
		const parts = sections().filter((section) => section.entries.length > 0);
		shown = parts.flatMap((section) => [...section.entries]);
		selected = Math.min(selected, Math.max(0, shown.length - 1));
		const text = input.value.trim();
		const waiting =
			(tab === "all" || tab === "text") && text.length >= MIN_TEXT_QUERY && textFor !== text;
		empty.textContent = shown.length === 0 && !waiting && text !== "" ? t.paletteEmpty : "";
		empty.hidden = empty.textContent === "";
		status.textContent = waiting ? t.findSearching : "";
		let index = 0;
		list.replaceChildren(
			...parts.flatMap((section) => [
				...(tab === "all"
					? [
							el("li", {
								class: "palette-section",
								text: labels[section.tab],
								attrs: { role: "presentation" },
							}),
						]
					: []),
				...section.entries.map((entry) => option(entry, index++)),
			]),
		);
		input.setAttribute("aria-activedescendant", shown.length > 0 ? `se-${selected}` : "");
		list.querySelector(`#se-${selected}`)?.scrollIntoView({ block: "nearest" });
	}

	function searchTextSoon(): void {
		clearTimeout(textTimer);
		const text = input.value.trim();
		if ((tab !== "all" && tab !== "text") || text.length < MIN_TEXT_QUERY) return;
		if (text === textFor) return;
		textTimer = setTimeout(async () => {
			const mine = ++textRun;
			const result = await options
				.findText({ text, matchCase: false, wholeWords: false, regex: false, mask: "" })
				.catch(() => null);
			if (mine !== textRun || !dialog.open) return;
			textMatches = result?.matches ?? [];
			textFor = text;
			render();
		}, TEXT_DELAY);
	}

	function switchTab(next: EverywhereTab): void {
		tab = next;
		selected = 0;
		render();
		searchTextSoon();
		input.focus();
	}

	function choose(index: number): void {
		const entry = shown[index];
		if (entry === undefined) return;
		if (entry.kind === "more") {
			switchTab(entry.tab);
			return;
		}
		dialog.close();
		switch (entry.kind) {
			case "file":
				options.openFile(entry.file.path);
				break;
			case "recent":
				options.run(entry.command.id);
				break;
			case "heading":
				options.openHeading(entry.heading);
				break;
			case "own-heading":
				options.goToHeading(entry.heading.index);
				break;
			case "action":
				options.run(entry.command.id);
				break;
			case "text":
				options.openMatch(entry.match);
				break;
		}
	}

	input.addEventListener("input", () => {
		selected = 0;
		render();
		searchTextSoon();
	});
	dialog.addEventListener("keydown", (event) => {
		if (event.key === "Tab") {
			event.preventDefault();
			const at = EVERYWHERE_TABS.indexOf(tab);
			const step = event.shiftKey ? -1 : 1;
			switchTab(
				EVERYWHERE_TABS[
					(at + step + EVERYWHERE_TABS.length) % EVERYWHERE_TABS.length
				] as EverywhereTab,
			);
		} else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			selected = (selected + step + shown.length) % Math.max(1, shown.length);
			render();
		} else if (event.key === "Enter") {
			event.preventDefault();
			choose(selected);
		}
	});
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	return {
		get isOpen() {
			return dialog.open;
		},
		async show(start = "all") {
			tab = start;
			selected = 0;
			textFor = "";
			textMatches = [];
			if (!dialog.open) dialog.showModal();
			input.focus();
			input.select();
			render();
			const [foundFiles, foundHeadings, foundCommands] = await Promise.all([
				options.files().catch(() => []),
				options.headings().catch(() => []),
				options.commands().catch(() => []),
			]);
			files = foundFiles;
			headings = foundHeadings;
			commands = foundCommands;
			if (dialog.open) {
				render();
				searchTextSoon();
			}
		},
		doubleShift() {
			if (tab !== "all") switchTab("all");
		},
	};
}
