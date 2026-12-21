/**
 * Sharing memory with teammates: the cards, and optionally the
 * environments (their variables and their secrets' names, never a value:
 * values are not in the settings at all, and each teammate keeps their
 * own). A card that holds a secret is left out. Taking a file in adds
 * what is new and updates what has the same id or name; nothing of the
 * user's is removed. Pure.
 */
import type { Environment } from "./environments.js";
import { parseEnvironments } from "./environments.js";
import type { MemoryCard } from "./memory.js";
import { holdsSecret, MAX_CARDS, parseMemoryCards } from "./memory.js";

export const MEMORY_FILE_KIND = "kalem-memory";
export const MEMORY_FILE_VERSION = 1;

export interface MemoryFile {
	readonly kalem: typeof MEMORY_FILE_KIND;
	readonly version: number;
	readonly cards: readonly MemoryCard[];
	readonly environments: readonly Environment[];
}

export function exportMemory(
	cards: readonly MemoryCard[],
	environments: readonly Environment[],
	withEnvironments: boolean,
): { file: MemoryFile; leftOut: number } {
	const kept = cards.filter((card) => !holdsSecret(`${card.title}\n${card.text}`));
	return {
		file: {
			kalem: MEMORY_FILE_KIND,
			version: MEMORY_FILE_VERSION,
			cards: kept,
			environments: withEnvironments ? environments : [],
		},
		leftOut: cards.length - kept.length,
	};
}

export type MemoryFileError = "json" | "kind" | "newer" | "empty";

export function parseMemoryFile(
	text: string,
): { ok: true; file: MemoryFile } | { ok: false; error: MemoryFileError } {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { ok: false, error: "json" };
	}
	const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	if (given.kalem !== MEMORY_FILE_KIND) return { ok: false, error: "kind" };
	if (typeof given.version === "number" && given.version > MEMORY_FILE_VERSION)
		return { ok: false, error: "newer" };
	const cards = parseMemoryCards(given.cards).filter(
		(card) => !holdsSecret(`${card.title}\n${card.text}`),
	);
	const environments = parseEnvironments(given.environments);
	if (cards.length === 0 && environments.length === 0) return { ok: false, error: "empty" };
	return {
		ok: true,
		file: { kalem: MEMORY_FILE_KIND, version: MEMORY_FILE_VERSION, cards, environments },
	};
}

export interface MemoryMerge {
	readonly cards: MemoryCard[];
	readonly environments: Environment[];
	readonly added: number;
	readonly updated: number;
	/** Secrets that came by name: each teammate puts in their own value. */
	readonly secretsToFill: string[];
}

/** The file taken in: new cards and environments added, those with the same id or name updated. */
export function mergeMemory(
	cards: readonly MemoryCard[],
	environments: readonly Environment[],
	file: MemoryFile,
	newId: () => string,
): MemoryMerge {
	let added = 0;
	let updated = 0;
	const merged = [...cards];
	for (const card of file.cards) {
		const at = merged.findIndex((each) => each.id === card.id);
		if (at === -1) {
			if (merged.length >= MAX_CARDS) continue;
			merged.push(card);
			added++;
		} else {
			merged[at] = card;
			updated++;
		}
	}
	const secretsToFill: string[] = [];
	const envs = [...environments];
	for (const environment of file.environments) {
		const at = envs.findIndex((each) => each.name === environment.name);
		const mine = envs[at];
		if (mine === undefined) {
			envs.push({ ...environment, id: newId() });
			secretsToFill.push(
				...environment.secrets.map((secret) => `${environment.name}: ${secret.name}`),
			);
			added++;
			continue;
		}
		const secrets = [...mine.secrets];
		for (const secret of environment.secrets) {
			const same = secrets.findIndex((each) => each.name === secret.name);
			if (same === -1) {
				secrets.push(secret);
				secretsToFill.push(`${environment.name}: ${secret.name}`);
			} else {
				const kept = secrets[same];
				secrets[same] = {
					name: secret.name,
					allowedFor: [...new Set([...(kept?.allowedFor ?? []), ...secret.allowedFor])],
				};
			}
		}
		envs[at] = { ...mine, variables: { ...mine.variables, ...environment.variables }, secrets };
		updated++;
	}
	return { cards: merged, environments: envs, added, updated, secretsToFill };
}
