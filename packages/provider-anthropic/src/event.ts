import { z } from "zod";

/** Counts and text read `null` as absent. Unknown keys are allowed everywhere. */
const count = z.number().nullish();
const text = z.string().nullish();

const MessageStart = z.looseObject({
	type: z.literal("message_start"),
	message: z.looseObject({
		usage: z
			.looseObject({
				input_tokens: count,
				cache_read_input_tokens: count,
				cache_creation_input_tokens: count,
				output_tokens: count,
			})
			.nullish(),
	}),
});

const MessageDelta = z.looseObject({
	type: z.literal("message_delta"),
	delta: z.looseObject({ stop_reason: text }).nullish(),
	usage: z
		.looseObject({
			output_tokens: count,
			output_tokens_details: z
				.looseObject({ thinking_tokens: count })
				.nullish(),
		})
		.nullish(),
});

const MessageStop = z.looseObject({ type: z.literal("message_stop") });

const BlockStart = z.looseObject({
	type: z.literal("content_block_start"),
	index: z.number().int(),
	content_block: z.looseObject({
		type: z.string(),
		id: text,
		name: text,
		input: z.unknown().optional(),
		text: text,
		thinking: text,
		signature: text,
		data: text,
	}),
});

const BlockDelta = z.looseObject({
	type: z.literal("content_block_delta"),
	index: z.number().int(),
	delta: z.looseObject({
		type: z.string(),
		text: text,
		thinking: text,
		signature: text,
		partial_json: text,
	}),
});

const BlockStop = z.looseObject({
	type: z.literal("content_block_stop"),
	index: z.number().int(),
});

/** The event types the stream mapper reads. Any other type (such as `ping`) is skipped. */
export const KNOWN_EVENT_TYPES: ReadonlySet<string> = new Set([
	"message_start",
	"message_delta",
	"message_stop",
	"content_block_start",
	"content_block_delta",
	"content_block_stop",
]);

/**
 * One raw Messages API stream event, as lenient as the API's growth needs. A known type with a wrong
 * shape fails the parse, which the adapter reports as `provider.stream_broken`. Not exported from the package.
 */
export const StreamEvent = z.discriminatedUnion("type", [
	MessageStart,
	MessageDelta,
	MessageStop,
	BlockStart,
	BlockDelta,
	BlockStop,
]);
/** One raw Messages API stream event. */
export type StreamEvent = z.infer<typeof StreamEvent>;
