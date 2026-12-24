function circle(x: number, y: number, r: number): string {
	return `M${x - r} ${y}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`;
}

const MAGNIFIER = [circle(11, 11, 6.5), "m20 20-4.4-4.4"];
const LINES = ["M11 6h10", "M11 12h10", "M11 18h10"];
const PAGE = ["M6 3h8l4 4v14H6z", "M14 3v4h4"];
const FRAME = "M4 5h16v14H4z";
const SHIELD = "M12 3 19 6v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z";
const BRACES = [
	"M9 4c-2 0-3 1-3 3v2.5c0 1.4-.8 2.5-2 2.5 1.2 0 2 1.1 2 2.5V17c0 2 1 3 3 3",
	"M15 4c2 0 3 1 3 3v2.5c0 1.4.8 2.5 2 2.5-1.2 0-2 1.1-2 2.5V17c0 2-1 3-3 3",
];

// 24×24 grid, stroke only, `currentColor`.
const PATHS = {
	new: [...PAGE, "M12 11v6", "M9 14h6"],
	extension: ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M17 13v8", "M13 17h8"],
	open: ["M3 6h6l2 2h10v11H3z"],
	file: PAGE,
	refresh: ["M20 12a8 8 0 1 1-2.34-5.66", "M20 4v5h-5"],
	shield: [SHIELD],
	shieldCheck: [SHIELD, "m9 12 2 2 4-4"],
	shieldAlert: [SHIELD, "M12 8v4.5", "M12 16h.01"],
	star: ["m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"],
	pin: ["M9 3.5h6l-1 5.5 3 3V14H7v-2l3-3z", "M12 14v6.5"],
	save: ["M5 3h11l3 3v15H5z", "M8 3v5h7V3", "M8 21v-7h8v7"],
	undo: ["M9 14 4 9l5-5", "M4 9h10a6 6 0 0 1 0 12h-3"],
	note: ["M20 15a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z", "M8 9h8", "M8 13h5"],
	noteNew: [
		"M20 15a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z",
		"M12 7.5v6",
		"M9 10.5h6",
	],
	noteQuestion: [
		circle(12, 12, 9),
		"M9.4 9.3a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.4-2.6 2.4",
		"M12 16.6h.01",
	],
	noteAttention: [
		"M10.3 4.1 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.1a2 2 0 0 0-3.4 0z",
		"M12 9.5v4",
		"M12 17h.01",
	],
	noteLater: [circle(12, 12, 9), "M12 7v5l3.2 2"],
	notePrevious: ["M12 19V5", "m6 11 6-6 6 6"],
	noteNext: ["M12 5v14", "m6 13 6 6 6-6"],
	trash: ["M4 7h16", "M9 7V4.5h6V7", "M6.5 7l1 13h9l1-13", "M10 11v5", "M14 11v5"],
	diff: [
		"M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z",
		"M14 3v6h6",
		"M9 12h6",
		"M12 9v6",
		"M9 18h6",
	],
	redo: ["m15 14 5-5-5-5", "M20 9H10a6 6 0 0 0 0 12h3"],
	paste: ["M9 3h6v4H9z", "M9 5H6v16h12V5h-3"],
	cut: [circle(6, 6, 2.5), circle(6, 18, 2.5), "M8 7.5 20 19", "M8 16.5 20 5"],
	copy: ["M9 9h11v11H9z", "M5 15H4V4h11v1"],
	code: ["m8 8-4 4 4 4", "m16 8 4 4-4 4", "m13.5 6-3 12"],
	link: [
		"M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1",
		"M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
	],
	bulletList: [
		circle(4.5, 6, 1),
		circle(4.5, 12, 1),
		circle(4.5, 18, 1),
		"M9 6h11",
		"M9 12h11",
		"M9 18h11",
	],
	orderedList: [
		"M10 6h10",
		"M10 12h10",
		"M10 18h10",
		"M4 5l1.5-1v4",
		"M3.5 14.5c0-1.2 2.5-1.2 2.5 0 0 1-2.5 2-2.5 3.5H6",
	],
	taskList: ["M3.5 4.5h5v5h-5z", "m5 7 .9.9L7.5 6", "M3.5 14.5h5v5h-5z", "M12 7h8.5", "M12 17h8.5"],
	outdent: [...LINES, "m7 9-3 3 3 3"],
	mergeBlocks: ["M4 12h16", "M12 3v5", "m9 6 3 3 3-3", "M12 21v-5", "m9 18 3-3 3 3"],
	indent: [...LINES, "m4 9 3 3-3 3"],
	find: MAGNIFIER,
	replace: ["M4 8h13", "m14 5 3 3-3 3", "M20 16H7", "m10 13-3 3 3 3"],
	image: [FRAME, circle(9, 10, 1.5), "m4 17 5-4.5 4 3.5 3-2.5 4 3.5"],
	table: [FRAME, "M4 10h16", "M4 14.5h16", "M9.5 5v14", "M14.5 5v14"],
	divider: ["M3 12h18", "M7 7h10", "M7 17h10"],
	codeBlock: [FRAME, "m10 10-2 2 2 2", "m14 10 2 2-2 2"],
	quote: ["M10 8H6v5h3c0 2-1 3-3 3", "M18 8h-4v5h3c0 2-1 3-3 3"],
	word: [...PAGE, "m8.5 12 1.2 5 2.3-4 2.3 4 1.2-5"],
	confluence: [
		"M4 16.5c2.5-4 6-5.5 10-3.5l5 2.5-1.6 3.4-4.6-2.2c-2.4-1.1-4.5-.3-6.2 2.3z",
		"M20 7.5c-2.5 4-6 5.5-10 3.5L5 8.5l1.6-3.4 4.6 2.2c2.4 1.1 4.5.3 6.2-2.3z",
	],
	navigation: [FRAME, "M9.5 5v14", "M6 9h1.5", "M6 12h1.5"],
	source: ["M3 6h18v12H3z", "M6.5 15V9l2.5 3 2.5-3v6", "M17 9v5.5", "m14.8 12.5 2.2 2.5 2.2-2.5"],
	readOnly: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
	focus: ["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"],
	zoomOut: [...MAGNIFIER, "M8.5 11h5"],
	zoomIn: [...MAGNIFIER, "M8.5 11h5", "M11 8.5v5"],
	formula: ["M18 5H7l6 7-6 7h11"],
	split: ["M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M12 4v16"],
	fullWidth: ["M3 5v14", "M21 5v14", "M7 12h10", "m10 9-3 3 3 3", "m14 9 3 3-3 3"],
	lineSpacing: [
		"M10 6h10",
		"M10 12h10",
		"M10 18h10",
		"M5.5 4v16",
		"m3 6.5 2.5-2.5L8 6.5",
		"m3 17.5 2.5 2.5L8 17.5",
	],
	lineNumbers: [
		"m4 5.5 1.5-1v4",
		"M4 11h2.5l-2.5 3h2.5",
		"M4 17h2.5l-1.2 1.5a1.2 1.2 0 1 1-1.3 1.6",
		"M10 6h10",
		"M10 12.5h10",
		"M10 19h10",
	],
	themeLight: [
		circle(12, 12, 4),
		"M12 2.5v2",
		"M12 19.5v2",
		"M2.5 12h2",
		"M19.5 12h2",
		"m5.3 5.3 1.4 1.4",
		"m17.3 17.3 1.4 1.4",
		"m5.3 18.7 1.4-1.4",
		"m17.3 6.7 1.4-1.4",
	],
	themeDark: ["M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"],
	themeSystem: ["M3 5h18v11H3z", "M8.5 20h7", "M12 16v4"],
	spellCheck: ["m4 15 3.5-9 3.5 9", "M5.2 12h4.6", "m13 16 3 3 5.5-6.5"],
	autoSave: [
		"M20 12a8 8 0 0 1-13.5 5.8",
		"M4 12a8 8 0 0 1 13.5-5.8",
		"M17.5 2.5v3.7h-3.7",
		"M6.5 21.5v-3.7h3.7",
	],
	rowAbove: ["M4 12h16v8H4z", "M12 3v6", "M9 6h6"],
	rowBelow: ["M4 4h16v8H4z", "M12 15v6", "M9 18h6"],
	deleteRow: ["M4 8h16v8H4z", "m9.5 10 5 4", "m14.5 10-5 4"],
	columnLeft: ["M12 4h8v16h-8z", "M3 12h6", "M6 9v6"],
	columnRight: ["M4 4h8v16H4z", "M15 12h6", "M18 9v6"],
	deleteColumn: ["M8 4h8v16H8z", "m10 9.5 4 5", "m14 9.5-4 5"],
	alignLeft: ["M4 6h16", "M4 12h10", "M4 18h13"],
	alignCenter: ["M4 6h16", "M7 12h10", "M5.5 18h13"],
	alignRight: ["M4 6h16", "M10 12h10", "M7 18h13"],
	deleteTable: [FRAME, "m9 9 6 6", "m15 9-6 6"],
	columnNarrow: ["M9 5v14", "M15 5v14", "M2 12h4", "m4 10 2 2-2 2", "M22 12h-4", "m20 10-2 2 2 2"],
	columnWiden: ["M10 5v14", "M14 5v14", "M7 12H2", "m4 10-2 2 2 2", "M17 12h5", "m20 10 2 2-2 2"],
	columnAuto: ["M5 5v14", "M19 5v14", "M8 12h8", "m10 10-2 2 2 2", "m14 10 2 2-2 2"],
	sortAscending: ["M7 5v14", "m4 16 3 3 3-3", "M13 7h3", "M13 12h5", "M13 17h7"],
	sortDescending: ["M7 5v14", "m4 16 3 3 3-3", "M13 7h7", "M13 12h5", "M13 17h3"],
	braces: BRACES,
	bracesAll: [...BRACES, "M10.5 9.5h3", "M10.5 12h3", "M10.5 14.5h3"],
	close: ["m6 6 12 12", "m18 6-12 12"],
	plus: ["M12 5v14", "M5 12h14"],
	assistant: [
		"M11 3.5 12.9 8.6 18 10.5 12.9 12.4 11 17.5 9.1 12.4 4 10.5 9.1 8.6z",
		"M18.5 15 19.3 17.2 21.5 18 19.3 18.8 18.5 21 17.7 18.8 15.5 18 17.7 17.2z",
	],
	settings: [
		"M10.27 4.8 10.87 2.8h2.26l.6 2a7.4 7.4 0 0 1 2.14.89l1.84-1.01 1.6 1.6-1.01 1.84a7.4 7.4 0 0 1 .89 2.14l2 .6v2.26l-2 .6a7.4 7.4 0 0 1-.89 2.14l1.01 1.84-1.6 1.6-1.84-1.01a7.4 7.4 0 0 1-2.14.89l-.6 2h-2.26l-.6-2a7.4 7.4 0 0 1-2.14-.89l-1.84 1.01-1.6-1.6 1.01-1.84a7.4 7.4 0 0 1-.89-2.14l-2-.6v-2.26l2-.6a7.4 7.4 0 0 1 .89-2.14L4.68 6.29l1.6-1.6 1.84 1.01a7.4 7.4 0 0 1 2.14-.89z",
		circle(12, 12, 3),
	],
	ticket: [
		"M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z",
		"M14.5 7v2",
		"M14.5 11v2",
		"M14.5 15v2",
	],
	gauge: ["M4.5 17a8.5 8.5 0 1 1 15 0", "m12 13 3.5-4.5", circle(12, 13.5, 1.2)],
	chats: ["M4 5h12v8H8l-4 3z", "M8 16v1h8l4 3V9h-4"],
	environment: [
		circle(12, 12, 8.5),
		"M3.5 12h17",
		"M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5",
		"M12 3.5C9.4 5.9 8.2 8.7 8.2 12s1.2 6.1 3.8 8.5",
	],
	key: [circle(8, 15, 4), "m11 12 8.5-8.5", "m16 7 3 3", "m14 9 2 2"],
	team: [
		circle(9, 8, 3),
		"M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6",
		circle(17, 9, 2.5),
		"M16 14.2c2.8.2 5 2.6 5 5.8",
	],
	send: ["M4 12 20 4l-5 16-4-7z", "m11 13 9-9"],
	stop: ["M7 7h10v10H7z"],
	pencil: ["M4 20h4L19 9l-4-4L4 16z", "m13.5 6.5 4 4"],
	target: [circle(12, 12, 7), circle(12, 12, 2.5), "M12 2v3", "M12 19v3", "M2 12h3", "M19 12h3"],
	collapse: ["m8 4 4 4 4-4", "m8 20 4-4 4 4", "M4 12h16"],
	filter: ["M4 5h16l-6 8v6l-4-2v-4z"],
	check: ["m5 12.5 4.5 4.5L19 7"],
	arrowUp: ["M12 19V5", "m6 11 6-6 6 6"],
	arrowLeft: ["M19 12H5", "m11 6-6 6 6 6"],
	arrowRight: ["M5 12h14", "m13 6 6 6-6 6"],
	arrowBoth: ["M4 12h16", "m9 7-5 5 5 5", "m15 7 5 5-5 5"],
	line: ["M4 12h16"],
	dashed: ["M3 12h4", "M10 12h4", "M17 12h4"],
	fit: ["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"],
	lock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
	more: [circle(6, 12, 0.6), circle(12, 12, 0.6), circle(18, 12, 0.6)],
	arrowDown: ["M12 5v14", "m6 13 6 6 6-6"],
	wand: ["m4 20 11-11", "m13 7 2-2 4 4-2 2", "M6 4v3M4.5 5.5h3", "M19 15v3M17.5 16.5h3"],
	diagram: ["M3 3h7v5H3z", "M14 16h7v5h-7z", "M17.5 7l3 3-3 3-3-3z", "M6.5 8v5.5H14", "M17.5 13v3"],
	attachments: ["M4 4h7l2 2h7v14H4z", "M8 11h8", "M8 15h5"],
	chevron: ["m9.5 6 6 6-6 6"],
	terminal: ["M3 5h18v14H3z", "m7 10 3 2-3 2", "M12 15h5"],
	folderOpen: ["M3 18V6h6l2 2h8v2", "M3 18l3-8h16l-3 8z"],
	folderNew: ["M3 6h6l2 2h10v11H3z", "M12 11v6", "M9 14h6"],
	collapseAll: ["M5 4h14", "m8 13 4-4 4 4", "m8 19 4-4 4 4"],
	pdf: [...PAGE, "M8.5 17v-4h1.5a1.2 1.2 0 0 1 0 2.4H8.5", "M13 13v4h1a2 2 0 0 0 0-4z"],
	sheet: [...PAGE, "M8 11h8v7H8z", "M8 14.5h8", "M12 11v7"],
	archive: [...PAGE, "M11 3v2h2v2h-2v2h2v2h-2"],
	branch: [
		circle(6, 5, 2),
		circle(6, 19, 2),
		circle(18, 7, 2),
		"M6 7v10",
		"M18 9c0 5-6 4-11.2 8.4",
	],
	gitPull: ["M12 4v11", "m7 10 5 5 5-5", "M5 20h14"],
	gitPush: ["M12 16V5", "m7 10 5-5 5 5", "M5 20h14"],
	clock: [circle(12, 12, 8.5), "M12 7.5V12l3 2"],
	calendar: ["M4 6h16v14H4z", "M4 10h16", "M8 3.5v4", "M16 3.5v4"],
	// Jira's issue types, drawn white on their colour.
	typeBug: [
		circle(12, 13.5, 4.5),
		"M12 9v9",
		"M7.5 13.5H4",
		"M20 13.5h-3.5",
		"m8.5 5.5 1.8 3",
		"m15.5 5.5-1.8 3",
	],
	typeStory: ["M7 4h10v16l-5-4-5 4z"],
	typeTask: ["m5.5 12.5 4 4 9-9.5"],
	typeSubtask: ["M4.5 4.5h8v8h-8z", "M11.5 11.5h8v8h-8z"],
	typeEpic: ["M13.5 3 6 13.5h6L10.5 21 18 10.5h-6z"],
	typeFeature: ["M12 5v14", "M5 12h14"],
	typeImprovement: ["M12 19V5", "m6 11 6-6 6 6"],
	typeOther: [circle(12, 12, 4)],
	attach: [
		"M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4l7.5-7.5",
	],
} as const satisfies Record<string, readonly string[]>;

