import type { SplitState } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { el } from "./dom.js";
import { fileType } from "./file-types.js";
import { icon } from "./icons.js";

export type Side = "left" | "right";

/** The type a dragged tab carries (tabs.ts). */
export const TAB_DRAG = "application/x-kalem-tab";

const MIN_SHARE = 0.2;
const STEP = 0.05;

export interface SplitDocument {
	readonly desk: HTMLElement;
	readonly title: string;
	readonly path: string | null;
	readonly dirty: boolean;
	readonly remote: string | null;
}

export interface SplitViewOptions {
	readonly t: Strings;
	/** Holds every document's desk; the split lays two of them out side by side. */
	readonly host: HTMLElement;
	active(): string;
	/** Tab ids in the strip's order. */
	order(): string[];
	document(id: string): SplitDocument | undefined;
	/** `focus`: the caret goes to it too; a click in its page puts it there itself. */
	activate(id: string, focus: boolean): void;
	/** Which desks are on screen, or how wide they are, changed. */
	changed(): void;
}

export interface SplitView {
	/** The two documents on screen, `null` while there is one. */
	state(): SplitState | null;
	/** The document beside the active one. */
	other(): string | null;
	/** Puts `id` on a side; the document that was active takes the other. `false`: there is no other document. */
	open(id: string, side?: Side): boolean;
	/** Puts the document used before the active one beside it. `false`: there is none. */
	openLast(): boolean;
	/** `id` became active in place of `before`: unless it is on screen already, it takes that one's side. */
	follow(before: string | null, id: string): void;
	close(): void;
	/** The tab is gone: its side too. */
	removed(id: string): void;
	restore(state: SplitState): void;
	/** A document's name or state changed. */
	refresh(): void;
}

