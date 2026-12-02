/**
 * Fuzzy matching as code editors do it: the letters typed must appear in
 * order, and those that start a word (after `-`, `_`, `.`, `/`, a space, a
 * lower-case letter followed by a capital, or a digit) count for more, so
 * `fqc` finds `FareQuotationCommand` and `qop` finds `quick-open.ts`.
 */

/** `[start, end)` of the characters that matched, merged where they touch. */
export type MatchRange = readonly [number, number];

export interface FuzzyMatch {
	readonly score: number;
	readonly ranges: readonly MatchRange[];
}

const SEPARATORS = new Set(["-", "_", ".", "/", "\\", " ", "(", ")", "[", "]", ":", "#"]);

const START_BONUS = 12;
const WORD_BONUS = 9;
const STREAK_BONUS = 6;
const CASE_BONUS = 1;
const GAP_PENALTY = 1;

function isUpper(char: string): boolean {
	return char !== char.toLocaleLowerCase("en") && char === char.toLocaleUpperCase("en");
}

function isDigit(char: string): boolean {
	return char >= "0" && char <= "9";
}

/** How much a match at `index` is worth for starting a word there. */
export function boundaryBonus(text: string, index: number): number {
	if (index === 0) return START_BONUS;
	const char = text[index] as string;
	const before = text[index - 1] as string;
	if (SEPARATORS.has(before)) return WORD_BONUS;
	if (isUpper(char) && !isUpper(before)) return WORD_BONUS;
	if (isDigit(char) !== isDigit(before)) return WORD_BONUS / 2;
	return 0;
}

/** Lower case, one character for one, so that positions stay the text's. */
function fold(text: string, lang: string): string {
	let folded = "";
	for (const char of text) {
		const lower = char.toLocaleLowerCase(lang);
		folded +=
			lower.length === char.length ? lower : char.toLocaleLowerCase("en").slice(0, char.length);
	}
	return folded.length === text.length ? folded : text.toLocaleLowerCase(lang);
}

function isSubsequence(query: string, text: string): boolean {
	let at = 0;
	for (const char of query) {
		at = text.indexOf(char, at);
		if (at === -1) return false;
		at++;
	}
	return true;
}

function toRanges(positions: readonly number[]): MatchRange[] {
	const ranges: [number, number][] = [];
	for (const position of positions) {
		const last = ranges[ranges.length - 1];
		if (last !== undefined && last[1] === position) last[1] = position + 1;
		else ranges.push([position, position + 1]);
	}
	return ranges;
}

/**
 * The best way `query` matches `text`, or `null` when its letters are not
 * all there in order. Spaces in the query are ignored here; see `fuzzyTerms`.
 */
export function fuzzyMatch(query: string, text: string, lang = "en"): FuzzyMatch | null {
	const raw = query.replace(/\s+/g, "");
	if (raw === "") return { score: 0, ranges: [] };
	const needle = fold(raw, lang);
	const hay = fold(text, lang);
	if (needle.length > hay.length || !isSubsequence(needle, hay)) return null;

	const n = needle.length;
	const m = hay.length;
	const NONE = Number.NEGATIVE_INFINITY;
	// score[i * m + j]: best score with the query's i-th letter on the text's j-th.
	const score = new Float64Array(n * m).fill(NONE);
	const from = new Int32Array(n * m).fill(-1);

	for (let i = 0; i < n; i++) {
		let bestBefore = NONE;
		let bestBeforeAt = -1;
		for (let j = i; j < m; j++) {
			if (i > 0 && j >= 2) {
				const candidate = score[(i - 1) * m + j - 2] as number;
				if (candidate > bestBefore) {
					bestBefore = candidate;
					bestBeforeAt = j - 2;
				}
			}
			if (hay[j] !== needle[i]) continue;
			const own =
				1 +
				boundaryBonus(text, j) +
				(text[j] === raw[i] && isUpper(raw[i] as string) ? CASE_BONUS : 0);
			if (i === 0) {
				score[j] = own - Math.min(j, 3) * GAP_PENALTY;
				continue;
			}
			const streak = score[(i - 1) * m + j - 1] as number;
			const viaStreak = streak === NONE ? NONE : streak + own + STREAK_BONUS;
			const viaGap = bestBefore === NONE ? NONE : bestBefore + own - GAP_PENALTY;
			if (viaStreak >= viaGap && viaStreak !== NONE) {
				score[i * m + j] = viaStreak;
				from[i * m + j] = j - 1;
			} else if (viaGap !== NONE) {
				score[i * m + j] = viaGap;
				from[i * m + j] = bestBeforeAt;
			}
		}
	}

	let end = -1;
	let best = NONE;
	for (let j = n - 1; j < m; j++) {
		const value = score[(n - 1) * m + j] as number;
		if (value > best) {
			best = value;
			end = j;
		}
	}
	if (end === -1) return null;
	const positions: number[] = [];
	for (let i = n - 1, j = end; i >= 0 && j >= 0; i--) {
		positions.push(j);
		j = from[i * m + j] as number;
	}
	positions.reverse();
	// Of two equal matches, the shorter text is the likelier one.
	return { score: best - m * 0.02, ranges: toRanges(positions) };
}

/**
 * Each word of the query fuzzy matched on its own, all of them required:
 * `pay serv` finds `PaymentValidationService`. The ranges of all words.
 */
export function fuzzyTerms(query: string, text: string, lang = "en"): FuzzyMatch | null {
	const terms = query.split(/\s+/).filter((term) => term !== "");
	if (terms.length <= 1) return fuzzyMatch(query, text, lang);
	let score = 0;
	const ranges: MatchRange[] = [];
	for (const term of terms) {
		const found = fuzzyMatch(term, text, lang);
		if (found === null) return null;
		score += found.score;
		ranges.push(...found.ranges);
	}
	ranges.sort((a, b) => a[0] - b[0]);
	return { score, ranges: mergeRanges(ranges) };
}

export function mergeRanges(ranges: readonly MatchRange[]): MatchRange[] {
	const merged: [number, number][] = [];
	for (const [start, end] of ranges) {
		const last = merged[merged.length - 1];
		if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
		else merged.push([start, end]);
	}
	return merged;
}

/** The items that match, best first, with how each matched. */
export function fuzzyRank<T>(
	items: readonly T[],
	query: string,
	text: (item: T) => string,
	lang = "en",
	limit = 100,
): { item: T; match: FuzzyMatch }[] {
	const found: { item: T; match: FuzzyMatch; order: number }[] = [];
	for (const [order, item] of items.entries()) {
		const match = fuzzyTerms(query, text(item), lang);
		if (match !== null) found.push({ item, match, order });
	}
	found.sort((a, b) => b.match.score - a.match.score || a.order - b.order);
	return found.slice(0, limit).map(({ item, match }) => ({ item, match }));
}
