import type {
	ConfluenceAttachment,
	ConfluenceMovePosition,
	ConfluencePageContent,
	ConfluencePageSummary,
	ConfluenceSpace,
	ConfluenceTreePage,
	ConfluenceVersion,
	ConfluenceVersionContent,
	RemotePage,
} from "../shared/bridge.js";
import type { AtomUser } from "../shared/confluence-atoms.js";
import { jiraBaseFromLinks } from "../shared/confluence-atoms.js";
import type { JiraServer, MentionUser } from "../shared/confluence-insert.js";
import { jiraServerOf, usersOf } from "../shared/confluence-insert.js";
import type {
	ConfluenceSearchHit,
	ConfluenceSearchRequest,
	ConfluenceSearchResults,
} from "../shared/confluence-search.js";
import {
	cqlString,
	highlightParts,
	plainText,
	SEARCH_PAGE_SIZE,
	searchCql,
} from "../shared/confluence-search.js";
import { storageUsers } from "../shared/confluence-storage.js";

export interface ConfluenceCredentials {
	readonly site: string;
	/** Cloud: the account e-mail. Server / Data Center: empty for a personal access token. */
	readonly username: string;
	readonly token: string;
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class ConfluenceError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ConfluenceError";
		this.status = status;
	}
}

/**
 * The REST base of a site as the user typed it. Cloud sites live under
 * `/wiki`; a Server / Data Center site may have any context path.
 */
export function normalizeSite(input: string): string {
	let raw = input.trim();
	if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
	const url = new URL(raw);
	let path = url.pathname.replace(/\/+$/, "");
	path = path.replace(/\/(spaces|display|pages|rest|api)(\/.*)?$/i, "");
	if (isCloudHost(url.hostname) && !/^\/wiki$/i.test(path)) path = "/wiki";
	return `${url.protocol}//${url.host}${path}`;
}

export function isCloudHost(host: string): boolean {
	return /\.(atlassian\.net|jira\.com)$/i.test(host);
}

/** Search requests, and what every page of their answers asks for. */
const SEARCH_PATH = "/rest/api/search?";
const SEARCH_PARAMS = { excerpt: "highlight", expand: "content.ancestors,content.space" };

type Json = Record<string, unknown>;

/** A page named by the search box instead of words of its title. */
export type PageReference = (
	| { readonly kind: "id"; readonly id: string }
	| { readonly kind: "title"; readonly spaceKey: string; readonly title: string }
) & {
	/** The address's host; absent for a bare id. */
	readonly host?: string;
};

/**
 * The page id of a tiny link (`/x/AbCd`): the id's bytes, little-endian, in
 * base64 with `-` for `/`, `_` for `+` and the trailing zero bytes left out.
 */
export function tinyLinkId(code: string): string | null {
	if (!/^[A-Za-z0-9_-]{1,11}$/.test(code)) return null;
	const base64 = code.replace(/-/g, "/").replace(/_/g, "+").padEnd(11, "A");
	const bytes = Buffer.from(`${base64}=`, "base64");
	if (bytes.length !== 8) return null;
	const id = bytes.readBigUInt64LE(0);
	return id === 0n ? null : id.toString();
}

const decodePart = (part: string): string => {
	try {
		return decodeURIComponent(part.replace(/\+/g, " "));
	} catch {
		return part;
	}
};

/**
 * What the search box names, when it is not words of a title: a page id, or
 * a page's address as the browser shows it (Cloud's `/pages/<id>/…`,
 * Server's `viewpage.action?pageId=…` and `/display/<space>/<title>`, a
 * tiny link `/x/…`).
 */
export function pageReference(query: string): PageReference | null {
	const text = query.trim();
	if (/^\d{1,20}$/.test(text)) return { kind: "id", id: text };
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const pageId = url.searchParams.get("pageId");
	const host = url.hostname.toLowerCase(); // kalem-locale-ok: host names are ASCII
	if (pageId !== null && /^\d+$/.test(pageId)) return { kind: "id", id: pageId, host };
	const path = url.pathname;
	const page = /\/pages\/(?:edit-v2\/|edit\/)?(\d+)(?:\/|$)/.exec(path);
	if (page?.[1] !== undefined) return { kind: "id", id: page[1], host };
	const tiny = /\/x\/([A-Za-z0-9_-]+)\/?$/.exec(path);
	if (tiny?.[1] !== undefined) {
		const id = tinyLinkId(tiny[1]);
		return id === null ? null : { kind: "id", id, host };
	}
	const display = /\/display\/([^/]+)\/([^/]+)\/?$/.exec(path);
	if (display?.[1] !== undefined && display[2] !== undefined) {
		return {
			kind: "title",
			spaceKey: decodePart(display[1]),
			title: decodePart(display[2]),
			host,
		};
	}
	return null;
}

const asJson = (value: unknown): Json =>
	typeof value === "object" && value !== null ? (value as Json) : {};
const asString = (value: unknown): string => (typeof value === "string" ? value : "");
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Where a page sits and who wrote it. */
export interface ConfluencePageInfo {
	/** "page" or "blogpost". */
	readonly type: string;
	/** The pages above it, top first. */
	readonly ancestors: readonly { readonly id: string; readonly title: string }[];
	readonly version: number;
	/** ISO, or `null` */
	readonly modified: string | null;
	readonly modifiedBy: string;
	readonly created: string | null;
	readonly createdBy: string;
}

/** One result of a CQL search. */
export interface ConfluenceCqlResult {
	readonly id: string;
	/** page, blogpost, comment, attachment… */
	readonly type: string;
	readonly title: string;
	readonly space: string;
	readonly url: string;
	readonly excerpt: string;
	readonly modified: string | null;
}

