import {
	type CallId,
	JsonObject,
	type NewId,
	type ProviderStreamEvent,
	type StopReason,
	TOOL_NAME_PATTERN,
	type Usage,
} from "@pk/schema";
import type { StreamEvent } from "./event.ts";
import { REDACTED_PREFIX } from "./request.ts";

/** One content block the mapper is following, by its stream `index`. */
type Block =
	| {
			readonly kind: "tool";
			readonly index: number;
			readonly callId: CallId;
			/** The input the block started with, used when no `input_json_delta` follows. */
			readonly startInput: unknown;
			readonly args: string;
			readonly ended: boolean;
	  }
	| {
			readonly kind: "thinking";
			readonly index: number;
			readonly signature: string;
	  };

/** The stream mapper's per call state. Changes only through `mapEvent`. */
export interface MapperState {
	readonly blocks: readonly Block[];
	/** Input counts from `message_start`; `undefined` until it comes. */
	readonly input:
		| {
				readonly inputTokens: number;
				readonly cacheReadTokens: number;
				readonly cacheWriteTokens: number;
		  }
		| undefined;
	readonly outputTokens: number;
	readonly thinkingTokens: number | undefined;
	readonly stopReason: string | undefined;
	readonly sawMessageStop: boolean;
}

/** Why a stream cannot finish normally. The adapter turns it into a `ProviderError`. */
export type StreamFailure =
	| { readonly kind: "bad_event" }
	| { readonly kind: "truncated" };

/** The state before the first event. */
export const INITIAL_STATE: MapperState = {
	blocks: [],
	input: undefined,
	outputTokens: 0,
	thinkingTokens: undefined,
	stopReason: undefined,
	sawMessageStop: false,
};

const MAX_ERROR_TEXT = 2000;
const CUT_OFF = "reply was cut off at the output limit";
const UNFINISHED = "the server never finished this tool call";

const tokens = (value: number | null | undefined): number =>
	value === null || value === undefined || !Number.isFinite(value)
		? 0
		: Math.max(0, Math.round(value));

const nonEmpty = (value: string | null | undefined): string | undefined =>
	value === null || value === undefined || value === "" ? undefined : value;

/** Repairs a tool name to fit `TOOL_NAME_PATTERN`: invalid characters become `_`, cut to 64, empty is `_`. */
function repairName(name: string): string {
	if (TOOL_NAME_PATTERN.test(name)) return name;
	const fixed = name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
	return fixed === "" ? "_" : fixed;
}

const cut = (text: string): string => text.slice(0, MAX_ERROR_TEXT);

/** A tool call's parsed input, or `{}` with the reason it could not be used. */
function parseInput(block: Extract<Block, { kind: "tool" }>): {
	readonly input: JsonObject;
	readonly inputError?: string;
} {
	if (block.args.trim() === "") {
		const start = JsonObject.safeParse(block.startInput);
		return { input: start.success ? start.data : {} };
	}
	let value: unknown;
	try {
		value = JSON.parse(block.args);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			input: {},
			inputError: cut(`arguments are not valid JSON: ${message}`),
		};
	}
	const parsed =
		typeof value === "object" && value !== null && !Array.isArray(value)
			? JsonObject.safeParse(value)
			: undefined;
	return parsed?.success === true
		? { input: parsed.data }
		: { input: {}, inputError: "arguments must be a JSON object" };
}

const replace = (blocks: readonly Block[], next: Block): readonly Block[] =>
	blocks.map((block) => (block.index === next.index ? next : block));

/**
 * Applies one parsed stream event (spec 0019 AC-4): text and thinking deltas, a signature or a redacted
 * block as `reasoning_replay`, tool calls keyed by block index with a fresh `newId("call")` each, input
 * counts from `message_start`, output count and stop reason from the last `message_delta`. Pure, apart
 * from minting call ids with the injected `newId`.
 */
