/**
 * Parses a duration like "1h30m", "45s" or "2h5s" into whole seconds.
 * Units are h, m and s, each a whole number, each at most once and in that order.
 * Throws an Error for anything else, including an empty string.
 */
export function parseDuration(text: string): number {
	throw new Error(`not implemented: ${text}`);
}
