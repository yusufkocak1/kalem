import { describe, expect, it } from "vitest";
import type { Settings } from "./bridge.js";
import { DEFAULT_SETTINGS } from "./bridge.js";
import {
	clampDockSize,
	dockState,
	dropDock,
	isExtensionPane,
	isPaneShown,
	isToolPane,
	knownPanes,
	movePane,
	oneOnEachSide,
	panesIn,
	parsePaneOrder,
	parsePanePlaces,
	placePane,
	placesFor,
	revealPane,
	shownPane,
	splitExtensionPane,
	togglePane,
} from "./panes.js";

const all = () => true;
/** Confluence and Jira are not set up. */
const local = (pane: string) => pane !== "confluence" && pane !== "jira";
const apply = (settings: Settings, patch: Partial<Settings>): Settings => ({
	...settings,
	...patch,
});

describe("panes in docks", () => {
	it("keeps every pane in the left dock by default, the navigation pane of before", () => {
		const settings = DEFAULT_SETTINGS;
		expect(panesIn(settings, "left", all)).toEqual(["outline", "files", "confluence", "jira"]);
		expect(panesIn(settings, "left", local)).toEqual(["outline", "files"]);
		expect(dockState(settings, "left")).toEqual({ open: true, pane: "outline", size: 248 });
		expect(isPaneShown(settings, "outline", all)).toBe(true);
	});

	it("leaves out the panes that are not set up, and shows the dock's first one instead", () => {
		const settings = apply(DEFAULT_SETTINGS, { sidePane: "jira" });
		expect(shownPane(settings, "left", all)).toBe("jira");
		expect(shownPane(settings, "left", local)).toBe("outline");
		expect(isPaneShown(settings, "jira", local)).toBe(false);
	});

	it("moves a pane to another dock and shows it there, or hides it", () => {
		let settings = apply(DEFAULT_SETTINGS, movePane(DEFAULT_SETTINGS, "jira", "right"));
		expect(settings.panePlaces.jira).toBe("right");
		expect(dockState(settings, "right")).toMatchObject({ open: true, pane: "jira" });
		expect(isPaneShown(settings, "jira", all)).toBe(true);
		settings = apply(settings, movePane(settings, "outline", "bottom"));
		expect(dockState(settings, "bottom")).toMatchObject({ open: true, pane: "outline" });
		expect(shownPane(settings, "left", all)).toBe("files");
		settings = apply(settings, movePane(settings, "files", "hidden"));
		expect(panesIn(settings, "left", all)).toEqual(["confluence"]);
		expect(shownPane(settings, "bottom", local)).toBe("outline");
		// The notes are in the right dock from the start.
		expect(shownPane(settings, "right", local)).toBe("notes");
	});

	it("keeps the notes beside the page: left or right, never at the bottom", () => {
		expect(placesFor("notes")).toEqual(["left", "right", "hidden"]);
		expect(placesFor("files")).toContain("bottom");
		expect(movePane(DEFAULT_SETTINGS, "notes", "bottom")).toEqual({});
		expect(movePane(DEFAULT_SETTINGS, "notes", "left")).toMatchObject({
			navigation: true,
			sidePane: "notes",
		});
		expect(parsePanePlaces({ notes: "bottom" }).notes).toBe("right");
		// Hidden, it comes back on the right.
		const hidden = apply(DEFAULT_SETTINGS, movePane(DEFAULT_SETTINGS, "notes", "hidden"));
		expect(apply(hidden, revealPane(hidden, "notes"))).toMatchObject({
			rightDock: true,
			rightPane: "notes",
		});
	});

	it("brings a pane into view, a hidden one in the left dock", () => {
		const hidden = apply(DEFAULT_SETTINGS, {
			navigation: false,
			panePlaces: { ...DEFAULT_SETTINGS.panePlaces, files: "hidden" },
		});
		const shown = apply(hidden, revealPane(hidden, "files"));
		expect(shown.panePlaces.files).toBe("left");
		expect(shown).toMatchObject({ navigation: true, sidePane: "files" });
	});

	it("toggles a dock from its stripe button", () => {
		const right = apply(DEFAULT_SETTINGS, movePane(DEFAULT_SETTINGS, "files", "right"));
		const closed = apply(right, togglePane(right, "files", all));
		expect(closed.rightDock).toBe(false);
		const open = apply(closed, togglePane(closed, "files", all));
		expect(open).toMatchObject({ rightDock: true, rightPane: "files" });
	});

	it("reads hand-edited places and sizes", () => {
		expect(parsePanePlaces({ jira: "bottom", files: "top", nope: "left" })).toEqual({
			outline: "left",
			files: "left",
			confluence: "left",
			jira: "bottom",
			notes: "right",
		});
		expect(parsePanePlaces(null).outline).toBe("left");
		expect(clampDockSize(5000, 240)).toBe(900);
		expect(clampDockSize("x", 240)).toBe(240);
	});
});

