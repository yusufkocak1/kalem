/**
 * A team at work, live: the playbook as a flow from the task to the
 * result, each role a node that lights up while it works, work flowing
 * along the edges as packets, sent back along an arc when a role asks for
 * changes; beside it what each agent does as it happens, the time and the
 * tokens. Under the flow each agent at work has a card with its words and
 * tools as they come, and a question to the user is asked there too. It
 * draws from the team board's events (`checks` with `graph`).
 */
import type { CheckProgress, TeamGraph, TeamMessage } from "../shared/claude.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { ActivityEntry, ActivityLog } from "../shared/team-activity.js";
import { LEAD_ROW, lastWords } from "../shared/team-activity.js";
import type { ApprovalRequest } from "../shared/tool-protocol.js";
import { el } from "./dom.js";
import type { IconName } from "./icons.js";
import { icon } from "./icons.js";
import type { ActivityStream, StepLabel } from "./team-live-stream.js";
import { changeSize, createActivityStream, entryIcon, entryLabel } from "./team-live-stream.js";

export interface TeamLiveState {
	readonly checks: readonly CheckProgress[];
	readonly graph: TeamGraph | undefined;
	/** What the agents said to each other, in order. */
	readonly messages: readonly TeamMessage[];
	/** Each board row's whole exchange: what it was asked, what it answered. */
	readonly transcripts: readonly (
		| { readonly prompt: string; readonly reply: string }
		| undefined
	)[];
	/** What each row's agent does, as it does it (`LEAD_ROW` for the lead). */
	readonly activity: ReadonlyMap<number, ActivityLog>;
	/** The questions that wait for the user. */
	readonly questions: readonly ApprovalRequest[];
	readonly done: boolean;
	/** The lead's summary, once it writes it. */
	readonly summary: string;
}

export interface TeamLive {
	update(state: TeamLiveState): void;
	close(): void;
}

export interface TeamLiveOptions {
	readonly lang: string;
	readonly first: TeamLiveState;
	/** What a tool does, in words. */
	readonly step: StepLabel;
	/** A question's card, answered as in the chat. */
	question(request: ApprovalRequest): HTMLElement;
	onClose(): void;
}

const SVG = "http://www.w3.org/2000/svg";
const NODE_W = 220;
const NODE_H = 158;
const GAP_X = 96;
const GAP_Y = 44;
const PAD = 70;
const END_R = 34;

function svg<K extends keyof SVGElementTagNameMap>(
	tag: K,
	attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
	const element = document.createElementNS(SVG, tag);
	for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
	return element;
}

interface Placed {
	readonly id: string;
	readonly x: number;
	readonly y: number;
}

/** Each node's column (the longest way to it) and row; the start and end beside them. */
function layout(graph: TeamGraph): {
	nodes: Map<string, Placed>;
	width: number;
	height: number;
	start: { x: number; y: number };
	end: { x: number; y: number };
} {
	const level = new Map<string, number>();
	const depth = (id: string, seen: Set<string> = new Set()): number => {
		const known = level.get(id);
		if (known !== undefined) return known;
		if (seen.has(id)) return 0;
		seen.add(id);
		const node = graph.nodes.find((each) => each.id === id);
		const value =
			node === undefined || node.after.length === 0
				? 0
				: Math.max(...node.after.map((each) => depth(each, seen) + 1));
		level.set(id, value);
		return value;
	};
	for (const node of graph.nodes) depth(node.id);
	const columns: string[][] = [];
	for (const node of graph.nodes) {
		const column = level.get(node.id) ?? 0;
		const list = columns[column] ?? [];
		list.push(node.id);
		columns[column] = list;
	}
	const rows = Math.max(1, ...columns.map((column) => column.length));
	const height = PAD * 2 + rows * NODE_H + (rows - 1) * GAP_Y + 40;
	const startX = PAD;
	const firstX = startX + END_R * 2 + GAP_X;
	const nodes = new Map<string, Placed>();
	columns.forEach((column, index) => {
		const total = column.length * NODE_H + (column.length - 1) * GAP_Y;
		const top = (height - total) / 2 + 20;
		column.forEach((id, row) => {
			nodes.set(id, {
				id,
				x: firstX + index * (NODE_W + GAP_X),
				y: top + row * (NODE_H + GAP_Y),
			});
		});
	});
	const endX = firstX + columns.length * (NODE_W + GAP_X);
	const middle = height / 2 + 20;
	return {
		nodes,
		width: endX + END_R * 2 + PAD,
		height,
		start: { x: startX + END_R, y: middle },
		end: { x: endX + END_R, y: middle },
	};
}

const curve = (x1: number, y1: number, x2: number, y2: number): string => {
	const bend = Math.max(40, (x2 - x1) / 2);
	return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
};

/** The arc a node sends work back along: over the nodes, from its top to the target's. */
const arc = (from: Placed, to: Placed): string => {
	const x1 = from.x + NODE_W / 2;
	const x2 = to.x + NODE_W / 2;
	const lift = Math.min(from.y, to.y) - 60 - Math.abs(x1 - x2) * 0.08;
	return `M ${x1} ${from.y} C ${x1} ${lift}, ${x2} ${lift}, ${x2} ${to.y}`;
};

