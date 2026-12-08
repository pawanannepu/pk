import { describe, expect, test } from "bun:test";
import { ProviderError } from "@pk/provider";
import { MessageId, type ModelRequest } from "@pk/schema";
import { createAnthropicProvider } from "./adapter.ts";
import {
	counterIds,
	fixture,
	fixtureFetch,
	type Reply,
	settle,
} from "./test-support.ts";

const KEY = "sk-ant-api03-0123456789abcdef0123456789";
const REQUEST: ModelRequest = {
	model: { provider: "anthropic", model: "claude-opus-5-5" },
	system: "",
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

function adapter(reply: Reply) {
	const { fetch, seen } = fixtureFetch(reply);
	const provider = createAnthropicProvider({
		id: "anthropic",
		apiKey: () => KEY,
		keyHint: "ANTHROPIC_API_KEY is set and valid",
		newId: counterIds(),
		fetch,
	});
	return { provider, seen };
}

async function failWith(reply: Reply): Promise<ProviderError> {
	const { provider } = adapter(reply);
	const { error } = await settle(
		provider.stream(REQUEST, { signal: new AbortController().signal }),
	);
	expect(error).toBeInstanceOf(ProviderError);
	if (!(error instanceof ProviderError)) return expect.unreachable();
	expect(error.message).not.toContain(KEY);
	return error;
}

const apiError = (
	status: number,
	type: string,
	message: string,
	headers?: Record<string, string>,
): Reply => ({
	status,
	body: JSON.stringify({ type: "error", error: { type, message } }),
	...(headers === undefined ? {} : { headers }),
});

describe("HTTP errors (AC-5)", () => {
	test("401 and 403 are provider.auth, naming the key hint", async () => {
		for (const status of [401, 403]) {
			const error = await failWith(
				apiError(status, "authentication_error", "invalid x-api-key"),
			);
			expect(error.code).toBe("provider.auth");
			expect(error.status).toBe(status);
			expect(error.retryable).toBe(false);
			expect(error.message).toContain("ANTHROPIC_API_KEY is set and valid");
		}
	});

	test("404 is provider.not_found", async () => {
		const error = await failWith(
			apiError(404, "not_found_error", "model: claude-nope"),
		);
		expect(error.code).toBe("provider.not_found");
		expect(error.message).toContain("claude-opus-5-5");
	});

	test("413, and 400 saying the prompt is too long, are provider.context_length", async () => {
		const big = await failWith(
			apiError(413, "request_too_large", "Request exceeds the maximum size"),
		);
		expect(big.code).toBe("provider.context_length");
		const long = await failWith(
			apiError(
				400,
				"invalid_request_error",
				"prompt is too long: 210000 tokens > 200000 maximum",
			),
		);
		expect(long.code).toBe("provider.context_length");
	});

	test("other 400s are provider.bad_request, quoting the server", async () => {
		const error = await failWith(
			apiError(400, "invalid_request_error", "messages: roles must alternate"),
		);
		expect(error.code).toBe("provider.bad_request");
		expect(error.message).toContain("roles must alternate");
	});

	test("429 is provider.rate_limited with retry-after", async () => {
		const error = await failWith(
			apiError(429, "rate_limit_error", "slow down", { "retry-after": "7" }),
		);
		expect(error.code).toBe("provider.rate_limited");
		expect(error.retryable).toBe(true);
		expect(error.retryAfterMs).toBe(7000);
	});

	test("529 is provider.overloaded; other 5xx are provider.server", async () => {
		const overloaded = await failWith(
			apiError(529, "overloaded_error", "Overloaded"),
		);
		expect(overloaded.code).toBe("provider.overloaded");
		for (const status of [500, 502, 503]) {
			const error = await failWith(apiError(status, "api_error", "oops"));
			expect(error.code).toBe("provider.server");
			expect(error.retryable).toBe(true);
		}
	});

	test("server text is redacted and the cause is sanitized", async () => {
		const error = await failWith(
			apiError(400, "invalid_request_error", `bad key ${KEY} here`),
		);
		expect(error.message).not.toContain(KEY);
		expect(error.cause).toEqual({ name: "BadRequestError", status: 400 });
	});

	test("an HTML body is never echoed", async () => {
		const error = await failWith({
			status: 502,
			body: "<html><body>Bad gateway</body></html>",
		});
		expect(error.code).toBe("provider.server");
		expect(error.message).not.toContain("<html>");
	});
});

describe("stream and network failures (AC-5)", () => {
	test("an overloaded_error event mid stream is provider.overloaded", async () => {
		const { provider } = adapter({ sse: fixture("overloaded-event") });
		const { events, error } = await settle(
			provider.stream(REQUEST, { signal: new AbortController().signal }),
		);
		expect(events).toEqual([{ type: "text_delta", text: "Part" }]);
		expect(error).toBeInstanceOf(ProviderError);
		expect(error instanceof ProviderError ? error.code : "").toBe(
			"provider.overloaded",
		);
	});

	test("a fetch failure is provider.network", async () => {
		const error = await failWith({ throws: new TypeError("fetch failed") });
		expect(error.code).toBe("provider.network");
		expect(error.retryable).toBe(true);
		expect(error.message).toContain("https://api.anthropic.com");
	});

	test("a stream that ends before message_stop is provider.network", async () => {
		const { provider } = adapter({ sse: fixture("cut") });
		const { events, error } = await settle(
			provider.stream(REQUEST, { signal: new AbortController().signal }),
		);
		expect(events).toEqual([{ type: "text_delta", text: "Cut" }]);
		expect(error instanceof ProviderError ? error.code : "").toBe(
			"provider.network",
		);
		expect(error instanceof ProviderError ? error.cause : undefined).toEqual({
			name: "Truncated",
		});
	});

	test("an event with a wrong shape is provider.stream_broken", async () => {
		const error = await failWith({ sse: fixture("bad-event") });
		expect(error.code).toBe("provider.stream_broken");
	});

	test("a consumer that stops reading early cancels the request", async () => {
		const { provider, seen } = adapter({ sse: fixture("tool-call-cached") });
		for await (const event of provider.stream(REQUEST, {
			signal: new AbortController().signal,
		})) {
			if (event.type === "tool_call_start") break;
		}
		expect(seen[0]?.signal?.aborted).toBe(true);
	});
});
