import { effortBudget } from "@pk/provider";
import type {
	AssistantMessage,
	EffortLevel,
	JsonObject,
	ModelRef,
	ModelRequest,
	UserMessage,
} from "@pk/schema";

/** One part of a Gemini `Content`. */
export type GeminiPart =
	| { readonly text: string; readonly thoughtSignature?: string }
	| {
			readonly inlineData: { readonly mimeType: string; readonly data: string };
	  }
	| {
			readonly functionCall: {
				readonly name: string;
				readonly args: JsonObject;
			};
			readonly thoughtSignature?: string;
	  }
	| {
			readonly functionResponse: {
				readonly name: string;
				readonly response: JsonObject;
			};
	  };

/** One turn of a Gemini conversation. */
export interface GeminiContent {
	readonly role: "user" | "model";
	readonly parts: readonly GeminiPart[];
}

/** The body of a `streamGenerateContent` call. */
export interface GeminiRequest {
	readonly contents: readonly GeminiContent[];
	readonly systemInstruction?: { readonly parts: readonly { text: string }[] };
	readonly tools?: readonly {
		readonly functionDeclarations: readonly {
			readonly name: string;
			readonly description: string;
			readonly parametersJsonSchema: JsonObject;
		}[];
	}[];
	readonly generationConfig: {
		readonly maxOutputTokens?: number;
		readonly thinkingConfig: {
			readonly includeThoughts: boolean;
			/** Gemini 3 and later (spec 0045). */
			readonly thinkingLevel?: EffortLevel;
			/** Gemini 2.x (spec 0045). */
			readonly thinkingBudget?: number;
		};
	};
}

/**
 * The thinking fields for a request (spec 0045 vendor mapping): a token budget for `gemini-2.*`
 * models, a thinking level for the rest, nothing without effort. Pure.
 */
export function thinkingEffort(
	request: ModelRequest,
): Pick<
	GeminiRequest["generationConfig"]["thinkingConfig"],
	"thinkingLevel" | "thinkingBudget"
> {
	const effort = request.effort;
	if (effort === undefined) return {};
	if (request.model.model.startsWith("gemini-2.")) {
		const budget = effortBudget(effort, request.maxOutputTokens);
		return budget === undefined ? {} : { thinkingBudget: budget };
	}
	return { thinkingLevel: effort };
}

const sameModel = (a: ModelRef, b: ModelRef): boolean =>
	a.provider === b.provider && a.model === b.model;

const withSignature = (part: GeminiPart, signature: string): GeminiPart =>
	"text" in part || "functionCall" in part
		? { ...part, thoughtSignature: signature }
		: part;

/**
 * An assistant message as `model` parts. A reasoning block's matching signature goes onto the next
 * part, or the last one when none follows (spec 0030 AC-2). Reasoning text is never sent.
 */
function modelContent(
	message: AssistantMessage,
	model: ModelRef,
): GeminiContent {
	const parts: GeminiPart[] = [];
	let pending: string | undefined;
	const add = (part: GeminiPart): void => {
		parts.push(pending === undefined ? part : withSignature(part, pending));
		pending = undefined;
	};
	for (const block of message.content) {
		switch (block.type) {
			case "text":
				if (block.text !== "") add({ text: block.text });
				continue;
			case "reasoning": {
				const replay = block.replay;
				if (
					replay !== undefined &&
					replay.api === "gemini" &&
					sameModel(replay.model, model)
				) {
					pending = replay.data;
				}
				continue;
			}
			case "tool_call":
				add({
					functionCall: {
						name: block.name,
						args: block.inputError === undefined ? block.input : {},
					},
				});
				continue;
			default: {
				const never: never = block;
				return never;
			}
		}
	}
	const last = parts.at(-1);
	if (pending !== undefined && last !== undefined) {
		parts[parts.length - 1] = withSignature(last, pending);
	}
	return { role: "model", parts };
}

/** A user message as `user` parts; tool results become `functionResponse` parts named from their call. */
function userContent(
	message: UserMessage,
	callNames: ReadonlyMap<string, string>,
): GeminiContent {
	const parts = message.content.flatMap((block): GeminiPart[] => {
		switch (block.type) {
			case "text":
				return block.text === "" ? [] : [{ text: block.text }];
			case "image":
				return [
					{ inlineData: { mimeType: block.mediaType, data: block.data } },
				];
			case "tool_result": {
				const text = block.content
					.flatMap((c) => (c.type === "text" ? [c.text] : []))
					.join("\n");
				const images = block.content.flatMap((c): GeminiPart[] =>
					c.type === "image"
						? [{ inlineData: { mimeType: c.mediaType, data: c.data } }]
						: [],
				);
				return [
					{
						functionResponse: {
							name: callNames.get(block.callId) ?? "unknown_tool",
							response: block.isError ? { error: text } : { output: text },
						},
					},
					...images,
				];
			}
			default: {
				const never: never = block;
				return never;
			}
		}
	});
	return { role: "user", parts };
}

/** Joins consecutive contents of the same role, since turns must alternate. Pure. */
function merge(contents: readonly GeminiContent[]): GeminiContent[] {
	// Fresh local arrays only: runs of same role contents, each joined into one.
	const runs: [GeminiContent, ...GeminiContent[]][] = [];
	for (const content of contents) {
		const run = runs.at(-1);
		if (run?.[0].role === content.role) run.push(content);
		else runs.push([content]);
	}
	return runs.map((run) => ({
		role: run[0].role,
		parts: run.flatMap((c) => c.parts),
	}));
}

/** Builds the `streamGenerateContent` body for a conversation that passes `checkConversation` (spec 0030 AC-2). Pure. */
export function toGeminiRequest(request: ModelRequest): GeminiRequest {
	const callNames = new Map(
		request.messages.flatMap((m) =>
			m.role === "assistant"
				? m.content.flatMap((b) =>
						b.type === "tool_call" ? [[b.id, b.name] as const] : [],
					)
				: [],
		),
	);
	const contents = request.messages
		.map((m) =>
			m.role === "user"
				? userContent(m, callNames)
				: modelContent(m, request.model),
		)
		.filter((c) => c.parts.length > 0);
	return {
		contents: merge(contents),
		...(request.system === ""
			? {}
			: { systemInstruction: { parts: [{ text: request.system }] } }),
		...(request.tools.length === 0
			? {}
			: {
					tools: [
						{
							functionDeclarations: request.tools.map((tool) => ({
								name: tool.name,
								description: tool.description,
								parametersJsonSchema: tool.inputSchema,
							})),
						},
					],
				}),
		generationConfig: {
			...(request.maxOutputTokens === undefined
				? {}
				: { maxOutputTokens: request.maxOutputTokens }),
			thinkingConfig: { includeThoughts: true, ...thinkingEffort(request) },
		},
	};
}