const initials = (name: string): string =>
	name
		.split(/\s+/)
		.filter((part) => part !== "")
		.slice(0, 2)
		.map((part) => part.charAt(0))
		.join("")
		.toLocaleUpperCase(document.documentElement.lang || undefined);

const hue = (name: string): number => {
	let sum = 0;
	for (const char of name) sum = (sum * 31 + char.charCodeAt(0)) % 360;
	return sum;
};

const clock = (ms: number): string => {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function openTeamLive(t: Strings, options: TeamLiveOptions): TeamLive {
	const { lang, step: stepLabel, onClose } = options;
	let state = options.first;
	let graph: TeamGraph | undefined;
	let placed: ReturnType<typeof layout> | null = null;
	/** What each check was when last drawn, to tell what changed: a feed line, a packet. */
	const seen: { status: string }[] = [];
	const shownTokens = { value: 0 };
	let finished = false;

	const stage = el("div", { class: "team-live-stage" });
	const canvas = el("div", { class: "team-live-canvas" });
	stage.append(canvas);
	const edges = svg("svg", { class: "team-live-edges", "aria-hidden": "true" });
	const defs = svg("defs");
	defs.innerHTML =
		'<linearGradient id="team-live-flow" x1="0" x2="1"><stop offset="0" stop-color="#7c5cff"/><stop offset="1" stop-color="#22d3ee"/></linearGradient>' +
		'<filter id="team-live-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
		'<marker id="team-live-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="currentColor"/></marker>';
	edges.append(defs);
	canvas.append(edges);

	const title = el("h2", { class: "team-live-title" });
	const goal = el("p", { class: "team-live-goal" });
	const timer = el("span", { class: "team-live-number" });
	const tokens = el("span", { class: "team-live-number" });
	const progress = el("span", { class: "team-live-number" });
	const tools = el("span", { class: "team-live-number" });
	const commands = el("span", { class: "team-live-number" });
	const files = el("span", { class: "team-live-number" });
	const stat = (label: string, value: HTMLElement): HTMLElement =>
		el("div", {
			class: "team-live-stat",
			children: [value, el("span", { class: "team-live-label", text: label })],
		});
	const feed = el("ol", { class: "team-live-feed" });
	const result = el("div", { class: "team-live-result", attrs: { hidden: "" } });
	const talk = el("ol", { class: "team-live-talk", attrs: { "aria-live": "polite", hidden: "" } });
	const feedTab = el("button", {
		class: "team-live-tab",
		text: t.teamLiveFeed,
		attrs: { type: "button", role: "tab", "aria-selected": "true" },
	});
	const talkCount = el("span", { class: "team-live-tab-count", text: "0" });
	const talkTab = el("button", {
		class: "team-live-tab",
		children: [t.teamLiveTalk, talkCount],
		attrs: { type: "button", role: "tab", "aria-selected": "false" },
	});
	const showTab = (which: "feed" | "talk"): void => {
		feed.hidden = which !== "feed";
		talk.hidden = which !== "talk";
		feedTab.setAttribute("aria-selected", String(which === "feed"));
		talkTab.setAttribute("aria-selected", String(which === "talk"));
	};
	feedTab.addEventListener("click", () => showTab("feed"));
	talkTab.addEventListener("click", () => showTab("talk"));
	const tabs = el("div", {
		class: "team-live-tabs",
		attrs: { role: "tablist" },
		children: [feedTab, talkTab],
	});
	const dock = el("div", {
		class: "team-live-dock",
		attrs: { role: "region", "aria-label": t.teamLiveNow, hidden: "" },
	});
	/** A role's whole exchange, opened from its node. */
	const drawer = el("section", { class: "team-live-drawer", attrs: { hidden: "" } });
	const close = el("button", {
		class: "team-live-close",
		children: [icon("close")],
		attrs: { type: "button", "aria-label": t.teamLiveClose, title: t.teamLiveClose },
	});
	const side = el("aside", {
		class: "team-live-side",
		children: [
			el("div", { class: "team-live-kicker", text: t.teamLiveTitle }),
			title,
			goal,
			el("div", {
				class: "team-live-stats",
				children: [
					stat(t.teamLiveElapsed, timer),
					stat(t.teamLiveTokens, tokens),
					stat(t.teamLiveSteps, progress),
					stat(t.teamLiveTools, tools),
					stat(t.teamLiveCommands, commands),
					stat(t.teamLiveFiles, files),
				],
			}),
			tabs,
			feed,
			talk,
			result,
		],
	});
	const root = el("div", {
		class: "team-live",
		attrs: { role: "dialog", "aria-modal": "true", "aria-label": t.teamLiveTitle },
		children: [
			el("div", { class: "team-live-sky", attrs: { "aria-hidden": "true" } }),
			el("div", { class: "team-live-main", children: [stage, dock] }),
			side,
			drawer,
			close,
		],
	});
	document.body.append(root);
	requestAnimationFrame(() => root.classList.add("open"));

	const nodeViews = new Map<string, HTMLElement>();
	let startView: HTMLElement | null = null;
	let endView: HTMLElement | null = null;
	const edgeViews: { from: string; to: string; path: SVGPathElement; back: boolean }[] = [];

	function fit(): void {
		if (placed === null) return;
		const room = stage.getBoundingClientRect();
		const scale = Math.min(
			1.15,
			(room.width - 40) / placed.width,
			(room.height - 40) / placed.height,
		);
		canvas.style.width = `${placed.width}px`;
		canvas.style.height = `${placed.height}px`;
		canvas.style.transform = `translate(-50%, -50%) scale(${Math.max(0.35, scale)})`;
	}

	function build(next: TeamGraph): void {
		graph = next;
		placed = layout(next);
		const at = placed;
		edges.setAttribute("viewBox", `0 0 ${at.width} ${at.height}`);
		edges.setAttribute("width", String(at.width));
		edges.setAttribute("height", String(at.height));
		const path = (d: string, kind: string, from: string, to: string, back = false): void => {
			const element = svg("path", {
				d,
				class: `team-live-edge ${kind}`,
				"marker-end": "url(#team-live-arrow)",
			});
			edges.append(element);
			edgeViews.push({ from, to, path: element, back });
		};
		const ends = new Set(next.nodes.flatMap((node) => node.after));
		for (const node of next.nodes) {
			const to = at.nodes.get(node.id);
			if (to === undefined) continue;
			if (node.after.length === 0)
				path(
					curve(at.start.x + END_R, at.start.y, to.x, to.y + NODE_H / 2),
					"forward",
					"start",
					node.id,
				);
			for (const before of node.after) {
				const from = at.nodes.get(before);
				if (from !== undefined)
					path(
						curve(from.x + NODE_W, from.y + NODE_H / 2, to.x, to.y + NODE_H / 2),
						"forward",
						before,
						node.id,
					);
			}
			if (!ends.has(node.id))
				path(
					curve(to.x + NODE_W, to.y + NODE_H / 2, at.end.x - END_R, at.end.y),
					"forward",
					node.id,
					"end",
				);
			const target = node.back === undefined ? undefined : at.nodes.get(node.back);
			if (target !== undefined && node.back !== undefined)
				path(arc(to, target), "back", node.id, node.back, true);
		}
		if (next.lead !== undefined) {
			const lead = el("div", {
				class: "team-live-lead",
				children: [
					el("span", { class: "team-live-lead-orb", text: initials(next.lead) }),
					el("span", {
						children: [el("small", { text: t.teamLiveLead }), el("strong", { text: next.lead })],
					}),
				],
			});
			lead.style.left = `${at.width / 2}px`;
			lead.style.top = "14px";
			canvas.append(lead);
			for (const place of at.nodes.values()) {
				edges.append(
					svg("path", {
						d: `M ${at.width / 2} 58 Q ${(at.width / 2 + place.x + NODE_W / 2) / 2} ${place.y - 30} ${place.x + NODE_W / 2} ${place.y}`,
						class: "team-live-orbit",
					}),
				);
			}
		}
		const terminal = (kind: "start" | "end", x: number, y: number, label: string): HTMLElement => {
			const view = el("div", {
				class: `team-live-terminal ${kind}`,
				children: [el("span", { class: "team-live-terminal-dot" }), el("span", { text: label })],
			});
			view.style.left = `${x}px`;
			view.style.top = `${y}px`;
			canvas.append(view);
			return view;
		};
		startView = terminal("start", at.start.x, at.start.y, t.teamLiveStart);
		endView = terminal("end", at.end.x, at.end.y, t.teamLiveEnd);
		for (const node of next.nodes) {
			const place = at.nodes.get(node.id);
			if (place === undefined) continue;
			const view = el("div", {
				class: "team-live-node waiting",
				attrs: { "data-node": node.id },
				children: [
					el("div", {
						class: "team-live-node-head",
						children: [
							el("span", { class: "team-live-avatar", text: initials(node.role) }),
							el("span", {
								class: "team-live-who",
								children: [
									el("strong", { text: node.role }),
									el("span", { class: "team-live-model", text: t.teamLiveWaiting }),
								],
							}),
							el("span", { class: "team-live-round" }),
						],
					}),
					el("p", { class: "team-live-task", text: node.task }),
					el("div", { class: "team-live-activity" }),
					el("div", {
						class: "team-live-node-foot",
						children: [
							el("span", { class: "team-live-status", text: t.teamLiveWaiting }),
							el("span", { class: "team-live-counts" }),
						],
					}),
					el("span", { class: "team-live-meter", children: [el("span")] }),
				],
			});
			view.style.left = `${place.x}px`;
			view.style.top = `${place.y}px`;
			view.style.setProperty("--role-hue", String(hue(node.role)));
			view.tabIndex = 0;
			view.setAttribute("role", "button");
			view.setAttribute("aria-label", format(t.teamLiveOpenRole, node.role));
			view.addEventListener("click", () => {
				const asked = questionOf(node.id);
				if (asked === undefined) openDrawer(node.id);
				else questionViews.get(asked.id)?.scrollIntoView({ block: "nearest", inline: "center" });
			});
			view.addEventListener("keydown", (event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					openDrawer(node.id);
				}
			});
			canvas.append(view);
			nodeViews.set(node.id, view);
		}
		fit();
	}

	/** While what happened before the view opened is loaded: it is listed, not played. */
	let quiet = true;

	function packet(from: string, to: string, back: boolean): void {
		if (quiet || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const edge =
			edgeViews.find((each) => each.from === from && each.to === to && each.back === back) ??
			edgeViews.find((each) => each.from === from && each.to === to);
		if (edge === undefined) return;
		const dot = svg("circle", {
			r: 7,
			class: `team-live-packet${back ? " back" : ""}`,
			filter: "url(#team-live-glow)",
		});
		const motion = svg("animateMotion", {
			dur: back ? "1.4s" : "1.1s",
			fill: "freeze",
			path: edge.path.getAttribute("d") ?? "",
		});
		dot.append(motion);
		edges.append(dot);
		(motion as unknown as { beginElement(): void }).beginElement();
		edge.path.classList.add("pulse");
		setTimeout(
			() => {
				dot.remove();
				edge.path.classList.remove("pulse");
			},
			back ? 1500 : 1200,
		);
	}

	const KIND_LABELS: Readonly<Record<TeamMessage["kind"], keyof Strings>> = {
		task: "teamTalkTask",
		handoff: "teamTalkHandoff",
		sendback: "teamTalkSendback",
		question: "teamTalkQuestion",
		answer: "teamTalkAnswer",
		lead: "teamTalkLead",
	};
	let shownMessages = 0;

	function bubble(message: TeamMessage): HTMLElement {
		const from = message.from === "" ? t.teamLiveStart : message.from;
		const to = message.to === "" ? t.teamLiveYou : message.to;
		const text = el("p", { class: "team-live-bubble-text", text: message.text });
		const item = el("li", {
			class: `team-live-bubble ${message.kind}`,
			children: [
				el("div", {
					class: "team-live-bubble-head",
					children: [
						el("span", { class: "team-live-avatar small", text: initials(from) }),
						el("strong", { text: from }),
						el("span", { class: "team-live-bubble-arrow", text: "→" }),
						el("span", { text: to }),
						el("span", { class: "team-live-bubble-kind", text: t[KIND_LABELS[message.kind]] }),
						el("time", { text: clock(message.at - startedAt()) }),
					],
				}),
				text,
			],
		});
		item.style.setProperty("--role-hue", String(hue(from)));
		item.addEventListener("click", () => item.classList.toggle("open"));
		return item;
	}

	/** A question or answer drawn between the two nodes, with what was said over the asker. */
	function chatter(message: TeamMessage): void {
		if (message.kind !== "question" && message.kind !== "answer") return;
		if (quiet || placed === null || message.fromNode === undefined || message.toNode === undefined)
			return;
		const from = placed.nodes.get(message.fromNode);
		const to = placed.nodes.get(message.toNode);
		if (from === undefined || to === undefined) return;
		const x1 = from.x + NODE_W / 2;
		const x2 = to.x + NODE_W / 2;
		const y1 = from.y + NODE_H;
		const y2 = to.y + NODE_H;
		const drop = Math.max(y1, y2) + 70 + Math.abs(x1 - x2) * 0.06;
		const d = `M ${x1} ${y1} C ${x1} ${drop}, ${x2} ${drop}, ${x2} ${y2}`;
		const line = svg("path", { d, class: `team-live-chatter ${message.kind}` });
		edges.append(line);
		if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
			const dot = svg("circle", {
				r: 6,
				class: `team-live-packet talk ${message.kind}`,
				filter: "url(#team-live-glow)",
			});
			const motion = svg("animateMotion", { dur: "1.2s", fill: "freeze", path: d });
			dot.append(motion);
			edges.append(dot);
			(motion as unknown as { beginElement(): void }).beginElement();
			setTimeout(() => dot.remove(), 1300);
		}
		const balloon = el("div", {
			class: `team-live-balloon ${message.kind}`,
			children: [
				el("strong", { text: `${message.from} → ${message.to}` }),
				el("span", {
					text: message.text.length > 120 ? `${message.text.slice(0, 120)}…` : message.text,
				}),
			],
		});
		balloon.style.left = `${from.x + NODE_W / 2}px`;
		balloon.style.top = `${from.y}px`;
		canvas.append(balloon);
		setTimeout(() => {
			line.classList.add("fade");
			balloon.classList.add("leaving");
		}, 3800);
		setTimeout(() => {
			line.remove();
			balloon.remove();
		}, 4600);
	}

	/** What the drawer shows now, and the streams in it, kept while it is open. */
	let drawn = "";
	const drawerStreams = new Map<number, ActivityStream>();

	/** The open drawer follows what goes on; it is built again only when a run starts or ends. */
	function followDrawer(): void {
		const id = drawer.dataset.node;
		if (drawer.hidden || id === undefined) return;
		if (drawn !== drawerMark(id)) {
			const scroll = drawer.scrollTop;
			openDrawer(id);
			drawer.scrollTop = scroll;
		}
		for (const [index, stream] of drawerStreams)
			stream.update(state.activity.get(index), state.checks[index]?.status === "running");
	}

	const drawerMark = (id: string): string =>
		[
			id,
			state.messages.length,
			...state.checks.map((check, index) =>
				check.node === id ? `${check.status}${state.transcripts[index]?.reply.length ?? 0}` : "",
			),
		].join("|");

	function openDrawer(id: string): void {
		const node = graph?.nodes.find((each) => each.id === id);
		if (node === undefined) return;
		drawn = drawerMark(id);
		if (drawer.dataset.node !== id) drawerStreams.clear();
		const runs = state.checks
			.map((check, index) => ({ check, index }))
			.filter(({ check }) => check.node === id);
		const block = (label: string, text: string): HTMLElement =>
			el("div", {
				class: "team-live-drawer-block",
				children: [
					el("h4", { text: label }),
					el("pre", { text: text === "" ? t.teamLiveNothingYet : text }),
				],
			});
		const related = state.messages.filter(
			(message) => message.from === node.role || message.to === node.role,
		);
		const closeDrawer = el("button", {
			class: "team-live-close",
			children: [icon("close")],
			attrs: { type: "button", "aria-label": t.teamLiveClose, title: t.teamLiveClose },
		});
		closeDrawer.addEventListener("click", () => {
			drawer.hidden = true;
		});
		drawer.replaceChildren(
			closeDrawer,
			el("div", { class: "team-live-kicker", text: t.teamLiveExchange }),
			el("h2", { class: "team-live-title", text: node.role }),
			el("p", { class: "team-live-goal", text: node.task }),
			...(runs.length === 0
				? [el("p", { class: "team-live-goal", text: t.teamLiveNothingYet })]
				: runs.flatMap(({ check, index }) => {
						const transcript = state.transcripts[index];
						let stream = drawerStreams.get(index);
						if (stream === undefined) {
							stream = createActivityStream(t, stepLabel, since);
							drawerStreams.set(index, stream);
						}
						stream.update(state.activity.get(index), check.status === "running");
						return [
							el("h3", {
								class: "team-live-feed-title",
								text: `${format(t.teamLiveRound, check.round ?? 1)}${check.agent === undefined ? "" : ` · ${check.agent}`}`,
							}),
							block(t.teamLiveAsked, transcript?.prompt ?? ""),
							el("div", {
								class: "team-live-drawer-block",
								children: [
									el("div", {
										class: "team-live-drawer-line",
										children: [
											el("h4", { text: t.teamLiveTimeline }),
											...countChips(state.activity.get(index)),
										],
									}),
									stream.element,
								],
							}),
							block(t.teamLiveAnswered, transcript?.reply ?? check.summary ?? ""),
						];
					})),
			...(related.length === 0
				? []
				: [
						el("h3", { class: "team-live-feed-title", text: t.teamLiveTalk }),
						el("ol", { class: "team-live-talk", children: related.map(bubble) }),
					]),
		);
		drawer.dataset.node = id;
		drawer.hidden = false;
		drawer.scrollTop = 0;
	}

	interface FeedLine {
		readonly at: number;
		readonly kind: string;
		readonly who: string;
		readonly text: string;
		readonly icon: IconName;
		readonly more?: readonly HTMLElement[];
	}

	/** Lines told already, by what they are of. */
	const told = new Set<unknown>();

	/** Adds what happened since the last time to the feed, in the order it happened. */
	function tell(lines: readonly FeedLine[]): void {
		for (const line of [...lines].sort((a, b) => a.at - b.at)) {
			const item = el("li", {
				class: `team-live-event ${line.kind}`,
				children: [
					el("span", { class: "team-live-event-dot", children: [icon(line.icon)] }),
					el("span", {
						class: "team-live-event-text",
						children: [
							el("strong", { text: line.who }),
							el("span", {
								text: ` ${line.text.length > 240 ? `${line.text.slice(0, 240)}…` : line.text} `,
							}),
							...(line.more ?? []),
						],
					}),
					el("time", { text: since(line.at) }),
				],
			});
			item.style.setProperty("--role-hue", String(hue(line.who)));
			feed.prepend(item);
		}
		while (feed.children.length > 250) feed.lastElementChild?.remove();
	}

	/** What happened that the feed has not told: runs, tools, changes, questions, and what was said. */
	function news(): FeedLine[] {
		const lines: FeedLine[] = [];
		const once = (key: unknown, line: () => FeedLine | null): void => {
			if (told.has(key)) return;
			const made = line();
			if (made === null) return;
			told.add(key);
			lines.push(made);
		};
		const ofLog = (who: string, log: ActivityLog | undefined, running: boolean): void => {
			const entries = log?.entries ?? [];
			entries.forEach((entry, at) => {
				if (entry.output?.failed === true)
					once(entry.output, () => ({
						at: Date.now(),
						kind: "failed",
						who,
						text: format(
							t.teamLiveCommandFailed,
							entry.activity.kind === "step"
								? (entry.activity.command ?? entry.activity.detail)
								: "",
						),
						icon: "terminal",
					}));
				// What it writes is told once it is written.
				if (entry.kind === "text" && running && at === entries.length - 1) return;
				once(entry, () => {
					const text =
						entry.kind === "text" ? lastWords(entry.text) : entryLabel(t, stepLabel, entry);
					if (text === "") return null;
					return {
						at: entry.at,
						kind: entry.kind,
						who,
						text: entry.kind === "text" ? `“${text}”` : text,
						icon: entryIcon(entry),
						more: changeSize(entry),
					};
				});
			});
		};
		state.checks.forEach((check, index) => {
			const who = roleOf(check);
			once(`start${index}`, () => ({
				at: check.started,
				kind: "start",
				who,
				text:
					check.agent === undefined
						? t.teamLiveStarted
						: format(t.teamLiveStartedWith, check.agent),
				icon: "arrowRight",
			}));
			ofLog(who, state.activity.get(index), check.status === "running");
			if (check.status !== "done" && check.status !== "failed") return;
			once(`end${index}`, () => ({
				at: check.ended ?? Date.now(),
				kind: check.status === "failed" ? "failed" : (check.verdict ?? "done"),
				who,
				text:
					check.status === "failed"
						? format(t.teamLiveFailedText, check.error ?? "")
						: check.verdict === "needs_changes"
							? format(t.teamLiveChangesText, check.summary ?? "")
							: check.verdict === "blocked"
								? format(t.teamLiveBlockedText, check.summary ?? "")
								: (check.summary ?? t.teamLiveDoneText),
				icon:
					check.status === "failed" || check.verdict === "blocked"
						? "noteAttention"
						: check.verdict === "needs_changes"
							? "undo"
							: "check",
			}));
		});
		for (const message of state.messages) {
			if (message.kind !== "question" && message.kind !== "answer") continue;
			once(message.id, () => ({
				at: message.at,
				kind: message.kind,
				who: message.from,
				text: `→ ${message.to}: ${message.text.replace(/\s*\n[\s•]*/g, " · ").slice(0, 200)}`,
				icon: message.kind === "question" ? "noteQuestion" : "note",
			}));
		}
		return lines;
	}

	/** What a run did, counted: lookups, commands and changed files, those there are. */
	function countChips(log: ActivityLog | undefined): HTMLElement[] {
		if (log === undefined) return [];
		const chips: [IconName, number, string][] = [
			["find", log.counts.read, t.teamLiveReads],
			["terminal", log.counts.command, t.teamLiveCommands],
			["pencil", log.files.size, t.teamLiveFiles],
			["wand", log.counts.tools, t.teamLiveTools],
		];
		return chips
			.filter(([, count]) => count > 0)
			.map(([name, count, label]) =>
				el("span", {
					class: "team-live-chip",
					attrs: { title: label, "aria-label": `${label}: ${count}` },
					children: [icon(name), String(count)],
				}),
			);
	}

	const questionOf = (id: string): ApprovalRequest | undefined =>
		state.questions.find((request) => request.asker?.node === id);

	const questionViews = new Map<string, HTMLElement>();
	const runViews = new Map<
		number,
		{ element: HTMLElement; model: HTMLElement; chips: HTMLElement; stream: ActivityStream }
	>();

	function headOf(who: string, note: HTMLElement, more: readonly HTMLElement[]): HTMLElement {
		return el("header", {
			class: "team-live-card-head",
			children: [
				el("span", { class: "team-live-avatar small", text: initials(who) }),
				el("strong", { text: who }),
				note,
				...more,
			],
		});
	}

	/** Under the flow: the questions that wait for the user first, then a card for each agent at work. */
	function drawDock(): void {
		const lead = graph?.lead ?? t.teamLiveLead;
		for (const [id, view] of questionViews) {
			if (state.questions.some((request) => request.id === id)) continue;
			view.remove();
			questionViews.delete(id);
		}
		for (const request of state.questions) {
			if (questionViews.has(request.id)) continue;
			const who = request.asker?.role ?? lead;
			const view = el("section", {
				class: "team-live-card team-live-question",
				attrs: { role: "alert", "aria-label": format(t.teamLiveAskedFor, who) },
				children: [
					headOf(who, el("span", { text: t.teamLiveAsking }), []),
					options.question(request),
				],
			});
			view.style.setProperty("--role-hue", String(hue(who)));
			questionViews.set(request.id, view);
			// After the questions there are: the one being answered stays where it is.
			dock.insertBefore(
				view,
				dock.querySelector(":scope > .team-live-card:not(.team-live-question)"),
			);
		}
		const leadLast = state.activity.get(LEAD_ROW)?.entries.at(-1);
		const working = new Map(
			state.checks.flatMap((check, index) =>
				// One that asked before it did anything has only its question to show.
				check.status === "running" &&
				!(questionOf(check.node ?? "") !== undefined && !state.activity.has(index))
					? [[index, check] as const]
					: [],
			),
		);
		// The lead works between the others: nobody else does, and it was the last to say something.
		const leading =
			!state.done &&
			leadLast !== undefined &&
			state.checks.every((check) => check.status !== "running");
		for (const [index, view] of runViews) {
			if (index === LEAD_ROW ? leading : working.has(index)) continue;
			view.element.remove();
			runViews.delete(index);
		}
		const rows = leading ? [LEAD_ROW] : [...working.keys()];
		for (const index of rows) {
			const check = working.get(index);
			let view = runViews.get(index);
			if (view === undefined) {
				const who = check === undefined ? lead : roleOf(check);
				const model = el("span", { class: "team-live-model" });
				const chips = el("span", { class: "team-live-counts" });
				const stream = createActivityStream(t, stepLabel, since);
				const time = el("time", {
					attrs: check === undefined ? {} : { "data-since": String(check.started) },
				});
				const element = el("section", {
					class: "team-live-card",
					attrs: { "aria-label": who, "data-run": String(index) },
					children: [headOf(who, model, [chips, time]), stream.element],
				});
				element.style.setProperty("--role-hue", String(hue(who)));
				view = { element, model, chips, stream };
				runViews.set(index, view);
				dock.append(element);
			}
			view.model.textContent = check?.agent ?? t.teamLiveLeadThinks;
			view.chips.replaceChildren(...countChips(state.activity.get(index)));
			view.stream.update(state.activity.get(index), true);
		}
		dock.hidden = dock.childElementCount === 0;
		dock.classList.toggle("asking", state.questions.length > 0);
	}

	/** A tool just used rises from its agent's node, and is gone. */
	function spark(id: string, entry: ActivityEntry): void {
		const place = placed?.nodes.get(id);
		if (quiet || place === undefined || matchMedia("(prefers-reduced-motion: reduce)").matches)
			return;
		const view = el("span", {
			class: "team-live-spark",
			attrs: { "aria-hidden": "true" },
			children: [icon(entryIcon(entry)), el("span", { text: entryLabel(t, stepLabel, entry) })],
		});
		view.style.left = `${place.x + NODE_W / 2}px`;
		view.style.top = `${place.y}px`;
		canvas.append(view);
		setTimeout(() => view.remove(), 1900);
	}

	/** How far into each run its tools were shown rising. */
	const sparked = new Map<number, ActivityEntry>();

	const startedAt = (): number => {
		const times = state.checks.map((check) => check.started).filter((at) => at > 0);
		return times.length === 0 ? Date.now() : Math.min(...times);
	};

	const since = (at: number): string => clock(at - startedAt());

	const roleOf = (check: CheckProgress): string =>
		graph?.nodes.find((node) => node.id === check.node)?.role ?? check.title;

	function draw(): void {
		if (state.graph !== undefined && graph === undefined) build(state.graph);
		for (const message of state.messages.slice(shownMessages)) {
			talk.prepend(bubble(message));
			chatter(message);
		}
		shownMessages = state.messages.length;
		talkCount.textContent = String(state.messages.length);
		followDrawer();
		if (graph !== undefined) {
			title.textContent = graph.playbook;
			goal.textContent = graph.goal;
		}
		const { checks } = state;
		checks.forEach((check, index) => {
			const before = seen[index];
			if (before === undefined) {
				const previous = checks
					.slice(0, index)
					.reverse()
					.find((each) => each.status === "done" || each.status === "failed");
				packet(previous?.node ?? "start", check.node ?? "", previous?.verdict === "needs_changes");
			}
			const latest = state.activity
				.get(index)
				?.entries.filter((entry) => entry.kind !== "text")
				.at(-1);
			if (latest !== undefined && sparked.get(index) !== latest) {
				sparked.set(index, latest);
				if (check.node !== undefined) spark(check.node, latest);
			}
			if (
				before?.status !== check.status &&
				(check.status === "done" || check.status === "failed")
			) {
				const view = check.node === undefined ? undefined : nodeViews.get(check.node);
				view?.classList.remove("burst");
				void view?.offsetWidth;
				view?.classList.add("burst");
			}
			seen[index] = { status: check.status };
		});
		tell(news());
		drawDock();
		for (const [id, view] of nodeViews) {
			const runs = checks.filter((check) => check.node === id);
			const latest = runs.at(-1);
			const status =
				latest === undefined
					? "waiting"
					: latest.status === "running"
						? "running"
						: latest.status === "failed"
							? "failed"
							: (latest.verdict ?? "done");
			const asking = questionOf(id) !== undefined;
			view.className = `team-live-node ${status}${asking ? " asking" : ""}${view.classList.contains("burst") ? " burst" : ""}`;
			const statusText = asking
				? t.teamLiveAsking
				: status === "waiting"
					? t.teamLiveWaiting
					: status === "running"
						? t.teamLiveRunning
						: status === "needs_changes"
							? t.teamVerdictChanges
							: status === "blocked"
								? t.teamVerdictBlocked
								: status === "failed"
									? t.teamLiveFailed
									: t.teamVerdictDone;
			const model = view.querySelector(".team-live-model");
			if (model !== null) model.textContent = latest?.agent ?? t.teamLiveWaiting;
			const round = view.querySelector(".team-live-round");
			if (round !== null) round.textContent = runs.length > 1 ? `↺ ${runs.length}` : "";
			const statusView = view.querySelector(".team-live-status");
			if (statusView !== null) statusView.textContent = statusText;
			const log = latest === undefined ? undefined : state.activity.get(checks.indexOf(latest));
			const doing = log?.entries.at(-1);
			const activity = view.querySelector(".team-live-activity");
			if (activity !== null) {
				const text =
					latest?.status !== "running"
						? (latest?.summary ?? "")
						: asking
							? (questionOf(id)?.title ?? "")
							: doing === undefined
								? t.teamLiveThinking
								: doing.kind === "text"
									? lastWords(doing.text, 90)
									: entryLabel(t, stepLabel, doing);
				const mark = `${status}|${text}`;
				if (view.dataset.doing !== mark) {
					view.dataset.doing = mark;
					activity.replaceChildren(
						...(latest?.status === "running" && doing !== undefined
							? [icon(entryIcon(doing))]
							: []),
						el("span", { text }),
					);
				}
			}
			view.querySelector(".team-live-counts")?.replaceChildren(...countChips(log));
			const used = runs.reduce(
				(sum, run) => sum + (run.usage === undefined ? 0 : run.usage.input + run.usage.output),
				0,
			);
			const meter = view.querySelector<HTMLElement>(".team-live-meter > span");
			if (meter !== null)
				meter.style.width = `${Math.min(100, Math.round((used / 60_000) * 100))}%`;
		}
		for (const edge of edgeViews) {
			const target = checks.filter((check) => check.node === edge.to).at(-1);
			const source = checks.filter((check) => check.node === edge.from).at(-1);
			edge.path.classList.toggle(
				"active",
				!edge.back &&
					target?.status === "running" &&
					(edge.from === "start" || source?.status === "done"),
			);
			edge.path.classList.toggle(
				"travelled",
				!edge.back &&
					(edge.to === "end" ? state.done : target !== undefined) &&
					(edge.from === "start" || source?.status === "done"),
			);
			edge.path.classList.toggle(
				"used",
				edge.back &&
					checks.some((check) => check.node === edge.from && check.verdict === "needs_changes"),
			);
		}
		startView?.classList.toggle("lit", checks.length > 0);
		const allDone =
			state.done && checks.length > 0 && checks.every((check) => check.status !== "running");
		endView?.classList.toggle("lit", allDone);
		if (allDone && !finished) {
			finished = true;
			const last = checks.at(-1);
			if (last?.node !== undefined) packet(last.node, "end", false);
			tell([
				{
					at: Date.now(),
					kind: "finish",
					who: t.teamLiveEnd,
					text: t.teamLiveFinished,
					icon: "check",
				},
			]);
			root.classList.add("finished");
		}
		if (state.summary.trim() !== "" && allDone) {
			result.hidden = false;
			result.replaceChildren(
				el("h3", { text: t.teamLiveResult }),
				el("p", { text: state.summary.trim().split("\n\n")[0]?.slice(0, 600) ?? "" }),
			);
		}
		const total = checks.reduce(
			(sum, check) =>
				sum +
				(check.usage === undefined
					? 0
					: check.usage.input + check.usage.output + check.usage.cached),
			0,
		);
		const target = total;
		const step = (): void => {
			if (shownTokens.value === target) return;
			shownTokens.value += Math.ceil((target - shownTokens.value) / 6);
			tokens.textContent = shownTokens.value.toLocaleString(lang);
			if (shownTokens.value !== target) requestAnimationFrame(step);
		};
		step();
		tokens.textContent = shownTokens.value.toLocaleString(lang);
		const finishedCount = checks.filter(
			(check) => check.status === "done" || check.status === "failed",
		).length;
		progress.textContent = `${finishedCount}/${checks.length}`;
		const logs = [...state.activity.values()];
		tools.textContent = String(logs.reduce((sum, log) => sum + log.counts.tools, 0));
		commands.textContent = String(logs.reduce((sum, log) => sum + log.counts.command, 0));
		files.textContent = String(new Set(logs.flatMap((log) => [...log.files])).size);
		root.classList.toggle("asking", state.questions.length > 0);
	}

	const tick = setInterval(() => {
		const ended = state.checks.map((check) => check.ended ?? 0);
		const end = finished ? Math.max(...ended, startedAt()) : Date.now();
		timer.textContent = clock(state.checks.length === 0 ? 0 : end - startedAt());
		for (const time of dock.querySelectorAll<HTMLElement>("time[data-since]"))
			time.textContent = clock(Date.now() - Number(time.dataset.since));
	}, 250);

	const resized = new ResizeObserver(() => fit());
	resized.observe(stage);
	const onKey = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		const field = document.activeElement;
		// Escape in an answer half-written leaves the field, not the view.
		if (field instanceof HTMLElement && dock.contains(field)) field.blur();
		else if (!drawer.hidden) drawer.hidden = true;
		else view.close();
	};
	document.addEventListener("keydown", onKey);
	close.addEventListener("click", () => view.close());

	const view: TeamLive = {
		update(next) {
			state = next;
			draw();
		},
		close() {
			clearInterval(tick);
			resized.disconnect();
			document.removeEventListener("keydown", onKey);
			root.classList.remove("open");
			setTimeout(() => root.remove(), 250);
			onClose();
		},
	};
	draw();
	quiet = false;
	if (state.questions.length === 0) close.focus();
	return view;
}
