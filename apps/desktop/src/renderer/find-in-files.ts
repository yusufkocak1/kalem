import type { FilePreview, FindMatch, FindQuery, FindResult } from "../shared/find.js";
import { lineMatcher } from "../shared/find.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { fileName } from "../shared/paths.js";
import { el } from "./dom.js";
import { fileType } from "./file-types.js";
import { icon } from "./icons.js";
import { markedText } from "./marked.js";

export interface FindInFilesOptions {
	readonly t: Strings;
	readonly lang: string;
	find(query: FindQuery): Promise<FindResult>;
	preview(path: string, line: number): Promise<FilePreview | null>;
	/** Opens the file with the match selected. */
	open(match: FindMatch): void;
	/** Whether any folder is open to search. */
	hasFolder(): Promise<boolean>;
}

export interface FindInFiles {
	/** Opens the window; `text` (the selection) starts the search when given. */
	show(text?: string): Promise<void>;
}

const SEARCH_DELAY = 180;
const PREVIEW_DELAY = 50;
const STATE_KEY = "kalem.findInFiles";

type Toggle = "matchCase" | "wholeWords" | "regex";

interface Kept {
	readonly text: string;
	readonly matchCase: boolean;
	readonly wholeWords: boolean;
	readonly regex: boolean;
	readonly mask: string;
	readonly maskOn: boolean;
}

function readKept(): Kept {
	const empty: Kept = {
		text: "",
		matchCase: false,
		wholeWords: false,
		regex: false,
		mask: "",
		maskOn: false,
	};
	try {
		const raw = JSON.parse(localStorage.getItem(STATE_KEY) ?? "{}") as Partial<Kept>;
		return {
			text: typeof raw.text === "string" ? raw.text : "",
			matchCase: raw.matchCase === true,
			wholeWords: raw.wholeWords === true,
			regex: raw.regex === true,
			mask: typeof raw.mask === "string" ? raw.mask : "",
			maskOn: raw.maskOn === true,
		};
	} catch {
		return empty;
	}
}

function folderOf(relative: string): string {
	const slash = relative.lastIndexOf("/");
	return slash === -1 ? "" : relative.slice(0, slash);
}

