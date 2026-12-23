/** Desktop releases are the ones tagged `desktop-v<version>`; the repository has other tags too. */
export const RELEASES_URL = "https://api.github.com/repos/yusufkocak1/kalem/releases?per_page=30";
/**
 * The same releases as an Atom feed on github.com. The API allows 60
 * anonymous requests an hour per IP, which a shared office network uses up
 * and then answers 403; the feed has no such limit but lists no assets.
 */
export const RELEASES_FEED_URL = "https://github.com/yusufkocak1/kalem/releases.atom";
const REPO_URL = "https://github.com/yusufkocak1/kalem";
const TAG_PREFIX = "desktop-v";

export interface Release {
	readonly version: string;
	readonly tag: string;
	/** The release's web page. */
	readonly page: string;
	/** Where `latest.yml` and the installer are downloaded from. */
	readonly downloads: string;
	/** Whether the release carries the installer's update manifest. */
	readonly installable: boolean;
}

/** `[major, minor, patch]`, or `null` for anything that is not a plain release version. */
function parts(version: string): [number, number, number] | null {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
	return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: string, b: string): number {
	const left = parts(a);
	const right = parts(b);
	if (left === null || right === null) return 0;
	for (let i = 0; i < 3; i++) {
		const diff = (left[i] as number) - (right[i] as number);
		if (diff !== 0) return Math.sign(diff);
	}
	return 0;
}

/**
 * The newest published desktop release in a GitHub releases listing. With `needs`, only one that
 * has a file with that ending: the macOS files can come after the Windows ones.
 */
export function latestRelease(listing: unknown, needs?: string): Release | null {
	if (!Array.isArray(listing)) return null;
	let best: Release | null = null;
	for (const raw of listing) {
		if (typeof raw !== "object" || raw === null) continue;
		const release = raw as Record<string, unknown>;
		const tag = release.tag_name;
		if (typeof tag !== "string" || !tag.startsWith(TAG_PREFIX)) continue;
		if (release.draft === true || release.prerelease === true) continue;
		const version = tag.slice(TAG_PREFIX.length);
		if (parts(version) === null) continue;
		if (best !== null && compareVersions(version, best.version) <= 0) continue;

		const assets = Array.isArray(release.assets) ? release.assets : [];
		const names = assets.map((asset) => String((asset as { name?: unknown } | null)?.name ?? ""));
		if (needs !== undefined && !names.some((name) => name.endsWith(needs))) continue;
		const installable = names.includes("latest.yml");
		best = {
			version,
			tag,
			page: typeof release.html_url === "string" ? release.html_url : `${REPO_URL}/releases`,
			downloads: `${REPO_URL}/releases/download/${tag}`,
			installable,
		};
	}
	return best;
}

/**
 * The newest desktop release in the Atom feed. The feed leaves out drafts
 * but not pre-releases, and says nothing about assets: `installable` is
 * false until the caller finds the release's `latest.yml`.
 */
export function latestReleaseInFeed(feed: string): Release | null {
	let best: Release | null = null;
	for (const match of feed.matchAll(/\/releases\/tag\/([^"'<>\s]+)/g)) {
		const tag = decodeURIComponent(match[1] as string);
		if (!tag.startsWith(TAG_PREFIX)) continue;
		const version = tag.slice(TAG_PREFIX.length);
		if (parts(version) === null) continue;
		if (best !== null && compareVersions(version, best.version) <= 0) continue;
		best = {
			version,
			tag,
			page: `${REPO_URL}/releases/tag/${tag}`,
			downloads: `${REPO_URL}/releases/download/${tag}`,
			installable: false,
		};
	}
	return best;
}

/** Automatic checks run at most this often. */
export const CHECK_INTERVAL = 24 * 60 * 60 * 1000;

export function checkDue(lastCheck: number | null, now: number): boolean {
	return lastCheck === null || now - lastCheck >= CHECK_INTERVAL || now < lastCheck;
}
