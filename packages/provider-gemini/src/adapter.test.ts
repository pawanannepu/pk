import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
	CallId,
	checkStreamOrder,
	MessageId,
	type ModelRequest,
} from "@pk/schema";
import { createGeminiProvider, streamUrl } from "./adapter.ts";
import { codeForStatus } from "./errors.ts";
import { toGeminiRequest } from "./request.ts";
import { endSse, feedSse, SSE_START } from "./sse.ts";
import { INITIAL_STATE, mapChunk, toStopReason } from "./stream-map.ts";
import {
	counterIds,
	fixture,
	fixtureFetch,
	type Reply,
	settle,
} from "./test-support.ts";

const KEY = "AIzaTestKey0123456789abcdefghijklmnop";
const MODEL = { provider: "gemini", model: "gemini-3.5-pro" } as const;
const at = "2026-12-08T00:00:00.000Z";
const mid = (n: number) =>
	MessageId.parse(`msg_01JDX8Z3QK5V7W9Y0A2B4C6D${String(n).padStart(2, "0")}`);
const call = (n: number) =>
	CallId.parse(`call_01JDX8Z3QK5V7W9Y0A2B4C6D${String(n).padStart(2, "0")}`);

const REQUEST: ModelRequest = {
	model: MODEL,
	system: "be brief",
	messages: [
		{ id: mid(1), at, role: "user", content: [{ type: "text", text: "hi" }] },
	],
	tools: [],
};

function adapter(reply: Reply) {
	const { fetch, seen } = fixtureFetch(reply);
	const provider = createGeminiProvider({
		id: "gemini",
		apiKey: () => KEY,
		keyHint: "GEMINI_API_KEY is set and valid",
		newId: counterIds(),
		fetch,
	});
	return { provider, seen };
}

async function play(reply: Reply, request = REQUEST) {
	const { provider, seen } = adapter(reply);
	const out = await settle(
		provider.stream(request, { signal: new AbortController().signal }),
	);
	return { ...out, seen };
}

describe("request mapping (AC-2)", () => {
	test("system, tools, tool results, images and signatures", () => {
		const body = toGeminiRequest({
			model: MODEL,
			system: "sys",
			maxOutputTokens: 100,
			tools: [
				{
					name: "read_file",
					description: "reads",
					inputSchema: { type: "object", properties: {} },
					kind: "read",
				},
			],
			messages: [
				{
					id: mid(1),
					at,
					role: "user",
					content: [
						{ type: "text", text: "look" },
						{ type: "image", mediaType: "image/png", data: "aGk=" },
					],
				},
				{
					id: mid(2),
					at,
					role: "assistant",
					model: MODEL,
					stopReason: "tool_use",
					content: [
						{
							type: "reasoning",
							text: "thinking",
							replay: { api: "gemini", model: MODEL, data: "sig" },
						},
						{
							type: "tool_call",
							id: call(1),
							name: "read_file",
							input: { path: "a" },
						},
						{
							type: "reasoning",
							text: "",
							replay: {
								api: "gemini",
								model: { provider: "gemini", model: "other" },
								data: "foreign",
							},
						},
						{
							type: "tool_call",
							id: call(2),
							name: "read_file",
							input: { path: "b" },
						},
					],
				},
				{
					id: mid(3),
					at,
					role: "user",
					content: [
						{
							type: "tool_result",
							callId: call(1),
							isError: false,
							content: [
								{ type: "text", text: "A" },
								{ type: "image", mediaType: "image/png", data: "aGk=" },
							],
						},
						{
							type: "tool_result",
							callId: call(2),
							isError: true,
							content: [{ type: "text", text: "no" }],
						},
					],
				},
			],
		});
		expect(body.systemInstruction).toEqual({ parts: [{ text: "sys" }] });
		expect(body.tools?.[0]?.functionDeclarations[0]?.name).toBe("read_file");
		expect(body.generationConfig).toEqual({
			maxOutputTokens: 100,
			thinkingConfig: { includeThoughts: true },
		});
		expect(body.contents).toEqual([
			{
				role: "user",
				parts: [
					{ text: "look" },
					{ inlineData: { mimeType: "image/png", data: "aGk=" } },
				],
			},
			{
				role: "model",
				parts: [
					{
						functionCall: { name: "read_file", args: { path: "a" } },
						thoughtSignature: "sig",
					},
					{ functionCall: { name: "read_file", args: { path: "b" } } },
				],
			},
			{
				role: "user",
				parts: [
					{
						functionResponse: { name: "read_file", response: { output: "A" } },
					},
					{ inlineData: { mimeType: "image/png", data: "aGk=" } },
					{
						functionResponse: { name: "read_file", response: { error: "no" } },
					},
				],
			},
		]);
	});

	test("a trailing signature goes on the last part", () => {
		const body = toGeminiRequest({
			...REQUEST,
			messages: [
				...REQUEST.messages,
				{
					id: mid(2),
					at,
					role: "assistant",
					model: MODEL,
					stopReason: "end_turn",
					content: [
						{ type: "text", text: "done" },
						{
							type: "reasoning",
							text: "",
							replay: { api: "gemini", model: MODEL, data: "s2" },
						},
					],
				},
			],
		});
		expect(body.contents[1]).toEqual({
			role: "model",
			parts: [{ text: "done", thoughtSignature: "s2" }],
		});
	});
});

