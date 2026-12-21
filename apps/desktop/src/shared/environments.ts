/**
 * Environments: where the user's work runs (local, test, staging…), each
 * with variables (a base URL, a user name) and secrets (a password, a
 * token). Variables are told to the model; a secret only by its name. A
 * secret's value lives in the operating system's keychain (`main/
 * secret-store.ts`), never in the settings, and goes only to the MCP
 * servers it is allowed for: filled into a server's own configuration
 * (`${secret:NAME}`), or into a tool call where the model wrote
 * `{{secret:NAME}}`, and masked in what comes back. Pure.
 */
import type { McpServer } from "./mcp-servers.js";

export interface EnvironmentSecret {
	readonly name: string;
	/** The MCP servers it may be given to, by name; none: it is given to none. */
	readonly allowedFor: readonly string[];
}

export interface Environment {
	readonly id: string;
	readonly name: string;
	readonly variables: Readonly<Record<string, string>>;
	readonly secrets: readonly EnvironmentSecret[];
}

export const MAX_ENVIRONMENTS = 20;
const MAX_VARIABLES = 50;

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ENVIRONMENT_ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

export const isVariableName = (value: unknown): value is string =>
	typeof value === "string" && VARIABLE.test(value);

const text = (value: unknown, max: number): string =>
	typeof value === "string" ? value.trim().slice(0, max) : "";

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

/** The environments as the settings hold them, validated. */
export function parseEnvironments(raw: unknown): Environment[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const environments: Environment[] = [];
	for (const item of raw.slice(0, MAX_ENVIRONMENTS)) {
		const given = record(item);
		const id = text(given.id, 60);
		const name = text(given.name, 60);
		if (!ENVIRONMENT_ID.test(id) || seen.has(id) || name === "") continue;
		seen.add(id);
		const variables: Record<string, string> = {};
		for (const [key, value] of Object.entries(record(given.variables)).slice(0, MAX_VARIABLES)) {
			if (isVariableName(key) && typeof value === "string") variables[key] = value.slice(0, 2000);
		}
		const names = new Set<string>();
		const secrets = (Array.isArray(given.secrets) ? given.secrets : [])
			.slice(0, MAX_VARIABLES)
			.flatMap((entry): EnvironmentSecret[] => {
				const secret = record(entry);
				const secretName = text(secret.name, 64);
				if (!isVariableName(secretName) || names.has(secretName)) return [];
				names.add(secretName);
				const allowedFor = Array.isArray(secret.allowedFor)
					? [
							...new Set(
								secret.allowedFor
									.filter((each): each is string => typeof each === "string")
									.map((each) => each.trim().slice(0, 64))
									.filter((each) => each !== ""),
							),
						]
					: [];
				return [{ name: secretName, allowedFor }];
			});
		environments.push({ id, name, variables, secrets });
	}
	return environments;
}

/** The environment in force: the one chosen, if it is still there. */
export function activeEnvironment(
	environments: readonly Environment[],
	id: string,
): Environment | null {
	return environments.find((each) => each.id === id) ?? null;
}

// --- Filling a server's configuration ----------------------------------------------

