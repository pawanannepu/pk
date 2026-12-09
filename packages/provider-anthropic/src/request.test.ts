import { describe, expect, test } from "bun:test";
import {
	CallId,
	type Message,
	MessageId,
	type ModelRequest,
	type ToolDefinition,
} from "@pk/schema";
import { DEFAULT_MAX_TOKENS, toMessagesRequest } from "./request.ts";

const MODEL = { provider: "anthropic", model: "claude-opus-5-5" } as const;
const AT = "2026-12-08T00:00:00.000Z";
const id = (n: number) =>
	MessageId.parse(`msg_01JDX8Z3QK5V7W9Y0A2B4C6D${String(n).padStart(2, "0")}`);
const call = (n: number) =>
	CallId.parse(`call_01JDX8Z3QK5V7W9Y0A2B4C6D${String(n).padStart(2, "0")}`);
const PNG = "iVBORw0KGgo=";

const user = (n: number, text: string): Message => ({
	id: id(n),
	at: AT,
	role: "user",
	content: [{ type: "text", text }],
});

const TOOL: ToolDefinition = {
	name: "read_file",
	description: "Read a file.",
	inputSchema: {
		type: "object",
		properties: { path: { type: "string" } },
		required: ["path"],
	},
	kind: "read",
};

const request = (
	messages: readonly Message[],
	extra: Partial<ModelRequest> = {},
): ModelRequest => ({
	model: MODEL,
	system: "be brief",
	messages,
	tools: [],
	...extra,
});

