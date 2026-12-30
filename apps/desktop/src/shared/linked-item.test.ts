import { describe, expect, it } from "vitest";
import { isOnSite, itemFromText, linkedItemOf } from "./linked-item.js";

describe("linked items", () => {
	it("reads what a pasted key or address names", () => {
		expect(itemFromText(" qr-12 ")).toEqual({ kind: "jira", key: "QR-12", title: "", url: "" });
		expect(itemFromText("https://jira.acme.com/browse/QR-12")).toMatchObject({
			kind: "jira",
			key: "QR-12",
			url: "https://jira.acme.com/browse/QR-12",
		});
		expect(itemFromText("https://acme.atlassian.net/wiki/spaces/QR/pages/123/Plan")).toMatchObject({
			kind: "confluence",
			id: "123",
		});
		expect(itemFromText("https://wiki.acme.com/pages/viewpage.action?pageId=77")).toMatchObject({
			id: "77",
		});
		expect(itemFromText("https://wiki.acme.com/display/QR/Sprint+Plan")).toMatchObject({
			kind: "confluence",
			id: "",
		});
		expect(itemFromText("booking errors")).toBeNull();
		expect(itemFromText("https://acme.com/")).toBeNull();
	});

	it("takes only issues, pages and web addresses from an extension", () => {
		expect(linkedItemOf({ kind: "jira", key: "QR-1", url: "javascript:alert(1)" })).toEqual({
			kind: "jira",
			key: "QR-1",
			title: "",
			url: "",
		});
		expect(linkedItemOf({ kind: "confluence", id: "../7", url: "file:///etc" })).toBeNull();
		expect(linkedItemOf({ kind: "web", url: "https://acme.com" })).toBeNull();
		expect(linkedItemOf(null)).toBeNull();
	});

	it("tells the connected site's items from another's", () => {
		const item = linkedItemOf({
			kind: "jira",
			key: "QR-1",
			url: "https://jira.acme.com/browse/QR-1",
		});
		expect(item !== null && isOnSite(item, "https://jira.acme.com")).toBe(true);
		expect(item !== null && isOnSite(item, "https://other.atlassian.net")).toBe(false);
	});
});