export function mapEvent(
	state: MapperState,
	event: StreamEvent,
	newId: NewId,
): {
	readonly state: MapperState;
	readonly events: readonly ProviderStreamEvent[];
} {
	switch (event.type) {
		case "message_start": {
			const usage = event.message.usage;
			return {
				state: {
					...state,
					input: {
						inputTokens: tokens(usage?.input_tokens),
						cacheReadTokens: tokens(usage?.cache_read_input_tokens),
						cacheWriteTokens: tokens(usage?.cache_creation_input_tokens),
					},
					outputTokens: tokens(usage?.output_tokens),
				},
				events: [],
			};
		}
		case "message_delta": {
			const output = event.usage?.output_tokens;
			const thinking = event.usage?.output_tokens_details?.thinking_tokens;
			return {
				state: {
					...state,
					stopReason: nonEmpty(event.delta?.stop_reason) ?? state.stopReason,
					outputTokens:
						output === null || output === undefined
							? state.outputTokens
							: tokens(output),
					thinkingTokens:
						thinking === null || thinking === undefined
							? state.thinkingTokens
							: tokens(thinking),
				},
				events: [],
			};
		}
		case "message_stop":
			return { state: { ...state, sawMessageStop: true }, events: [] };
		case "content_block_start": {
			const block = event.content_block;
			switch (block.type) {
				case "text": {
					const text = nonEmpty(block.text);
					return {
						state,
						events: text === undefined ? [] : [{ type: "text_delta", text }],
					};
				}
				case "thinking": {
					const text = nonEmpty(block.thinking);
					return {
						state: {
							...state,
							blocks: [
								...state.blocks,
								{
									kind: "thinking",
									index: event.index,
									signature: block.signature ?? "",
								},
							],
						},
						events:
							text === undefined ? [] : [{ type: "reasoning_delta", text }],
					};
				}
				case "redacted_thinking":
					return {
						state,
						events: [
							{
								type: "reasoning_replay",
								data: `${REDACTED_PREFIX}${block.data ?? ""}`,
							},
						],
					};
				case "tool_use": {
					const callId = newId("call");
					return {
						state: {
							...state,
							blocks: [
								...state.blocks,
								{
									kind: "tool",
									index: event.index,
									callId,
									startInput: block.input,
									args: "",
									ended: false,
								},
							],
						},
						events: [
							{
								type: "tool_call_start",
								callId,
								name: repairName(block.name ?? ""),
							},
						],
					};
				}
				default:
					// Server tool blocks and anything newer: not part of pk's conversation.
					return { state, events: [] };
			}
		}
		case "content_block_delta": {
			const delta = event.delta;
			const block = state.blocks.find((b) => b.index === event.index);
			switch (delta.type) {
				case "text_delta": {
					const text = nonEmpty(delta.text);
					return {
						state,
						events: text === undefined ? [] : [{ type: "text_delta", text }],
					};
				}
				case "thinking_delta": {
					const text = nonEmpty(delta.thinking);
					return {
						state,
						events:
							text === undefined ? [] : [{ type: "reasoning_delta", text }],
					};
				}
				case "signature_delta": {
					if (block?.kind !== "thinking") return { state, events: [] };
					// Signatures arrive whole in practice; joining keeps a split one intact.
					const signature = block.signature + (delta.signature ?? "");
					return {
						state: {
							...state,
							blocks: replace(state.blocks, { ...block, signature }),
						},
						events: [],
					};
				}
				case "input_json_delta": {
					const argsText = nonEmpty(delta.partial_json);
					if (block?.kind !== "tool" || block.ended || argsText === undefined)
						return { state, events: [] };
					return {
						state: {
							...state,
							blocks: replace(state.blocks, {
								...block,
								args: block.args + argsText,
							}),
						},
						events: [
							{ type: "tool_call_delta", callId: block.callId, argsText },
						],
					};
				}
				default:
					return { state, events: [] };
			}
		}
		case "content_block_stop": {
			const block = state.blocks.find((b) => b.index === event.index);
			if (block === undefined) return { state, events: [] };
			switch (block.kind) {
				case "thinking":
					return {
						state: {
							...state,
							blocks: state.blocks.filter((b) => b.index !== event.index),
						},
						events:
							block.signature === ""
								? []
								: [{ type: "reasoning_replay", data: block.signature }],
					};
				case "tool":
					if (block.ended) return { state, events: [] };
					return {
						state: {
							...state,
							blocks: replace(state.blocks, { ...block, ended: true }),
						},
						events: [
							{
								type: "tool_call_end",
								callId: block.callId,
								...parseInput(block),
							},
						],
					};
				default: {
					const _exhaustive: never = block;
					return _exhaustive;
				}
			}
		}
		default: {
			const _exhaustive: never = event;
			return _exhaustive;
		}
	}
}

/** The API's stop reason in pk's terms (spec 0019 AC-4). */
export function toStopReason(reason: string | undefined): StopReason {
	switch (reason) {
		case "end_turn":
		case "stop_sequence":
			return "end_turn";
		case "tool_use":
			return "tool_use";
		case "max_tokens":
			return "max_tokens";
		case "refusal":
			return "refusal";
		default:
			return "other";
	}
}

/**
 * Runs once when the SSE stream ends: ends any tool call the server left open (with an error), then one
 * `usage` when `message_start` came, then one `stop`. A stream with no `message_stop` is a `truncated`
 * failure instead.
 */
export function finish(
	state: MapperState,
):
	| { readonly events: readonly ProviderStreamEvent[] }
	| { readonly failure: StreamFailure } {
	if (!state.sawMessageStop) return { failure: { kind: "truncated" } };
	const cutOff = state.stopReason === "max_tokens";
	const open = state.blocks.flatMap((block) =>
		block.kind === "tool" && !block.ended ? [block] : [],
	);
	const usage: Usage | undefined =
		state.input === undefined
			? undefined
			: {
					...state.input,
					outputTokens: state.outputTokens,
					...(state.thinkingTokens === undefined
						? {}
						: { reasoningTokens: state.thinkingTokens }),
				};
	return {
		events: [
			...open.map(
				(block): ProviderStreamEvent => ({
					type: "tool_call_end",
					callId: block.callId,
					input: {},
					inputError: cutOff ? CUT_OFF : UNFINISHED,
				}),
			),
			...(usage === undefined ? [] : [{ type: "usage" as const, usage }]),
			{ type: "stop", reason: toStopReason(state.stopReason) },
		],
	};
}
