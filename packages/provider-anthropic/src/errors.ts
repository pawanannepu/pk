import {
	APIConnectionError,
	APIConnectionTimeoutError,
	APIError,
} from "@anthropic-ai/sdk";
import { redact } from "@pk/env";
import { ProviderError } from "@pk/provider";
import type { ProviderErrorCode, ProviderId } from "@pk/schema";
import type { StreamFailure } from "./stream-map.ts";

/** What error messages need to name the provider, the model and the key, and to scrub the key. */
export interface ErrorContext {
	readonly providerId: ProviderId;
	readonly baseURL: string;
	readonly model: string;
	readonly keyHint: string;
	readonly apiKey: string;
}

/** The SDK's own request timeout, which `withTimeouts` makes unreachable in practice. */
export const SDK_TIMEOUT_MS = 86_400_000;
const MAX_SERVER_TEXT = 500;
const TOO_LONG = /prompt is too long/i;

/** Everything a row of the error mapping needs. */
interface Facts {
	readonly status: number | undefined;
	readonly text: string | undefined;
	readonly retryAfter: { retryAfterMs?: number; retryAfterDate?: string };
	readonly cause: { name: string; status?: number };
}

function messageFor(
	code: ProviderErrorCode,
	facts: Facts,
	ctx: ErrorContext,
): string {
	const id = ctx.providerId;
	const status = facts.status === undefined ? "" : ` (${facts.status})`;
	switch (code) {
		case "provider.auth":
			return `${id} rejected the API key${status}. Check that ${ctx.keyHint}.`;
		case "provider.quota_exceeded":
			return `${id} says this account is out of credit or quota.`;
		case "provider.rate_limited":
			return `Rate limited by ${id}. Wait a moment, or switch model.`;
		case "provider.overloaded":
			return `${id} is overloaded${status}. Try again shortly.`;
		case "provider.server":
			return `${id} had a server error${status}. Try again shortly.`;
		case "provider.timeout":
			return `${id} timed out${status}.`;
		case "provider.network":
			return facts.cause.name === "Truncated"
				? `The connection to ${id} closed before the reply finished.`
				: `Could not reach ${id} at ${ctx.baseURL}. Check the URL and your connection.`;
		case "provider.context_length":
			return `The conversation is too long for ${ctx.model} at ${id}.`;
		case "provider.not_found":
			return `${id} has no model "${ctx.model}", or the base URL is wrong (${ctx.baseURL}).`;
		case "provider.bad_request":
			return `${id} rejected the request${status}.`;
		default:
			return `The reply from ${id} broke off partway.`;
	}
}

/** The code for an HTTP status and the server's text (spec 0019 AC-5). */
function codeForStatus(
	status: number,
	text: string | undefined,
): ProviderErrorCode {
	if (status === 401 || status === 403) return "provider.auth";
	if (status === 402) return "provider.quota_exceeded";
	if (status === 404) return "provider.not_found";
	if (status === 413) return "provider.context_length";
	if (status === 400)
		return text !== undefined && TOO_LONG.test(text)
			? "provider.context_length"
			: "provider.bad_request";
	if (status === 429) return "provider.rate_limited";
	if (status === 529) return "provider.overloaded";
	if (status >= 500) return "provider.server";
	return "provider.bad_request";
}

/** The code for an `error` event inside a stream, by the API's error `type`. */
function codeForErrorType(
	type: string | undefined,
	text: string | undefined,
): ProviderErrorCode {
	switch (type) {
		case "overloaded_error":
			return "provider.overloaded";
		case "rate_limit_error":
			return "provider.rate_limited";
		case "api_error":
			return "provider.server";
		case "authentication_error":
		case "permission_error":
			return "provider.auth";
		case "not_found_error":
			return "provider.not_found";
		case "request_too_large":
			return "provider.context_length";
		case "invalid_request_error":
			return text !== undefined && TOO_LONG.test(text)
				? "provider.context_length"
				: "provider.bad_request";
		default:
			return "provider.stream_broken";
	}
}

const asString = (value: unknown): string | undefined =>
	typeof value === "string" && value !== "" ? value : undefined;

