/**
 * What changed in a Confluence page since it was opened or last saved,
 * shown as `git diff` shows it: each place that changed with a few lines
 * around it, removed lines in red, added ones in green, the words that
 * differ marked within a changed line. A change can be undone on its own
 * (one editor edit: Ctrl+Z brings it back), all of them at once, or the
 * page saved to Confluence from here.
 */
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { DiffHunk } from "../shared/text-diff.js";
import { diffText, revertHunk } from "../shared/text-diff.js";
import { closeButton, dialogHead } from "./controls.js";
import type { DiffLayout } from "./diff-view.js";
import { diffColumns, hunkView } from "./diff-view.js";
import { el } from "./dom.js";
import { icon } from "./icons.js";

/** The page whose changes are shown. */
export interface ChangesSource {
	readonly title: string;
	/** The page's text as it was opened or last saved. */
	base(): string;
	/** The text in the editor now. */
	current(): string;
	/** Whether the text can be changed (not read only, not in source mode). */
	editable(): boolean;
	/** Puts `text` in the editor as one edit; `false` when it could not. */
	replace(text: string): boolean;
	/** Saves the page to Confluence; resolves to whether it was saved. */
	save(): Promise<boolean>;
}

export interface ChangesDialogOptions {
	readonly t: Strings;
	/** Whether saving to Confluence shows this first. */
	reviewBeforeSave(): boolean;
	setReviewBeforeSave(value: boolean): void;
}

export function createChangesDialog(options: ChangesDialogOptions): {
	show(source: ChangesSource): void;
	readonly open: boolean;
} {
	const { t } = options;
	const title = el("h2", { class: "changes-title" });
	const summary = el("p", { class: "changes-summary" });
	const close = closeButton(t.close);
	const unified = el("button", {
		class: "segment",
		text: t.changesUnified,
		attrs: { type: "button" },
	});
	const split = el("button", {
		class: "segment",
		text: t.changesSplit,
		attrs: { type: "button" },
	});
	const body = el("div", { class: "changes-body", attrs: { tabindex: "0" } });
	const always = el("input", { attrs: { type: "checkbox" } });
	const revertAll = el("button", {
		class: "button",
		text: t.changesRevertAll,
		attrs: { type: "button" },
	});
	const save = el("button", {
		class: "button primary",
		children: [icon("confluence"), t.changesSave],
		attrs: { type: "button" },
	});
	const status = el("p", { class: "changes-status", attrs: { role: "status" } });
	const dialog = el("dialog", {
		class: "dialog changes",
		attrs: { "aria-labelledby": "changes-title" },
		children: [
			dialogHead({
				title,
				note: summary,
				extras: [
					el("div", {
						class: "segmented",
						attrs: { role: "group", "aria-label": t.changesButton },
						children: [unified, split],
					}),
				],
				close,
			}),
			body,
			status,
			el("div", {
				class: "dialog-foot",
				children: [
					el("label", {
						class: "changes-always start",
						children: [always, el("span", { text: t.changesReviewBeforeSave })],
					}),
					revertAll,
					save,
				],
			}),
		],
	});
	title.id = "changes-title";
	document.body.append(dialog);

	let source: ChangesSource | null = null;
	let layout: DiffLayout = "unified";

	const shut = (): void => {
		dialog.close();
		source = null;
	};
	close.addEventListener("click", shut);
	dialog.addEventListener("close", () => {
		source = null;
	});
	always.addEventListener("change", () => options.setReviewBeforeSave(always.checked));
	for (const [button, value] of [
		[unified, "unified"],
		[split, "split"],
	] as const) {
		button.addEventListener("click", () => {
			layout = value;
			render();
		});
	}
	revertAll.addEventListener("click", () => {
		if (source === null) return;
		apply(source.base());
	});
	save.addEventListener("click", async () => {
		if (source === null) return;
		const page = source;
		save.disabled = true;
		const saved = await page.save().catch(() => false);
		save.disabled = false;
		// The save's own notice says why it failed; the changes stay in view.
		if (saved && source === page) shut();
	});

	function apply(text: string): void {
		if (source === null) return;
		status.textContent = source.replace(text) ? "" : t.changesReadOnly;
		render();
	}

	function render(): void {
		if (source === null) return;
		title.textContent = format(t.changesTitle, source.title);
		unified.setAttribute("aria-pressed", String(layout === "unified"));
		split.setAttribute("aria-pressed", String(layout === "split"));
		const current = source.current();
		const diff = diffText(source.base(), current);
		const editable = source.editable();
		summary.textContent =
			diff.hunks.length === 0
				? t.changesNone
				: format(t.changesSummary, diff.added, diff.removed, diff.hunks.length);
		revertAll.disabled = diff.hunks.length === 0 || !editable;
		save.disabled = diff.hunks.length === 0;
		if (!editable && status.textContent === "") status.textContent = t.changesReadOnly;
		if (diff.hunks.length === 0) {
			body.replaceChildren(el("p", { class: "changes-empty", text: t.changesNone }));
			return;
		}
		body.replaceChildren(
			diffColumns(layout, t.changesBase, t.changesYours),
			...diff.hunks.map((hunk) => hunkView(hunk, layout, undoButton(hunk, current, editable))),
		);
	}

	function undoButton(hunk: DiffHunk, current: string, editable: boolean): HTMLElement {
		const undo = el("button", {
			class: "button small changes-hunk-undo",
			children: [icon("undo"), t.changesRevertHunk],
			attrs: { type: "button" },
		});
		undo.disabled = !editable;
		undo.addEventListener("click", () => apply(revertHunk(current, hunk)));
		return undo;
	}

	return {
		show(next) {
			source = next;
			always.checked = options.reviewBeforeSave();
			status.textContent = "";
			render();
			if (!dialog.open) dialog.showModal();
			body.scrollTop = 0;
			body.focus();
		},
		get open() {
			return dialog.open;
		},
	};
}
