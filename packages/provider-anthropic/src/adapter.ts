import Anthropic, { APIUserAbortError } from "@anthropic-ai/sdk";
import { ABORTED_STOP, isProviderError, type Provider } from "@pk/provider";
import type {
	ModelRequest,
	NewId,
	ProviderId,
	ProviderStreamEvent,
} from "@pk/schema";
import {
	type ErrorContext,
	SDK_TIMEOUT_MS,
	toProviderError,
} from "./errors.ts";
import { KNOWN_EVENT_TYPES, StreamEvent } from "./event.ts";
import { toMessagesRequest } from "./request.ts";
import { finish, INITIAL_STATE, mapEvent } from "./stream-map.ts";

/** A `fetch` the adapter can be given, so tests serve fixtures offline. */
export type FetchLike = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

/** How `cli` configures one Anthropic provider, built from a settings entry. */
export interface AnthropicProviderConfig {
	readonly id: ProviderId;
	/** The API root. Defaults to `DEFAULT_ANTHROPIC_BASE_URL`; never read from the environment. */
	readonly baseURL?: string;
	/** Resolves the key at the start of each call (it may throw `provider.missing_key`). */
	readonly apiKey: () => string;
	/** Finishes `Check that …` in an auth error, such as `ANTHROPIC_API_KEY is set and valid`. */
	readonly keyHint: string;
	readonly newId: NewId;
	readonly fetch?: FetchLike;
}

/** The Messages API root used when a config sets no `baseURL`. */
export const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";

/** The headers a request may carry: the key (SDK 1.x sends it as `Authorization: Bearer`), the API version, content type, and the SDK's fixed client headers. */
function allowedHeader(name: string): boolean {
	const lower = name.toLowerCase();
	return (
		lower === "authorization" ||
		lower === "x-api-key" ||
		lower === "anthropic-version" ||
		lower === "content-type" ||
		lower === "accept" ||
		lower === "user-agent" ||
		lower.startsWith("x-stainless-")
	);
}

/** Wraps `fetch` so the request carries only allowed headers (the SDK would add any from `ANTHROPIC_CUSTOM_HEADERS`). */
function guardedFetch(inner: FetchLike): FetchLike {
	return (input, init) => {
		const headers = new Headers();
		new Headers(init?.headers).forEach((value, name) => {
			if (allowedHeader(name)) headers.set(name, value);
		});
		return inner(input, { ...init, headers });
	};
}

/** A logger that drops everything: stdout and stderr belong to pk, whatever `ANTHROPIC_LOG` says. */
const SILENT = {
	error: () => {},
	warn: () => {},
	info: () => {},
	debug: () => {},
};

/**
 * The Anthropic Messages API adapter (spec 0019). Stateless between calls, logs nothing, and never
 * retries (the SDK runs with `maxRetries: 0`; `withRetry` owns retries). The client is built per call
 * from the config alone: key, base URL, no profile, no environment. Every failure is a `ProviderError`;
 * an abort ends with `stop { reason: "aborted" }`.
 */
export function createAnthropicProvider(
	config: AnthropicProviderConfig,
): Provider {
	const baseURL = config.baseURL ?? DEFAULT_ANTHROPIC_BASE_URL;

	async function* run(
		request: ModelRequest,
		signal: AbortSignal,
	): AsyncGenerator<ProviderStreamEvent> {
		if (signal.aborted) {
			yield ABORTED_STOP;
			return;
		}
		const apiKey = config.apiKey();
		const ctx: ErrorContext = {
			providerId: config.id,
			baseURL,
			model: request.model.model,
			keyHint: config.keyHint,
			apiKey,
		};
		const client = new Anthropic({
			apiKey,
			baseURL,
			webhookKey: null,
			fetch: guardedFetch(config.fetch ?? globalThis.fetch),
			maxRetries: 0,
			timeout: SDK_TIMEOUT_MS,
			logLevel: "off",
			logger: SILENT,
		});
		let cancel: (() => void) | undefined;
		try {
			const stream = await client.messages.create(toMessagesRequest(request), {
				signal,
			});
			cancel = () => stream.controller.abort();
			let state = INITIAL_STATE;
			for await (const raw of stream) {
				if (signal.aborted) break;
				if (!KNOWN_EVENT_TYPES.has(raw.type)) continue;
				const event = StreamEvent.safeParse(raw);
				if (!event.success) throw toProviderError({ kind: "bad_event" }, ctx);
				const step = mapEvent(state, event.data, config.newId);
				state = step.state;
				for (const out of step.events) {
					yield out;
					// The consumer may abort while holding an event; stop before reading on.
					if (signal.aborted) break;
				}
				if (signal.aborted) break;
			}
			if (signal.aborted) {
				yield ABORTED_STOP;
				return;
			}
			const done = finish(state);
			if ("failure" in done) throw toProviderError(done.failure, ctx);
			for (const out of done.events) yield out;
			cancel = undefined;
		} catch (error) {
			if (signal.aborted || error instanceof APIUserAbortError) {
				yield ABORTED_STOP;
				return;
			}
			throw isProviderError(error) ? error : toProviderError(error, ctx);
		} finally {
			// A consumer that stopped early (or an error) must not leave the request open.
			cancel?.();
		}
	}

	return {
		id: config.id,
		api: "anthropic_messages",
		stream: (request, options) => run(request, options.signal),
	};
}
