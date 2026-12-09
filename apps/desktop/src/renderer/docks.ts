import type { Settings } from "../shared/bridge.js";
import { clampNavigationWidth, DEFAULT_SETTINGS, MIN_NAVIGATION_WIDTH } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import type { Dock, PanePlace, ToolPane } from "../shared/panes.js";
import {
	clampDockSize,
	DOCKS,
	dockPatch,
	dockState,
	dropDock,
	isExtensionPane,
	isPaneShown,
	knownPanes,
	MIN_DOCK_SIZE,
	movePane,
	panesIn,
	placeOf,
	placePane,
	placesFor,
	shownPane,
	togglePane,
} from "../shared/panes.js";
import { el } from "./dom.js";
import type { IconName } from "./icons.js";
import { icon } from "./icons.js";
import { attachTip } from "./tip.js";

export interface DockPane {
	readonly id: ToolPane;
	readonly label: string;
	readonly icon: IconName;
	/** An extension's own icon, in place of `icon` once it has loaded. */
	readonly image?: string;
	readonly element: HTMLElement;
}

export interface DocksOptions {
	readonly t: Strings;
	readonly panes: readonly DockPane[];
	settings(): Settings;
	update(patch: Partial<Settings>): void;
	/** Whether a pane is set up: Confluence and Jira only once connected. */
	available(pane: ToolPane): boolean;
	/** Opens the settings at the panels. */
	openLayout(): void;
	/**
	 * A pane whose dock is folded for now (the headings pane of a document
	 * without headings): a click on its button opens it rather than closing
	 * it, and nothing is saved. True when it did.
	 */
	reveal?(pane: ToolPane): boolean;
	/** A count on a pane's button (the notes in the document); `null` for none. */
	badge?(pane: ToolPane): number | null;
	/** A click on a pane's count; true when it was handled, so the pane is not toggled. */
	badgeClick?(pane: ToolPane): boolean;
	/**
	 * A panel that is not a dock's pane but takes a side as one does (the
	 * assistant's): its button is on that side's edge, after the panes', and
	 * its menu moves it as theirs do.
	 */
	readonly side?: SidePanel;
}

export interface SidePanel {
	readonly button: HTMLElement;
	/** The side it is on now. */
	place(): Dock;
	/** Moves it to another side. */
	move(place: Dock): void;
}

export interface Docks {
	/** The docks: the left one is the navigation pane. */
	readonly elements: Readonly<Record<Dock, HTMLElement>>;
	/** The buttons on the window's edges, one per pane in each dock. */
	readonly stripes: Readonly<Record<Dock, HTMLElement>>;
	/** Lays the panes out after a change of settings or connections. */
	apply(): void;
	/** The panes on the screen now. */
	shown(): Set<ToolPane>;
	/** What the panes' buttons count changed (`badge`). */
	refreshBadges(): void;
	/** The extensions' panes, in place of those given before. */
	setExtensionPanes(panes: readonly DockPane[]): void;
}

const DEFAULT_SIZE: Readonly<Record<Dock, number>> = {
	left: DEFAULT_SETTINGS.navigationWidth,
	right: DEFAULT_SETTINGS.rightWidth,
	bottom: DEFAULT_SETTINGS.bottomHeight,
};

/**
 * The tool panes in docks, as in an IDE: the left dock (the navigation
 * pane), a right dock next to the assistant and a bottom dock under the
 * document. Each shows one of its panes, named in its header like the
 * assistant's panel, and picked by the buttons on the window's edge; a
 * pane's header or button has a menu that moves it to another dock or
 * hides it.
 */
