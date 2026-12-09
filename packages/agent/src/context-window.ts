import type { Message, ToolResultContentBlock } from "@pk/schema";

/**
 * Short term memory: the sliding window over the conversation.
 *
 * pk keeps three tiers of memory, after the layout MemGPT/Letta and Anthropic's context engineering
 * guidance describe:
 *
 * 1. **Working context** (always in the window): system prompt, project instructions, the long term
 *    memory index, the to do list, and the most recent `KEEP_TURNS` turns verbatim.
 * 2. **Short term memory** (this file): older turns stay in the conversation, but once the window is
 *    half full their bulky tool output is cleared to a one line stub. The model can re-run a tool
 *    when it needs that output again, so nothing is lost that cannot be fetched back.
 * 3. **Rolling summary** (`compaction.ts`): near the limit, everything but the latest turns is folded
 *    into one summary message.
 * 4. **Long term memory** (`memory.ts`): notes saved across sessions, shown as an index in the system
 *    prompt and read in full only when the model asks for one (just in time retrieval).
 *
 * Clearing only ever edits what is sent; the stored conversation keeps every byte, so saving,
 * resuming and compaction see the full history.
 */

/** Turns (user prompts and everything after them) always kept verbatim. */
export const KEEP_TURNS = 6;
/** Clearing starts once the last call's input reached this share of the window. */
export const CLEAR_RATIO = 0.5;
/** Tool output shorter than this many characters is kept; it costs little. */
export const CLEAR_MIN_CHARS = 800;
/**
 * The cut point moves in steps of this many turns, so the prefix sent stays the same for several
 * turns in a row and the provider's prompt cache keeps hitting.
 */
export const CLEAR_STEP = 4;

/** What the sliding window did to one request. */
export interface ContextEdit {
	readonly messages: readonly Message[];
	/** Tool results whose output was replaced by a stub. */
	readonly cleared: number;
	/** Characters removed from the request. */
	readonly savedChars: number;
	/** Turns kept verbatim (all of them when nothing was cleared). */
	readonly keptTurns: number;
	/** Every turn in the conversation. */
	readonly turns: number;
}

const isPrompt = (message: Message): boolean =>
	message.role === "user" &&
	message.content.some((block) => block.type === "text");

/** The index of each prompt message, in order. Pure. */
export function turnStarts(messages: readonly Message[]): readonly number[] {
	return messages.flatMap((m, i) => (isPrompt(m) ? [i] : []));
}

const textOf = (blocks: readonly ToolResultContentBlock[]): string =>
	blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");

/** The stub that replaces a cleared tool output. Pure. */
export function clearedStub(text: string): string {
	const lines = text.split("\n");
	const first = (lines.find((l) => l.trim() !== "") ?? "").slice(0, 120);
	return `[older tool output cleared to save context: ${lines.length} lines, ${text.length} chars, starting "${first}". Run the tool again if you need it.]`;
}

/**
 * The messages to send (short term memory): when `active`, tool results older than the window lose
 * their bulky output. The cut sits at a multiple of `CLEAR_STEP` turns before the kept turns. Pure.
 */
export function editContext(
	messages: readonly Message[],
	options: { readonly active: boolean; readonly keepTurns?: number },
): ContextEdit {
	const starts = turnStarts(messages);
	const keep = options.keepTurns ?? KEEP_TURNS;
	const turns = starts.length;
	const older = Math.max(0, turns - keep);
	const stepped = Math.floor(older / CLEAR_STEP) * CLEAR_STEP;
	const cut = stepped === 0 ? 0 : (starts[stepped] ?? 0);
	if (!options.active || cut === 0) {
		return { messages, cleared: 0, savedChars: 0, keptTurns: turns, turns };
	}
	let cleared = 0;
	let savedChars = 0;
	const edited = messages.map((message, index): Message => {
		if (index >= cut || message.role !== "user") return message;
		let changed = false;
		const content = message.content.map((block) => {
			if (block.type !== "tool_result") return block;
			const text = textOf(block.content);
			const images = block.content.some((b) => b.type === "image");
			if (text.length < CLEAR_MIN_CHARS && !images) return block;
			const stub = clearedStub(text);
			changed = true;
			cleared += 1;
			savedChars += Math.max(0, text.length - stub.length);
			return {
				...block,
				content: [{ type: "text" as const, text: stub }],
			};
		});
		return changed ? { ...message, content } : message;
	});
	return {
		messages: edited,
		cleared,
		savedChars,
		keptTurns: turns - stepped,
		turns,
	};
}
