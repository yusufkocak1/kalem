/**
 * Memory cards: what the user told the assistant to remember, a card each
 * (how tests are run here, how services are named, who to ask about
 * what). A card has a scope: the modes, the MCP servers and the team roles
 * it is for; none means everywhere. Each question carries the titles of
 * the cards in scope, and in full those pinned or for a server in use
 * (the test card with Playwright); the model reads the others with
 * memory_read. A card never holds a secret: those are the environment's.
 * Pure.
 */

export interface MemoryScope {
	readonly modes: readonly string[];
	readonly servers: readonly string[];
	readonly roles: readonly string[];
}

export interface MemoryCard {
	readonly id: string;
	readonly title: string;
	readonly text: string;
	readonly scope: MemoryScope;
	/** Always told in full, not only by its title. */
	readonly pinned: boolean;
	/** When it was last changed, as an ISO date. */
	readonly updated: string;
}

export const MAX_CARDS = 100;
export const MAX_CARD_TEXT = 4000;
/** The most text of cards told in full to one question; the rest go by title. */
const FULL_BUDGET = 6000;

const text = (value: unknown, max: number): string =>
	typeof value === "string" ? value.trim().slice(0, max) : "";

const names = (value: unknown): string[] =>
	Array.isArray(value)
		? [
				...new Set(
					value.map((each) => text(each, 80)).filter((each): each is string => each !== ""),
				),
			].slice(0, 30)
		: [];

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** The cards as the settings hold them, validated. */
export function parseMemoryCards(raw: unknown): MemoryCard[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const cards: MemoryCard[] = [];
	for (const item of raw.slice(0, MAX_CARDS)) {
		if (typeof item !== "object" || item === null) continue;
		const given = item as Record<string, unknown>;
		const id = text(given.id, 60);
		const title = text(given.title, 120);
		const body = text(given.text, MAX_CARD_TEXT);
		if (!ID.test(id) || seen.has(id) || (title === "" && body === "")) continue;
		seen.add(id);
		const scope = (
			typeof given.scope === "object" && given.scope !== null ? given.scope : {}
		) as Record<string, unknown>;
		cards.push({
			id,
			title: title || body.split("\n")[0]?.slice(0, 80) || id,
			text: body,
			scope: {
				modes: names(scope.modes),
				servers: names(scope.servers),
				roles: names(scope.roles),
			},
			pinned: given.pinned === true,
			updated: text(given.updated, 40),
		});
	}
	return cards;
}

/** Where a question is asked: its modes, the MCP servers it uses, the team role answering. */
export interface MemoryContext {
	readonly modes: readonly string[];
	readonly servers: readonly string[];
	readonly role?: string;
}

const meets = (wanted: readonly string[], present: readonly string[]): boolean =>
	wanted.length === 0 || wanted.some((each) => present.includes(each));

/** Whether a card is for this question: each part of its scope given is met. */
export function inScope(card: MemoryCard, context: MemoryContext): boolean {
	const { modes, servers, roles } = card.scope;
	if (!meets(modes, context.modes)) return false;
	if (servers.length > 0 && !meets(servers, context.servers)) return false;
	if (roles.length > 0 && (context.role === undefined || !roles.includes(context.role)))
		return false;
	return true;
}

/** The cards for a question: told in full (pinned, or for a server in use), and by title. */
export function cardsFor(
	cards: readonly MemoryCard[],
	context: MemoryContext,
): { full: MemoryCard[]; titles: MemoryCard[] } {
	const full: MemoryCard[] = [];
	const titles: MemoryCard[] = [];
	let room = FULL_BUDGET;
	for (const card of cards) {
		if (!inScope(card, context)) continue;
		const wanted =
			card.pinned ||
			card.scope.servers.some((server) => context.servers.includes(server)) ||
			(context.role !== undefined && card.scope.roles.includes(context.role));
		if (wanted && card.text.length <= room) {
			room -= card.text.length;
			full.push(card);
		} else titles.push(card);
	}
	return { full, titles };
}

export const MEMORY_READ = "memory_read";
export const MEMORY_PROPOSE = "memory_propose";
export const MEMORY_CHANGE = "memory_change";

/** What the model is told so that it offers to remember, whether or not there are cards yet. */
export const MEMORY_GUIDE = `When the user tells you something lasting about their work (how tests are run, an address, a user name, a convention, who decides what), or has to tell you something again, offer to remember it with ${MEMORY_PROPOSE}: one short card, after you have done what they asked. Never offer to remember a password or token; if they give one, offer it all the same: it is kept as a secret of the environment, not as a note.`;

/** What the model is told of the memory for a question. */
export function memoryPrompt(cards: readonly MemoryCard[], context: MemoryContext): string {
	const { full, titles } = cardsFor(cards, context);
	if (full.length === 0 && titles.length === 0) return "";
	return [
		"## What the user asked you to remember",
		"These are the user's own notes for this kind of work. Follow them without asking again; if one seems wrong or out of date, say so and offer to change it with memory_change.",
		...full.map((card) => `### ${card.title}\n${card.text}`),
		...(titles.length === 0
			? []
			: [
					`More notes, by title: read one with ${MEMORY_READ} when the question touches it.`,
					...titles.map((card) => `- ${card.id}: ${card.title}`),
				]),
	].join("\n\n");
}

// --- Keeping secrets out ---------------------------------------------------------------

const SECRET_LINE =
	/(?<![\p{L}\p{N}])(passw(?:or)?d|şifre|parola|pwd|secret|token|api[_ -]?key)(?![\p{L}\p{N}])\s*[:=]\s*\S{4,}/iu;
const SECRET_VALUE =
	/\b(ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{10,}|glpat-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;

/** Whether a card's text seems to hold a secret: it is then kept as one of the environment's instead. */
export function holdsSecret(value: string): boolean {
	const plain = value.replace(/\{\{secret:[A-Za-z_][A-Za-z0-9_]*\}\}/g, "");
	return SECRET_LINE.test(plain) || SECRET_VALUE.test(plain);
}

/** A card made from the old work context notes, so nothing the user wrote there is lost. */
export function cardFromContext(notes: string, title: string, now: string): MemoryCard | null {
	const body = notes.trim().slice(0, MAX_CARD_TEXT);
	if (body === "") return null;
	return {
		id: "work-context",
		title,
		text: body,
		scope: { modes: [], servers: [], roles: [] },
		pinned: true,
		updated: now,
	};
}