export function createDocks(options: DocksOptions): Docks {
	const { t } = options;
	const entries = new Map<ToolPane, DockPane>(options.panes.map((pane) => [pane.id, pane]));
	const placeLabel: Readonly<Record<PanePlace, string>> = {
		left: t.moveToLeft,
		right: t.moveToRight,
		bottom: t.moveToBottom,
		hidden: t.hidePane,
	};

	// --- Menu: move a pane, hide it, or open the layout settings ------------------
	const menu = el("div", { class: "dock-menu", attrs: { role: "menu", hidden: "" } });
	document.body.append(menu);
	const closeMenu = (): void => {
		menu.hidden = true;
	};
	function showMenu(pane: ToolPane, x: number, y: number): void {
		const place = placeOf(options.settings().panePlaces, pane);
		openMenu(
			placesFor(pane)
				.filter((target) => target !== place)
				.map((target) => [
					placeLabel[target],
					() => options.update(movePane(options.settings(), pane, target)),
				]),
			x,
			y,
		);
	}
	/** The side panel's menu: the other sides it goes to. */
	function showSideMenu(side: SidePanel, x: number, y: number): void {
		openMenu(
			DOCKS.filter((target) => target !== side.place()).map((target) => [
				placeLabel[target],
				() => side.move(target),
			]),
			x,
			y,
		);
	}
	function openMenu(
		moves: readonly (readonly [string, () => void])[],
		x: number,
		y: number,
		layout = true,
	): void {
		const item = (label: string, run: () => void): HTMLButtonElement => {
			const button = el("button", {
				class: "dock-menu-item",
				text: label,
				attrs: { type: "button", role: "menuitem" },
			});
			button.addEventListener("click", () => {
				closeMenu();
				run();
			});
			return button;
		};
		menu.replaceChildren(
			...moves.map(([label, run]) => item(label, run)),
			...(layout
				? [
						el("hr", { class: "dock-menu-separator" }),
						item(t.panelLayout, () => options.openLayout()),
					]
				: []),
		);
		menu.hidden = false;
		const box = menu.getBoundingClientRect();
		menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 4))}px`;
		menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 4))}px`;
		(menu.firstElementChild as HTMLElement | null)?.focus();
	}
	document.addEventListener("mousedown", (event) => {
		if (!menu.hidden && !(event.target instanceof Node && menu.contains(event.target))) closeMenu();
	});
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && !menu.hidden) closeMenu();
	});
	if (options.side !== undefined) {
		const side = options.side;
		side.button.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			showSideMenu(side, event.clientX, event.clientY);
		});
	}
	const menuOn = (target: HTMLElement, pane: ToolPane): void => {
		target.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			showMenu(pane, event.clientX, event.clientY);
		});
	};

	// --- Dragging: a pane's button or header dropped on another side moves it there --
	const zones = new Map<Dock, HTMLElement>(
		DOCKS.map((dock) => [
			dock,
			el("div", {
				class: `dock-drop-zone drop-${dock}`,
				children: [el("span", { class: "dock-drop-label", text: placeName(dock) })],
			}),
		]),
	);
	const dropOverlay = el("div", {
		class: "dock-drop",
		attrs: { hidden: "", "aria-hidden": "true" },
		children: [...zones.values()],
	});
	const ghost = el("div", {
		class: "dock-drag-ghost",
		attrs: { hidden: "", "aria-hidden": "true" },
	});
	const marker = el("div", {
		class: "dock-drop-marker",
		attrs: { hidden: "", "aria-hidden": "true" },
	});
	document.body.append(dropOverlay, ghost, marker);

	interface DragSource {
		label(): string;
		/** The docks it can go to; the one it is in now is left out. */
		targets(): readonly Dock[];
		drop(dock: Dock): void;
		/** Dropped among the buttons on an edge: the docks it can go to so, and the drop. */
		slots?(): readonly Dock[];
		dropBefore?(dock: Dock, before: ToolPane | null): void;
	}

	interface Slot {
		readonly dock: Dock;
		readonly before: ToolPane | null;
	}

	/** The place among a stripe's buttons under the pointer, with the marker drawn there. */
	function slotAt(x: number, y: number, docks: readonly Dock[]): Slot | null {
		for (const dock of docks) {
			const stripe = views[dock].stripe;
			if (stripe.hidden) continue;
			const box = stripe.getBoundingClientRect();
			if (box.width === 0 && box.height === 0) continue;
			const reach = 16;
			if (
				x < box.left - reach ||
				x > box.right + reach ||
				y < box.top - reach ||
				y > box.bottom + reach
			) {
				continue;
			}
			const across = dock === "bottom";
			const buttons = [...stripe.querySelectorAll<HTMLElement>(".stripe-button[data-pane]")];
			const next = buttons.find((button) => {
				const each = button.getBoundingClientRect();
				return across ? x < each.left + each.width / 2 : y < each.top + each.height / 2;
			});
			const edge = next ?? buttons.at(-1);
			const edgeBox = edge?.getBoundingClientRect();
			const at =
				edgeBox === undefined
					? across
						? box.left
						: box.top
					: next === undefined
						? across
							? edgeBox.right
							: edgeBox.bottom
						: across
							? edgeBox.left
							: edgeBox.top;
			if (across) {
				marker.style.left = `${at - 1}px`;
				marker.style.top = `${box.top + 2}px`;
				marker.style.width = "3px";
				marker.style.height = `${box.height - 4}px`;
			} else {
				marker.style.left = `${box.left + 3}px`;
				marker.style.top = `${at - 1}px`;
				marker.style.width = `${box.width - 6}px`;
				marker.style.height = "3px";
			}
			return { dock, before: (next?.dataset.pane as ToolPane | undefined) ?? null };
		}
		return null;
	}

	function draggable(handle: HTMLElement, source: () => DragSource | null): void {
		handle.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			const what = source();
			if (what === null) return;
			const targets = what.targets();
			const slots = what.slots?.() ?? [];
			let dragging = false;
			let target: Dock | null = null;
			let slot: Slot | null = null;
			const start = (): void => {
				dragging = true;
				closeMenu();
				for (const [dock, zone] of zones) zone.hidden = !targets.includes(dock);
				ghost.textContent = what.label();
				ghost.hidden = false;
				dropOverlay.hidden = false;
				document.body.classList.add("dock-dragging");
			};
			const move = (moved: PointerEvent): void => {
				if (!dragging) {
					if (Math.hypot(moved.clientX - down.clientX, moved.clientY - down.clientY) < 6) return;
					start();
				}
				ghost.style.left = `${moved.clientX + 12}px`;
				ghost.style.top = `${moved.clientY + 12}px`;
				slot = slotAt(moved.clientX, moved.clientY, slots);
				marker.hidden = slot === null;
				const dock =
					slot === null
						? dropDock(moved.clientX, moved.clientY, window.innerWidth, window.innerHeight)
						: null;
				target = dock !== null && targets.includes(dock) ? dock : null;
				for (const [dock, zone] of zones) zone.classList.toggle("active", dock === target);
			};
			const end = (drop: boolean): void => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				window.removeEventListener("pointercancel", cancel);
				window.removeEventListener("keydown", onEscape, true);
				if (!dragging) return;
				dropOverlay.hidden = true;
				ghost.hidden = true;
				marker.hidden = true;
				document.body.classList.remove("dock-dragging");
				// The click that ends a drag does not also toggle the pane.
				const swallow = (click: Event): void => {
					click.stopPropagation();
					click.preventDefault();
				};
				window.addEventListener("click", swallow, { capture: true, once: true });
				setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
				if (!drop) return;
				if (slot !== null) what.dropBefore?.(slot.dock, slot.before);
				else if (target !== null) what.drop(target);
			};
			const up = (): void => end(true);
			const cancel = (): void => end(false);
			const onEscape = (key: KeyboardEvent): void => {
				if (key.key !== "Escape" || !dragging) return;
				key.preventDefault();
				key.stopPropagation();
				end(false);
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
			window.addEventListener("pointercancel", cancel);
			window.addEventListener("keydown", onEscape, true);
		});
	}

	const paneSource = (pane: ToolPane): DragSource => ({
		label: () => entries.get(pane)?.label ?? pane,
		targets: () => {
			const place = placeOf(options.settings().panePlaces, pane);
			return DOCKS.filter((dock) => dock !== place && placesFor(pane).includes(dock));
		},
		drop: (dock) => options.update(movePane(options.settings(), pane, dock)),
		slots: () => DOCKS.filter((dock) => placesFor(pane).includes(dock)),
		dropBefore: (dock, before) => options.update(placePane(options.settings(), pane, dock, before)),
	});
	if (options.side !== undefined) {
		const side = options.side;
		draggable(side.button, () => ({
			label: () => side.button.getAttribute("aria-label") ?? "",
			targets: () => DOCKS.filter((dock) => dock !== side.place()),
			drop: (dock) => side.move(dock),
		}));
	}

	// --- The docks ----------------------------------------------------------------
	interface DockView {
		readonly element: HTMLElement;
		readonly title: HTMLElement;
		readonly body: HTMLElement;
		readonly resizer: HTMLElement;
		readonly stripe: HTMLElement;
	}

	function makeDock(dock: Dock): DockView {
		// The shown pane's icon and name, as the assistant's panel has its own.
		const title = el("div", { class: "dock-title" });
		draggable(title, () => {
			const shown = shownPane(options.settings(), dock, options.available);
			return shown === null ? null : paneSource(shown);
		});
		title.addEventListener("contextmenu", (event) => {
			const shown = shownPane(options.settings(), dock, options.available);
			if (shown === null) return;
			event.preventDefault();
			showMenu(shown, event.clientX, event.clientY);
		});
		const layout = el("button", {
			class: "icon-button dock-layout",
			attrs: { type: "button", "aria-label": t.panelLayout, title: t.panelLayout },
			text: "⋯",
		});
		layout.addEventListener("click", (event) => {
			const shown = shownPane(options.settings(), dock, options.available);
			if (shown === null) return;
			const box = layout.getBoundingClientRect();
			event.stopPropagation();
			showMenu(shown, box.left, box.bottom + 4);
		});
		const label = dock === "left" ? t.closeNavigation : t.closeDock;
		const close = el("button", {
			class: "icon-button",
			attrs: { type: "button", "aria-label": label, title: label },
			children: [icon("close")],
		});
		close.addEventListener("click", () => options.update(dockPatch(dock, { open: false })));
		const resizer = el("div", {
			class: dock === "left" ? "navigation-resizer" : `dock-resizer dock-resizer-${dock}`,
			attrs: {
				role: "separator",
				tabindex: "0",
				"aria-orientation": dock === "bottom" ? "horizontal" : "vertical",
				"aria-label": dock === "left" ? t.navigationResize : t.dockResize,
				title: dock === "left" ? t.navigationResize : t.dockResize,
			},
		});
		const body = el("div", { class: "dock-body" });
		const element = el(dock === "left" ? "nav" : "aside", {
			class:
				dock === "left"
					? "navigation tool-dock dock-left kalem-theme"
					: `tool-dock dock-${dock} kalem-theme`,
			attrs: { "aria-label": dock === "left" ? t.navigation : placeName(dock), "data-dock": dock },
			children: [
				el("div", {
					class: "navigation-header",
					children: [title, el("span", { class: "dock-spacer" }), layout, close],
				}),
				body,
				resizer,
			],
		});
		const stripe = el("div", {
			class: `dock-stripe stripe-${dock}`,
			attrs: { role: "toolbar", "aria-label": placeName(dock) },
		});
		resizable(dock, element, resizer);
		return { element, title, body, resizer, stripe };
	}

	function placeName(dock: Dock): string {
		return dock === "left" ? t.placeLeft : dock === "right" ? t.placeRight : t.placeBottom;
	}

	// --- Sizes ----------------------------------------------------------------------
	const largest = (dock: Dock): number =>
		dock === "bottom"
			? Math.max(MIN_DOCK_SIZE, window.innerHeight - 260)
			: Math.max(MIN_NAVIGATION_WIDTH, window.innerWidth - 420);
	const fit = (dock: Dock, size: number): number => {
		const clamped =
			dock === "left" ? clampNavigationWidth(size) : clampDockSize(size, DEFAULT_SIZE[dock]);
		return Math.min(largest(dock), clamped);
	};
	function showSize(dock: Dock, size: number): void {
		const view = views[dock];
		if (dock === "bottom") view.element.style.height = `${size}px`;
		else view.element.style.width = `${size}px`;
		view.resizer.setAttribute("aria-valuenow", String(size));
		view.resizer.setAttribute("aria-valuemax", String(largest(dock)));
		view.resizer.setAttribute(
			"aria-valuemin",
			String(dock === "left" ? MIN_NAVIGATION_WIDTH : MIN_DOCK_SIZE),
		);
	}

	function resizable(dock: Dock, element: HTMLElement, resizer: HTMLElement): void {
		resizer.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			resizer.setPointerCapture(event.pointerId);
			const box = element.getBoundingClientRect();
			let size = dockState(options.settings(), dock).size;
			element.classList.add("resizing");
			const move = (moved: PointerEvent): void => {
				size = fit(
					dock,
					dock === "left"
						? moved.clientX - box.left
						: dock === "right"
							? box.right - moved.clientX
							: box.bottom - moved.clientY,
				);
				showSize(dock, size);
			};
			const up = (): void => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				window.removeEventListener("pointercancel", up);
				element.classList.remove("resizing");
				options.update(dockPatch(dock, { size }));
			};
			// On the window: the drag follows the pointer even when the capture is not given.
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
			window.addEventListener("pointercancel", up);
		});
		resizer.addEventListener("keydown", (event) => {
			const grow = { left: "ArrowRight", right: "ArrowLeft", bottom: "ArrowUp" }[dock];
			const shrink = { left: "ArrowLeft", right: "ArrowRight", bottom: "ArrowDown" }[dock];
			const step = event.key === grow ? 20 : event.key === shrink ? -20 : 0;
			if (step === 0) return;
			event.preventDefault();
			const size = dockState(options.settings(), dock).size;
			options.update(dockPatch(dock, { size: fit(dock, size + step) }));
		});
		resizer.addEventListener("dblclick", () =>
			options.update(dockPatch(dock, { size: DEFAULT_SIZE[dock] })),
		);
	}

	const views = {} as Record<Dock, DockView>;
	for (const dock of DOCKS) views[dock] = makeDock(dock);

	window.addEventListener("resize", () => {
		for (const dock of DOCKS) {
			if (!views[dock].element.hidden) {
				showSize(dock, fit(dock, dockState(options.settings(), dock).size));
			}
		}
	});

	// --- Laying out -------------------------------------------------------------------
	/** A pane's count on its button, and in its name for screen readers. */
	function showBadge(button: HTMLButtonElement, pane: DockPane): void {
		const count = options.badge?.(pane.id) ?? null;
		let badge = button.querySelector<HTMLElement>(".stripe-badge");
		if (count === null || count <= 0) {
			badge?.remove();
			button.setAttribute("aria-label", pane.label);
			return;
		}
		if (badge === null) {
			badge = el("span", { class: "stripe-badge", attrs: { "aria-hidden": "true" } });
			badge.addEventListener("click", (event) => {
				if (options.badgeClick?.(pane.id) === true) {
					event.stopPropagation();
					event.preventDefault();
				}
			});
			button.append(badge);
		}
		badge.textContent = count > 99 ? "99+" : String(count);
		button.setAttribute("aria-label", `${pane.label} (${count})`);
	}

	function paneIcon(pane: DockPane): Element {
		const generic = icon(pane.icon);
		if (pane.image === undefined) return generic;
		const image = el("img", {
			class: "icon icon-image",
			attrs: { src: pane.image, alt: "", draggable: "false" },
		});
		image.addEventListener("error", () => image.replaceWith(generic), { once: true });
		return image;
	}

	function stripeButton(pane: DockPane, pressed: boolean, dock: Dock): HTMLButtonElement {
		const button = el("button", {
			class: "stripe-button",
			attrs: {
				type: "button",
				"aria-label": pane.label,
				"aria-pressed": String(pressed),
				"data-pane": pane.id,
			},
			children: [paneIcon(pane), el("span", { class: "stripe-label", text: pane.label })],
		});
		// On the side edges the button is its icon; its name shows beside it.
		if (dock === "bottom") button.title = pane.label;
		else
			attachTip(
				button,
				() => button.getAttribute("aria-label") ?? pane.label,
				dock === "left" ? "right" : "left",
			);
		showBadge(button, pane);
		button.addEventListener("click", () => {
			if (options.reveal?.(pane.id) === true) return;
			options.update(togglePane(options.settings(), pane.id, options.available));
		});
		menuOn(button, pane.id);
		draggable(button, () => paneSource(pane.id));
		return button;
	}

	/**
	 * The bottom stripe shares the status bar: when its buttons do not fit,
	 * they show their icons only (their names stay in their tips), and past
	 * that the stripe scrolls rather than push the bar's end out of the window.
	 */
	let watchedBar: Element | null = null;
	const barWatcher = new ResizeObserver(() => fitBottomStripe());
	/** What does not fit even so: a menu of the buttons out of view. */
	const more = el("button", {
		class: "stripe-more",
		attrs: {
			type: "button",
			"aria-label": t.morePanes,
			title: t.morePanes,
			"aria-haspopup": "menu",
			hidden: "",
		},
		children: [icon("chevron")],
	});
	more.addEventListener("click", () => {
		const stripe = views.bottom.stripe;
		const box = stripe.getBoundingClientRect();
		const hidden = [...stripe.querySelectorAll<HTMLButtonElement>(".stripe-button")].filter(
			(button) => {
				const each = button.getBoundingClientRect();
				return each.left < box.left - 1 || each.right > box.right + 1;
			},
		);
		const at = more.getBoundingClientRect();
		openMenu(
			hidden.map((button) => [
				button.getAttribute("aria-label") ?? "",
				() => {
					button.scrollIntoView({ block: "nearest", inline: "nearest" });
					button.click();
				},
			]),
			at.left,
			at.top - 4 - 30 * hidden.length,
			false,
		);
	});
	views.bottom.stripe.addEventListener(
		"wheel",
		(event) => {
			const stripe = views.bottom.stripe;
			if (stripe.scrollWidth <= stripe.clientWidth || event.deltaY === 0) return;
			stripe.scrollLeft += event.deltaY;
			event.preventDefault();
		},
		{ passive: false },
	);
	function fitBottomStripe(): void {
		const stripe = views.bottom.stripe;
		const bar = stripe.parentElement;
		if (bar !== watchedBar) {
			if (watchedBar !== null) barWatcher.unobserve(watchedBar);
			if (bar !== null) barWatcher.observe(bar);
			watchedBar = bar;
		}
		delete stripe.dataset.compact;
		delete stripe.dataset.scroll;
		more.hidden = true;
		if (stripe.hidden || bar === null) return;
		if (more.parentElement !== bar) stripe.after(more);
		// The word counts give way by being cut; the buttons' names before them.
		const tight = (): boolean =>
			bar.scrollWidth > bar.clientWidth + 1 ||
			[...bar.querySelectorAll<HTMLElement>(".status-counts")].some(
				(counts) => counts.scrollWidth > counts.clientWidth + 1,
			);
		if (!tight()) return;
		stripe.dataset.compact = "";
		if (!tight()) return;
		stripe.dataset.scroll = "";
		more.hidden = stripe.scrollWidth <= stripe.clientWidth + 1;
	}

	function apply(): void {
		const settings = options.settings();
		for (const dock of DOCKS) {
			const view = views[dock];
			const panes = panesIn(settings, dock, options.available);
			const active = shownPane(settings, dock, options.available);
			const open = dockState(settings, dock).open && active !== null;
			view.element.hidden = !open;
			if (open) showSize(dock, fit(dock, dockState(settings, dock).size));
			const shown = active === null ? undefined : entries.get(active);
			view.title.replaceChildren(
				...(shown === undefined
					? []
					: [paneIcon(shown), el("h2", { text: shown.label, attrs: { "data-pane": shown.id } })]),
			);
			for (const id of panes) {
				const pane = entries.get(id) as DockPane;
				if (pane.element.parentElement !== view.body) view.body.append(pane.element);
				pane.element.hidden = id !== active;
			}
			// The side panel's button after the panes', on the side it is on.
			const side = options.side?.place() === dock ? options.side.button : null;
			view.stripe.replaceChildren(
				...panes.map((id) =>
					stripeButton(entries.get(id) as DockPane, open && id === active, dock),
				),
				...(side === null ? [] : [side]),
			);
			view.stripe.hidden = panes.length === 0 && side === null;
		}
		// Once the stripe is in the status bar, at the first layout.
		requestAnimationFrame(fitBottomStripe);
		// What is not in a dock (hidden, or not set up) is not shown anywhere.
		for (const id of entries.keys()) {
			const place = placeOf(settings.panePlaces, id);
			if (place === "hidden" || !options.available(id)) {
				const pane = entries.get(id);
				if (pane !== undefined) pane.element.hidden = true;
			}
		}
	}

	return {
		elements: {
			left: views.left.element,
			right: views.right.element,
			bottom: views.bottom.element,
		},
		stripes: { left: views.left.stripe, right: views.right.stripe, bottom: views.bottom.stripe },
		apply,
		setExtensionPanes(panes) {
			const wanted = new Set(panes.map((pane) => pane.id));
			for (const [id, pane] of entries) {
				if (
					isExtensionPane(id) &&
					(!wanted.has(id) || pane.element !== panes.find((each) => each.id === id)?.element)
				) {
					pane.element.remove();
					entries.delete(id);
				}
			}
			for (const pane of panes) entries.set(pane.id, pane);
			apply();
		},
		refreshBadges() {
			for (const dock of DOCKS) {
				for (const button of views[dock].stripe.querySelectorAll<HTMLButtonElement>(
					".stripe-button",
				)) {
					const pane = entries.get(button.dataset.pane as ToolPane);
					if (pane !== undefined) showBadge(button, pane);
				}
			}
		},
		shown: () =>
			new Set(
				knownPanes(options.settings().panePlaces).filter((pane) =>
					isPaneShown(options.settings(), pane, options.available),
				),
			),
	};
}
