/** A server sent events reader: splits text into events and yields each event's joined `data` lines. Pure state. */
export interface SseState {
	readonly buffer: string;
}

/** The state before any text. */
export const SSE_START: SseState = { buffer: "" };

/** Feeds `text`; returns the complete events' data and the leftover. Pure. */
export function feedSse(
	state: SseState,
	text: string,
): { readonly state: SseState; readonly data: readonly string[] } {
	const all = (state.buffer + text).replace(/\r\n?/g, "\n");
	const blocks = all.split("\n\n");
	const rest = blocks.pop() ?? "";
	return { state: { buffer: rest }, data: blocks.flatMap(eventData) };
}

/** Whatever is left when the stream ends, as a last event if it has data. Pure. */
export function endSse(state: SseState): readonly string[] {
	return eventData(state.buffer.replace(/\r\n?/g, "\n"));
}

function eventData(block: string): string[] {
	const lines = block
		.split("\n")
		.filter((line) => line.startsWith("data:"))
		.map((line) => line.slice(5).replace(/^ /, ""));
	return lines.length === 0 ? [] : [lines.join("\n")];
}