/** A comment under a page. */
export interface ConfluenceComment {
	readonly id: string;
	readonly author: string;
	readonly created: string | null;
	readonly storage: string;
}

/** The most people a page's mentions are named by: each is a request. */
const MAX_NAMED_PEOPLE = 100;
/** Name lookups under way at once. */
const NAME_LOOKUPS = 6;

/**
 * Confluence's REST API. Cloud uses the v2 API where one exists (pages,
 * spaces) and v1 for search and attachment upload; Server / Data Center
 * only has v1.
 */
export class ConfluenceClient {
	readonly site: string;
	readonly cloud: boolean;
	#auth: string;
	#token: string;
	readonly #fetch: Fetch;

	constructor(credentials: ConfluenceCredentials, fetchImpl: Fetch) {
		this.site = normalizeSite(credentials.site);
		this.cloud = isCloudHost(new URL(this.site).hostname);
		this.#auth =
			credentials.username === ""
				? `Bearer ${credentials.token}`
				: `Basic ${Buffer.from(`${credentials.username}:${credentials.token}`).toString("base64")}`;
		this.#token = credentials.token;
		this.#fetch = fetchImpl;
	}

	/** True when requests carry the token alone (a Server / Data Center personal access token). */
	get bearer(): boolean {
		return this.#auth.startsWith("Bearer ");
	}