/** Two documents side by side in one window. One is active, the one last clicked; the ribbon and the panes are its. */
export function createSplitView(options: SplitViewOptions): SplitView {
	const { t, host } = options;
	let sides: Record<Side, string> | null = null;
	let share = 0.5;
	/** The documents as they were last active, the latest last. */
	let used: string[] = [];
	let marked: HTMLElement[] = [];

	const sideOf = (id: string): Side | null =>
		sides === null ? null : sides.left === id ? "left" : sides.right === id ? "right" : null;
	const opposite = (side: Side): Side => (side === "left" ? "right" : "left");

	// --- Heads ---

	function createHead(side: Side): { element: HTMLElement; mark: HTMLElement; name: HTMLElement } {
		const mark = el("span", { class: "files-icon", attrs: { "aria-hidden": "true" } });
		const name = el("span", { class: "split-head-name" });
		const close = el("button", {
			class: "icon-button",
			attrs: { type: "button", "aria-label": t.splitClose, title: t.splitClose },
			children: [icon("close")],
		});
		close.addEventListener("click", (event) => {
			event.stopPropagation();
			if (sides === null) return;
			// The other document stays, alone.
			const stays = sides[opposite(side)];
			sides = null;
			if (stays !== options.active()) options.activate(stays, true);
			render();
		});
		const element = el("div", {
			class: "split-head",
			attrs: { "data-side": side, hidden: "" },
			children: [mark, name, close],
		});
		element.addEventListener("click", () => {
			if (sides !== null && sides[side] !== options.active()) options.activate(sides[side], true);
		});
		return { element, mark, name };
	}

	const heads = { left: createHead("left"), right: createHead("right") };

	// --- Divider ---

	const divider = el("div", {
		class: "split-divider",
		attrs: {
			role: "separator",
			tabindex: "0",
			hidden: "",
			"aria-orientation": "vertical",
			"aria-label": t.splitResize,
			"aria-valuemin": String(MIN_SHARE * 100),
			"aria-valuemax": String(100 - MIN_SHARE * 100),
			title: t.splitResize,
		},
	});

	function setShare(next: number): void {
		share = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, next));
		host.style.setProperty(
			"--split-columns",
			`minmax(0, ${share}fr) 5px minmax(0, ${1 - share}fr)`,
		);
		divider.setAttribute("aria-valuenow", String(Math.round(share * 100)));
	}

	divider.addEventListener("pointerdown", (event) => {
		if (event.button !== 0) return;
		event.preventDefault();
		divider.setPointerCapture(event.pointerId);
		divider.classList.add("resizing");
		const move = (moved: PointerEvent): void => {
			const box = host.getBoundingClientRect();
			if (box.width > 0) setShare((moved.clientX - box.left) / box.width);
		};
		const end = (): void => {
			divider.removeEventListener("pointermove", move);
			divider.removeEventListener("pointerup", end);
			divider.removeEventListener("pointercancel", end);
			divider.classList.remove("resizing");
			options.changed();
		};
		divider.addEventListener("pointermove", move);
		divider.addEventListener("pointerup", end);
		divider.addEventListener("pointercancel", end);
	});
	divider.addEventListener("dblclick", () => {
		setShare(0.5);
		options.changed();
	});
	divider.addEventListener("keydown", (event) => {
		const step = event.key === "ArrowLeft" ? -STEP : event.key === "ArrowRight" ? STEP : 0;
		if (step === 0) return;
		event.preventDefault();
		setShare(share + step);
		options.changed();
	});

	// --- The side that is not active ---

	const inIdle = (target: EventTarget | null): string | null => {
		const id = other();
		if (id === null || !(target instanceof Node)) return null;
		return options.document(id)?.desk.contains(target) === true ? id : null;
	};
	for (const name of ["pointerdown", "focusin"]) {
		host.addEventListener(
			name,
			(event) => {
				const id = inIdle(event.target);
				if (id !== null) options.activate(id, false);
			},
			true,
		);
	}
	// The cards over links and pictures are the active document's.
	host.addEventListener(
		"mouseover",
		(event) => {
			if (inIdle(event.target) !== null) event.stopImmediatePropagation();
		},
		true,
	);

	// --- A tab dropped on a side ---

	const drop = el("div", { class: "split-drop", attrs: { hidden: "", "aria-hidden": "true" } });
	const dropSide = (event: DragEvent): Side => {
		const box = host.getBoundingClientRect();
		return event.clientX < box.left + box.width / 2 ? "left" : "right";
	};
	const carriesTab = (event: DragEvent): boolean =>
		event.dataTransfer?.types.includes(TAB_DRAG) === true;
	host.addEventListener(
		"dragover",
		(event) => {
			if (!carriesTab(event)) return;
			event.preventDefault();
			event.stopPropagation();
			if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "move";
			drop.dataset.side = dropSide(event);
			drop.hidden = false;
		},
		true,
	);
	host.addEventListener("dragleave", (event) => {
		if (!(event.relatedTarget instanceof Node) || !host.contains(event.relatedTarget))
			drop.hidden = true;
	});
	document.addEventListener("dragend", () => {
		drop.hidden = true;
	});
	host.addEventListener(
		"drop",
		(event) => {
			if (!carriesTab(event)) return;
			event.preventDefault();
			event.stopPropagation();
			drop.hidden = true;
			open(event.dataTransfer?.getData(TAB_DRAG) ?? "", dropSide(event));
		},
		true,
	);

	host.append(heads.left.element, heads.right.element, divider, drop);
	setShare(0.5);

	// --- State ---

	function other(): string | null {
		if (sides === null) return null;
		const side = sideOf(options.active());
		return side === null ? null : sides[opposite(side)];
	}

	/** The document used last before `id`; the one next to it in the strip when none was. */
	function lastBefore(id: string): string | undefined {
		const recent = [...used]
			.reverse()
			.find((each) => each !== id && options.document(each) !== undefined);
		if (recent !== undefined) return recent;
		const order = options.order();
		const at = order.indexOf(id);
		return order[at + 1] ?? order[at - 1];
	}

	function render(): void {
		for (const desk of marked) {
			desk.removeAttribute("data-side");
			desk.removeAttribute("data-idle");
		}
		marked = [];
		host.toggleAttribute("data-split", sides !== null);
		divider.hidden = sides === null;
		for (const side of ["left", "right"] as const) {
			heads[side].element.hidden = sides === null;
			if (sides === null) continue;
			const desk = options.document(sides[side])?.desk;
			if (desk === undefined) continue;
			const idle = sides[side] !== options.active();
			desk.dataset.side = side;
			desk.toggleAttribute("data-idle", idle);
			heads[side].element.toggleAttribute("data-active", !idle);
			marked.push(desk);
		}
		if (sides === null) host.removeAttribute("data-active-side");
		else host.dataset.activeSide = sideOf(options.active()) ?? "left";
		refresh();
		options.changed();
	}

	function refresh(): void {
		if (sides === null) return;
		for (const side of ["left", "right"] as const) {
			const shown = options.document(sides[side]);
			if (shown === undefined) continue;
			const { element, mark, name } = heads[side];
			const type = fileType(shown.path ?? "untitled.md");
			if (mark.dataset.icon !== type.icon) {
				mark.dataset.icon = type.icon;
				mark.replaceChildren(icon(type.icon));
			}
			mark.className = `files-icon tone-${type.tone}`;
			name.textContent = shown.title;
			element.title = shown.path ?? shown.title;
			element.toggleAttribute("data-dirty", shown.dirty);
			if (shown.remote === null) delete element.dataset.remote;
			else element.dataset.remote = shown.remote;
		}
	}

	function open(id: string, side?: Side): boolean {
		if (options.document(id) === undefined) return false;
		const active = options.active();
		const at = side ?? (sides === null ? "right" : opposite(sideOf(active) ?? "left"));
		const facing =
			sides !== null && sides[opposite(at)] !== id
				? sides[opposite(at)]
				: sides !== null
					? sides[at]
					: id === active
						? lastBefore(id)
						: active;
		if (facing === undefined || facing === id) return false;
		sides = at === "left" ? { left: id, right: facing } : { left: facing, right: id };
		if (id !== active) options.activate(id, true);
		render();
		return true;
	}

	return {
		state: () => (sides === null ? null : { ...sides, share }),
		other,
		open,

		openLast() {
			const active = options.active();
			const beside = lastBefore(active);
			if (beside === undefined) return false;
			sides = { left: active, right: beside };
			render();
			return true;
		},

		follow(before, id) {
			used = [...used.filter((each) => each !== id), id];
			if (sides === null) return;
			if (sideOf(id) === null) {
				const side = (before === null ? null : sideOf(before)) ?? "left";
				sides = { ...sides, [side]: id };
			}
			render();
		},

		close() {
			if (sides === null) return;
			sides = null;
			render();
		},

		removed(id) {
			used = used.filter((each) => each !== id);
			if (sideOf(id) === null) return;
			sides = null;
			render();
		},

		restore(state) {
			if (
				state.left === state.right ||
				options.document(state.left) === undefined ||
				options.document(state.right) === undefined
			)
				return;
			setShare(state.share);
			sides = { left: state.left, right: state.right };
			if (sideOf(options.active()) === null) sides = null;
			render();
		},

		refresh,
	};
}
