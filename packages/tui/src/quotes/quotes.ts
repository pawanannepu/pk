import history from "./history.json";
import data from "./quotes.json";

/**
 * One quote the busy line shows while pk works (spec 0040). The collection merges three MIT licensed
 * sets, credited in THIRD_PARTY_NOTICES.md at the repository root.
 */
export interface Quote {
	readonly text: string;
	readonly author: string;
}

/** Every programming quote, in file order. */
export const QUOTES: readonly Quote[] = data;

/** Quotes from history and sport: leaders, scientists, explorers (public domain sayings). */
export const HISTORY_QUOTES: readonly Quote[] = history;

/** How long one quote stays on the busy line before the next. */
export const QUOTE_ROTATE_MS = 12_000;

/** The two colors of one quote: its words, and its author's name. */
export interface QuoteTones {
	readonly text: "accent" | "accentAlt";
	readonly author: "accent" | "accentAlt";
}

/** The colors for a quote, swapped from one quote to the next so the busy line feels alive. Pure. */
export function quoteTones(quote: Quote): QuoteTones {
	return hash(quote.text) % 2 === 0
		? { text: "accent", author: "accentAlt" }
		: { text: "accentAlt", author: "accent" };
}

/** A 32 bit FNV-1a hash of a string. Pure. */
function hash(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/**
 * The quote to show `elapsedMs` into the turn with this ID. The turn ID is random, so each turn opens
 * on a quote picked at random, and the quote changes every `QUOTE_ROTATE_MS`. Pure: the same turn and
 * time always give the same quote, so redraws never flicker. `undefined` only for an empty list.
 */
export function quoteAt(
	turnId: string,
	elapsedMs: number,
	quotes: readonly Quote[] = QUOTES,
): Quote | undefined {
	if (quotes.length === 0) return undefined;
	const step = Math.floor(Math.max(0, elapsedMs) / QUOTE_ROTATE_MS);
	const h = hash(`${turnId}:${step}`);
	// With the default pools, one quote in three comes from history, so they are not drowned out.
	if (quotes === QUOTES && HISTORY_QUOTES.length > 0 && h % 3 === 0) {
		return HISTORY_QUOTES[(h >>> 2) % HISTORY_QUOTES.length];
	}
	return quotes[h % quotes.length];
}