/** The `error` object of an API error body, `{ type: "error", error: { type, message } }`. */
function errorBody(error: APIError): {
	readonly type: string | undefined;
	readonly message: string | undefined;
} {
	const body: unknown = error.error;
	if (typeof body !== "object" || body === null || !("error" in body))
		return { type: asString(error.type), message: undefined };
	const inner: unknown = body.error;
	if (typeof inner !== "object" || inner === null)
		return { type: asString(error.type), message: undefined };
	return {
		type: "type" in inner ? asString(inner.type) : undefined,
		message: "message" in inner ? asString(inner.message) : undefined,
	};
}

function retryAfterOf(headers: Headers | undefined): Facts["retryAfter"] {
	const ms = headers?.get("retry-after-ms");
	if (ms !== null && ms !== undefined && ms.trim() !== "") {
		const value = Number(ms);
		if (Number.isFinite(value)) return { retryAfterMs: Math.max(0, value) };
	}
	const after = headers?.get("retry-after");
	if (after === null || after === undefined || after.trim() === "") return {};
	const seconds = Number(after);
	if (Number.isFinite(seconds))
		return { retryAfterMs: Math.max(0, seconds * 1000) };
	return { retryAfterDate: after };
}

function build(
	code: ProviderErrorCode,
	facts: Facts,
	ctx: ErrorContext,
): ProviderError {
	const raw = facts.text?.trim();
	const said =
		raw === undefined || raw === "" || raw.startsWith("<")
			? ""
			: ` Server said: ${redact(raw, { secrets: [ctx.apiKey] }).slice(0, MAX_SERVER_TEXT)}`;
	return new ProviderError({
		code,
		message: redact(`${messageFor(code, facts, ctx)}${said}`, {
			secrets: [ctx.apiKey],
		}),
		providerId: ctx.providerId,
		...(facts.status === undefined ? {} : { status: facts.status }),
		...facts.retryAfter,
		cause: facts.cause,
	});
}

const plain = (name: string): Facts => ({
	status: undefined,
	text: undefined,
	retryAfter: {},
	cause: { name },
});

/**
 * Maps any failure of a call (an SDK error, a JSON `SyntaxError`, a mapper `StreamFailure`) to a
 * `ProviderError` per spec 0019 AC-5. Server text is redacted with the key and cut to 500 characters,
 * HTML bodies are never echoed, and `cause` is only a sanitized `{ name, status? }`.
 */
export function toProviderError(
	failure: unknown,
	ctx: ErrorContext,
): ProviderError {
	if (isStreamFailure(failure)) {
		switch (failure.kind) {
			case "bad_event":
				return build("provider.stream_broken", plain("InvalidEvent"), ctx);
			case "truncated":
				return build("provider.network", plain("Truncated"), ctx);
			default: {
				const _exhaustive: never = failure;
				return _exhaustive;
			}
		}
	}
	if (failure instanceof APIConnectionTimeoutError)
		return build("provider.timeout", plain(failure.constructor.name), ctx);
	if (failure instanceof APIConnectionError)
		return build("provider.network", plain(failure.constructor.name), ctx);
	if (failure instanceof APIError) {
		const body = errorBody(failure);
		const name = failure.constructor.name;
		if (failure.status === undefined) {
			// An `error` event inside a 200 stream.
			return build(
				codeForErrorType(body.type, body.message),
				{ ...plain(name), text: body.message },
				ctx,
			);
		}
		return build(
			codeForStatus(failure.status, body.message),
			{
				status: failure.status,
				text: body.message,
				retryAfter: retryAfterOf(failure.headers),
				cause: { name, status: failure.status },
			},
			ctx,
		);
	}
	if (failure instanceof SyntaxError)
		return build("provider.stream_broken", plain("SyntaxError"), ctx);
	return build(
		"provider.stream_broken",
		plain(failure instanceof Error ? failure.name : "UnknownError"),
		ctx,
	);
}

function isStreamFailure(value: unknown): value is StreamFailure {
	return (
		typeof value === "object" &&
		value !== null &&
		"kind" in value &&
		(value.kind === "bad_event" || value.kind === "truncated")
	);
}
