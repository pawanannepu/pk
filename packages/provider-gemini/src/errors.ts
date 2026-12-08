import { redact } from "@pk/env";
import { ProviderError } from "@pk/provider";
import type { ProviderErrorCode, ProviderId } from "@pk/schema";
import { ErrorBody } from "./chunk.ts";

/** What error messages need: the provider, the base URL, the model, the key hint and the key to scrub. */
export interface ErrorContext {
	readonly providerId: ProviderId;
	readonly baseURL: string;
	readonly model: string;
	readonly keyHint: string;
	readonly apiKey: string;
}

const TOO_LONG =
	/(input|prompt|request).{0,40}(too long|exceeds|too large)|token count/i;
const QUOTA = /quota|billing|credit/i;
const BAD_KEY = /api key/i;

/** The code for an HTTP status and the server's message (spec 0030 AC-4). Pure. */
export function codeForStatus(
	status: number,
	message: string,
): ProviderErrorCode {
	if (status === 401 || status === 403) return "provider.auth";
	if (status === 400) {
		if (BAD_KEY.test(message)) return "provider.auth";
		return TOO_LONG.test(message)
			? "provider.context_length"
			: "provider.bad_request";
	}
	if (status === 404) return "provider.not_found";
	if (status === 413) return "provider.context_length";
	if (status === 429)
		return QUOTA.test(message)
			? "provider.quota_exceeded"
			: "provider.rate_limited";
	if (status === 503) return "provider.overloaded";
	if (status === 504 || status === 408) return "provider.timeout";
	if (status >= 500) return "provider.server";
	return "provider.bad_request";
}

function messageFor(
	code: ProviderErrorCode,
	status: number | undefined,
	ctx: ErrorContext,
): string {
	const id = ctx.providerId;
	const at = status === undefined ? "" : ` (${status})`;
	switch (code) {
		case "provider.auth":
			return `${id} rejected the API key${at}. Check that ${ctx.keyHint}.`;
		case "provider.quota_exceeded":
			return `${id} says this account is out of quota.`;
		case "provider.rate_limited":
			return `Rate limited by ${id}. Wait a moment, or switch model.`;
		case "provider.overloaded":
			return `${id} is overloaded${at}. Try again shortly.`;
		case "provider.server":
			return `${id} had a server error${at}. Try again shortly.`;
		case "provider.timeout":
			return `${id} timed out${at}.`;
		case "provider.network":
			return `Could not reach ${id} at ${ctx.baseURL}. Check the URL and your connection.`;
		case "provider.context_length":
			return `The conversation is too long for ${ctx.model} at ${id}.`;
		case "provider.not_found":
			return `${id} has no model "${ctx.model}", or the base URL is wrong (${ctx.baseURL}).`;
		case "provider.bad_request":
			return `${id} rejected the request${at}.`;
		default:
			return `The reply from ${id} broke off partway.`;
	}
}

const MAX_SERVER_TEXT = 500;

/** A failed HTTP reply as a `ProviderError`; the server's message is added, cut and scrubbed (AC-4). */
export function httpError(
	status: number,
	bodyText: string,
	retryAfter: string | null,
	ctx: ErrorContext,
): ProviderError {
	let serverMessage = "";
	try {
		const parsed = ErrorBody.safeParse(JSON.parse(bodyText));
		if (parsed.success) serverMessage = parsed.data.error.message ?? "";
	} catch {
		serverMessage = "";
	}
	const code = codeForStatus(status, serverMessage);
	const detail = redact(serverMessage.slice(0, MAX_SERVER_TEXT), {
		secrets: [ctx.apiKey],
	});
	const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
	return new ProviderError({
		code,
		message: `${messageFor(code, status, ctx)}${detail === "" ? "" : ` Server said: ${detail}`}`,
		providerId: ctx.providerId,
		status,
		...(Number.isFinite(seconds) ? { retryAfterMs: seconds * 1000 } : {}),
		cause: { name: "HttpError", status },
	});
}

/** A failure before or during the stream that is not an HTTP status (AC-4). */
export function otherError(
	kind: "network" | "stream_broken" | "bad_chunk",
	ctx: ErrorContext,
): ProviderError {
	const code: ProviderErrorCode =
		kind === "network" ? "provider.network" : "provider.stream_broken";
	return new ProviderError({
		code,
		message:
			kind === "bad_chunk"
				? `${ctx.providerId} sent a reply pk could not read.`
				: messageFor(code, undefined, ctx),
		providerId: ctx.providerId,
		cause: { name: kind },
	});
}