describe("request mapping (AC-2)", () => {
	test("system is a top level text block, max_tokens defaults to 8192, stream is on", () => {
		const body = toMessagesRequest(request([user(1, "hi")]));
		expect(body).toEqual({
			model: "claude-opus-5-5",
			max_tokens: DEFAULT_MAX_TOKENS,
			system: [
				{
					type: "text",
					text: "be brief",
					cache_control: { type: "ephemeral" },
				},
			],
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "hi", cache_control: { type: "ephemeral" } },
					],
				},
			],
			stream: true,
		});
		expect(DEFAULT_MAX_TOKENS).toBe(8192);
	});

	test("maxOutputTokens sets max_tokens; an empty system prompt is left out", () => {
		const body = toMessagesRequest(
			request([user(1, "hi")], { system: "", maxOutputTokens: 300 }),
		);
		expect(body.max_tokens).toBe(300);
		expect("system" in body).toBe(false);
	});

	test("a tool round trip: tool_use with the pk call id, tool_result with is_error, text and image", () => {
		const messages: Message[] = [
			user(1, "read it"),
			{
				id: id(2),
				at: AT,
				role: "assistant",
				model: MODEL,
				stopReason: "tool_use",
				content: [
					{ type: "text", text: "Reading." },
					{
						type: "tool_call",
						id: call(1),
						name: "read_file",
						input: { path: "a.png" },
					},
					{
						type: "tool_call",
						id: call(2),
						name: "read_file",
						input: {},
						inputError: "arguments are not valid JSON",
					},
				],
			},
			{
				id: id(3),
				at: AT,
				role: "user",
				content: [
					{
						type: "tool_result",
						callId: call(1),
						isError: false,
						content: [
							{ type: "text", text: "a picture" },
							{ type: "image", mediaType: "image/png", data: PNG },
						],
					},
					{
						type: "tool_result",
						callId: call(2),
						isError: true,
						content: [{ type: "text", text: "bad input" }],
						details: { shown: "only on screen" },
					},
				],
			},
		];
		const body = toMessagesRequest(request(messages, { system: "" }));
		expect(body.messages).toEqual([
			{ role: "user", content: [{ type: "text", text: "read it" }] },
			{
				role: "assistant",
				content: [
					{ type: "text", text: "Reading." },
					{
						type: "tool_use",
						id: call(1),
						name: "read_file",
						input: { path: "a.png" },
					},
					{ type: "tool_use", id: call(2), name: "read_file", input: {} },
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: call(1),
						content: [
							{ type: "text", text: "a picture" },
							{
								type: "image",
								source: { type: "base64", media_type: "image/png", data: PNG },
							},
						],
					},
					{
						type: "tool_result",
						tool_use_id: call(2),
						content: [{ type: "text", text: "bad input" }],
						is_error: true,
						cache_control: { type: "ephemeral" },
					},
				],
			},
		]);
		expect(JSON.stringify(body)).not.toContain("only on screen");
	});

	test("user images become base64 image blocks", () => {
		const body = toMessagesRequest(
			request([
				{
					id: id(1),
					at: AT,
					role: "user",
					content: [
						{ type: "image", mediaType: "image/jpeg", data: PNG },
						{ type: "text", text: "what is this" },
					],
				},
			]),
		);
		expect(body.messages[0]?.content).toEqual([
			{
				type: "image",
				source: { type: "base64", media_type: "image/jpeg", data: PNG },
			},
			{
				type: "text",
				text: "what is this",
				cache_control: { type: "ephemeral" },
			},
		]);
	});

	test("consecutive same role messages merge, keeping order, with tool results leading", () => {
		const messages: Message[] = [
			user(1, "one"),
			user(2, "two"),
			{
				id: id(3),
				at: AT,
				role: "assistant",
				model: MODEL,
				stopReason: "tool_use",
				content: [
					{ type: "tool_call", id: call(1), name: "read_file", input: {} },
				],
			},
			{
				id: id(4),
				at: AT,
				role: "user",
				content: [
					{
						type: "tool_result",
						callId: call(1),
						isError: false,
						content: [{ type: "text", text: "ok" }],
					},
				],
			},
			user(5, "and then"),
		];
		const body = toMessagesRequest(request(messages));
		expect(body.messages.map((m) => m.role)).toEqual([
			"user",
			"assistant",
			"user",
		]);
		expect(body.messages[0]?.content).toEqual([
			{ type: "text", text: "one" },
			{ type: "text", text: "two" },
		]);
		const last = body.messages[2]?.content;
		expect(Array.isArray(last) ? last.map((b) => b.type) : []).toEqual([
			"tool_result",
			"text",
		]);
	});

	test("an assistant message left empty is skipped, and its neighbours merge", () => {
		const messages: Message[] = [
			user(1, "a"),
			{
				id: id(2),
				at: AT,
				role: "assistant",
				model: MODEL,
				stopReason: "aborted",
				content: [],
			},
			user(3, "b"),
		];
		const body = toMessagesRequest(request(messages));
		expect(body.messages).toHaveLength(1);
	});

	test("reasoning goes back only as this API's and this model's own thinking", () => {
		const other = {
			provider: "anthropic",
			model: "claude-sonnet-5-5",
		} as const;
		const messages: Message[] = [
			user(1, "think"),
			{
				id: id(2),
				at: AT,
				role: "assistant",
				model: MODEL,
				stopReason: "end_turn",
				content: [
					{
						type: "reasoning",
						text: "mine",
						replay: { api: "anthropic_messages", model: MODEL, data: "sig-1" },
					},
					{
						type: "reasoning",
						text: "",
						replay: {
							api: "anthropic_messages",
							model: MODEL,
							data: "redacted:opaque",
						},
					},
					{
						type: "reasoning",
						text: "other model",
						replay: { api: "anthropic_messages", model: other, data: "sig-2" },
					},
					{
						type: "reasoning",
						text: "other api",
						replay: { api: "openai_chat", model: MODEL, data: "enc" },
					},
					{
						type: "reasoning",
						text: "plain, from an OpenAI style model",
					},
					{
						type: "reasoning",
						text: "same model name, another provider",
						replay: {
							api: "anthropic_messages",
							model: { provider: "proxy", model: MODEL.model },
							data: "sig-3",
						},
					},
					{ type: "text", text: "done" },
				],
			},
			user(3, "next"),
		];
		const body = toMessagesRequest(request(messages));
		expect(body.messages[1]?.content).toEqual([
			{ type: "thinking", thinking: "mine", signature: "sig-1" },
			{ type: "redacted_thinking", data: "opaque" },
			{ type: "text", text: "done" },
		]);
	});

	test("tools map to name, description and input_schema", () => {
		const second: ToolDefinition = {
			...TOOL,
			name: "list_dir",
			description: "List a folder.",
		};
		const body = toMessagesRequest(
			request([user(1, "hi")], { tools: [TOOL, second] }),
		);
		expect(body.tools).toEqual([
			{
				name: "read_file",
				description: "Read a file.",
				input_schema: { ...TOOL.inputSchema, type: "object" },
			},
			{
				name: "list_dir",
				description: "List a folder.",
				input_schema: { ...TOOL.inputSchema, type: "object" },
				cache_control: { type: "ephemeral" },
			},
		]);
	});
});

