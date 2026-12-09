import type Anthropic from "@anthropic-ai/sdk";
import { catalogEntry, effortBudget } from "@pk/provider";
import type {
	AssistantMessage,
	ImageBlock,
	ModelRef,
	ModelRequest,
	ReasoningBlock,
	ToolResultBlock,
	UserMessage,
} from "@pk/schema";

/** The Messages API request body `toMessagesRequest` builds. */
export type MessagesRequest = Anthropic.MessageCreateParamsStreaming;
type ContentBlock = Anthropic.ContentBlockParam;
type ToolResultContent = Anthropic.TextBlockParam | Anthropic.ImageBlockParam;

/** `max_tokens` when the request sets no output limit (the Messages API requires one). */
export const DEFAULT_MAX_TOKENS = 8192;

/** The prefix a `reasoning_replay` carries for a `redacted_thinking` block, so it can be sent back as one. */
export const REDACTED_PREFIX = "redacted:";

const EPHEMERAL: Anthropic.CacheControlEphemeral = { type: "ephemeral" };

/** One API message before merging: a role and its blocks in order. */
interface Turn {
	readonly role: "user" | "assistant";
	readonly blocks: readonly ContentBlock[];
}

const imageBlock = (image: ImageBlock): Anthropic.ImageBlockParam => ({
	type: "image",
	source: { type: "base64", media_type: image.mediaType, data: image.data },
});

function toolResultBlock(
	block: ToolResultBlock,
): Anthropic.ToolResultBlockParam {
	const content = block.content.flatMap((c): ToolResultContent[] => {
		switch (c.type) {
			case "text":
				return c.text === "" ? [] : [{ type: "text", text: c.text }];
			case "image":
				return [imageBlock(c)];
			default: {
				const _exhaustive: never = c;
				return _exhaustive;
			}
		}
	});
	return {
		type: "tool_result",
		tool_use_id: block.callId,
		...(content.length > 0 ? { content } : {}),
		...(block.isError ? { is_error: true } : {}),
	};
}

/** One user message as a turn: its tool results first (the API wants them leading), then its own content. */
function userTurn(message: UserMessage): Turn {
	const results: ContentBlock[] = [];
	const own: ContentBlock[] = [];
	for (const block of message.content) {
		switch (block.type) {
			case "tool_result":
				results.push(toolResultBlock(block));
				continue;
			case "text":
				if (block.text !== "") own.push({ type: "text", text: block.text });
				continue;
			case "image":
				own.push(imageBlock(block));
				continue;
			default: {
				const _exhaustive: never = block;
				continue;
			}
		}
	}
	return { role: "user", blocks: [...results, ...own] };
}

const sameModel = (a: ModelRef, b: ModelRef): boolean =>
	a.provider === b.provider && a.model === b.model;

/**
 * A reasoning block as the API's signed thinking, or nothing. Only a replay made by this API for the
 * very model of the request goes back; any other reasoning is dropped (spec 0019 AC-2).
 */
function thinkingBlock(
	block: ReasoningBlock,
	model: ModelRef,
): ContentBlock | undefined {
	const replay = block.replay;
	if (
		replay === undefined ||
		replay.api !== "anthropic_messages" ||
		!sameModel(replay.model, model)
	) {
		return undefined;
	}
	if (replay.data.startsWith(REDACTED_PREFIX)) {
		return {
			type: "redacted_thinking",
			data: replay.data.slice(REDACTED_PREFIX.length),
		};
	}
	return { type: "thinking", thinking: block.text, signature: replay.data };
}

/** One assistant message as a turn: text, replayable thinking and tool calls, in their order. */
function assistantTurn(message: AssistantMessage, model: ModelRef): Turn {
	const blocks: ContentBlock[] = [];
	for (const block of message.content) {
		switch (block.type) {
			case "text":
				if (block.text !== "") blocks.push({ type: "text", text: block.text });
				continue;
			case "reasoning": {
				const thinking = thinkingBlock(block, model);
				if (thinking !== undefined) blocks.push(thinking);
				continue;
			}
			case "tool_call":
				blocks.push({
					type: "tool_use",
					id: block.id,
					name: block.name,
					input: block.inputError === undefined ? { ...block.input } : {},
				});
				continue;
			default: {
				const _exhaustive: never = block;
				continue;
			}
		}
	}
	return { role: "assistant", blocks };
}

