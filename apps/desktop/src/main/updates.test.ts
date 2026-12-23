import { describe, expect, it } from "vitest";
import {
	CHECK_INTERVAL,
	checkDue,
	compareVersions,
	latestRelease,
	latestReleaseInFeed,
} from "./updates.js";

describe("compareVersions", () => {
	it("compares numerically, part by part", () => {
		expect(compareVersions("1.3.10", "1.3.9")).toBe(1);
		expect(compareVersions("1.3.8", "1.4.0")).toBe(-1);
		expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
		expect(compareVersions("1.0.0-beta", "0.9.0")).toBe(0);
	});
});

describe("latestRelease", () => {
	const release = (tag: string, extra: Record<string, unknown> = {}) => ({
		tag_name: tag,
		draft: false,
		prerelease: false,
		html_url: `https://github.com/yusufkocak1/kalem/releases/tag/${tag}`,
		assets: [{ name: "Kalem-Setup.exe" }],
		...extra,
	});

	it("picks the newest published desktop release", () => {
		const latest = latestRelease([
			release("v2.0.0"),
			release("desktop-v1.3.8"),
			release("desktop-v1.10.0", { assets: [{ name: "latest.yml" }] }),
			release("desktop-v1.11.0", { prerelease: true }),
			release("desktop-v1.12.0", { draft: true }),
			release("desktop-vnext"),
		]);
		expect(latest).toEqual({
			version: "1.10.0",
			tag: "desktop-v1.10.0",
			page: "https://github.com/yusufkocak1/kalem/releases/tag/desktop-v1.10.0",
			downloads: "https://github.com/yusufkocak1/kalem/releases/download/desktop-v1.10.0",
			installable: true,
		});
	});

	it("waits for the files of the system it runs on", () => {
		const listing = [
			release("desktop-v1.4.0"),
			release("desktop-v1.3.0", { assets: [{ name: "Kalem-1.3.0-arm64.dmg" }] }),
		];
		expect(latestRelease(listing)?.version).toBe("1.4.0");
		expect(latestRelease(listing, ".dmg")?.version).toBe("1.3.0");
	});

	it("survives unexpected responses", () => {
		expect(latestRelease({ message: "API rate limit exceeded" })).toBeNull();
		expect(latestRelease([null, 1, { tag_name: 5 }])).toBeNull();
	});
});

describe("checkDue", () => {
	it("checks once a day, and again if the clock went back", () => {
		expect(checkDue(null, 1000)).toBe(true);
		expect(checkDue(1000, 1000 + CHECK_INTERVAL - 1)).toBe(false);
		expect(checkDue(1000, 1000 + CHECK_INTERVAL)).toBe(true);
		expect(checkDue(5000, 1000)).toBe(true);
	});
});

describe("latestReleaseInFeed", () => {
	const entry = (tag: string) =>
		`<entry><id>tag:github.com,2008:Repository/1/${tag}</id>` +
		`<link rel="alternate" type="text/html" href="https://github.com/yusufkocak1/kalem/releases/tag/${tag}"/>` +
		`<title>${tag}</title></entry>`;

	it("picks the newest desktop release in the Atom feed", () => {
		const feed = `<?xml version="1.0"?><feed>${[
			entry("v2.0.0"),
			entry("desktop-v1.5.1"),
			entry("desktop-v1.10.0"),
			entry("desktop-vnext"),
		].join("")}</feed>`;
		expect(latestReleaseInFeed(feed)).toEqual({
			version: "1.10.0",
			tag: "desktop-v1.10.0",
			page: "https://github.com/yusufkocak1/kalem/releases/tag/desktop-v1.10.0",
			downloads: "https://github.com/yusufkocak1/kalem/releases/download/desktop-v1.10.0",
			installable: false,
		});
	});

	it("finds nothing in a feed without desktop releases", () => {
		expect(latestReleaseInFeed(`<feed>${entry("v1.0.0")}</feed>`)).toBeNull();
		expect(latestReleaseInFeed("")).toBeNull();
	});
});
