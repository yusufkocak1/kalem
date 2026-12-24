import type {
	FilePreview,
	FindMatch,
	FindQuery,
	FindResult,
	KeptFile,
	ReplaceResult,
	ReplaceTarget,
} from "../shared/find.js";
import { lineMatcher } from "../shared/find.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { LineReplacer } from "../shared/replace.js";
import { lineReplacer } from "../shared/replace.js";
import { el } from "./dom.js";
import { icon } from "./icons.js";
import { createMatchPreview, matchRow } from "./match-list.js";

export interface FindInFilesOptions {
	readonly t: Strings;
	readonly lang: string;
	find(query: FindQuery): Promise<FindResult>;
	preview(path: string, line: number): Promise<FilePreview | null>;
	/** Replaces the match at `target`, or all of them; see the bridge. */
	replace(
		query: FindQuery,
		replacement: string,
		target: ReplaceTarget | null,
		continues: boolean,
	): Promise<ReplaceResult>;
	undoReplace(): Promise<ReplaceResult>;
	readonly mac: boolean;
	/** Opens the file with the match selected. */
	open(match: FindMatch): void;
	/** Whether any folder is open to search. */
	hasFolder(): Promise<boolean>;
}

export interface FindInFiles {
	/**
	 * Opens the window; `text` (the selection) starts the search when given,
	 * `replacing` shows the field to replace with.
	 */
	show(text?: string, replacing?: boolean): Promise<void>;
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
	const replaceToggle = el("button", {
		class: "fif-toggle fif-replace-toggle",
		attrs: {
			type: "button",
			title: t.replaceInFilesTitle,
			"aria-label": t.replaceInFilesTitle,
			"aria-pressed": "false",
		},
		children: [icon("replace")],
	});
	const replaceInput = el("input", {
		class: "fif-replace-input",
		attrs: {
			type: "text",
			placeholder: t.textReplacePlaceholder,
			"aria-label": t.textReplacePlaceholder,
			spellcheck: "false",
		},
	});
	const replaceOne = el("button", {
		class: "button small",
		text: t.replace,
		attrs: { type: "button", title: `${t.replaceOneHint} (Enter)` },
	});
	const replaceAll = el("button", {
		class: "button small primary",
		text: t.replaceAll,
		attrs: { type: "button", title: `${t.replaceAll} (${options.mac ? "Cmd" : "Ctrl"}+Enter)` },
	});
	const replaceField = el("div", {
		class: "fif-replace",
		attrs: { hidden: "" },
		children: [
			el("label", {
				class: "fif-field",
				children: [
					el("span", {
						class: "fif-field-icon",
						attrs: { "aria-hidden": "true" },
						children: [icon("replace")],
					}),
					replaceInput,
				],
			}),
			replaceOne,
			replaceAll,
		],
	});
	const doneText = el("span");
	const undoButton = el("button", {
		class: "button small",
		text: t.replaceUndo,
		attrs: { type: "button" },
	});
	const done = el("p", {
		class: "fif-done",
		attrs: { role: "status", hidden: "" },
		children: [doneText, undoButton],
	});
	const title = el("strong", { class: "fif-title", text: t.findInFilesTitle });
	const list = el("ul", {
		class: "fif-list",
		attrs: { role: "listbox", id: "fif-list", "aria-label": t.findInFilesTitle },
	});
	const message = el("p", { class: "fif-message" });
	const hints = el("p", { class: "fif-hints", text: t.findHints });
	const preview = createMatchPreview(options.preview);
	const dialog = el("dialog", {
		class: "find-in-files",
		attrs: { "aria-label": t.findInFilesTitle },
		children: [
			el("div", {
				class: "fif-head",
				children: [
					title,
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
					replaceToggle,
				],
			}),
			replaceField,
			done,
			el("div", { class: "fif-results", children: [message, list] }),
			preview.element,
			hints,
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
		preview.clear();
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

	function row(
		match: FindMatch,
		index: number,
		replacer: LineReplacer | null = shownReplacer(),
	): HTMLElement {
		const item = matchRow(
			match,
			`fif-${index}`,
			index === selected,
			replacer?.(match.text, {
				column: match.column - match.offset,
				length: match.length,
			}) ?? null,
		);
		item.addEventListener("click", () => select(index));
		item.addEventListener("dblclick", () => choose(index));
		return item;
	}

	function render(): void {
		const replacer = shownReplacer();
		list.replaceChildren(...matches.map((match, index) => row(match, index, replacer)));
		replaceOne.disabled = matches.length === 0 || busy;
		replaceAll.disabled = matches.length === 0 || busy;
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

	function showPreview(): void {
		const matcher = lineMatcher(query(), options.lang);
		void preview.show(matches[selected], (text) =>
			typeof matcher === "string" ? [] : matcher(text),
		);
	}

	function choose(index: number): void {
		const match = matches[index];
		if (match === undefined) return;
		dialog.close();
		options.open(match);
	}

	// --- Replace ---

	let busy = false;
	/** Matches replaced since the window opened: "Undo" puts all of them back. */
	let replacedCount = 0;

	const replacing = (): boolean => replaceField.hidden === false;

	/** What takes a match's place, for the list; `null` when only searching. */
	function shownReplacer(): LineReplacer | null {
		return replacing() ? lineReplacer(query(), replaceInput.value) : null;
	}

	function showReplacing(on: boolean): void {
		replaceField.hidden = !on;
		replaceToggle.setAttribute("aria-pressed", String(on));
		title.textContent = on ? t.replaceInFilesTitle : t.findInFilesTitle;
		hints.textContent = on ? t.replaceHints : t.findHints;
	}

	const WHY: Readonly<Record<KeptFile["why"], string>> = {
		unsaved: t.replaceKeptUnsaved,
		encoding: t.replaceKeptEncoding,
		changed: t.replaceKeptChanged,
		failed: t.replaceKeptFailed,
	};

	function showDone(text: string, kept: readonly KeptFile[]): void {
		const left = kept.map(({ relative, why }) => format(WHY[why], relative)).join(" · ");
		doneText.textContent = [text, left].filter((part) => part !== "").join(" ");
		undoButton.hidden = replacedCount === 0;
		done.hidden = doneText.textContent === "";
	}

	async function working(work: () => Promise<void>): Promise<void> {
		if (busy) return;
		busy = true;
		replaceOne.disabled = true;
		replaceAll.disabled = true;
		undoButton.disabled = true;
		try {
			await work();
		} catch (error) {
			showDone(error instanceof Error ? error.message : String(error), []);
		} finally {
			busy = false;
			undoButton.disabled = false;
			replaceOne.disabled = matches.length === 0;
			replaceAll.disabled = matches.length === 0;
		}
	}

	async function replace(all: boolean): Promise<void> {
		if (!replacing()) return;
		await searchNow();
		const target = matches[selected];
		if (target === undefined) return;
		await working(async () => {
			const { path, line, column } = target;
			const result = await options.replace(
				query(),
				replaceInput.value,
				all ? null : { path, line, column },
				replacedCount > 0,
			);
			if (result.cancelled) return;
			replacedCount += result.matches;
			showDone(replacedCount === 0 ? "" : format(t.replaceDone, replacedCount), result.kept);
			await searchAgain();
		});
	}

	async function undo(): Promise<void> {
		await working(async () => {
			const result = await options.undoReplace();
			replacedCount = 0;
			showDone(format(t.replaceUndone, result.files), result.kept);
			await searchAgain();
		});
	}

	/** After a replacement: the list as it is now, the next match where the replaced one was. */
	async function searchAgain(): Promise<void> {
		const at = selected;
		searching = search();
		await searching;
		select(at);
	}

	replaceToggle.addEventListener("click", () => {
		showReplacing(!replacing());
		render();
		(replacing() ? replaceInput : input).focus();
	});
	replaceInput.addEventListener("input", () => {
		clearTimeout(previewTimer);
		previewTimer = setTimeout(render, PREVIEW_DELAY);
	});
	replaceOne.addEventListener("click", () => void replace(false));
	replaceAll.addEventListener("click", () => void replace(true));
	undoButton.addEventListener("click", () => void undo());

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
		} else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
			event.preventDefault();
			if (replacing() && (event.ctrlKey || event.metaKey)) void replace(true);
			else if (event.target === replaceInput) void replace(false);
			else void chooseWhenFound();
		}
	});

	/** The search of the last keystroke, run now if it still waits. */
	async function searchNow(): Promise<void> {
		if (waiting) {
			clearTimeout(searchTimer);
			waiting = false;
			searching = search();
		}
		await searching;
	}

	async function chooseWhenFound(): Promise<void> {
		await searchNow();
		choose(selected);
	}
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	paintToggles();
	showMessage("");

	return {
		async show(text, replace = false) {
			showReplacing(replace);
			replacedCount = 0;
			showDone("", []);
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
