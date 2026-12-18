import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Draft, DraftRequest, RemotePage } from "../shared/bridge.js";
import { toTextFormat } from "../shared/encoding.js";

// The id becomes a file name, so its shape is fixed.
const DRAFT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function parseDraft(id: string, raw: unknown): Draft | null {
	if (typeof raw !== "object" || raw === null) return null;
	const value = raw as Record<string, unknown>;
	if (typeof value.text !== "string") return null;
	const remote = parseRemote(value.remote);
	return {
		id,
		path: typeof value.path === "string" && value.path !== "" ? value.path : null,
		name: typeof value.name === "string" ? value.name : "",
		text: value.text,
		format: toTextFormat(value.format),
		time: typeof value.time === "number" ? value.time : 0,
		...(remote === null ? {} : { remote }),
		...(remote !== null && typeof value.storage === "string" ? { storage: value.storage } : {}),
		...(remote !== null ? namesOf(value.users) : {}),
	};
}

/** The names saved with a page's draft, when they are names. */
function namesOf(raw: unknown): { users?: Record<string, string> } {
	if (typeof raw !== "object" || raw === null) return {};
	const users: Record<string, string> = {};
	for (const [id, name] of Object.entries(raw)) {
		if (typeof name === "string" && name !== "") users[id] = name;
	}
	return Object.keys(users).length === 0 ? {} : { users };
}

function parseRemote(raw: unknown): RemotePage | null {
	if (typeof raw !== "object" || raw === null) return null;
	const value = raw as Record<string, unknown>;
	const text = (key: string): string =>
		typeof value[key] === "string" ? (value[key] as string) : "";
	if (text("site") === "" || !/^\d+$/.test(text("id")) || typeof value.version !== "number") {
		return null;
	}
	return {
		site: text("site"),
		id: text("id"),
		title: text("title"),
		spaceKey: text("spaceKey"),
		version: value.version,
		webUrl: text("webUrl"),
	};
}

/**
 * Recovery drafts of unsaved documents. A draft is removed on save and on a
 * clean close, so any file found at startup means the last session crashed.
 */
export class DraftStore {
	readonly #folder: string;
	/** Each draft's last pending write or delete; they run in order. */
	readonly #pending = new Map<string, Promise<void>>();

	constructor(folder: string) {
		this.#folder = folder;
	}

	#file(id: string): string {
		if (!DRAFT_ID.test(id)) throw new Error(`Invalid draft id: ${id}`);
		return join(this.#folder, `${id}.json`);
	}

	/** Runs after the draft's earlier operations, so a late write cannot undo a delete. */
	#queue(id: string, operation: () => Promise<void>): Promise<void> {
		const next = (this.#pending.get(id) ?? Promise.resolve()).catch(() => {}).then(operation);
		this.#pending.set(id, next);
		const forget = (): void => {
			if (this.#pending.get(id) === next) this.#pending.delete(id);
		};
		next.then(forget, forget);
		return next;
	}

	/** Whether a write or delete has not finished yet. */
	get busy(): boolean {
		return this.#pending.size > 0;
	}

	/** Resolves once every pending write and delete has finished. */
	async idle(): Promise<void> {
		while (this.#pending.size > 0) await Promise.allSettled([...this.#pending.values()]);
	}

	async write(
		id: string,
		request: DraftRequest & {
			path: string | null;
			remote?: RemotePage | null;
			storage?: string | null;
			users?: Readonly<Record<string, string>>;
		},
		time: number,
	): Promise<void> {
		const file = this.#file(id);
		return this.#queue(id, async () => {
			await mkdir(this.#folder, { recursive: true });
			const temp = `${file}.tmp`;
			await writeFile(temp, JSON.stringify({ ...request, time }), "utf8");
			await rename(temp, file);
		});
	}

	async delete(id: string): Promise<void> {
		const file = this.#file(id);
		return this.#queue(id, () => rm(file, { force: true }));
	}

	/** All readable drafts, oldest first. */
	async list(): Promise<Draft[]> {
		let names: string[];
		try {
			names = await readdir(this.#folder);
		} catch {
			return [];
		}

		const drafts: Draft[] = [];
		for (const name of names) {
			const id = name.replace(/\.json$/, "");
			if (!name.endsWith(".json") || !DRAFT_ID.test(id)) continue;
			try {
				const raw: unknown = JSON.parse(await readFile(join(this.#folder, name), "utf8"));
				const draft = parseDraft(id, raw);
				if (draft !== null) drafts.push(draft);
			} catch {
				// Corrupt draft: nothing to recover.
			}
		}
		return drafts.sort((a, b) => a.time - b.time);
	}
}
