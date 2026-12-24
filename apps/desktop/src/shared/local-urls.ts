/** A link target that points at a file next to the document, not at the web or an anchor. */
export function isLocalUrl(url: string): boolean {
	return (
		url !== "" &&
		!/^[a-z][a-z0-9+.-]*:/i.test(url) &&
		!url.startsWith("#") &&
		!url.startsWith("/") &&
		!url.startsWith("\\")
	);
}

/** `img/a%20b.png?x#y` → path `img/a b.png`, suffix `?x#y`. */
export function splitUrl(url: string): { path: string; suffix: string } | null {
	const cut = url.search(/[?#]/);
	const raw = cut === -1 ? url : url.slice(0, cut);
	try {
		return { path: decodeURIComponent(raw), suffix: cut === -1 ? "" : url.slice(cut) };
	} catch {
		return null;
	}
}
