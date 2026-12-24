/** Matches in files as Find in Files and a followed name list them: a line each, and the code around the chosen one. */
import type { FilePreview, FindMatch, Span } from "../shared/find.js";
import { fileName } from "../shared/paths.js";
import { el } from "./dom.js";
import { fileType } from "./file-types.js";
import { icon } from "./icons.js";
import { markedText } from "./marked.js";

/** `replacement`, when given, is shown after the match, which it is to replace. */
export function matchRow(
	match: FindMatch,
	id: string,
	selected: boolean,
	replacement: string | null = null,
): HTMLElement {
	const start = match.column - match.offset;
	const lead = match.text.length - match.text.trimStart().length;
	const line = markedText(
		match.text.trim(),
		[[start - lead, start - lead + match.length]],
		"fif-line",
	);
	if (replacement !== null) {
		line.classList.add("is-replacing");
		line
			.querySelector("mark")
			?.after(el("ins", { text: replacement.replace(/\n/g, "↵").replace(/\t/g, "⇥") }));
	}
	const item = el("li", {
		class: "fif-item",
		attrs: { role: "option", id, "aria-selected": String(selected) },
		children: [
			line,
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
	return item;
}

function folderOf(relative: string): string {
	const slash = relative.lastIndexOf("/");
	return slash === -1 ? "" : relative.slice(0, slash);
}

export interface MatchPreview {
	readonly element: HTMLElement;
	/** Shows the code around `match`, with what `spans` finds in a line marked. */
	show(match: FindMatch | undefined, spans: (line: string) => readonly Span[]): Promise<void>;
	/** Forgets the files read: they may have changed. */
	clear(): void;
}

export function createMatchPreview(
	read: (path: string, line: number) => Promise<FilePreview | null>,
): MatchPreview {
	const title = el("div", { class: "fif-preview-title" });
	const code = el("div", { class: "fif-preview-code" });
	const element = el("section", { class: "fif-preview", children: [title, code] });
	element.hidden = true;
	const previews = new Map<string, Promise<FilePreview | null>>();
	let current: FindMatch | undefined;

	function previewOf(match: FindMatch): Promise<FilePreview | null> {
		const key = `${match.path}\n${match.line}`;
		let found = previews.get(key);
		if (found === undefined) {
			found = read(match.path, match.line).catch(() => null);
			previews.set(key, found);
		}
		return found;
	}

	return {
		element,
		clear: () => previews.clear(),
		async show(match, spans) {
			current = match;
			if (match === undefined) {
				element.hidden = true;
				return;
			}
			const found = await previewOf(match);
			if (current !== match) return;
			element.hidden = found === null;
			if (found === null) return;
			const type = fileType(match.path);
			title.replaceChildren(
				el("span", { class: `files-icon tone-${type.tone}`, children: [icon(type.icon)] }),
				el("strong", { text: fileName(match.relative) }),
				el("span", { class: "fif-preview-folder", text: folderOf(match.relative) }),
			);
			let shown: HTMLElement | null = null;
			const lines = found.lines.map((text, i) => {
				const number = found.first + i;
				const line = el("div", {
					class: "fif-code-line",
					children: [
						el("span", { class: "fif-gutter", text: String(number) }),
						markedText(
							text,
							spans(text).map((span) => [span.column, span.column + span.length] as const),
							"fif-code",
						),
					],
				});
				if (number === match.line) {
					line.classList.add("is-current");
					shown = line;
				}
				return line;
			});
			code.replaceChildren(...lines);
			const target = shown as HTMLElement | null;
			if (target !== null) {
				code.scrollTop = target.offsetTop - code.clientHeight / 2 + target.offsetHeight / 2;
			}
		},
	};
}
