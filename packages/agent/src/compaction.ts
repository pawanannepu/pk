import type { Message, MessageId, UserMessage } from "@pk/schema";

/** Before a model call, compact once the previous call's input reached this share of the window. */
export const AUTO_COMPACT_RATIO = 0.85;

/** The most recent turns a compaction keeps verbatim, when they fit in half the conversation. */
export const COMPACT_KEEP_TURNS = 2;

/** The first line of every summary message. */
export const SUMMARY_HEADING = "[Summary of the earlier conversation]";

/** The system prompt of a summary request. */
export const SUMMARY_SYSTEM =
	"You summarize a coding session between a user and pk, a terminal coding agent, so the session can continue from your summary. Be exact and complete; never invent.";

/** What the summarize model is asked to write (spec 0024 AC-2). */
export const SUMMARY_PROMPT = `Summarize the conversation so far so that work can continue from your summary alone; the messages above will be removed.

Keep, in this order:
1. The user's current task and their latest request, in their own words where it matters.
2. What has been done, and what is left to do, including every open to do item.
3. Every file that was read, created or edited, with what changed and why.
4. Decisions made, constraints the user gave, and errors met with how they were solved.
5. Any command, test or check that still needs to run.

Write plain text under short headings. Do not call tools. Do not add anything that did not happen.`;

/** How a conversation splits for compaction. */
export interface CompactionPlan {
	readonly replaced: readonly Message[];
	readonly tail: readonly Message[];
}

const isPrompt = (message: Message): boolean =>
	message.role === "user" &&
	message.content.some((block) => block.type === "text");

const charsOf = (messages: readonly Message[]): number =>
	messages.reduce((sum, message) => sum + JSON.stringify(message).length, 0);

/**
 * Splits the conversation (spec 0024 AC-1): fewer than two messages is nothing to compact
 * (`undefined`); the tail starts at the latest prompt; a tail over half the characters is replaced too.
 * Pure.
 */
export function planCompaction(
	conversation: readonly Message[],
): CompactionPlan | undefined {
	if (conversation.length < 2) return undefined;
	// Keep the latest turns verbatim (up to COMPACT_KEEP_TURNS) while they stay under half the text.
	const prompts = conversation.flatMap((m, i) => (isPrompt(m) ? [i] : []));
	for (let keep = COMPACT_KEEP_TURNS; keep > 1; keep--) {
		const from = prompts[prompts.length - keep];
		if (from === undefined || from === 0) continue;
		const tail = conversation.slice(from);
		if (charsOf(tail) * 2 <= charsOf(conversation)) {
			return { replaced: conversation.slice(0, from), tail };
		}
	}
	const start = conversation.findLastIndex(isPrompt);
	const tail = start < 0 ? [] : conversation.slice(start);
	const replaced = start < 0 ? conversation : conversation.slice(0, start);
	if (charsOf(tail) * 2 > charsOf(conversation)) {
		return { replaced: conversation, tail: [] };
	}
	if (replaced.length === 0) return undefined;
	return { replaced, tail };
}

/** The user message that asks for the summary, with the optional focus note. Pure. */
export function summaryRequestMessage(
	id: MessageId,
	at: string,
	focus?: string,
): UserMessage {
	const note = focus?.trim();
	return {
		id,
		role: "user",
		at,
		content: [
			{
				type: "text",
				text:
					note === undefined || note === ""
						? SUMMARY_PROMPT
						: `${SUMMARY_PROMPT}\n\nFocus: ${note}`,
			},
		],
	};
}

/** The summary as a user message that starts with `SUMMARY_HEADING`. Pure. */
export function summaryMessage(
	id: MessageId,
	at: string,
	text: string,
): UserMessage {
	return {
		id,
		role: "user",
		at,
		content: [{ type: "text", text: `${SUMMARY_HEADING}\n\n${text.trim()}` }],
	};
}

/** True for a summary message `summaryMessage` made. Pure. */
export function isSummary(message: Message): boolean {
	const first = message.content[0];
	return (
		message.role === "user" &&
		first !== undefined &&
		first.type === "text" &&
		first.text.startsWith(SUMMARY_HEADING)
	);
}
