/**
 * The environments' secrets, by environment and name. A value is written to
 * disk only encrypted by the operating system; without that it is kept in
 * memory until the app quits. Values never leave the main process: the
 * window sees only which names have one.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Settings } from "../shared/bridge.js";
import type { Environment } from "../shared/environments.js";
import { activeEnvironment, fillPlaceholders, maskSecrets } from "../shared/environments.js";
import type { SecretBox } from "./confluence-store.js";
import type { SecretGate } from "./mcp-kept.js";

const key = (environment: string, name: string): string => `${environment}\u0000${name}`;

export class SecretStore {
	readonly #file: string;
	readonly #box: SecretBox;
	#values: Map<string, string> | null = null;

	constructor(file: string, box: SecretBox) {
		this.#file = file;
		this.#box = box;
	}

	/** Whether values outlive the app: written encrypted, not only kept in memory. */
	get encrypted(): boolean {
		return this.#box.encrypt("") !== null;
	}

	async #load(): Promise<Map<string, string>> {
		if (this.#values !== null) return this.#values;
		const values = new Map<string, string>();
		try {
			const raw = JSON.parse(await readFile(this.#file, "utf8")) as Record<string, unknown>;
			for (const [stored, sealed] of Object.entries(raw)) {
				if (typeof sealed !== "string") continue;
				try {
					values.set(stored, this.#box.decrypt(Buffer.from(sealed, "base64")));
				} catch {
					// Sealed for another user or computer: asked for again.
				}
			}
		} catch {
			// None yet.
		}
		this.#values = values;
		return values;
	}

	async #save(values: Map<string, string>): Promise<void> {
		const sealed: Record<string, string> = {};
		for (const [stored, value] of values) {
			const data = this.#box.encrypt(value);
			if (data !== null) sealed[stored] = data.toString("base64");
		}
		await mkdir(dirname(this.#file), { recursive: true });
		const temp = `${this.#file}.tmp`;
		await writeFile(temp, JSON.stringify(sealed), { mode: 0o600 });
		await rename(temp, this.#file);
	}

	/** An environment's secrets with a value, by name. */
	async values(environment: string): Promise<Map<string, string>> {
		const values = await this.#load();
		const prefix = key(environment, "");
		const found = new Map<string, string>();
		for (const [stored, value] of values) {
			if (stored.startsWith(prefix)) found.set(stored.slice(prefix.length), value);
		}
		return found;
	}

	/** The names of an environment's secrets that have a value. */
	async names(environment: string): Promise<string[]> {
		return [...(await this.values(environment)).keys()];
	}

	/** Keeps a value; `null` forgets it. */
	async set(environment: string, name: string, value: string | null): Promise<void> {
		const values = await this.#load();
		if (value === null || value === "") values.delete(key(environment, name));
		else values.set(key(environment, name), value);
		await this.#save(values);
	}

	/** Forgets every secret of an environment that is gone. */
	async forget(environment: string): Promise<void> {
		const values = await this.#load();
		const prefix = key(environment, "");
		for (const stored of [...values.keys()]) if (stored.startsWith(prefix)) values.delete(stored);
		await this.#save(values);
	}
}

/** The environment in force and its secrets' values. */
export async function environmentNow(
	settings: Pick<Settings, "assistantEnvironments" | "assistantEnvironment">,
	secrets: SecretStore,
): Promise<{ environment: Environment | null; values: Map<string, string> }> {
	const environment = activeEnvironment(
		settings.assistantEnvironments,
		settings.assistantEnvironment,
	);
	return {
		environment,
		values: environment === null ? new Map() : await secrets.values(environment.id),
	};
}

/** The gate for one server's tool calls, in the environment in force. */
export async function gateFor(
	server: string,
	settings: Pick<Settings, "assistantEnvironments" | "assistantEnvironment">,
	secrets: SecretStore,
): Promise<SecretGate | null> {
	const { environment, values } = await environmentNow(settings, secrets);
	if (environment === null) return null;
	return {
		fill: (input) => {
			const filled = fillPlaceholders(input, server, environment, values);
			return { input: filled.input, denied: filled.denied };
		},
		mask: (value) => maskSecrets(value, values),
	};
}