const ENV_REF = /\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;
const SECRET_REF = /\$\{secret:([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Whether a secret may go to this server. */
export const secretAllowed = (
	environment: Environment | null,
	name: string,
	server: string,
): boolean =>
	environment?.secrets.some(
		(secret) => secret.name === name && secret.allowedFor.includes(server),
	) === true;

/**
 * A server with `${env:NAME}` and `${secret:NAME}` filled in from the
 * environment. A secret it is not allowed, or that has no value, is left
 * empty and named in `missing`.
 */
export function fillServer(
	server: McpServer,
	environment: Environment | null,
	secrets: ReadonlyMap<string, string>,
): { server: McpServer; missing: string[] } {
	const missing: string[] = [];
	const fill = (value: string): string =>
		value
			.replace(ENV_REF, (_all, name: string) => {
				const found = environment?.variables[name];
				if (found === undefined) missing.push(name);
				return found ?? "";
			})
			.replace(SECRET_REF, (_all, name: string) => {
				const found = secrets.get(name);
				if (found === undefined || !secretAllowed(environment, name, server.name)) {
					missing.push(name);
					return "";
				}
				return found;
			});
	const pairs = (values: Readonly<Record<string, string>>): Record<string, string> =>
		Object.fromEntries(Object.entries(values).map(([key, value]) => [key, fill(value)]));
	return {
		server: {
			...server,
			command: fill(server.command),
			args: server.args.map(fill),
			env: pairs(server.env),
			url: fill(server.url),
			headers: pairs(server.headers),
		},
		missing: [...new Set(missing)],
	};
}

export function withEnvironment(
	servers: readonly McpServer[],
	environment: Environment | null,
	secrets: ReadonlyMap<string, string>,
): McpServer[] {
	return servers.map((server) => fillServer(server, environment, secrets).server);
}

// --- The gate: secrets in tool calls -------------------------------------------------

const PLACEHOLDER = /\{\{secret:([A-Za-z_][A-Za-z0-9_]*)\}\}/g;

/** Every string in a value, changed by `change`; the rest as it is. */
function mapStrings(value: unknown, change: (text: string) => string, depth = 0): unknown {
	if (typeof value === "string") return change(value);
	if (depth > 20 || typeof value !== "object" || value === null) return value;
	if (Array.isArray(value)) return value.map((each) => mapStrings(each, change, depth + 1));
	return Object.fromEntries(
		Object.entries(value).map(([key, each]) => [key, mapStrings(each, change, depth + 1)]),
	);
}

/**
 * A tool call's input with `{{secret:NAME}}` put in where the server may
 * have it; a secret it may not, or one with no value, is named in `denied`
 * and the call is not to be made.
 */
export function fillPlaceholders(
	input: unknown,
	server: string,
	environment: Environment | null,
	secrets: ReadonlyMap<string, string>,
): { input: unknown; used: string[]; denied: string[] } {
	const used = new Set<string>();
	const denied = new Set<string>();
	const filled = mapStrings(input, (each) =>
		each.replace(PLACEHOLDER, (all, name: string) => {
			const value = secrets.get(name);
			if (value === undefined || !secretAllowed(environment, name, server)) {
				denied.add(name);
				return all;
			}
			used.add(name);
			return value;
		}),
	);
	return { input: filled, used: [...used], denied: [...denied] };
}

/** A value with each secret's text put back as its placeholder, so the model never reads it. */
export function maskSecrets(value: unknown, secrets: ReadonlyMap<string, string>): unknown {
	const known = [...secrets.entries()]
		.filter(([, secret]) => secret.length >= 4)
		.sort(([, a], [, b]) => b.length - a.length);
	if (known.length === 0) return value;
	return mapStrings(value, (each) => {
		let masked = each;
		for (const [name, secret] of known) masked = masked.split(secret).join(`{{secret:${name}}}`);
		return masked;
	});
}

// --- What the model is told ----------------------------------------------------------

/** The environment as the model sees it: its variables, and its secrets by name only. */
export function environmentPrompt(environment: Environment | null): string {
	if (environment === null) return "";
	const variables = Object.entries(environment.variables);
	const secrets = environment.secrets.filter((secret) => secret.allowedFor.length > 0);
	if (variables.length === 0 && secrets.length === 0) return "";
	return [
		`## Environment: ${environment.name}`,
		"The user works against this environment now; use it without asking for what it already says (addresses, user names). When they switch environments, these change.",
		...(variables.length === 0
			? []
			: ["Variables:", ...variables.map(([key, value]) => `- ${key} = ${value}`)]),
		...(secrets.length === 0
			? []
			: [
					"Secrets (you never see their values): where a tool needs one, write it as {{secret:NAME}} in the tool's input, and it is filled in on the way. Only the tools of the servers named may get it. Never ask the user for a secret's value, and never write it in your reply.",
					...secrets.map(
						(secret) => `- {{secret:${secret.name}}} — for ${secret.allowedFor.join(", ")}`,
					),
				]),
	].join("\n");
}

// --- Secrets left in a server's settings -----------------------------------------------

const SECRET_KEY =
	/(token|secret|passw(or)?d|pwd|api[_-]?key|auth|bearer|credential|private[_-]?key)/i;
const SECRET_VALUE =
	/^(ghp_|gho_|github_pat_|glpat-|sk-|xox[abprs]-|AKIA|AIza|eyJ[A-Za-z0-9_-]{10,}\.)/;

/** Whether a setting's value looks like a secret written in plain text. */
export function looksSecret(key: string, value: string): boolean {
	const plain = value.trim();
	if (plain.length < 6 || /\$\{(env|secret|project)[:}]/.test(plain)) return false;
	return SECRET_KEY.test(key) || SECRET_VALUE.test(plain.replace(/^Bearer\s+/i, ""));
}

export interface PlainSecret {
	readonly server: string;
	readonly where: "env" | "headers";
	readonly key: string;
}

/** The values in the servers' settings that look like secrets kept in plain text. */
export function plainSecrets(servers: readonly McpServer[]): PlainSecret[] {
	return servers.flatMap((server) => [
		...Object.entries(server.env)
			.filter(([key, value]) => looksSecret(key, value))
			.map(([key]) => ({ server: server.name, where: "env" as const, key })),
		...Object.entries(server.headers)
			.filter(([key, value]) => looksSecret(key, value))
			.map(([key]) => ({ server: server.name, where: "headers" as const, key })),
	]);
}

/** A secret's name made from a setting's key: `Authorization` → `AUTHORIZATION`. */
export function secretNameOf(key: string, server: string): string {
	const clean = (text: string): string =>
		text
			.normalize("NFKD")
			.replace(/[^A-Za-z0-9]+/g, "_")
			.replace(/^_+|_+$/g, "")
			.toUpperCase(); // kalem-locale-ok: ASCII only by now
	const own = clean(key);
	const prefix = clean(server);
	const base = own.startsWith(`${prefix}_`) || own === prefix ? own : `${prefix}_${own}`;
	return /^[A-Za-z_]/.test(base) ? base.slice(0, 64) : `S_${base}`.slice(0, 64);
}

/**
 * Moves a plain secret out of a server's settings: the server is given
 * `${secret:NAME}` in its place, and the environment the secret, allowed
 * for that server. The value goes to the keychain, by the caller.
 */
export function moveToSecret(
	servers: readonly McpServer[],
	environment: Environment,
	found: PlainSecret,
): {
	servers: McpServer[];
	environment: Environment;
	name: string;
	value: string;
	prefix: string;
} | null {
	const server = servers.find((each) => each.name === found.server);
	const raw = server?.[found.where][found.key];
	if (server === undefined || raw === undefined) return null;
	const bearer = /^Bearer\s+/i.exec(raw)?.[0] ?? "";
	const value = raw.slice(bearer.length);
	const name = secretNameOf(found.key, found.server);
	const changed: McpServer = {
		...server,
		[found.where]: { ...server[found.where], [found.key]: `${bearer}\${secret:${name}}` },
	};
	const others = environment.secrets.filter((secret) => secret.name !== name);
	const before = environment.secrets.find((secret) => secret.name === name);
	return {
		servers: servers.map((each) => (each === server ? changed : each)),
		environment: {
			...environment,
			secrets: [
				...others,
				{ name, allowedFor: [...new Set([...(before?.allowedFor ?? []), found.server])] },
			],
		},
		name,
		value,
		prefix: bearer,
	};
}
