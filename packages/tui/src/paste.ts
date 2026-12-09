/** A paste of at least this many lines collapses into a token in the input. */
export const PASTE_COLLAPSE_LINES = 8;
/** A paste of at least this many characters collapses too, whatever its lines. */
export const PASTE_COLLAPSE_CHARS = 1_200;

/** The token a collapsed paste shows in the input: `[Pasted text #2 +56 lines]`. Pure. */
export function pasteToken(id: number, lines: number): string {
	return `[Pasted text #${id} +${lines} lines]`;
}

const TOKEN = /\[Pasted text #(\d+) \+\d+ lines\]/g;

/** The text with each known paste token replaced by the paste; unknown tokens stay. Pure. */
export function expandPasteTokens(
	text: string,
	pastes: ReadonlyMap<number, string>,
): string {
	return text.replace(
		TOKEN,
		(token, id: string) => pastes.get(Number(id)) ?? token,
	);
}
