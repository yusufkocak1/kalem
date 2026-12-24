import { readJsonFile, writeJsonFile } from "./json-file.js";

type Defaults = Record<string, string>;

/**
 * What the user chose last when logging work, by Jira site: Tempo's work
 * attributes ("Servis", "Faturalandırılacak Şirket"…), so they are not
 * chosen again each time.
 */
export class WorklogDefaultsStore {
	readonly #file: string;
	#sites: Record<string, Defaults> | null = null;

	constructor(file: string) {
		this.#file = file;
	}

	async #load(): Promise<Record<string, Defaults>> {
		if (this.#sites !== null) return this.#sites;
		const sites: Record<string, Defaults> = {};
		for (const [site, values] of Object.entries((await readJsonFile(this.#file)) ?? {})) {
			if (typeof values !== "object" || values === null) continue;
			const kept: Defaults = {};
			for (const [key, value] of Object.entries(values)) {
				if (typeof value === "string") kept[key.slice(0, 200)] = value.slice(0, 1000);
			}
			sites[site] = kept;
		}
		this.#sites = sites;
		return sites;
	}

	async get(site: string): Promise<Defaults> {
		return { ...((await this.#load())[site] ?? {}) };
	}

	async set(site: string, values: Readonly<Defaults>): Promise<void> {
		const sites = await this.#load();
		sites[site] = Object.fromEntries(
			Object.entries(values).filter(([, value]) => value.trim() !== ""),
		);
		await writeJsonFile(this.#file, sites, { space: "\t" });
	}
}
