import { el } from "./dom.js";
import { type IconName, icon } from "./icons.js";

/** The head every dialog has: its name, what goes beside it, and × at the end. */
export function dialogHead(options: {
	readonly title: string | HTMLElement;
	readonly close: HTMLButtonElement;
	readonly icon?: IconName;
	readonly note?: HTMLElement;
	readonly extras?: readonly HTMLElement[];
}): HTMLElement {
	const title =
		typeof options.title === "string" ? el("h2", { text: options.title }) : options.title;
	title.classList.add("dialog-title");
	options.note?.classList.add("dialog-note");
	return el("div", {
		class: "dialog-head",
		children: [
			...(options.icon === undefined ? [] : [icon(options.icon)]),
			el("div", {
				class: "dialog-heading",
				children: [title, ...(options.note === undefined ? [] : [options.note])],
			}),
			...(options.extras ?? []),
			options.close,
		],
	});
}

/** Adds an entry to the list above it: the same button under every list. */
export function addButton(label: string, run: () => void): HTMLButtonElement {
	const button = el("button", {
		class: "button add",
		attrs: { type: "button" },
		children: [icon("plus"), label],
	});
	button.addEventListener("click", run);
	return button;
}

export function closeButton(label: string, run?: () => void): HTMLButtonElement {
	const button = el("button", {
		class: "icon-button",
		attrs: { type: "button", "aria-label": label, title: label },
		children: [icon("close")],
	});
	if (run !== undefined) button.addEventListener("click", run);
	return button;
}