const LETTERS = {
	bold: "B",
	italic: "I",
	strikethrough: "S",
	textColor: "A",
	changeCase: "Aa",
} as const;

export type IconName = keyof typeof PATHS | keyof typeof LETTERS;

/** Every icon's name, to tell a name made at run time (a command's) from a missing one. */
export const iconNames: ReadonlySet<string> = new Set([
	...Object.keys(PATHS),
	...Object.keys(LETTERS),
]);

const SVG_NS = "http://www.w3.org/2000/svg";

/** Decorative: the accessible name comes from the button. Drawn by name, or from path data. */
export function icon(name: IconName | readonly string[]): Element {
	if (typeof name === "string" && name in LETTERS) {
		const letter = document.createElement("span");
		letter.className = `icon icon-letter icon-${name}`;
		letter.textContent = LETTERS[name as keyof typeof LETTERS];
		letter.setAttribute("aria-hidden", "true");
		return letter;
	}

	const svg = document.createElementNS(SVG_NS, "svg");
	svg.setAttribute("class", "icon");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("focusable", "false");
	for (const d of typeof name === "string" ? PATHS[name as keyof typeof PATHS] : name) {
		const path = document.createElementNS(SVG_NS, "path");
		path.setAttribute("d", d);
		svg.append(path);
	}
	return svg;
}
