/**
 * Parses a duration like "1h30m", "45s" or "2h5s" into whole seconds.
 * Units are h, m and s, each a whole number, each at most once and in that order.
 * Throws an Error for anything else, including an empty string.
 */
export function parseDuration(text: string): number {
	const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
	if (match === null || text === "") throw new Error(`bad duration: ${text}`);
	const [, h = "0", m = "0", s = "0"] = match;
	return Number(h) * 3600 + Number(m) * 60 + Number(s);
}