describe("cache breakpoints (AC-3)", () => {
	const count = (value: unknown): number =>
		JSON.stringify(value).split('"cache_control"').length - 1;

	test("system, last tool and last block of the last user message: exactly 3", () => {
		const messages: Message[] = [
			user(1, "first"),
			{
				id: id(2),
				at: AT,
				role: "assistant",
				model: MODEL,
				stopReason: "end_turn",
				content: [{ type: "text", text: "reply" }],
			},
			{
				id: id(3),
				at: AT,
				role: "user",
				content: [
					{ type: "text", text: "look" },
					{ type: "image", mediaType: "image/png", data: PNG },
				],
			},
		];
		const body = toMessagesRequest(request(messages, { tools: [TOOL] }));
		expect(count(body)).toBe(3);
		expect(body.messages[0]?.content).toEqual([
			{ type: "text", text: "first" },
		]);
		const last = body.messages[2]?.content;
		expect(Array.isArray(last) ? last.at(-1) : undefined).toMatchObject({
			type: "image",
			cache_control: { type: "ephemeral" },
		});
	});

	test("with no system and no tools, only the last user message is marked", () => {
		const body = toMessagesRequest(request([user(1, "hi")], { system: "" }));
		expect(count(body)).toBe(1);
	});

	test("when the conversation ends with an assistant message, the last user message still gets it", () => {
		const body = toMessagesRequest(
			request([
				user(1, "hi"),
				{
					id: id(2),
					at: AT,
					role: "assistant",
					model: MODEL,
					stopReason: "end_turn",
					content: [{ type: "text", text: "yo" }],
				},
			]),
		);
		expect(body.messages[0]?.content).toEqual([
			{ type: "text", text: "hi", cache_control: { type: "ephemeral" } },
		]);
		expect(body.messages[1]?.content).toEqual([{ type: "text", text: "yo" }]);
	});
});

describe("effort (spec 0045 AC-15)", () => {
	test("no effort sends no effort or thinking fields", () => {
		const body = toMessagesRequest(request([user(1, "hi")]));
		expect(body).not.toHaveProperty("output_config");
		expect(body).not.toHaveProperty("thinking");
	});
	test("an effort model gets output_config.effort and adaptive thinking", () => {
		const body = toMessagesRequest(
			request([user(1, "hi")], { effort: "high" }),
		);
		expect(body.output_config).toEqual({ effort: "high" });
		expect(body.thinking).toEqual({ type: "adaptive" });
	});
	test("a model outside the catalog uses the effort shape", () => {
		const body = toMessagesRequest(
			request([user(1, "hi")], {
				model: { provider: "anthropic", model: "claude-new" },
				effort: "max",
			}),
		);
		expect(body.output_config).toEqual({ effort: "max" });
	});
	test("a budget model gets a share of max_tokens", () => {
		const haiku = { provider: "anthropic", model: "claude-haiku-4-5" };
		const body = toMessagesRequest(
			request([user(1, "hi")], {
				model: haiku,
				effort: "low",
				maxOutputTokens: 64_000,
			}),
		);
		expect(body.thinking).toEqual({ type: "enabled", budget_tokens: 12_800 });
		expect(body).not.toHaveProperty("output_config");
		const small = toMessagesRequest(
			request([user(1, "hi")], {
				model: haiku,
				effort: "low",
				maxOutputTokens: 1_500,
			}),
		);
		expect(small).not.toHaveProperty("thinking");
	});
});