describe("stream mapping (AC-3)", () => {
	test("text streams and usage maps", async () => {
		const { events, error, seen } = await play({ sse: fixture("text") });
		expect(error).toBeUndefined();
		expect(events).toEqual([
			{ type: "text_delta", text: "Hel" },
			{ type: "text_delta", text: "lo" },
			{
				type: "usage",
				usage: {
					inputTokens: 12,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
					outputTokens: 2,
				},
			},
			{ type: "stop", reason: "end_turn" },
		]);
		expect(checkStreamOrder(events)).toEqual([]);
		expect(seen[0]?.url).toBe(
			"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-pro:streamGenerateContent?alt=sse",
		);
	});

	test("thoughts, signatures and tool calls", async () => {
		const { events, error } = await play({ sse: fixture("tool-call") });
		expect(error).toBeUndefined();
		expect(events).toEqual([
			{ type: "reasoning_delta", text: "Let me look." },
			{ type: "reasoning_replay", data: "c2lnLTE=" },
			{ type: "tool_call_start", callId: call(1), name: "read_file" },
			{ type: "tool_call_delta", callId: call(1), argsText: '{"path":"a.ts"}' },
			{ type: "tool_call_end", callId: call(1), input: { path: "a.ts" } },
			{ type: "tool_call_start", callId: call(2), name: "read_file" },
			{ type: "tool_call_delta", callId: call(2), argsText: '{"path":"b.ts"}' },
			{ type: "tool_call_end", callId: call(2), input: { path: "b.ts" } },
			{
				type: "usage",
				usage: {
					inputTokens: 60,
					cacheReadTokens: 40,
					cacheWriteTokens: 0,
					outputTokens: 50,
					reasoningTokens: 30,
				},
			},
			{ type: "stop", reason: "tool_use" },
		]);
		expect(checkStreamOrder(events)).toEqual([]);
	});

	test("stop reasons", () => {
		expect(toStopReason("STOP", 0)).toBe("end_turn");
		expect(toStopReason("MAX_TOKENS", 0)).toBe("max_tokens");
		expect(toStopReason("SAFETY", 0)).toBe("refusal");
		expect(toStopReason("RECITATION", 0)).toBe("refusal");
		expect(toStopReason("MALFORMED_FUNCTION_CALL", 0)).toBe("other");
		expect(toStopReason("STOP", 1)).toBe("tool_use");
	});

	test("a blocked prompt is a refusal", () => {
		const step = mapChunk(
			INITIAL_STATE,
			{ promptFeedback: { blockReason: "SAFETY" } },
			counterIds(),
		);
		expect(step.state.finishReason).toBe("SAFETY");
	});

	test("a stream without a finish reason is broken", async () => {
		const { events, error } = await play({ sse: fixture("broken") });
		expect(events).toEqual([{ type: "text_delta", text: "partial" }]);
		expect(error).toMatchObject({ code: "provider.stream_broken" });
	});

	test("the SSE reader joins split events and CRLF", () => {
		const a = feedSse(SSE_START, 'data: {"a"');
		expect(a.data).toEqual([]);
		const b = feedSse(a.state, ":1}\r\n\r\ndata: x\n");
		expect(b.data).toEqual(['{"a":1}']);
		expect(endSse(b.state)).toEqual(["x"]);
	});
});

