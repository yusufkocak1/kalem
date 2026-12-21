/**
 * A team at work, live: the playbook as a flow from the task to the
 * result, each role a node that lights up while it works, work flowing
 * along the edges as packets, sent back along an arc when a role asks for
 * changes; beside it what each agent does as it happens, the time and the
 * tokens. It draws from the team board's events (`checks` with `graph`).
 */
import type { CheckProgress, TeamGraph, TeamMessage } from "../shared/claude.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { el } from "./dom.js";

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
	readonly done: boolean;
	/** The lead's summary, once it writes it. */
	readonly summary: string;
}

export interface TeamLive {
	update(state: TeamLiveState): void;
	close(): void;
}

const SVG = "http://www.w3.org/2000/svg";
const NODE_W = 220;
const NODE_H = 132;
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

export function openTeamLive(
	t: Strings,
	lang: string,
	first: TeamLiveState,
	onClose: () => void,
): TeamLive {
	let state = first;
	let graph: TeamGraph | undefined;
	let placed: ReturnType<typeof layout> | null = null;
	/** What each check was when last drawn, to tell what changed: a feed line, a packet. */
	const seen: { status: string; last: string }[] = [];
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
	const stat = (label: string, value: HTMLElement): HTMLElement =>
		el("div", {
			class: "team-live-stat",
			children: [value, el("span", { class: "team-live-label", text: label })],
		});
	const feed = el("ol", { class: "team-live-feed", attrs: { "aria-live": "polite" } });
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
	/** A role's whole exchange, opened from its node. */
	const drawer = el("section", { class: "team-live-drawer", attrs: { hidden: "" } });
	const close = el("button", {
		class: "team-live-close",
		text: "×",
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
			stage,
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
					el("div", {
						class: "team-live-node-foot",
						children: [
							el("span", { class: "team-live-status", text: t.teamLiveWaiting }),
							el("span", { class: "team-live-activity" }),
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
			view.addEventListener("click", () => openDrawer(node.id));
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

	function openDrawer(id: string): void {
		const node = graph?.nodes.find((each) => each.id === id);
		if (node === undefined) return;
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
			text: "×",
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
						return [
							el("h3", {
								class: "team-live-feed-title",
								text: `${format(t.teamLiveRound, check.round ?? 1)}${check.agent === undefined ? "" : ` · ${check.agent}`}`,
							}),
							block(t.teamLiveAsked, transcript?.prompt ?? ""),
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

	function say(kind: string, who: string, text: string, hueOf?: string): void {
		const item = el("li", {
			class: `team-live-event ${kind}`,
			children: [
				el("span", { class: "team-live-event-dot" }),
				el("span", {
					class: "team-live-event-text",
					children: [el("strong", { text: who }), el("span", { text: ` ${text}` })],
				}),
				el("time", { text: clock(Date.now() - startedAt()) }),
			],
		});
		if (hueOf !== undefined) item.style.setProperty("--role-hue", String(hue(hueOf)));
		feed.prepend(item);
		while (feed.children.length > 60) feed.lastElementChild?.remove();
	}

	const startedAt = (): number => {
		const times = state.checks.map((check) => check.started).filter((at) => at > 0);
		return times.length === 0 ? Date.now() : Math.min(...times);
	};

	const roleOf = (check: CheckProgress): string =>
		graph?.nodes.find((node) => node.id === check.node)?.role ?? check.title;

	function draw(): void {
		if (state.graph !== undefined && graph === undefined) build(state.graph);
		for (const message of state.messages.slice(shownMessages)) {
			talk.prepend(bubble(message));
			chatter(message);
			if (message.kind === "question" || message.kind === "answer")
				say(
					message.kind,
					message.from,
					`→ ${message.to}: ${message.text.slice(0, 140)}`,
					message.from,
				);
		}
		shownMessages = state.messages.length;
		talkCount.textContent = String(state.messages.length);
		if (!drawer.hidden && drawer.dataset.node !== undefined) {
			const scroll = drawer.scrollTop;
			openDrawer(drawer.dataset.node);
			drawer.scrollTop = scroll;
		}
		if (graph !== undefined) {
			title.textContent = graph.playbook;
			goal.textContent = graph.goal;
		}
		const { checks } = state;
		checks.forEach((check, index) => {
			const before = seen[index];
			const who = roleOf(check);
			const last = check.last === undefined ? "" : `${check.last.tool} ${check.last.detail}`.trim();
			if (before === undefined) {
				const previous = checks
					.slice(0, index)
					.reverse()
					.find((each) => each.status === "done" || each.status === "failed");
				const sentBack = previous?.verdict === "needs_changes";
				packet(previous?.node ?? "start", check.node ?? "", sentBack);
				say(
					"start",
					who,
					check.agent === undefined
						? t.teamLiveStarted
						: format(t.teamLiveStartedWith, check.agent),
					who,
				);
			} else if (before.last !== last && last !== "" && check.status === "running") {
				say("step", who, last, who);
			}
			if (
				before?.status !== check.status &&
				(check.status === "done" || check.status === "failed")
			) {
				const text =
					check.status === "failed"
						? format(t.teamLiveFailedText, check.error ?? "")
						: check.verdict === "needs_changes"
							? format(t.teamLiveChangesText, check.summary ?? "")
							: check.verdict === "blocked"
								? format(t.teamLiveBlockedText, check.summary ?? "")
								: (check.summary ?? t.teamLiveDoneText);
				say(check.status === "failed" ? "failed" : (check.verdict ?? "done"), who, text, who);
				const view = check.node === undefined ? undefined : nodeViews.get(check.node);
				view?.classList.remove("burst");
				void view?.offsetWidth;
				view?.classList.add("burst");
			}
			seen[index] = { status: check.status, last };
		});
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
			view.className = `team-live-node ${status}${view.classList.contains("burst") ? " burst" : ""}`;
			const statusText =
				status === "waiting"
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
			const activity = view.querySelector(".team-live-activity");
			if (activity !== null)
				activity.textContent =
					latest?.status === "running"
						? latest.last === undefined
							? t.checksStarting
							: `${latest.last.tool} · ${latest.last.detail}`
						: (latest?.summary ?? "");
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
			say("finish", t.teamLiveEnd, t.teamLiveFinished);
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
	}

	const tick = setInterval(() => {
		const ended = state.checks.map((check) => check.ended ?? 0);
		const end = finished ? Math.max(...ended, startedAt()) : Date.now();
		timer.textContent = clock(state.checks.length === 0 ? 0 : end - startedAt());
	}, 250);

	const resize = (): void => fit();
	window.addEventListener("resize", resize);
	const onKey = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		if (!drawer.hidden) drawer.hidden = true;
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
			window.removeEventListener("resize", resize);
			document.removeEventListener("keydown", onKey);
			root.classList.remove("open");
			setTimeout(() => root.remove(), 250);
			onClose();
		},
	};
	draw();
	quiet = false;
	close.focus();
	return view;
}
