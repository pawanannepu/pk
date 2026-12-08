/**
 * Where Up and Down are in the prompt history (spec 0014 AC-4): `index` into the entries while
 * browsing (`undefined` while editing your own draft), and the draft saved when browsing began.
 */
export interface HistoryCursor {
	readonly index?: number;
	readonly draft: string;
}

/** Not browsing, no saved draft. */
export const HISTORY_START: HistoryCursor = { draft: "" };

/** A step's result: the new cursor and the text to show. */
export interface HistoryStep {
	readonly cursor: HistoryCursor;
	readonly text: string;
}

/**
 * Up: the previous entry (entries are oldest first, so newest is recalled first). Saves the draft
 * when browsing starts. `undefined` when there is nothing older. Pure.
 */
export function historyUp(
	entries: readonly string[],
	cursor: HistoryCursor,
	text: string,
): HistoryStep | undefined {
	const from = cursor.index ?? entries.length;
	const index = from - 1;
	const entry = entries[index];
	if (index < 0 || entry === undefined) return undefined;
	const draft = cursor.index === undefined ? text : cursor.draft;
	return { cursor: { index, draft }, text: entry };
}

/**
 * Down: the next entry, and past the newest the saved draft. `undefined` when not browsing. Pure.
 */
export function historyDown(
	entries: readonly string[],
	cursor: HistoryCursor,
): HistoryStep | undefined {
	if (cursor.index === undefined) return undefined;
	const index = cursor.index + 1;
	const entry = entries[index];
	if (entry === undefined) return { cursor: HISTORY_START, text: cursor.draft };
	return { cursor: { index, draft: cursor.draft }, text: entry };
}

/** Enter on text ending in `\`: the text with the `\` swapped for a newline, else `undefined` (spec 0014 AC-1). Pure. */
export function continuedLine(text: string): string | undefined {
	return text.endsWith("\\") ? `${text.slice(0, -1)}\n` : undefined;
}