/** IntelliJ's Find in Files: every match in the open folders, a preview of the code under them. */
export function createFindInFiles(options: FindInFilesOptions): FindInFiles {
	const { t } = options;
	const kept = readKept();

	const summary = el("span", { class: "fif-summary", attrs: { "aria-live": "polite" } });
	const maskCheck = el("input", { attrs: { type: "checkbox", "aria-label": t.findFileMask } });
	const maskInput = el("input", {
		class: "field small fif-mask",
		attrs: {
			type: "text",
			placeholder: t.findMaskPlaceholder,
			"aria-label": t.findFileMask,
			spellcheck: "false",
		},
	});
	const input = el("input", {
		class: "fif-input",
		attrs: {
			type: "text",
			placeholder: t.findPlaceholder,
			"aria-label": t.findInFilesTitle,
			"aria-controls": "fif-list",
			spellcheck: "false",
		},
	});
	const toggleButton = (name: Toggle, text: string, label: string): HTMLButtonElement => {
		const button = el("button", {
			class: "fif-toggle",
			text,
			attrs: {
				type: "button",
				title: label,
				"aria-label": label,
				"aria-pressed": "false",
				"data-toggle": name,
			},
		});
		button.addEventListener("mousedown", (event) => event.preventDefault());
		button.addEventListener("click", () => flip(name));
		return button;
	};
	const toggles: Record<Toggle, HTMLButtonElement> = {
		matchCase: toggleButton("matchCase", "Aa", t.findMatchCase),
		wholeWords: toggleButton("wholeWords", "W", t.findWholeWords),
		regex: toggleButton("regex", ".*", t.findRegex),
	};
	const list = el("ul", {
		class: "fif-list",
		attrs: { role: "listbox", id: "fif-list", "aria-label": t.findInFilesTitle },
	});
	const message = el("p", { class: "fif-message" });
	const previewTitle = el("div", { class: "fif-preview-title" });
	const previewCode = el("div", { class: "fif-preview-code" });
	const preview = el("section", { class: "fif-preview", children: [previewTitle, previewCode] });
	const dialog = el("dialog", {
		class: "find-in-files",
		attrs: { "aria-label": t.findInFilesTitle },
		children: [
			el("div", {
				class: "fif-head",
				children: [
					el("strong", { class: "fif-title", text: t.findInFilesTitle }),
					summary,
					el("label", {
						class: "fif-mask-field",
						children: [maskCheck, el("span", { text: t.findFileMask }), maskInput],
					}),
				],
			}),
			el("label", {
				class: "fif-field",
				children: [
					el("span", {
						class: "fif-field-icon",
						attrs: { "aria-hidden": "true" },
						children: [icon("find")],
					}),
					input,
					toggles.matchCase,
					toggles.wholeWords,
					toggles.regex,
				],
			}),
			el("div", { class: "fif-results", children: [message, list] }),
			preview,
			el("p", { class: "fif-hints", text: t.findHints }),
		],
	});
	document.body.append(dialog);

	const state = {
		matchCase: kept.matchCase,
		wholeWords: kept.wholeWords,
		regex: kept.regex,
	};
	input.value = kept.text;
	maskInput.value = kept.mask;
	maskCheck.checked = kept.maskOn;
	maskInput.disabled = !kept.maskOn;

	let matches: readonly FindMatch[] = [];
	let selected = 0;
	let run = 0;
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let previewTimer: ReturnType<typeof setTimeout> | undefined;
	const previews = new Map<string, Promise<FilePreview | null>>();

	function query(): FindQuery {
		return {
			text: input.value,
			...state,
			mask: maskCheck.checked ? maskInput.value : "",
		};
	}

	function keep(): void {
		try {
			localStorage.setItem(
				STATE_KEY,
				JSON.stringify({ ...query(), mask: maskInput.value, maskOn: maskCheck.checked }),
			);
		} catch {
			// Without storage the window starts empty next time.
		}
	}

	function paintToggles(): void {
		for (const [name, button] of Object.entries(toggles) as [Toggle, HTMLButtonElement][]) {
			button.setAttribute("aria-pressed", String(state[name]));
		}
	}

	function flip(name: Toggle): void {
		state[name] = !state[name];
		paintToggles();
		searchSoon(0);
	}

	function showMessage(text: string): void {
		message.textContent = text;
		message.hidden = text === "";
	}

	let searching: Promise<void> = Promise.resolve();
	let waiting = false;

	function searchSoon(delay = SEARCH_DELAY): void {
		clearTimeout(searchTimer);
		waiting = true;
		searchTimer = setTimeout(() => {
			waiting = false;
			searching = search();
		}, delay);
	}

	async function search(): Promise<void> {
		keep();
		const asked = query();
		const mine = ++run;
		if (asked.text === "") {
			matches = [];
			summary.textContent = "";
			showMessage("");
			render();
			return;
		}
		summary.textContent = t.findSearching;
		const result = await options.find(asked);
		if (mine !== run) return;
		previews.clear();
		matches = result.matches;
		selected = 0;
		if (result.error !== null) {
			summary.textContent = "";
			showMessage(format(t.findBadRegex, result.error));
		} else {
			summary.textContent = format(
				result.truncated ? t.findSummaryTruncated : t.findSummary,
				result.matches.length,
				result.files,
			);
			showMessage(result.matches.length === 0 ? t.searchNoHits : "");
		}
		render();
	}

	function row(match: FindMatch, index: number): HTMLElement {
		const start = match.column - match.offset;
		const lead = match.text.length - match.text.trimStart().length;
		const text = match.text.trim();
		const item = el("li", {
			class: "fif-item",
			attrs: { role: "option", id: `fif-${index}`, "aria-selected": String(index === selected) },
			children: [
				markedText(text, [[start - lead, start - lead + match.length]], "fif-line"),
				el("span", {
					class: "fif-where",
					attrs: { title: match.relative },
					children: [
						el("span", { class: "fif-file", text: fileName(match.relative) }),
						el("span", { class: "fif-number", text: String(match.line) }),
					],
				}),
			],
		});
		item.addEventListener("mousedown", (event) => event.preventDefault());
		item.addEventListener("click", () => select(index));
		item.addEventListener("dblclick", () => choose(index));
		return item;
	}

	function render(): void {
		list.replaceChildren(...matches.map(row));
		input.setAttribute("aria-activedescendant", matches.length > 0 ? `fif-${selected}` : "");
		showPreview();
	}

	function select(index: number): void {
		if (matches.length === 0) return;
		const next = Math.max(0, Math.min(matches.length - 1, index));
		list.querySelector(`#fif-${selected}`)?.setAttribute("aria-selected", "false");
		selected = next;
		const item = list.querySelector(`#fif-${selected}`);
		item?.setAttribute("aria-selected", "true");
		item?.scrollIntoView({ block: "nearest" });
		input.setAttribute("aria-activedescendant", `fif-${selected}`);
		clearTimeout(previewTimer);
		previewTimer = setTimeout(showPreview, PREVIEW_DELAY);
	}

	function previewOf(match: FindMatch): Promise<FilePreview | null> {
		const key = `${match.path}\n${match.line}`;
		let found = previews.get(key);
		if (found === undefined) {
			found = options.preview(match.path, match.line).catch(() => null);
			previews.set(key, found);
		}
		return found;
	}

	async function showPreview(): Promise<void> {
		const match = matches[selected];
		if (match === undefined) {
			preview.hidden = true;
			return;
		}
		const found = await previewOf(match);
		if (matches[selected] !== match) return;
		preview.hidden = found === null;
		if (found === null) return;
		const type = fileType(match.path);
		previewTitle.replaceChildren(
			el("span", { class: `files-icon tone-${type.tone}`, children: [icon(type.icon)] }),
			el("strong", { text: fileName(match.relative) }),
			el("span", { class: "fif-preview-folder", text: folderOf(match.relative) }),
		);
		const matcher = lineMatcher(query(), options.lang);
		let current: HTMLElement | null = null;
		const lines = found.lines.map((text, i) => {
			const number = found.first + i;
			const spans = typeof matcher === "string" ? [] : matcher(text);
			const line = el("div", {
				class: "fif-code-line",
				children: [
					el("span", { class: "fif-gutter", text: String(number) }),
					markedText(
						text,
						spans.map((span) => [span.column, span.column + span.length] as const),
						"fif-code",
					),
				],
			});
			if (number === match.line) {
				line.classList.add("is-current");
				current = line;
			}
			return line;
		});
		previewCode.replaceChildren(...lines);
		const target = current as HTMLElement | null;
		if (target !== null) {
			previewCode.scrollTop =
				target.offsetTop - previewCode.clientHeight / 2 + target.offsetHeight / 2;
		}
	}

	function choose(index: number): void {
		const match = matches[index];
		if (match === undefined) return;
		dialog.close();
		options.open(match);
	}

	input.addEventListener("input", () => searchSoon());
	maskInput.addEventListener("input", () => searchSoon());
	maskCheck.addEventListener("change", () => {
		maskInput.disabled = !maskCheck.checked;
		if (maskCheck.checked) maskInput.focus();
		searchSoon(0);
	});
	maskInput.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			input.focus();
		}
	});

	const alternates: Readonly<Record<string, Toggle>> = {
		c: "matchCase",
		w: "wholeWords",
		x: "regex",
	};
	dialog.addEventListener("keydown", (event) => {
		const toggle =
			event.altKey && !event.ctrlKey ? alternates[event.key.toLocaleLowerCase("en")] : undefined;
		if (toggle !== undefined) {
			event.preventDefault();
			flip(toggle);
			return;
		}
		if (event.target === maskInput) return;
		const page = Math.max(1, Math.floor(list.clientHeight / 26) - 1);
		const moves: Readonly<Record<string, number>> = {
			ArrowDown: 1,
			ArrowUp: -1,
			PageDown: page,
			PageUp: -page,
		};
		const move = moves[event.key];
		if (move !== undefined) {
			event.preventDefault();
			select(selected + move);
		} else if (event.key === "Enter") {
			event.preventDefault();
			void chooseWhenFound();
		}
	});

	/** Enter typed before the last keystroke's search ran opens what that search finds. */
	async function chooseWhenFound(): Promise<void> {
		if (waiting) {
			clearTimeout(searchTimer);
			waiting = false;
			searching = search();
		}
		await searching;
		choose(selected);
	}
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	paintToggles();
	preview.hidden = true;
	showMessage("");

	return {
		async show(text) {
			if (text !== undefined && text !== "" && !text.includes("\n")) input.value = text;
			if (!dialog.open) dialog.showModal();
			input.focus();
			input.select();
			if (!(await options.hasFolder())) {
				matches = [];
				summary.textContent = "";
				showMessage(t.findNoFolder);
				render();
				return;
			}
			searchSoon(0);
		},
	};
}
