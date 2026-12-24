import { join } from "node:path";
import { app, ipcMain } from "electron";
import { CHANNEL } from "../shared/bridge.js";
import { markdownToWiki } from "../shared/confluence-wiki.js";
import type { Strings } from "../shared/i18n.js";
import type { JiraAccount, JiraIssue } from "../shared/jira.js";
import { searchJql } from "../shared/jira.js";
import type { JiraEditableField, JiraOption } from "../shared/jira-fields.js";
import type { WorklogContext, WorklogEntry } from "../shared/jira-worklog.js";
import { resolveFields } from "../shared/jira-write.js";
import type { ConfluenceCredentials } from "./confluence-client.js";
import { isCloudHost, pageReference } from "./confluence-client.js";
import { atlassianFetch, CONNECT_LIMIT, confluenceClient } from "./confluence-ipc.js";
import type { ConfluenceStore } from "./confluence-store.js";
import { JiraClient } from "./jira-client.js";
import { WorklogDefaultsStore } from "./jira-worklog-store.js";

export interface JiraIpcContext {
	/** The Jira login, stored like Confluence's (the token encrypted). */
	readonly jira: ConfluenceStore;
	readonly confluence: ConfluenceStore;
	strings(): Strings;
}

const jiraFetch = atlassianFetch("jira");
const connectFetch = atlassianFetch("jira", CONNECT_LIMIT);

export function jiraClient(credentials: ConfluenceCredentials): JiraClient {
	return new JiraClient(credentials, jiraFetch);
}

/**
 * The Jira the app reaches: its own login, or else Confluence Cloud's,
 * since an Atlassian Cloud site's Jira takes the same e-mail and API token.
 * `shared` says which.
 */
export async function jiraConnection(
	ctx: Pick<JiraIpcContext, "jira" | "confluence">,
): Promise<{ client: JiraClient; username: string; shared: boolean } | null> {
	const own = await ctx.jira.get();
	if (own !== null) return { client: jiraClient(own), username: own.username, shared: false };
	const confluence = await ctx.confluence.get();
	if (confluence === null) return null;
	const url = new URL(confluenceClient(confluence).site);
	if (!isCloudHost(url.hostname) || confluence.username === "") return null;
	return {
		client: jiraClient({ ...confluence, site: url.origin }),
		username: confluence.username,
		shared: true,
	};
}

const account = (connection: {
	client: JiraClient;
	username: string;
	shared: boolean;
}): JiraAccount => ({
	site: connection.client.site,
	username: connection.username,
	cloud: connection.client.cloud,
	shared: connection.shared,
});

const asRecord = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const text = (value: unknown, name: string): string => {
	if (typeof value !== "string") throw new Error(`Invalid ${name}`);
	return value;
};

/** A login as the window or a form sent it: its site, user name and token, trimmed. */
export function loginOf(raw: unknown): ConfluenceCredentials {
	const login = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const credentials = {
		site: text(login.site, "site").trim(),
		username: text(login.username ?? "", "user name").trim(),
		token: text(login.token, "token").trim(),
	};
	if (credentials.site === "" || credentials.token === "") throw new Error("Missing login");
	return credentials;
}

/** Checks the login with Jira and keeps it: the Jira panel and the assistant use it from then on. */
export async function connectJira(
	ctx: Pick<JiraIpcContext, "jira">,
	raw: unknown,
): Promise<JiraAccount> {
	const credentials = loginOf(raw);
	const client = new JiraClient(credentials, connectFetch);
	await client.verify();
	const username = client.bearer ? "" : credentials.username;
	await ctx.jira.set({ ...credentials, username, site: client.site });
	return account({ client, username, shared: false });
}

