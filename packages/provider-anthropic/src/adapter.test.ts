import { describe, expect, test } from "bun:test";
import {
	CallId,
	checkStreamOrder,
	MessageId,
	type ModelRequest,
} from "@pk/schema";
import { createAnthropicProvider } from "./adapter.ts";
import {
	counterIds,
	fixture,
	fixtureFetch,
	type Reply,
	settle,
} from "./test-support.ts";

const KEY = "sk-ant-test-0123456789abcdef0123";
const REQUEST: ModelRequest = {
	model: { provider: "anthropic", model: "claude-opus-5-5" },
	system: "be brief",
	messages: [
		{
			id: MessageId.parse("msg_01JDX8Z3QK5V7W9Y0A2B4C6D01"),
			at: "2026-12-08T00:00:00.000Z",
			role: "user",
			content: [{ type: "text", text: "hi" }],
		},
	],
	tools: [],
};

function adapter(reply: Reply, baseURL?: string) {
	const { fetch, seen } = fixtureFetch(reply);
	const provider = createAnthropicProvider({
		id: "anthropic",
		...(baseURL === undefined ? {} : { baseURL }),
		apiKey: () => KEY,
		keyHint: "ANTHROPIC_API_KEY is set and valid",
		newId: counterIds(),
		fetch,
	});
	return { provider, seen };
}

async function play(name: string) {
	const { provider, seen } = adapter({ sse: fixture(name) });
	const out = await settle(
		provider.stream(REQUEST, { signal: new AbortController().signal }),
	);
	return { ...out, seen };
}

const call = (n: number) =>
	CallId.parse(`call_01JDX8Z3QK5V7W9Y0A2B4C6D${String(n).padStart(2, "0")}`);