	async #request(path: string, init: RequestInit = {}): Promise<Response> {
		const url = /^https?:/i.test(path) ? path : `${this.site}${path}`;
		if (!url.startsWith(`${this.site}/`) && new URL(url).origin !== new URL(this.site).origin) {
			throw new Error("Refusing to send credentials to another site");
		}
		const response = await this.#fetch(url, {
			...init,
			headers: {
				Accept: "application/json",
				Authorization: this.#auth,
				...(init.headers as Record<string, string> | undefined),
			},
		});
		if (!response.ok) {
			let detail = "";
			try {
				const body = asJson(await response.json());
				detail = asString(body.message) || asString(asJson(asArray(body.errors)[0]).title);
			} catch {}
			throw new ConfluenceError(
				response.status,
				detail === "" ? `HTTP ${response.status}` : `HTTP ${response.status}: ${detail}`,
			);
		}
		return response;
	}

	async #json(path: string, init?: RequestInit): Promise<Json> {
		return asJson(await (await this.#request(path, init)).json());
	}

	/** Fails when the site or the login is wrong. */
	async verify(): Promise<void> {
		const path = this.cloud ? "/api/v2/spaces?limit=1" : "/rest/api/space?limit=1";
		try {
			await this.#json(path);
		} catch (error) {
			// Server / Data Center rejects a personal access token sent with a
			// user name; retry it as a bearer token before giving up.
			if (
				this.cloud ||
				this.bearer ||
				!(error instanceof ConfluenceError) ||
				error.status !== 401
			) {
				throw error;
			}
			const basic = this.#auth;
			this.#auth = `Bearer ${this.#token}`;
			try {
				await this.#json(path);
			} catch {
				this.#auth = basic;
				throw error;
			}
		}
	}

	async spaces(): Promise<ConfluenceSpace[]> {
		const spaces: ConfluenceSpace[] = [];
		let next: string | null = this.cloud ? "/api/v2/spaces?limit=250" : "/rest/api/space?limit=500";
		// A few pages at most: the list is for picking, search covers the rest.
		for (let round = 0; next !== null && round < 8; round++) {
			const body: Json = await this.#json(next);
			for (const item of asArray(body.results)) {
				const space = asJson(item);
				if (asString(space.key) !== "") {
					spaces.push({ key: asString(space.key), name: asString(space.name) });
				}
			}
			const link = asString(asJson(body._links).next);
			next = link === "" ? null : this.#relative(link);
		}
		return spaces.sort((a, b) => a.name.localeCompare(b.name, "en"));
	}

	/** Cloud's v2 API takes a space's id, not its key. */
	async #spaceId(spaceKey: string): Promise<string> {
		const spaces = await this.#json(`/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}`);
		return asString(asJson(asArray(spaces.results)[0]).id);
	}

	/** A space's top-level pages, in Confluence's order. */
	async rootPages(spaceKey: string): Promise<ConfluenceTreePage[]> {
		if (this.cloud) {
			const id = await this.#spaceId(spaceKey);
			if (id === "") return [];
			return this.#treeLevel(`/api/v2/spaces/${id}/pages?depth=root&limit=250`);
		}
		const space = `/rest/api/space/${encodeURIComponent(spaceKey)}/content/page?depth=root`;
		return this.#serverLevel([`${space}&limit=200&expand=children.page`, `${space}&limit=25`]);
	}

	/** A page's child pages, in Confluence's order. */
	async childPages(id: string): Promise<ConfluenceTreePage[]> {
		if (!/^\d+$/.test(id)) throw new Error("Invalid page id");
		if (this.cloud) return this.#treeLevel(`/api/v2/pages/${id}/children?limit=250`);
		return this.#serverLevel(
			[
				`/rest/api/content/${id}/child/page?limit=200&expand=children.page`,
				`/rest/api/content/${id}/child/page?limit=25`,
			],
			id,
		);
	}

	/**
	 * A level on Server / Data Center. Asking for each page's children
	 * (`expand=children.page`) fails with an error 500 on some pages (a
	 * child that cannot be read, a very large level), so a failed request is
	 * tried again in smaller, simpler steps, and at last through search.
	 */
	async #serverLevel(paths: readonly string[], parent?: string): Promise<ConfluenceTreePage[]> {
		let failure: unknown;
		for (const path of paths) {
			try {
				return await this.#treeLevel(path);
			} catch (error) {
				if (!(error instanceof ConfluenceError) || error.status < 500) throw error;
				failure = error;
			}
		}
		if (parent === undefined) throw failure;
		try {
			const pages = await this.#cql(`type=page AND parent=${parent}`);
			return pages
				.map(({ id, title }) => ({ id, title, hasChildren: null }))
				.sort((a, b) => a.title.localeCompare(b.title, "tr"));
		} catch {
			throw failure;
		}
	}

	/**
	 * One level of the page tree, following `next` links. Server reports
	 * whether a page has children (`expand=children.page`); Cloud's v2 API
	 * does not, so there it is left open.
	 */
	async #treeLevel(first: string): Promise<ConfluenceTreePage[]> {
		const pages: ConfluenceTreePage[] = [];
		let next: string | null = first;
		// A level that long is better found by search than by scrolling.
		for (let round = 0; next !== null && round < 10; round++) {
			const body: Json = await this.#json(next);
			for (const item of asArray(body.results)) {
				const page = asJson(item);
				const id = asString(page.id);
				if (id === "") continue;
				const children = asJson(asJson(page.children).page);
				const size = typeof children.size === "number" ? children.size : null;
				pages.push({
					id,
					title: asString(page.title),
					hasChildren: this.cloud || size === null ? null : size > 0,
				});
			}
			const link = asString(asJson(body._links).next);
			next = link === "" ? null : this.#relative(link);
		}
		return pages;
	}

	/** `_links.next` is relative to the host on Cloud, to the site on Server. */
	#relative(link: string): string {
		if (/^https?:/i.test(link)) return link;
		const sitePath = new URL(this.site).pathname;
		return link.startsWith(`${sitePath}/`) ? link.slice(sitePath.length) : link;
	}

	/**
	 * Pages whose title starts with the words, newest first. A page id or a
	 * page's address finds that page, in whatever space; digits alone are
	 * also looked for in titles.
	 */
	async search(query: string, spaceKey: string | null): Promise<ConfluencePageSummary[]> {
		const reference = pageReference(query);
		// The same id on another site is another page.
		if (reference?.host !== undefined && reference.host !== new URL(this.site).hostname) return [];
		if (reference?.kind === "title") {
			return this.#cql(
				`type=page AND space=${cqlString(reference.spaceKey)} AND title=${cqlString(reference.title)}`,
			);
		}
		if (reference?.kind === "id") {
			const found = await this.#summary(reference.id);
			if (!/^\d+$/.test(query.trim())) return found === null ? [] : [found];
			const titled = await this.#titleSearch(query, spaceKey);
			return [
				...(found === null ? [] : [found]),
				...titled.filter((page) => page.id !== found?.id),
			];
		}
		return this.#titleSearch(query, spaceKey);
	}

	/** The page with this id; `null` when there is none, or it may not be read. */
	async #summary(id: string): Promise<ConfluencePageSummary | null> {
		try {
			if (this.cloud) {
				const body = await this.#json(`/api/v2/pages/${id}`);
				const spaceId = asString(body.spaceId);
				const space = spaceId === "" ? {} : await this.#json(`/api/v2/spaces/${spaceId}`);
				return {
					id,
					title: asString(body.title),
					spaceName: asString(space.name),
					modified: asString(asJson(body.version).createdAt) || null,
				};
			}
			const body = await this.#json(`/rest/api/content/${id}?expand=space,version`);
			if (asString(body.type) !== "" && asString(body.type) !== "page") return null;
			return {
				id,
				title: asString(body.title),
				spaceName: asString(asJson(body.space).name),
				modified: asString(asJson(body.version).when) || null,
			};
		} catch (error) {
			if (error instanceof ConfluenceError && [400, 403, 404].includes(error.status)) return null;
			throw error;
		}
	}

	/**
	 * The search box with its filters: titles or the whole page, with the
	 * text around the words found and where each page is. A page id or a
	 * page's address finds that page, as in `search`. `cursor` continues an
	 * earlier answer.
	 */
	async find(request: ConfluenceSearchRequest): Promise<ConfluenceSearchResults> {
		const cursor = request.cursor ?? null;
		if (cursor === null && pageReference(request.query) !== null) {
			const pages = await this.search(request.query, request.spaceKey);
			return {
				hits: pages.map((page) => ({
					...page,
					titleParts: [{ text: page.title, hit: false }],
					spaceKey: "",
					excerpt: [],
					path: [],
				})),
				total: pages.length,
				next: null,
			};
		}
		let path: string;
		if (cursor !== null) {
			path = this.#relative(cursor);
			if (!path.startsWith(SEARCH_PATH)) throw new Error("Invalid search cursor");
			for (const [name, value] of Object.entries(SEARCH_PARAMS)) {
				if (!new RegExp(`[?&]${name}=`).test(path)) path += `&${name}=${encodeURIComponent(value)}`;
			}
		} else {
			const params = new URLSearchParams({
				cql: searchCql(request),
				limit: String(SEARCH_PAGE_SIZE),
				...SEARCH_PARAMS,
			});
			path = `${SEARCH_PATH}${params.toString()}`;
		}
		const body = await this.#json(path);
		const results = asArray(body.results);
		const hits = results.flatMap((item): ConfluenceSearchHit[] => {
			const result = asJson(item);
			const content = asJson(result.content);
			const id = asString(content.id);
			if (id === "") return [];
			const title = asString(content.title) || plainText(highlightParts(asString(result.title)));
			const marked = highlightParts(asString(result.title));
			const container = asJson(result.resultGlobalContainer);
			const spaceUrl = /\/(?:spaces|display)\/([^/?#]+)/.exec(asString(container.displayUrl));
			return [
				{
					id,
					title,
					titleParts:
						request.mode === "content" && marked.some((part) => part.hit)
							? marked
							: [{ text: title, hit: false }],
					spaceName: asString(container.title) || asString(asJson(content.space).name),
					spaceKey: asString(asJson(content.space).key) || decodePart(spaceUrl?.[1] ?? ""),
					modified: asString(result.lastModified) || null,
					excerpt: request.mode === "content" ? highlightParts(asString(result.excerpt)) : [],
					path: asArray(content.ancestors)
						.map((ancestor) => asString(asJson(ancestor).title))
						.filter((name) => name !== ""),
				},
			];
		});
		const total = typeof body.totalSize === "number" ? body.totalSize : null;
		const link = asString(asJson(body._links).next);
		let next: string | null = link === "" ? null : link;
		if (next === null && total !== null && !this.cloud) {
			// Server may give no link: the next results start after these. Cloud's
			// cursor link is the only way on there; without it there are no more.
			const start = (typeof body.start === "number" ? body.start : 0) + results.length;
			if (results.length > 0 && start < total) {
				const url = new URL(path, "http://x");
				url.searchParams.set("start", String(start));
				next = `${url.pathname}${url.search}`;
			}
		}
		return { hits, total, next };
	}

	/**
	 * A mentioned user's name and profile address; `null` when the server
	 * does not say (the user is gone, or may not be seen).
	 */
	async user(ref: AtomUser): Promise<{
		readonly name: string;
		readonly username: string;
		readonly email: string;
		readonly url: string | null;
	} | null> {
		const query =
			ref.accountId !== undefined
				? `accountId=${encodeURIComponent(ref.accountId)}`
				: ref.key !== undefined
					? `key=${encodeURIComponent(ref.key)}`
					: ref.username !== undefined
						? `username=${encodeURIComponent(ref.username)}`
						: null;
		if (query === null) return null;
		let body: Json;
		try {
			body = await this.#json(`/rest/api/user?${query}`);
		} catch (error) {
			if (error instanceof ConfluenceError && [400, 403, 404].includes(error.status)) return null;
			throw error;
		}
		const username = asString(body.username) || asString(body.publicName);
		const accountId = asString(body.accountId) || ref.accountId || "";
		const url = this.cloud
			? accountId === ""
				? null
				: `${this.site}/people/${encodeURIComponent(accountId)}`
			: username === ""
				? null
				: `${this.site}/display/~${encodeURIComponent(username)}`;
		return {
			name: asString(body.displayName) || asString(body.publicName) || username,
			username: this.cloud ? "" : username,
			email: asString(body.email),
			url,
		};
	}

	/**
	 * Users whose name starts with or contains the words, to mention: Cloud's
	 * user search; on Server the same, then CQL's user search, then the old
	 * API Confluence's own mention box used. An empty list when none is found.
	 */
	async users(query: string): Promise<MentionUser[]> {
		const words = query.trim();
		if (words === "") return [];
		const prefix = /[\p{L}\p{N}]$/u.test(words) ? `${words}*` : words;
		const cql = `user.fullname ~ ${cqlString(prefix)}`;
		const paths = [
			`/rest/api/search/user?${new URLSearchParams({ cql, limit: "10" })}`,
			...(this.cloud
				? []
				: [
						`/rest/api/search?${new URLSearchParams({ cql: `type = user AND ${cql}`, limit: "10" })}`,
						`/rest/prototype/1/search/user.json?${new URLSearchParams({ query: words, "max-results": "10" })}`,
					]),
		];
		let failure: unknown = null;
		let answered = false;
		for (const path of paths) {
			try {
				const users = usersOf(await this.#json(path));
				if (users.length > 0) return users;
				answered = true;
			} catch (error) {
				if (!(error instanceof ConfluenceError) || error.status === 401) throw error;
				failure = error;
			}
		}
		if (!answered && failure !== null) throw failure;
		return [];
	}

	/**
	 * The Jira server new Jira macros name: the one on `host` among the Jira
	 * macro's servers, else the default one; `null` when the site lists none.
	 */
	async jiraServer(host: string | null): Promise<JiraServer | null> {
		try {
			return jiraServerOf(await this.#json("/rest/jiraanywhere/1.0/servers"), host);
		} catch (error) {
			if (error instanceof ConfluenceError) return null;
			throw error;
		}
	}

	/**
	 * Jira's address for a Jira macro: on Cloud the site's own host; on
	 * Server the application link with the macro's server id. `null` when
	 * it cannot be found out.
	 */
	async jiraBase(serverId: string): Promise<string | null> {
		if (this.cloud) return new URL(this.site).origin;
		// The Jira macro's own list first: the application links need an administrator on most sites.
		for (const [path, allJira] of [
			["/rest/jiraanywhere/1.0/servers", true],
			["/rest/applinks/1.0/listApplicationlinks", false],
			["/rest/applinks/3.0/applinks", false],
			["/rest/applinks/1.0/applicationlink/type/jira", false],
		] as const) {
			try {
				const found = jiraBaseFromLinks(await this.#json(path), serverId, allJira);
				if (found !== null) return found;
			} catch (error) {
				if (!(error instanceof ConfluenceError)) throw error;
			}
		}
		return null;
	}

	/** The ids of the pages above a page, top first; it is found in the tree by opening them. */
	async ancestors(id: string): Promise<string[]> {
		if (!/^\d+$/.test(id)) throw new Error("Invalid page id");
		if (this.cloud) {
			const body = await this.#json(`/api/v2/pages/${id}/ancestors?limit=250`);
			// v2 lists them from the top down.
			return asArray(body.results)
				.map((item) => asString(asJson(item).id))
				.filter((ancestor) => ancestor !== "");
		}
		const body = await this.#json(`/rest/api/content/${id}?expand=ancestors`);
		return asArray(body.ancestors)
			.map((item) => asString(asJson(item).id))
			.filter((ancestor) => ancestor !== "");
	}

	async #titleSearch(query: string, spaceKey: string | null): Promise<ConfluencePageSummary[]> {
		const terms = ["type=page"];
		if (spaceKey !== null && spaceKey !== "") terms.push(`space=${cqlString(spaceKey)}`);
		const words = query.trim();
		if (words !== "") terms.push(`title~${cqlString(`${words}*`)}`);
		return this.#cql(terms.join(" AND "));
	}

	async #cql(where: string): Promise<ConfluencePageSummary[]> {
		const cql = `${where} ORDER BY lastmodified DESC`;
		const body = await this.#json(`/rest/api/search?limit=50&cql=${encodeURIComponent(cql)}`);
		return asArray(body.results).flatMap((item): ConfluencePageSummary[] => {
			const result = asJson(item);
			const content = asJson(result.content);
			const id = asString(content.id);
			if (id === "") return [];
			return [
				{
					id,
					title: asString(content.title) || asString(result.title),
					spaceName: asString(asJson(result.resultGlobalContainer).title),
					modified: asString(result.lastModified) || null,
				},
			];
		});
	}

	/** Whether a Cloud id is a page or a blog post, as v2 names them; learned on the first 404. */
	readonly #v2Kinds = new Map<string, "pages" | "blogposts">();

	/** A v2 request about a page or a blog post (Cloud): `/api/v2/{pages|blogposts}/{id}{rest}`. */
	async #v2(id: string, rest: string): Promise<Json> {
		const known = this.#v2Kinds.get(id);
		if (known !== undefined) return this.#json(`/api/v2/${known}/${id}${rest}`);
		try {
			const body = await this.#json(`/api/v2/pages/${id}${rest}`);
			this.#v2Kinds.set(id, "pages");
			return body;
		} catch (error) {
			if (!(error instanceof ConfluenceError) || error.status !== 404) throw error;
			const body = await this.#json(`/api/v2/blogposts/${id}${rest}`);
			this.#v2Kinds.set(id, "blogposts");
			return body;
		}
	}

	/** Where a page sits and who wrote it: its ancestors, version, last change and creation. */
	async pageInfo(id: string): Promise<ConfluencePageInfo> {
		if (!/^\d+$/.test(id)) throw new Error("Invalid page id");
		if (!this.cloud) {
			const body = await this.#json(`/rest/api/content/${id}?expand=ancestors,version,history`);
			const version = asJson(body.version);
			const history = asJson(body.history);
			return {
				type: asString(body.type) || "page",
				ancestors: asArray(body.ancestors).flatMap((item) => {
					const ancestor = asJson(item);
					const ancestorId = asString(ancestor.id);
					return ancestorId === "" ? [] : [{ id: ancestorId, title: asString(ancestor.title) }];
				}),
				version: Number(version.number) || 1,
				modified: asString(version.when) || null,
				modifiedBy: asString(asJson(version.by).displayName),
				created: asString(history.createdDate) || null,
				createdBy: asString(asJson(history.createdBy).displayName),
			};
		}
		const body = await this.#v2(id, "");
		const type = this.#v2Kinds.get(id) === "blogposts" ? "blogpost" : "page";
		const version = asJson(body.version);
		let ancestors: { id: string; title: string }[] = [];
		if (type === "page") {
			const found = await this.#json(`/api/v2/pages/${id}/ancestors?limit=250`).catch(() => ({}));
			const ids = asArray(asJson(found).results)
				.map((item) => asString(asJson(item).id))
				.filter((ancestor) => /^\d+$/.test(ancestor));
			if (ids.length > 0) {
				const titled = await this.#json(
					`/api/v2/pages?${ids.map((one) => `id=${one}`).join("&")}&limit=250`,
				).catch(() => ({}));
				const titles = new Map(
					asArray(asJson(titled).results).map((item) => [
						asString(asJson(item).id),
						asString(asJson(item).title),
					]),
				);
				ancestors = ids.map((ancestor) => ({ id: ancestor, title: titles.get(ancestor) ?? "" }));
			}
		}
		const nameOf = async (accountId: string): Promise<string> =>
			accountId === "" ? "" : ((await this.user({ accountId }).catch(() => null))?.name ?? "");
		const [modifiedBy, createdBy] = await Promise.all([
			nameOf(asString(version.authorId)),
			nameOf(asString(body.authorId)),
		]);
		return {
			type,
			ancestors,
			version: Number(version.number) || 1,
			modified: asString(version.createdAt) || null,
			modifiedBy,
			created: asString(body.createdAt) || null,
			createdBy,
		};
	}

	/** A page's versions, the newest first: number, when, who, the note given. */
	async versions(id: string, limit = 50): Promise<ConfluenceVersion[]> {
		if (!/^\d+$/.test(id)) throw new Error("Invalid page id");
		const wanted = Math.min(Math.max(1, Math.floor(limit)), 200);
		if (this.cloud) {
			const versions: ConfluenceVersion[] = [];
			let next: string | null = null;
			let body = await this.#v2(id, `/versions?limit=${Math.min(wanted, 50)}`);
			for (let round = 0; round < 10; round++) {
				for (const item of asArray(body.results)) {
					const version = asJson(item);
					versions.push({
						number: Number(version.number) || 0,
						when: asString(version.createdAt) || null,
						by: asString(version.authorId),
						message: asString(version.message),
						minor: version.minorEdit === true,
					});
				}
				const link = asString(asJson(body._links).next);
				next = link === "" ? null : this.#relative(link);
				if (next === null || versions.length >= wanted) break;
				body = await this.#json(next);
			}
			// v2 names authors by account id: their names are asked once each.
			const names = new Map<string, string>();
			for (const accountId of new Set(versions.map((version) => version.by))) {
				if (accountId === "") continue;
				names.set(accountId, (await this.user({ accountId }).catch(() => null))?.name ?? accountId);
			}
			return versions
				.map((version) => ({ ...version, by: names.get(version.by) ?? version.by }))
				.sort((a, b) => b.number - a.number)
				.slice(0, wanted);
		}
		let body: Json;
		try {
			body = await this.#json(`/rest/experimental/content/${id}/version?limit=${wanted}`);
		} catch (error) {
			if (!(error instanceof ConfluenceError) || error.status !== 404) throw error;
			body = await this.#json(`/rest/api/content/${id}/version?limit=${wanted}`);
		}
		return asArray(body.results)
			.map((item) => {
				const version = asJson(item);
				return {
					number: Number(version.number) || 0,
					when: asString(version.when) || null,
					by: asString(asJson(version.by).displayName),
					message: asString(version.message),
					minor: version.minorEdit === true,
				};
			})
			.sort((a, b) => b.number - a.number);
	}

	/** An earlier version of a page, in storage format. */
	async pageVersion(id: string, version: number): Promise<string> {
		return (await this.#version(id, version)).storage;
	}

	/** A page as it was at a version, the current one too: its title, text and the people in it. */
	async versionContent(id: string, version: number): Promise<ConfluenceVersionContent> {
		let content: { readonly title: string; readonly storage: string };
		try {
			content = await this.#version(id, version);
		} catch (error) {
			// Server keeps the current version apart from the historical ones.
			if (!(error instanceof ConfluenceError) || error.status !== 404) throw error;
			const current = await this.#page(id);
			if (current.page.version !== version) throw error;
			content = { title: current.page.title, storage: current.storage };
		}
		return { ...content, users: await this.peopleNames(content.storage) };
	}

	async #version(id: string, version: number): Promise<{ title: string; storage: string }> {
		if (!/^\d+$/.test(id)) throw new Error("Invalid page id");
		if (!Number.isInteger(version) || version < 1) throw new Error("Invalid version");
		const body = this.cloud
			? await this.#v2(id, `?version=${version}&body-format=storage`)
			: await this.#json(
					`/rest/api/content/${id}?status=historical&version=${version}&expand=body.storage`,
				);
		return {
			title: asString(body.title),
			storage: asString(asJson(asJson(body.body).storage).value),
		};
	}

	async page(id: string): Promise<ConfluencePageContent> {
		const content = await this.#page(id);
		const users = await this.peopleNames(content.storage);
		return Object.keys(users).length === 0 ? content : { ...content, users };
	}

	/** Names looked up so far; `""` for a person the server would not name. */
	readonly #names = new Map<string, string>();

	/**
	 * The names of the people the storage mentions, by account id, user key or
	 * user name. A person who cannot be looked up is left out.
	 */
	async peopleNames(storage: string): Promise<Record<string, string>> {
		const refs = storageUsers(storage).slice(0, MAX_NAMED_PEOPLE);
		const names: Record<string, string> = {};
		let next = 0;
		const work = async (): Promise<void> => {
			while (next < refs.length) {
				const ref = refs[next++] as (typeof refs)[number];
				const id = ref.accountId ?? ref.key ?? ref.username;
				if (id === undefined) continue;
				let name = this.#names.get(id);
				if (name === undefined) {
					try {
						name = (await this.user(ref))?.name ?? "";
						this.#names.set(id, name);
					} catch {
						continue;
					}
				}
				if (name !== "") names[id] = name;
			}
		};
		await Promise.all(Array.from({ length: Math.min(NAME_LOOKUPS, refs.length) }, work));
		return names;
	}

	async #page(id: string): Promise<ConfluencePageContent> {
		if (!/^\d+$/.test(id)) throw new Error("Invalid page id");
		if (this.cloud) {
			const body = await this.#v2(id, "?body-format=storage");
			const spaceId = asString(body.spaceId);
			const space = spaceId === "" ? {} : await this.#json(`/api/v2/spaces/${spaceId}`);
			return {
				page: {
					site: this.site,
					id,
					title: asString(body.title),
					spaceKey: asString(space.key),
					version: Number(asJson(body.version).number) || 1,
					webUrl: this.#webUrl(asString(asJson(body._links).webui)),
				},
				storage: asString(asJson(asJson(body.body).storage).value),
			};
		}
		const body = await this.#json(`/rest/api/content/${id}?expand=body.storage,version,space`);
		return {
			page: {
				site: this.site,
				id,
				title: asString(body.title),
				spaceKey: asString(asJson(body.space).key),
				version: Number(asJson(body.version).number) || 1,
				webUrl: this.#webUrl(asString(asJson(body._links).webui)),
			},
			storage: asString(asJson(asJson(body.body).storage).value),
		};
	}

	#webUrl(webui: string): string {
		return webui === "" ? this.site : `${this.site}${webui}`;
	}

	/**
	 * Creates an empty page at the top of the space or under `parentId`; returns its id.
	 * A title already used in the space surfaces as a 400 `ConfluenceError`.
	 */
	async create(spaceKey: string, parentId: string | null, title: string): Promise<string> {
		if (parentId !== null && !/^\d+$/.test(parentId)) throw new Error("Invalid page id");
		const storage = "<p></p>";
		const init = (body: unknown): RequestInit => ({
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		let body: Json;
		if (this.cloud) {
			const spaceId = await this.#spaceId(spaceKey);
			if (spaceId === "") throw new Error(`Unknown space: ${spaceKey}`);
			body = await this.#json(
				"/api/v2/pages",
				init({
					spaceId,
					status: "current",
					title,
					...(parentId === null ? {} : { parentId }),
					body: { representation: "storage", value: storage },
				}),
			);
		} else {
			body = await this.#json(
				"/rest/api/content",
				init({
					type: "page",
					title,
					space: { key: spaceKey },
					...(parentId === null ? {} : { ancestors: [{ id: parentId }] }),
					body: { storage: { value: storage, representation: "storage" } },
				}),
			);
		}
		const id = asString(body.id);
		if (!/^\d+$/.test(id)) throw new Error("Confluence did not return the new page");
		return id;
	}

	/**
	 * Moves a page with its children: under `targetId` as its last child
	 * (`append`), or next to it (`before`, `after`), in whatever space the
	 * target is. Older Server versions without the move endpoint get the
	 * page's parent changed instead, which cannot place it among siblings.
	 */
	async move(id: string, position: ConfluenceMovePosition, targetId: string): Promise<void> {
		if (!/^\d+$/.test(id) || !/^\d+$/.test(targetId)) throw new Error("Invalid page id");
		if (!["append", "before", "after"].includes(position)) throw new Error("Invalid position");
		if (id === targetId) throw new Error("A page cannot be moved onto itself");
		try {
			await this.#request(`/rest/api/content/${id}/move/${position}/${targetId}`, {
				method: "PUT",
			});
			return;
		} catch (error) {
			if (this.cloud || !(error instanceof ConfluenceError) || error.status !== 404) throw error;
			// Older Server: the move endpoint is missing, not the page.
			const parent =
				position === "append" ? targetId : ((await this.ancestors(targetId)).at(-1) ?? null);
			if (parent === null) throw error;
			const current = await this.page(id);
			await this.#json(`/rest/api/content/${id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					id,
					type: "page",
					title: current.page.title,
					space: { key: current.page.spaceKey },
					ancestors: [{ id: parent }],
					body: { storage: { value: current.storage, representation: "storage" } },
					version: { number: current.page.version + 1, message: "Kalem" },
				}),
			});
		}
	}

	/** Writes a new version; a version conflict surfaces as a 409 `ConfluenceError`. */
	async update(page: RemotePage, storage: string): Promise<RemotePage> {
		const version = page.version + 1;
		const init = (body: unknown): RequestInit => ({
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const body = this.cloud
			? await this.#json(
					`/api/v2/pages/${page.id}`,
					init({
						id: page.id,
						status: "current",
						title: page.title,
						body: { representation: "storage", value: storage },
						version: { number: version, message: "Kalem" },
					}),
				)
			: await this.#json(
					`/rest/api/content/${page.id}`,
					init({
						id: page.id,
						type: "page",
						title: page.title,
						space: { key: page.spaceKey },
						body: { storage: { value: storage, representation: "storage" } },
						version: { number: version, message: "Kalem" },
					}),
				);
		return { ...page, version: Number(asJson(body.version).number) || version };
	}

	/** A CQL search as it is written: pages, blog posts, comments, attachments. */
	async searchCql(cql: string, limit = 25): Promise<ConfluenceCqlResult[]> {
		return (await this.searchCqlPage(cql, limit, null)).results;
	}

	/**
	 * A page of a CQL search; `next` (as an earlier page gave it) goes on
	 * where that one ended, and is `null` on the last page.
	 */
	async searchCqlPage(
		cql: string,
		limit: number,
		next: string | null,
	): Promise<{ results: ConfluenceCqlResult[]; next: string | null }> {
		const query = new URLSearchParams({ cql, limit: String(Math.min(Math.max(limit, 1), 50)) });
		let path = `/rest/api/search?${query.toString()}`;
		if (next !== null) {
			const relative = this.#relative(next);
			if (!/^\/rest\/api\/search\?/.test(relative)) throw new Error("Invalid search cursor");
			path = relative;
		}
		const body = await this.#json(path);
		const link = asString(asJson(body._links).next);
		return { results: this.#cqlResults(body), next: link === "" ? null : link };
	}

	#cqlResults(body: Json): ConfluenceCqlResult[] {
		return asArray(body.results).flatMap((item): ConfluenceCqlResult[] => {
			const result = asJson(item);
			const content = asJson(result.content);
			const id = asString(content.id);
			const title = asString(content.title) || asString(result.title);
			if (id === "" && title === "") return [];
			const link = asString(result.url) || asString(asJson(content._links).webui);
			return [
				{
					id,
					type: asString(content.type) || asString(result.entityType),
					title,
					space: asString(asJson(result.resultGlobalContainer).title),
					url: link === "" ? "" : this.#webUrl(link.startsWith("/") ? link : `/${link}`),
					excerpt: asString(result.excerpt)
						.replace(/@@@(?:end)?hl@@@/g, "")
						.replace(/<[^>]*>/g, "")
						.replace(/\s+/g, " ")
						.trim(),
					modified: asString(result.lastModified) || null,
				},
			];
		});
	}

	/** A page's comments, oldest first: who, when, and the text in storage format. */
	async comments(pageId: string): Promise<ConfluenceComment[]> {
		if (!/^\d+$/.test(pageId)) throw new Error("Invalid page id");
		const comments: ConfluenceComment[] = [];
		let next: string | null =
			`/rest/api/content/${pageId}/child/comment?expand=body.storage,history&depth=all&limit=50`;
		for (let round = 0; next !== null && round < 4; round++) {
			const body: Json = await this.#json(next);
			for (const item of asArray(body.results)) {
				const comment = asJson(item);
				const history = asJson(comment.history);
				comments.push({
					id: asString(comment.id),
					author: asString(asJson(history.createdBy).displayName),
					created: asString(history.createdDate) || null,
					storage: asString(asJson(asJson(comment.body).storage).value),
				});
			}
			const link = asString(asJson(body._links).next);
			next = link === "" ? null : this.#relative(link);
		}
		return comments;
	}

	/** Adds a comment under a page; `storage` is the comment in storage format. */
	async addComment(pageId: string, storage: string): Promise<string> {
		if (!/^\d+$/.test(pageId)) throw new Error("Invalid page id");
		const body = await this.#json("/rest/api/content", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				type: "comment",
				container: { id: pageId, type: "page" },
				body: { storage: { value: storage, representation: "storage" } },
			}),
		});
		return asString(body.id);
	}

	/** A page's labels. */
	async labels(pageId: string): Promise<string[]> {
		if (!/^\d+$/.test(pageId)) throw new Error("Invalid page id");
		const body = await this.#json(`/rest/api/content/${pageId}/label?limit=200`);
		return asArray(body.results)
			.map((item) => asString(asJson(item).name))
			.filter((name) => name !== "");
	}

	/** Adds labels to a page. */
	async addLabels(pageId: string, labels: readonly string[]): Promise<void> {
		if (!/^\d+$/.test(pageId)) throw new Error("Invalid page id");
		await this.#request(`/rest/api/content/${pageId}/label`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-Atlassian-Token": "no-check" },
			body: JSON.stringify(labels.map((name) => ({ prefix: "global", name }))),
		});
	}

	/** Creates or replaces the attachment `name` on the page. */
	async attach(pageId: string, name: string, type: string, bytes: Uint8Array): Promise<void> {
		const form = new FormData();
		form.append("file", new Blob([new Uint8Array(bytes)], { type }), name);
		form.append("minorEdit", "true");
		await this.#request(`/rest/api/content/${pageId}/child/attachment`, {
			method: "PUT",
			headers: { "X-Atlassian-Token": "no-check" },
			body: form,
		});
	}

	/** The page's attachments, newest first as Confluence lists them. */
	async attachments(pageId: string): Promise<ConfluenceAttachment[]> {
		if (!/^\d+$/.test(pageId)) throw new Error("Invalid page id");
		const files: ConfluenceAttachment[] = [];
		let next: string | null = this.cloud
			? `/api/v2/pages/${pageId}/attachments?limit=250`
			: `/rest/api/content/${pageId}/child/attachment?limit=200&expand=version`;
		for (let round = 0; next !== null && round < 10; round++) {
			// A blog post's attachments are asked of blogposts (Cloud).
			const body: Json =
				this.cloud && round === 0
					? await this.#v2(pageId, "/attachments?limit=250")
					: await this.#json(next);
			for (const item of asArray(body.results)) {
				const file = asJson(item);
				const id = asString(file.id);
				if (id === "") continue;
				const version = asJson(file.version);
				const extensions = asJson(file.extensions);
				const size = this.cloud ? file.fileSize : extensions.fileSize;
				const when = Date.parse(asString(this.cloud ? version.createdAt : version.when));
				files.push({
					id,
					name: asString(file.title),
					size: typeof size === "number" ? size : null,
					mediaType: asString(this.cloud ? file.mediaType : extensions.mediaType),
					modified: Number.isNaN(when) ? null : when,
					author: this.cloud ? "" : asString(asJson(version.by).displayName),
					version: typeof version.number === "number" ? version.number : 1,
				});
			}
			const link = asString(asJson(body._links).next);
			next = link === "" ? null : this.#relative(link);
		}
		return files;
	}

	/** Moves the attachment to the space's trash, from where an admin can restore it. */
	async deleteAttachment(id: string): Promise<void> {
		if (!/^(att)?\d+$/.test(id)) throw new Error("Invalid attachment id");
		await this.#request(this.cloud ? `/api/v2/attachments/${id}` : `/rest/api/content/${id}`, {
			method: "DELETE",
			headers: { "X-Atlassian-Token": "no-check" },
		});
	}

	/**
	 * A file from Confluence's own pages (`/download/…`), not its REST API.
	 * Server and Data Center read a password there only when asked to
	 * (`os_authType=basic`); otherwise they answer with the sign-in page.
	 */
	#download(path: string): Promise<Response> {
		const basic = !this.cloud && !this.bearer;
		const target = basic ? `${path}${path.includes("?") ? "&" : "?"}os_authType=basic` : path;
		return this.#request(target, { headers: { Accept: "*/*" } });
	}

	/** The attachment's bytes, or `null` when the page has no such file. */
	async attachment(pageId: string, name: string): Promise<Response | null> {
		if (!/^\d+$/.test(pageId)) throw new Error("Invalid page id");
		// The address is known without asking: one request a picture, and not a REST call. A Data
		// Center's rate limit counts those, and a page of pictures spent it all at once.
		try {
			return await this.#download(`/download/attachments/${pageId}/${encodeURIComponent(name)}`);
		} catch {
			// A name the server spells another way: asked for as the REST API knows it.
		}
		const query = `filename=${encodeURIComponent(name)}`;
		let download = "";
		if (this.cloud) {
			const body = await this.#v2(pageId, `/attachments?${query}`);
			download = asString(asJson(asArray(body.results)[0]).downloadLink);
		} else {
			const body = await this.#json(`/rest/api/content/${pageId}/child/attachment?${query}`);
			download = asString(asJson(asJson(asArray(body.results)[0])._links).download);
		}
		if (download === "") return null;
		return this.#download(this.#relative(download));
	}
}