export function registerJiraIpc(ctx: JiraIpcContext): {
	/** The connected Jira, asked for each time: the connection can change. */
	jira(): Promise<JiraClient | null>;
} {
	const jira = async (): Promise<JiraClient | null> =>
		(await jiraConnection(ctx).catch(() => null))?.client ?? null;
	const connected = async (): Promise<JiraClient> => {
		const client = await jira();
		if (client === null) throw new Error(ctx.strings().jiraNotConnected);
		return client;
	};

	ipcMain.handle(CHANNEL.jiraAccount, async () => {
		const connection = await jiraConnection(ctx);
		return connection === null ? null : account(connection);
	});

	ipcMain.handle(CHANNEL.jiraConnect, (_event, raw: unknown) => connectJira(ctx, raw));

	ipcMain.handle(CHANNEL.jiraDisconnect, () => ctx.jira.clear());

	ipcMain.handle(CHANNEL.jiraSuggestedSite, async () => {
		const credentials = await ctx.confluence.get();
		if (credentials === null) return null;
		return confluenceClient(credentials)
			.jiraBase("")
			.catch(() => null);
	});

	ipcMain.handle(CHANNEL.jiraIssue, async (_event, key: unknown): Promise<JiraIssue> => {
		const issue = await (await connected()).issue(text(key, "issue key"));
		// A Confluence page on the connected site opens in Kalem: its id is found in its address.
		const confluence = await ctx.confluence.get().catch(() => null);
		if (confluence === null || issue.remoteLinks.length === 0) return issue;
		const client = confluenceClient(confluence);
		const host = new URL(client.site).hostname;
		const remoteLinks = await Promise.all(
			issue.remoteLinks.map(async (link) => {
				const reference = pageReference(link.url);
				if (reference === null || reference.host !== host) return link;
				if (reference.kind === "id") return { ...link, pageId: reference.id };
				// A `/display/SPACE/Title` address: the page is looked up by its title.
				const [found] = await client.search(link.url, null).catch(() => []);
				return found === undefined ? link : { ...link, pageId: found.id };
			}),
		);
		return { ...issue, remoteLinks };
	});

	const worklogDefaults = new WorklogDefaultsStore(
		join(app.getPath("userData"), "jira-worklog.json"),
	);

	ipcMain.handle(
		CHANNEL.jiraWorklogContext,
		async (_event, key: unknown): Promise<WorklogContext> => {
			const client = await connected();
			return client.worklogContext(text(key, "issue key"), await worklogDefaults.get(client.site));
		},
	);

	ipcMain.handle(CHANNEL.jiraLogWork, async (_event, key: unknown, raw: unknown) => {
		const client = await connected();
		const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		const attributes: Record<string, string> = {};
		for (const [name, value] of Object.entries(
			typeof given.attributes === "object" && given.attributes !== null ? given.attributes : {},
		)) {
			if (typeof value === "string") attributes[name] = value;
		}
		const remaining = given.remainingSeconds;
		const entry: WorklogEntry = {
			date: text(given.date, "date"),
			seconds: typeof given.seconds === "number" ? Math.round(given.seconds) : 0,
			remainingSeconds:
				typeof remaining === "number" && remaining >= 0 ? Math.round(remaining) : null,
			comment: typeof given.comment === "string" ? given.comment.slice(0, 5000) : "",
			attributes,
			remember: given.remember === true,
		};
		const offset = typeof given.offsetMinutes === "number" ? given.offsetMinutes : 0;
		await client.logWork(text(key, "issue key"), entry, offset);
		if (entry.remember) await worklogDefaults.set(client.site, attributes);
	});

	ipcMain.handle(CHANNEL.jiraTransitions, async (_event, key: unknown) =>
		(await connected()).transitions(text(key, "issue key")),
	);

	ipcMain.handle(
		CHANNEL.jiraTransition,
		async (_event, key: unknown, id: unknown, values: unknown) => {
			const client = await connected();
			const issue = text(key, "issue key");
			const stepId = text(id, "transition");
			const given = asRecord(values);
			const raw = asRecord(given.fields);
			const comment = typeof given.comment === "string" ? given.comment.slice(0, 32_000) : "";
			if (Object.keys(raw).length === 0 && comment.trim() === "")
				return client.transition(issue, stepId);
			const step = (await client.transitions(issue)).find((each) => each.id === stepId);
			if (step === undefined) throw new Error("This status change is no longer available.");
			const resolved = resolveFields(step.fields, raw, client.cloud);
			if (resolved.errors.length > 0) throw new Error(resolved.errors.join(" "));
			await client.transition(issue, stepId, {
				fields: resolved.fields,
				...(comment.trim() === "" ? {} : { comment: markdownToWiki(comment) }),
			});
		},
	);

	ipcMain.handle(CHANNEL.jiraDevelopment, async (_event, issueId: unknown) =>
		(await connected()).development(text(issueId, "issue id")),
	);

	ipcMain.handle(CHANNEL.jiraDevelopmentDetail, async (_event, issueId: unknown, kind: unknown) => {
		if (kind !== "branches" && kind !== "commits" && kind !== "pullRequests") {
			throw new Error("Invalid kind");
		}
		return (await connected()).developmentDetail(text(issueId, "issue id"), kind);
	});

	const optionalId = (value: unknown, name: string): string | null => {
		if (value === null) return null;
		const id = text(value, name);
		if (id.length > 200) throw new Error(`Invalid ${name}`);
		return id;
	};
	const field = (raw: unknown): JiraEditableField => {
		const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		return {
			fieldId: text(given.fieldId, "field"),
			name: typeof given.name === "string" ? given.name : "",
			custom: typeof given.custom === "string" ? given.custom : "",
		};
	};
	const option = (raw: unknown): JiraOption | null => {
		if (raw === null) return null;
		const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		return { id: text(given.id, "option"), name: typeof given.name === "string" ? given.name : "" };
	};
	const labels = (raw: unknown): string[] =>
		(Array.isArray(raw) ? raw : []).filter(
			(label): label is string => typeof label === "string" && label.length < 256,
		);

	ipcMain.handle(CHANNEL.jiraAssignableUsers, async (_event, key: unknown, query: unknown) =>
		(await connected()).assignableUsers(text(key, "issue key"), text(query, "query").slice(0, 200)),
	);
	ipcMain.handle(CHANNEL.jiraAssign, async (_event, key: unknown, userId: unknown) =>
		(await connected()).assign(text(key, "issue key"), optionalId(userId, "user")),
	);
	ipcMain.handle(CHANNEL.jiraMentionUsers, async (_event, query: unknown) =>
		(await connected()).mentionUsers(text(query, "query").slice(0, 200)),
	);
	ipcMain.handle(CHANNEL.jiraSprints, async (_event, key: unknown, boardId: unknown) =>
		(await connected()).sprints(text(key, "issue key"), optionalId(boardId, "board")),
	);
	ipcMain.handle(CHANNEL.jiraMoveToSprint, async (_event, key: unknown, sprintId: unknown) =>
		(await connected()).moveToSprint(text(key, "issue key"), optionalId(sprintId, "sprint")),
	);
	ipcMain.handle(CHANNEL.jiraFieldOptions, async (_event, key: unknown, raw: unknown) =>
		(await connected()).fieldOptions(text(key, "issue key"), field(raw)),
	);
	ipcMain.handle(CHANNEL.jiraSetField, async (_event, key: unknown, raw: unknown, value: unknown) =>
		(await connected()).setField(text(key, "issue key"), field(raw), option(value)),
	);
	ipcMain.handle(
		CHANNEL.jiraUpdateLabels,
		async (_event, key: unknown, add: unknown, remove: unknown) =>
			(await connected()).updateLabels(text(key, "issue key"), labels(add), labels(remove)),
	);
	ipcMain.handle(CHANNEL.jiraSetDescription, async (_event, key: unknown, value: unknown) =>
		(await connected()).setDescription(
			text(key, "issue key"),
			text(value, "description").slice(0, 200_000),
		),
	);
	ipcMain.handle(CHANNEL.jiraLabelSuggestions, async (_event, query: unknown) =>
		(await connected()).labelSuggestions(text(query, "query").slice(0, 200)),
	);
	ipcMain.handle(CHANNEL.jiraAddComment, async (_event, key: unknown, wiki: unknown) =>
		(await connected()).addCommentWiki(
			text(key, "issue key"),
			text(wiki, "comment").slice(0, 32000),
		),
	);
	ipcMain.handle(CHANNEL.jiraUploadAttachment, async (_event, key: unknown, raw: unknown) => {
		const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
		const bytes = given.bytes;
		if (!(bytes instanceof Uint8Array) || bytes.byteLength > 20 * 1024 * 1024) {
			throw new Error("Invalid file");
		}
		const type = text(given.type, "type");
		if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) throw new Error("Invalid file type");
		return (await connected()).uploadAttachment(
			text(key, "issue key"),
			text(given.name, "name").slice(0, 120),
			bytes,
			type,
		);
	});

	ipcMain.handle(CHANNEL.jiraSearch, async (_event, query: unknown, next: unknown) =>
		(await connected()).search(
			searchJql(text(query, "search").slice(0, 2000)),
			typeof next === "string" && next.length < 4000 ? next : null,
		),
	);

	return { jira };
}