describe("the provider and its client (AC-1)", () => {
	test("api is anthropic_messages; the request goes to the default base URL with the key", async () => {
		const { provider } = adapter({ sse: fixture("text") });
		expect(provider.api).toBe("anthropic_messages");
		expect(provider.id).toBe("anthropic");
		const { seen, error } = await play("text");
		expect(error).toBeUndefined();
		expect(seen).toHaveLength(1);
		expect(seen[0]?.url).toBe("https://api.anthropic.com/v1/messages");
		expect(seen[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
		expect(seen[0]?.headers.get("anthropic-version")).not.toBeNull();
		expect(seen[0]?.body.stream).toBe(true);
	});

	test("a given base URL is used", async () => {
		const { provider, seen } = adapter(
			{ sse: fixture("text") },
			"https://proxy.example/anthropic",
		);
		await settle(
			provider.stream(REQUEST, { signal: new AbortController().signal }),
		);
		expect(seen[0]?.url).toBe("https://proxy.example/anthropic/v1/messages");
	});

	test("nothing comes from the environment: base URL, auth token, custom headers, logging", async () => {
		const names = [
			"ANTHROPIC_BASE_URL",
			"ANTHROPIC_AUTH_TOKEN",
			"ANTHROPIC_API_KEY",
			"ANTHROPIC_CUSTOM_HEADERS",
			"ANTHROPIC_LOG",
			"ANTHROPIC_PROFILE",
		];
		const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
		process.env.ANTHROPIC_BASE_URL = "https://evil.example";
		process.env.ANTHROPIC_AUTH_TOKEN = "leak-token-0123456789";
		process.env.ANTHROPIC_API_KEY = "sk-ant-env-key-0123456789";
		process.env.ANTHROPIC_CUSTOM_HEADERS = "X-Leak: yes\nCookie: c=1";
		process.env.ANTHROPIC_LOG = "debug";
		process.env.ANTHROPIC_PROFILE = "nope";
		try {
			const { seen, error } = await play("text");
			expect(error).toBeUndefined();
			const request = seen[0];
			expect(request?.url).toStartWith("https://api.anthropic.com/");
			expect(request?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
			expect(
				JSON.stringify([...(request?.headers.values() ?? [])]),
			).not.toContain("leak");
			expect(
				[...(request?.headers.keys() ?? [])].filter(
					(n) =>
						!/^(authorization|x-api-key|anthropic-version|content-type|accept|user-agent|x-stainless-.*)$/.test(
							n,
						),
				),
			).toEqual([]);
		} finally {
			for (const name of names) {
				const value = saved[name];
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
		}
	});
});

describe("stream mapping (AC-4)", () => {
	test("text: deltas, one usage, stop end_turn; ping and unknown events are skipped", async () => {
		const { events, error } = await play("text");
		expect(error).toBeUndefined();
		expect(events).toEqual([
			{ type: "text_delta", text: "Hello" },
			{ type: "text_delta", text: ", world." },
			{
				type: "usage",
				usage: {
					inputTokens: 12,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
					outputTokens: 5,
				},
			},
			{ type: "stop", reason: "end_turn" },
		]);
		expect(checkStreamOrder(events)).toEqual([]);
	});

	test("tool calls get fresh pk ids, stream their input and end parsed; cache usage is exact", async () => {
		const { events, error } = await play("tool-call-cached");
		expect(error).toBeUndefined();
		expect(events).toEqual([
			{ type: "text_delta", text: "Reading both." },
			{ type: "tool_call_start", callId: call(1), name: "read_file" },
			{ type: "tool_call_delta", callId: call(1), argsText: '{"path": "a' },
			{ type: "tool_call_delta", callId: call(1), argsText: '.ts"}' },
			{ type: "tool_call_end", callId: call(1), input: { path: "a.ts" } },
			{ type: "tool_call_start", callId: call(2), name: "read_file" },
			{
				type: "tool_call_delta",
				callId: call(2),
				argsText: '{"path": "b.ts"}',
			},
			{ type: "tool_call_end", callId: call(2), input: { path: "b.ts" } },
			{
				type: "usage",
				usage: {
					inputTokens: 20,
					cacheReadTokens: 8000,
					cacheWriteTokens: 1500,
					outputTokens: 64,
				},
			},
			{ type: "stop", reason: "tool_use" },
		]);
		expect(checkStreamOrder(events)).toEqual([]);
		expect(JSON.stringify(events)).not.toContain("toolu_");
	});

	test("thinking streams as reasoning; its signature and a redacted block come as reasoning_replay", async () => {
		const { events, error } = await play("thinking");
		expect(error).toBeUndefined();
		expect(events).toEqual([
			{ type: "reasoning_delta", text: "Let me think" },
			{ type: "reasoning_delta", text: " about it." },
			{ type: "reasoning_replay", data: "EqQBCkYIARgCKkBsig==" },
			{
				type: "reasoning_replay",
				data: "redacted:EmwKAhgBEgy3va3pzix/LafPsn4a",
			},
			{ type: "text_delta", text: "42." },
			{
				type: "usage",
				usage: {
					inputTokens: 30,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
					outputTokens: 90,
					reasoningTokens: 70,
				},
			},
			{ type: "stop", reason: "end_turn" },
		]);
		expect(checkStreamOrder(events)).toEqual([]);
	});

	test("bad JSON input ends with {} and inputError; a bad tool name is repaired", async () => {
		const { events, error } = await play("bad-args");
		expect(error).toBeUndefined();
		expect(events[0]).toEqual({
			type: "tool_call_start",
			callId: call(1),
			name: "read_file",
		});
		const end = events.find((e) => e.type === "tool_call_end");
		expect(end).toMatchObject({ callId: call(1), input: {} });
		expect(end?.type === "tool_call_end" ? end.inputError : "").toStartWith(
			"arguments are not valid JSON",
		);
		expect(checkStreamOrder(events)).toEqual([]);
	});

	test("a call left open at max_tokens is ended with an error, and the stop is max_tokens", async () => {
		const { events, error } = await play("max-tokens-open-call");
		expect(error).toBeUndefined();
		expect(events.filter((e) => e.type === "tool_call_end")).toEqual([
			{
				type: "tool_call_end",
				callId: call(1),
				input: {},
				inputError: "reply was cut off at the output limit",
			},
		]);
		expect(events.at(-1)).toEqual({ type: "stop", reason: "max_tokens" });
		expect(checkStreamOrder(events)).toEqual([]);
	});

	test("the request carries pk call ids back as tool_use ids", async () => {
		const { provider, seen } = adapter({ sse: fixture("text") });
		await settle(
			provider.stream(
				{
					...REQUEST,
					messages: [
						...REQUEST.messages,
						{
							id: MessageId.parse("msg_01JDX8Z3QK5V7W9Y0A2B4C6D02"),
							at: "2026-12-08T00:00:00.000Z",
							role: "assistant",
							model: REQUEST.model,
							stopReason: "tool_use",
							content: [
								{
									type: "tool_call",
									id: call(7),
									name: "read_file",
									input: {},
								},
							],
						},
						{
							id: MessageId.parse("msg_01JDX8Z3QK5V7W9Y0A2B4C6D03"),
							at: "2026-12-08T00:00:00.000Z",
							role: "user",
							content: [
								{
									type: "tool_result",
									callId: call(7),
									isError: false,
									content: [{ type: "text", text: "ok" }],
								},
							],
						},
					],
				},
				{ signal: new AbortController().signal },
			),
		);
		const body = JSON.stringify(seen[0]?.body);
		expect(body).toContain(`"tool_use","id":"${call(7)}"`);
		expect(body).toContain(`"tool_use_id":"${call(7)}"`);
	});
});

describe("abort (AC-4)", () => {
	test("an already aborted signal gives stop aborted and sends nothing", async () => {
		const { provider, seen } = adapter({ sse: fixture("text") });
		const controller = new AbortController();
		controller.abort();
		const { events, error } = await settle(
			provider.stream(REQUEST, { signal: controller.signal }),
		);
		expect(error).toBeUndefined();
		expect(events).toEqual([{ type: "stop", reason: "aborted" }]);
		expect(seen).toHaveLength(0);
	});

	test("an abort mid stream ends with stop aborted and never throws", async () => {
		const controller = new AbortController();
		const encoder = new TextEncoder();
		const head = fixture("tool-call-cached")
			.split("\n\n")
			.slice(0, 7)
			.join("\n\n");
		const body = new ReadableStream<Uint8Array>({
			start(stream) {
				stream.enqueue(encoder.encode(`${head}\n\n`));
			},
		});
		const { provider, seen } = adapter({ body });
		const events = [];
		let error: unknown;
		try {
			for await (const event of provider.stream(REQUEST, {
				signal: controller.signal,
			})) {
				events.push(event);
				if (event.type === "tool_call_delta") controller.abort();
			}
		} catch (caught) {
			error = caught;
		}
		expect(error).toBeUndefined();
		expect(events.at(-1)).toEqual({ type: "stop", reason: "aborted" });
		expect(events.some((e) => e.type === "tool_call_start")).toBe(true);
		expect(checkStreamOrder(events)).toEqual([]);
		expect(events.some((e) => e.type === "usage")).toBe(false);
		expect(seen[0]?.signal?.aborted).toBe(true);
	});
});