/**
 * Joins consecutive turns of the same role into one, since the API needs alternating roles. In a
 * joined user turn the tool results still lead.
 */
function merge(turns: readonly Turn[]): Turn[] {
	// Fresh local arrays only: runs of same role turns, each joined into one.
	const runs: [Turn, ...Turn[]][] = [];
	for (const turn of turns) {
		const run = runs.at(-1);
		if (run?.[0].role === turn.role) run.push(turn);
		else runs.push([turn]);
	}
	return runs.map((run) => {
		const blocks = run.flatMap((turn) => turn.blocks);
		const role = run[0].role;
		return {
			role,
			blocks:
				role === "user"
					? [
							...blocks.filter((b) => b.type === "tool_result"),
							...blocks.filter((b) => b.type !== "tool_result"),
						]
					: blocks,
		};
	});
}

/** A copy of `block` with a cache breakpoint, for the block types that take one. */
function withCache(block: ContentBlock): ContentBlock {
	switch (block.type) {
		case "thinking":
		case "redacted_thinking":
			return block;
		default:
			return { ...block, cache_control: EPHEMERAL };
	}
}

/** Puts a cache breakpoint on the last block of the last user turn (spec 0019 AC-3). */
function cacheLastUser(turns: readonly Turn[]): Anthropic.MessageParam[] {
	const lastUser = turns.findLastIndex((t) => t.role === "user");
	return turns.map((turn, index) => {
		const blocks =
			index === lastUser
				? turn.blocks.map((b, at) =>
						at === turn.blocks.length - 1 ? withCache(b) : b,
					)
				: turn.blocks;
		return { role: turn.role, content: [...blocks] };
	});
}

/**
 * The effort fields for a request (spec 0045 vendor mapping). A catalog `budget` model gets a
 * thinking token budget; any other model gets `output_config.effort` with adaptive thinking. No
 * effort, or a budget model whose output limit is too small, gives nothing. Pure.
 */
export function effortFields(
	request: ModelRequest,
): Pick<MessagesRequest, "output_config" | "thinking"> {
	const effort = request.effort;
	if (effort === undefined) return {};
	if (catalogEntry(request.model)?.effort?.mode === "budget") {
		const budget = effortBudget(
			effort,
			request.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
		);
		return budget === undefined
			? {}
			: { thinking: { type: "enabled", budget_tokens: budget } };
	}
	return { output_config: { effort }, thinking: { type: "adaptive" } };
}

/**
 * Builds the Messages API request for a conversation that already passes `checkConversation`
 * (spec 0019 AC-2, AC-3). Pure. The system prompt is a top level text block; empty messages are
 * skipped and same role runs merged; reasoning goes back only as this model's own signed thinking.
 * Cache breakpoints mark the system block, the last tool and the last user block (3 of the API's 4).
 */
export function toMessagesRequest(request: ModelRequest): MessagesRequest {
	const turns = request.messages
		.map((message) =>
			message.role === "user"
				? userTurn(message)
				: assistantTurn(message, request.model),
		)
		.filter((turn) => turn.blocks.length > 0);
	const lastTool = request.tools.length - 1;
	return {
		model: request.model.model,
		max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
		...(request.system === ""
			? {}
			: {
					system: [
						{ type: "text", text: request.system, cache_control: EPHEMERAL },
					],
				}),
		messages: cacheLastUser(merge(turns)),
		...(request.tools.length > 0
			? {
					tools: request.tools.map(
						(tool, index): Anthropic.Tool => ({
							name: tool.name,
							description: tool.description,
							input_schema: { ...tool.inputSchema, type: "object" },
							...(index === lastTool ? { cache_control: EPHEMERAL } : {}),
						}),
					),
				}
			: {}),
		...effortFields(request),
		stream: true,
	};
}
