import {
	JsonObject,
	type NewId,
	type ProviderStreamEvent,
	type StopReason,
	type Usage,
} from "@pk/schema";
import type { Chunk } from "./chunk.ts";

/** What the mapper carries between chunks. */
export interface MapperState {
	readonly calls: number;
	readonly usage: Usage | undefined;
	readonly finishReason: string | undefined;
}

/** The state before the first chunk. */
export const INITIAL_STATE: MapperState = {
	calls: 0,
	usage: undefined,
	finishReason: undefined,
};

const REFUSALS = new Set([
	"SAFETY",
	"PROHIBITED_CONTENT",
	"BLOCKLIST",
	"SPII",
	"RECITATION",
	"IMAGE_SAFETY",
]);

/** A finish reason as pk's stop reason; any call made means `tool_use` (spec 0030 AC-3). Pure. */
export function toStopReason(finishReason: string, calls: number): StopReason {
	if (calls > 0) return "tool_use";
	if (finishReason === "STOP") return "end_turn";
	if (finishReason === "MAX_TOKENS") return "max_tokens";
	if (REFUSALS.has(finishReason)) return "refusal";
	return "other";
}

/** Usage metadata in pk terms: uncached input, output with thoughts. Pure. */
export function toUsage(meta: NonNullable<Chunk["usageMetadata"]>): Usage {
	const prompt = meta.promptTokenCount ?? 0;
	const cached = meta.cachedContentTokenCount ?? 0;
	const thoughts = meta.thoughtsTokenCount ?? 0;
	return {
		inputTokens: Math.max(0, prompt - cached),
		cacheReadTokens: cached,
		cacheWriteTokens: 0,
		outputTokens: (meta.candidatesTokenCount ?? 0) + thoughts,
		...(meta.thoughtsTokenCount === undefined
			? {}
			: { reasoningTokens: thoughts }),
	};
}

/** One chunk's events, in part order (spec 0030 AC-3). Pure apart from `newId`. */
export function mapChunk(
	state: MapperState,
	chunk: Chunk,
	newId: NewId,
): {
	readonly state: MapperState;
	readonly events: readonly ProviderStreamEvent[];
} {
	const candidate = chunk.candidates?.[0];
	const events: ProviderStreamEvent[] = [];
	let calls = state.calls;
	for (const part of candidate?.content?.parts ?? []) {
		if (part.thoughtSignature !== undefined && part.thought !== true) {
			events.push({ type: "reasoning_replay", data: part.thoughtSignature });
		}
		if (part.functionCall !== undefined) {
			const callId = newId("call");
			const parsed = JsonObject.safeParse(part.functionCall.args ?? {});
			const input = parsed.success ? parsed.data : {};
			events.push(
				{ type: "tool_call_start", callId, name: part.functionCall.name },
				{ type: "tool_call_delta", callId, argsText: JSON.stringify(input) },
				{
					type: "tool_call_end",
					callId,
					input,
					...(parsed.success
						? {}
						: { inputError: "The arguments were not plain JSON values." }),
				},
			);
			calls += 1;
			continue;
		}
		if (part.text !== undefined && part.text !== "") {
			events.push(
				part.thought === true
					? { type: "reasoning_delta", text: part.text }
					: { type: "text_delta", text: part.text },
			);
		}
		if (part.thought === true && part.thoughtSignature !== undefined) {
			events.push({ type: "reasoning_replay", data: part.thoughtSignature });
		}
	}
	const blocked = chunk.promptFeedback?.blockReason;
	return {
		state: {
			calls,
			usage:
				chunk.usageMetadata === undefined
					? state.usage
					: toUsage(chunk.usageMetadata),
			finishReason:
				candidate?.finishReason ??
				(blocked === undefined ? state.finishReason : "SAFETY"),
		},
		events,
	};
}

/** Why a stream could not finish. */
export type StreamFailure = { readonly kind: "no_finish" };

/** The closing events: usage, then the stop; or a failure when no finish reason came (AC-3). Pure. */
export function finishStream(
	state: MapperState,
):
	| { readonly events: readonly ProviderStreamEvent[] }
	| { readonly failure: StreamFailure } {
	if (state.finishReason === undefined)
		return { failure: { kind: "no_finish" } };
	return {
		events: [
			...(state.usage === undefined
				? []
				: [{ type: "usage" as const, usage: state.usage }]),
			{ type: "stop", reason: toStopReason(state.finishReason, state.calls) },
		],
	};
}
