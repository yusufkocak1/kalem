/** Dresses all of `root` once, and from then on only the pages that are drawn again. */
export function dressPages(root: HTMLElement, dress: (part: HTMLElement) => void): void {
	new MutationObserver((records) => {
		const drawn = new Set<HTMLElement>();
		for (const { target } of records) {
			if (!root.contains(target)) continue;
			drawn.add((target as Element).closest<HTMLElement>(".settings-section") ?? root);
		}
		for (const part of drawn.has(root) ? [root] : drawn) dress(part);
	}).observe(root, { childList: true, subtree: true });
	dress(root);
}
