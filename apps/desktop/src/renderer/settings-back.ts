import { el } from "./dom.js";
import { icon } from "./icons.js";

/** The way back from one entry's own settings (a mode, an MCP server) to the list of them. */
export function backButton(label: string, run: () => void): HTMLButtonElement {
	const button = el("button", {
		class: "settings-back",
		attrs: { type: "button" },
		children: [icon("arrowDown"), label],
	});
	button.addEventListener("click", run);
	return button;
}

/** Scrolls Settings to its top: what is shown now is another list or another entry. */
export const toPageTop = (from: Element): void =>
	from.closest(".settings-main")?.scrollTo({ top: 0 });