describe("one panel open on each side, the assistant's too", () => {
	// The notes are in the right dock by default, as the assistant is.
	const notesOpen: Settings = { ...DEFAULT_SETTINGS, rightDock: true, rightPane: "notes" };
	const assistantOpen: Settings = { ...DEFAULT_SETTINGS, assistant: true, rightDock: false };

	it("closes the dock when the assistant opens on its side", () => {
		expect(oneOnEachSide(notesOpen, { assistant: true })).toEqual({
			assistant: true,
			rightDock: false,
		});
	});

	it("closes the assistant when a pane opens on its side", () => {
		const patch = togglePane(assistantOpen, "notes", all);
		expect(oneOnEachSide(assistantOpen, patch)).toEqual({ ...patch, assistant: false });
	});

	it("closes the assistant when a pane is moved to its side and shown there", () => {
		const patch = movePane(assistantOpen, "outline", "right");
		expect(oneOnEachSide(assistantOpen, patch)).toMatchObject({ assistant: false });
	});

	it("closes the dock the assistant is moved onto, open", () => {
		const both: Settings = { ...assistantOpen, navigation: true, sidePane: "outline" };
		expect(oneOnEachSide(both, { assistantPlace: "left" })).toEqual({
			assistantPlace: "left",
			navigation: false,
		});
	});

	it("leaves the other sides alone", () => {
		const left: Settings = { ...assistantOpen, navigation: true };
		expect(oneOnEachSide(left, { assistant: true })).toEqual({ assistant: true });
		expect(oneOnEachSide(assistantOpen, revealPane(assistantOpen, "outline"))).not.toHaveProperty(
			"assistant",
		);
	});

	it("changes nothing for a change that opens, closes or moves no panel", () => {
		const both: Settings = { ...notesOpen, assistant: true };
		expect(oneOnEachSide(both, { zoom: 120 })).toEqual({ zoom: 120 });
	});

	it("does not count a dock with nothing in it", () => {
		const empty: Settings = {
			...notesOpen,
			panePlaces: { ...notesOpen.panePlaces, notes: "hidden" },
		};
		expect(oneOnEachSide(empty, { assistant: true })).toEqual({ assistant: true });
	});
});

describe("an extension's panes", () => {
	const graylog = "ext:acme.graylog/search" as const;

	it("are told by their id", () => {
		expect(isExtensionPane(graylog)).toBe(true);
		expect(isToolPane(graylog)).toBe(true);
		expect(isExtensionPane("ext:../x")).toBe(false);
		expect(isExtensionPane("outline")).toBe(false);
		expect(splitExtensionPane(graylog)).toEqual({ extension: "acme.graylog", pane: "search" });
	});

	it("keep their place, dock as Kalem's do, and are hidden until placed", () => {
		const places = parsePanePlaces({
			jira: "bottom",
			[graylog]: "bottom",
			"ext:bad": "left",
			other: "left",
		});
		expect(knownPanes(places)).toEqual([
			"outline",
			"files",
			"confluence",
			"jira",
			"notes",
			graylog,
		]);
		const settings: Settings = { ...DEFAULT_SETTINGS, panePlaces: places };
		expect(panesIn(settings, "bottom", () => true)).toEqual(["jira", graylog]);
		expect(panesIn(settings, "bottom", (pane) => pane !== graylog)).toEqual(["jira"]);
		const shown = { ...settings, ...togglePane(settings, graylog, () => true) };
		expect(shownPane(shown, "bottom", () => true)).toBe(graylog);
		expect(isPaneShown(shown, graylog, () => true)).toBe(true);
		const other = "ext:acme.graylog/other" as const;
		expect(isPaneShown(settings, other, () => true)).toBe(false);
		expect(revealPane(settings, other).panePlaces?.[other]).toBe("left");
	});
});

describe("a pane dragged to a dock", () => {
	it("goes to the side or the bottom it is dropped near", () => {
		expect(dropDock(50, 300, 1000, 800)).toBe("left");
		expect(dropDock(950, 700, 1000, 800)).toBe("right");
		expect(dropDock(500, 700, 1000, 800)).toBe("bottom");
	});

	it("stays where it was when dropped in the middle", () => {
		expect(dropDock(500, 300, 1000, 800)).toBeNull();
		expect(dropDock(10, 10, 0, 0)).toBeNull();
	});
});

describe("the panes' order on an edge", () => {
	const left = (settings: Settings) => panesIn(settings, "left", all);

	it("is Kalem's own until the user drags one", () => {
		expect(left(DEFAULT_SETTINGS)).toEqual(["outline", "files", "confluence", "jira"]);
	});

	it("puts a pane before another on the same edge, or last", () => {
		const first = apply(DEFAULT_SETTINGS, placePane(DEFAULT_SETTINGS, "jira", "left", "outline"));
		expect(left(first)).toEqual(["jira", "outline", "files", "confluence"]);
		const last = apply(first, placePane(first, "jira", "left", null));
		expect(left(last)).toEqual(["outline", "files", "confluence", "jira"]);
		expect(last.panePlaces.jira).toBe("left");
	});

	it("moves a pane dropped among another edge's buttons there, and shows it", () => {
		const moved = apply(DEFAULT_SETTINGS, placePane(DEFAULT_SETTINGS, "files", "right", "notes"));
		expect(panesIn(moved, "right", all)).toEqual(["files", "notes"]);
		expect(moved.rightDock).toBe(true);
		expect(moved.rightPane).toBe("files");
	});

	it("does nothing where the pane cannot go, or dropped before itself", () => {
		expect(placePane(DEFAULT_SETTINGS, "notes", "bottom", null)).toEqual({});
		expect(placePane(DEFAULT_SETTINGS, "files", "left", "files")).toEqual({});
	});

	it("keeps only panes it knows, once each", () => {
		expect(parsePaneOrder(["jira", "jira", "nothing", 3, "ext:demo.ext/pane"])).toEqual([
			"jira",
			"ext:demo.ext/pane",
		]);
		expect(parsePaneOrder("jira")).toEqual([]);
	});
});
