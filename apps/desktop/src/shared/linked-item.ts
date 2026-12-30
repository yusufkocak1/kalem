/** A Jira issue or a Confluence page something of an extension's is about, as it keeps it. Pure. */
import { issueKey, issueKeyFromUrl } from "./jira.js";

export type LinkedItem =
	| {
			readonly kind: "jira";
			readonly key: string;
			readonly title: string;
			/** Empty when no Jira is connected to know its site. */
			readonly url: string;
	  }
	| {
			readonly kind: "confluence";
			/** Empty for a page known only by its address. */
			readonly id: string;
			readonly title: string;
			readonly url: string;
	  };

const text = (value: unknown, max: number): string =>
	typeof value === "string" ? value.trim().slice(0, max) : "";

const webAddress = (value: unknown): string => {
	const address = text(value, 2000);
	return /^https?:\/\//i.test(address) ? address : "";
};

/** The item an extension names; `null` when it names none. */
export function linkedItemOf(raw: unknown): LinkedItem | null {
	const source = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const title = text(source.title, 300);
	const url = webAddress(source.url);
	if (source.kind === "jira") {
		const key = issueKey(text(source.key, 100)) ?? issueKeyFromUrl(url);
		return key === null ? null : { kind: "jira", key, title, url };
	}
	if (source.kind === "confluence") {
		const id = /^\d{1,20}$/.test(text(source.id, 20)) ? text(source.id, 20) : "";
		return id === "" && url === "" ? null : { kind: "confluence", id, title, url };
	}
	return null;
}

const PAGE_ADDRESS = /\/pages\/|[?&]pageId=\d|\/display\/[^/]+\/[^/]+|\/x\/[\w-]+\/?$/;

/** What a pasted key or address names by itself, without asking the server. */
export function itemFromText(input: string): LinkedItem | null {
	const given = input.trim();
	const url = webAddress(given);
	const key = issueKey(given) ?? issueKeyFromUrl(given);
	if (key !== null) return { kind: "jira", key, title: "", url };
	if (url === "" || !PAGE_ADDRESS.test(url)) return null;
	const id =
		/[?&]pageId=(\d+)/.exec(url)?.[1] ?? /\/pages\/(?:edit(?:-v2)?\/)?(\d+)/.exec(url)?.[1];
	return { kind: "confluence", id: id ?? "", title: "", url };
}

/** Whether the item is on the site the app is signed in to; one without an address is taken to be. */
export function isOnSite(item: LinkedItem, site: string): boolean {
	if (item.url === "") return true;
	try {
		return new URL(item.url).host === new URL(site).host;
	} catch {
		return false;
	}
}
