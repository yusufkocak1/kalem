/**
 * Bugs the user must not miss: those assigned to them, and those linked to
 * an issue whose people fields (Developer, Analist…) name them. Pure: the
 * main process asks Jira and keeps which ones were already announced.
 */

type Json = Record<string, unknown>;
const asJson = (value: unknown): Json =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const asString = (value: unknown): string =>
	typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const DEFAULT_BUG_WATCH_FIELDS = "Developer, Analist";

const BUG_TYPE_NAMES = new Set(["bug", "hata", "defect"]);

export interface WatchedBug {
	readonly key: string;
	readonly summary: string;
	/** The user's issue it was linked to; `null` when it is assigned to them. */
	readonly via: string | null;
}

export interface BugWatchState {
	/** Bugs already announced, so each is announced once. */
	readonly known: readonly string[];
	/** Announced bugs the user has not opened yet: the Jira pane's count. */
	readonly unseen: readonly string[];
}

export const fieldNamesOf = (text: string): string[] => [
	...new Set(
		text
			.split(",")
			.map((name) => name.trim())
			.filter((name) => name !== ""),
	),
];

/** The ids of the site's bug types, from `/rest/api/2/issuetype`. */
export function bugTypeIds(types: unknown): string[] {
	return asArray(types)
		.map(asJson)
		.filter((type) => BUG_TYPE_NAMES.has(asString(type.name).trim().toLocaleLowerCase("en")))
		.map((type) => asString(type.id))
		.filter((id) => /^\d+$/.test(id));
}

/** The JQL ids (`cf[10050]`) of the people fields named, from `/rest/api/2/field`. */
export function peopleFieldClauses(fields: unknown, names: readonly string[]): string[] {
	const wanted = new Set(names.map((name) => name.toLocaleLowerCase("en")));
	return asArray(fields)
		.map(asJson)
		.filter((field) => {
			const schema = asJson(field.schema);
			const user = schema.type === "user" || schema.items === "user";
			return (
				user &&
				field.custom === true &&
				wanted.has(asString(field.name).trim().toLocaleLowerCase("en"))
			);
		})
		.flatMap((field) => {
			const number = /^customfield_(\d+)$/.exec(asString(field.id))?.[1];
			return number === undefined ? [] : [`cf[${number}]`];
		});
}

export function assignedBugsJql(bugTypes: readonly string[]): string {
	return `assignee = currentUser() AND issuetype in (${bugTypes.join(", ")}) AND resolution = Unresolved`;
}

/** The user's issues by their people fields; a link to them changes them, so recent ones suffice. */
export function ownedIssuesJql(fieldClauses: readonly string[], watched: boolean): string | null {
	const mine = [
		...fieldClauses.map((field) => `${field} in (currentUser())`),
		...(watched ? ["watcher = currentUser()"] : []),
	];
	if (mine.length === 0) return null;
	return `(${mine.join(" OR ")}) AND updated >= -30d`;
}

const isBug = (fields: Json, bugTypes: ReadonlySet<string>): boolean => {
	const type = asJson(fields.issuetype);
	return (
		bugTypes.has(asString(type.id)) ||
		BUG_TYPE_NAMES.has(asString(type.name).trim().toLocaleLowerCase("en"))
	);
};

const isOpen = (fields: Json): boolean =>
	asString(asJson(asJson(fields.status).statusCategory).key) !== "done";

export function assignedBugsOf(issues: unknown): WatchedBug[] {
	return asArray(issues).flatMap((raw) => {
		const issue = asJson(raw);
		const key = asString(issue.key);
		return key === "" ? [] : [{ key, summary: asString(asJson(issue.fields).summary), via: null }];
	});
}

/** The open bugs linked to the issues, each once, from their `issuelinks`. */
export function linkedBugsOf(issues: unknown, bugTypes: readonly string[]): WatchedBug[] {
	const types = new Set(bugTypes);
	const found = new Map<string, WatchedBug>();
	for (const raw of asArray(issues)) {
		const issue = asJson(raw);
		const owner = asString(issue.key);
		for (const link of asArray(asJson(issue.fields).issuelinks).map(asJson)) {
			const other = asJson(link.inwardIssue ?? link.outwardIssue);
			const key = asString(other.key);
			const fields = asJson(other.fields);
			if (key === "" || found.has(key) || !isBug(fields, types) || !isOpen(fields)) continue;
			found.set(key, { key, summary: asString(fields.summary), via: owner || null });
		}
	}
	return [...found.values()];
}

export function mergeBugs(...lists: readonly (readonly WatchedBug[])[]): WatchedBug[] {
	const all = new Map<string, WatchedBug>();
	for (const list of lists) for (const bug of list) if (!all.has(bug.key)) all.set(bug.key, bug);
	return [...all.values()];
}

/**
 * What a new look at the bugs changes. The first look only learns them: a
 * flood of every open bug would be missed all the same. Bugs gone (fixed,
 * unlinked) are forgotten.
 */
export function nextBugState(
	before: BugWatchState | null,
	current: readonly WatchedBug[],
): { state: BugWatchState; fresh: WatchedBug[] } {
	const keys = current.map((bug) => bug.key);
	if (before === null) return { state: { known: keys, unseen: [] }, fresh: [] };
	const known = new Set(before.known);
	const fresh = current.filter((bug) => !known.has(bug.key));
	const present = new Set(keys);
	return {
		state: {
			known: keys,
			unseen: [
				...new Set([
					...before.unseen.filter((key) => present.has(key)),
					...fresh.map((bug) => bug.key),
				]),
			],
		},
		fresh,
	};
}

export function markSeen(state: BugWatchState, keys: readonly string[] | "all"): BugWatchState {
	if (keys === "all") return { ...state, unseen: [] };
	const seen = new Set(keys);
	return { ...state, unseen: state.unseen.filter((key) => !seen.has(key)) };
}

export function bugWatchStateOf(raw: unknown): BugWatchState | null {
	const value = asJson(raw);
	if (!Array.isArray(value.known)) return null;
	const keys = (list: unknown): string[] =>
		asArray(list)
			.filter((key): key is string => typeof key === "string" && /^[A-Z][A-Z0-9_]*-\d+$/.test(key))
			.slice(0, 2000);
	return { known: keys(value.known), unseen: keys(value.unseen) };
}
