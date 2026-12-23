/**
 * What an agent does, as it does it, in a team's live view: its words as
 * it writes them, its tools, its commands with what they print, and the
 * files it changes. It adds to what is shown and never draws it again, so
 * an opened output stays open and a scrolled one stays where it is.
 */
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { ActivityEntry, ActivityLog, StepKind } from "../shared/team-activity.js";
import { spokenText, stepKind } from "../shared/team-activity.js";
import { el } from "./dom.js";
import type { IconName } from "./icons.js";
import { icon } from "./icons.js";

export const STEP_ICONS: Readonly<Record<StepKind, IconName>> = {
	read: "file",
	search: "find",
	command: "terminal",
	edit: "pencil",
	ask: "noteQuestion",
	web: "link",
	plan: "taskList",
	tool: "wand",
};

export type StepLabel = (tool: string, detail: string) => string;

/** What an entry is, in a line; a text's is its own words. */
export function entryLabel(t: Strings, step: StepLabel, entry: ActivityEntry): string {
	const { activity } = entry;
	if (activity.kind === "step") return step(activity.tool, activity.detail);
	if (activity.kind === "edit") return format(t.teamLiveEdited, activity.path);
	if (activity.kind === "changed") return format(t.assistantChanged, activity.label);
	return spokenText(entry.text);
}

export function entryIcon(entry: ActivityEntry): IconName {
	const { activity } = entry;
	if (activity.kind === "step") return STEP_ICONS[stepKind(activity.tool)];
	return activity.kind === "text" ? "chats" : "pencil";
}

/** The lines a change adds and removes. */
export function changeSize(entry: ActivityEntry): HTMLElement[] {
	const { activity } = entry;
	if (activity.kind !== "edit") return [];
	return [
		el("span", { class: "team-live-added", text: `+${activity.added}` }),
		el("span", { class: "team-live-removed", text: `−${activity.removed}` }),
	];
}

export interface ActivityStream {
	readonly element: HTMLElement;
	update(log: ActivityLog | undefined, running: boolean): void;
}

export function createActivityStream(
	t: Strings,
	step: StepLabel,
	clock: (at: number) => string,
): ActivityStream {
	const element = el("ol", { class: "team-live-stream" });
	const idle = el("li", { class: "team-live-idle", text: t.teamLiveThinking });
	const shown = new Map<ActivityEntry, { item: HTMLElement; text: HTMLElement; mark: string }>();
	let atEnd = true;
	element.addEventListener("scroll", () => {
		atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
	});

	function draw(entry: ActivityEntry): { item: HTMLElement; text: HTMLElement; mark: string } {
		const { activity } = entry;
		const text = el("span", { class: "team-live-line-text" });
		const item = el("li", {
			class: `team-live-line ${entry.kind}`,
			children:
				entry.kind === "text"
					? [text]
					: [
							icon(entryIcon(entry)),
							text,
							...changeSize(entry),
							el("time", { text: clock(entry.at) }),
						],
		});
		if (entry.kind !== "text") text.textContent = entryLabel(t, step, entry);
		if (activity.kind === "step") {
			const more = [
				activity.reason,
				// One the line above says whole is not said again.
				activity.command === undefined || text.textContent.includes(activity.command)
					? ""
					: `$ ${activity.command}`,
			]
				.filter((part) => part !== undefined && part !== "")
				.join("\n");
			if (more !== "") item.append(el("code", { class: "team-live-command", text: more }));
		}
		if (activity.kind === "edit" && activity.summary !== "")
			item.append(el("span", { class: "team-live-line-note", text: activity.summary }));
		return { item, text, mark: "" };
	}

	return {
		element,
		update(log, running) {
			const entries = log?.entries ?? [];
			const present = new Set(entries);
			for (const [entry, view] of shown) {
				if (present.has(entry)) continue;
				view.item.remove();
				shown.delete(entry);
			}
			for (const entry of entries) {
				let view = shown.get(entry);
				if (view === undefined) {
					view = draw(entry);
					shown.set(entry, view);
					element.append(view.item);
				}
				const mark = `${entry.text.length}:${entry.output === undefined ? "" : "out"}`;
				if (mark === view.mark) continue;
				view.mark = mark;
				if (entry.kind === "text") {
					const words = spokenText(entry.text);
					view.text.textContent = words;
					view.item.hidden = words === "";
				}
				if (entry.output !== undefined) {
					const { text, failed, code } = entry.output;
					view.item.classList.toggle("failed", failed);
					const ended =
						code === undefined || code === null ? "" : ` · ${format(t.teamLiveExit, code)}`;
					const output = el("details", {
						class: "team-live-output",
						children: [
							el("summary", { text: `${t.teamLiveOutput}${ended}` }),
							el("pre", { text: text.trim() === "" ? "—" : text }),
						],
					});
					output.open = failed;
					view.item.append(output);
				}
			}
			const last = entries.at(-1);
			for (const [entry, view] of shown)
				view.item.classList.toggle("now", running && entry === last);
			if (running && entries.length === 0) element.append(idle);
			else idle.remove();
			if (atEnd) element.scrollTop = element.scrollHeight;
		},
	};
}