describe("errors and headers (AC-4, AC-5)", () => {
	test("status mapping", () => {
		expect(codeForStatus(400, "Request contains an invalid argument.")).toBe(
			"provider.bad_request",
		);
		expect(
			codeForStatus(400, "API key not valid. Please pass a valid API key."),
		).toBe("provider.auth");
		expect(
			codeForStatus(400, "The input token count (2000000) exceeds the maximum"),
		).toBe("provider.context_length");
		expect(codeForStatus(403, "")).toBe("provider.auth");
		expect(codeForStatus(404, "")).toBe("provider.not_found");
		expect(codeForStatus(429, "Resource exhausted")).toBe(
			"provider.rate_limited",
		);
		expect(codeForStatus(500, "")).toBe("provider.server");
		expect(codeForStatus(503, "")).toBe("provider.overloaded");
		expect(codeForStatus(504, "")).toBe("provider.timeout");
	});

	test("an error body becomes a ProviderError without the key", async () => {
		const body = readFileSync(
			fileURLToPath(new URL("./fixtures/quota-error.json", import.meta.url)),
			"utf8",
		);
		const { error } = await play({
			status: 429,
			body: body.replace("quota", `quota ${KEY}`),
			headers: { "retry-after": "7" },
		});
		expect(error).toMatchObject({
			code: "provider.quota_exceeded",
			status: 429,
			retryAfterMs: 7000,
		});
		expect(String((error as Error).message)).not.toContain(KEY);
	});

	test("a fetch failure is a network error", async () => {
		const { error } = await play({ throws: new TypeError("fetch failed") });
		expect(error).toMatchObject({ code: "provider.network" });
	});

	test("only the allowed headers are sent", async () => {
		const { seen } = await play({ sse: fixture("text") });
		const names = [...(seen[0]?.headers.keys() ?? [])].sort();
		expect(names).toEqual(["accept", "content-type", "x-goog-api-key"]);
		expect(seen[0]?.headers.get("x-goog-api-key")).toBe(KEY);
	});

	test("an abort ends with an aborted stop", async () => {
		const { provider } = adapter({ sse: fixture("text") });
		const abort = new AbortController();
		const events = [];
		for await (const event of provider.stream(REQUEST, {
			signal: abort.signal,
		})) {
			events.push(event);
			abort.abort();
		}
		expect(events.at(-1)).toEqual({ type: "stop", reason: "aborted" });
	});

	test("base URLs with or without v1beta reach the same endpoint", () => {
		expect(streamUrl("https://x.test/v1beta/", "m")).toBe(
			"https://x.test/v1beta/models/m:streamGenerateContent?alt=sse",
		);
	});
});

describe("effort (spec 0045 AC-15)", () => {
	test("no effort leaves thinkingConfig as it was", () => {
		expect(toGeminiRequest(REQUEST).generationConfig.thinkingConfig).toEqual({
			includeThoughts: true,
		});
	});
	test("Gemini 3 and later get thinkingLevel", () => {
		expect(
			toGeminiRequest({ ...REQUEST, effort: "high" }).generationConfig
				.thinkingConfig,
		).toEqual({ includeThoughts: true, thinkingLevel: "high" });
	});
	test("gemini-2.* gets a thinking budget from the output limit", () => {
		const body = toGeminiRequest({
			...REQUEST,
			model: { provider: "gemini", model: "gemini-2.5-pro" },
			effort: "medium",
			maxOutputTokens: 10_000,
		});
		expect(body.generationConfig.thinkingConfig).toEqual({
			includeThoughts: true,
			thinkingBudget: 5_000,
		});
	});
});
