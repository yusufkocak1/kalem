import type { KalemBridge, Workspace } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { fileName } from "../shared/paths.js";
import { el } from "./dom.js";

export interface QuickOpenOptions {
	readonly t: Strings;
	readonly lang: string;
	/** The files to choose from; `null` when no folder is open. */
	files(): Promise<readonly QuickOpenItem[] | null>;
	open(path: string): void;
	/** `>` typed first: the search is for a command, as in code editors. */
	commands?(query: string): void;
}

export interface QuickOpenItem {
	readonly path: string;
	readonly name: string;
	/** Below the workspace root, with `/`. */
	readonly relative: string;
}

const MAX_RESULTS = 50;

/**
 * Every term of the query must appear in the relative path. Names that
 * start with the query come first, then names containing it, then the rest;
 * shorter paths win ties.
 */
export function rankItems(
	items: readonly QuickOpenItem[],
	query: string,
	lang: string,
): QuickOpenItem[] {
	const terms = query
		.toLocaleLowerCase(lang)
		.split(/\s+/)
		.filter((term) => term !== "");
	const whole = terms.join(" ");
	const score = (item: QuickOpenItem): number => {
		const name = item.name.toLocaleLowerCase(lang);
		if (whole === "") return 0;
		if (name.startsWith(whole)) return 0;
		if (name.includes(whole)) return 1;
		return 2;
	};
	return items
		.filter((item) => {
			const path = item.relative.toLocaleLowerCase(lang);
			return terms.every((term) => path.includes(term));
		})
		.map((item) => ({ item, score: score(item) }))
		.sort((a, b) => a.score - b.score || a.item.relative.length - b.item.relative.length)
		.slice(0, MAX_RESULTS)
		.map(({ item }) => item);
}

function relativeTo(root: string, path: string): string {
	return path
		.slice(root.length)
		.replace(/^[\\/]+/, "")
		.replace(/\\/g, "/");
}

/** The workspace's files, each with its path below its folder (named first when there are several). */
export function workspaceItems(workspace: Workspace): QuickOpenItem[] {
	const { roots } = workspace;
	const prefix = (root: string): string => (roots.length > 1 ? `${fileName(root)}/` : "");
	return roots.flatMap((root) =>
		root.entries
			.filter((entry) => !entry.folder)
			.map((entry) => ({
				path: entry.path,
				name: entry.name,
				relative: `${prefix(root.path)}${relativeTo(root.path, entry.path)}`,
			})),
	);
}

/**
 * Every file of the open folders: the ones the Files pane lists and, when a
 * folder is too large for the pane, the rest from the search index. `null`
 * when no folder is open.
 */
export async function allFiles(
	bridge: Pick<KalemBridge, "getWorkspace" | "workspaceFiles">,
): Promise<readonly QuickOpenItem[] | null> {
	const workspace = await bridge.getWorkspace();
	if (workspace.roots.length === 0) return null;
	const listed = workspaceItems(workspace);
	if (!workspace.roots.some((root) => root.truncated)) return listed;
	const known = new Set(listed.map((item) => item.path));
	const rest = await bridge.workspaceFiles().catch(() => []);
	return [...listed, ...rest.filter((file) => !known.has(file.path))];
}

/** A palette that opens a document of the workspace by name. */
export function createQuickOpen(options: QuickOpenOptions): { show(): Promise<void> } {
	const { t } = options;
	const input = el("input", {
		class: "field quick-open-input",
		attrs: { type: "text", placeholder: t.quickOpenPlaceholder, "aria-label": t.quickOpen },
	});
	const list = el("ul", { class: "quick-open-list", attrs: { role: "listbox" } });
	const empty = el("p", { class: "quick-open-empty" });
	const dialog = el("dialog", {
		class: "quick-open",
		attrs: { "aria-label": t.quickOpen },
		children: [input, empty, list],
	});
	document.body.append(dialog);

	let items: readonly QuickOpenItem[] = [];
	let shown: QuickOpenItem[] = [];
	let selected = 0;

	function render(): void {
		shown = rankItems(items, input.value, options.lang);
		selected = Math.min(selected, Math.max(0, shown.length - 1));
		empty.textContent = shown.length === 0 ? t.quickOpenEmpty : "";
		empty.hidden = shown.length > 0;
		list.replaceChildren(
			...shown.map((item, i) => {
				const option = el("li", {
					class: "quick-open-item",
					attrs: {
						role: "option",
						"aria-selected": String(i === selected),
						"data-path": item.path,
					},
					children: [
						el("span", { class: "quick-open-name", text: item.name }),
						// The folder only; the name is already shown.
						el("span", {
							class: "quick-open-path",
							text: item.relative.slice(
								0,
								Math.max(0, item.relative.length - item.name.length - 1),
							),
						}),
					],
				});
				option.addEventListener("mousedown", (event) => event.preventDefault());
				option.addEventListener("click", () => choose(i));
				return option;
			}),
		);
		list.children[selected]?.scrollIntoView({ block: "nearest" });
	}

	function choose(index: number): void {
		const item = shown[index];
		if (item === undefined) return;
		dialog.close();
		options.open(item.path);
	}

	input.addEventListener("input", () => {
		if (input.value.startsWith(">") && options.commands !== undefined) {
			const query = input.value.slice(1).trimStart();
			dialog.close();
			options.commands(query);
			return;
		}
		selected = 0;
		render();
	});
	input.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			selected = (selected + step + shown.length) % Math.max(1, shown.length);
			render();
		} else if (event.key === "Enter") {
			event.preventDefault();
			choose(selected);
		}
	});
	// A click on the backdrop lands on the dialog element itself.
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	return {
		async show() {
			const files = await options.files();
			items = files ?? [];
			input.value = "";
			selected = 0;
			render();
			if (files === null) empty.textContent = t.noFolder;
			if (!dialog.open) dialog.showModal();
			input.focus();
		},
	};
}
