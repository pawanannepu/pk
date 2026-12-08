import { ABORTED_STOP, isProviderError, type Provider } from "@pk/provider";
import type {
	ModelRequest,
	NewId,
	ProviderId,
	ProviderStreamEvent,
} from "@pk/schema";
import { Chunk } from "./chunk.ts";
import { type ErrorContext, httpError, otherError } from "./errors.ts";
import { toGeminiRequest } from "./request.ts";
import { endSse, feedSse, SSE_START } from "./sse.ts";
import { finishStream, INITIAL_STATE, mapChunk } from "./stream-map.ts";

/** A `fetch` the adapter can be given, so tests serve fixtures offline. */
export type FetchLike = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

/** How `cli` configures one Gemini provider, built from a settings entry. */
export interface GeminiProviderConfig {
	readonly id: ProviderId;
	/** The API root. Defaults to `DEFAULT_GEMINI_BASE_URL`; never read from the environment. */
	readonly baseURL?: string;
	/** Resolves the key at the start of each call (it may throw `provider.missing_key`). */
	readonly apiKey: () => string;
	/** Finishes `Check that …` in an auth error, such as `GEMINI_API_KEY is set and valid`. */
	readonly keyHint: string;
	readonly newId: NewId;
	readonly fetch?: FetchLike;
}

/** The Gemini API root used when a config sets no `baseURL`. */
export const DEFAULT_GEMINI_BASE_URL =
	"https://generativelanguage.googleapis.com";

/** The streaming endpoint for a model. Pure. */
export function streamUrl(baseURL: string, model: string): string {
	const root = baseURL.replace(/\/+$/, "").replace(/\/v1beta$/, "");
	return `${root}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
}

/**
 * The Gemini API adapter (spec 0030). Plain `fetch`, no SDK; stateless, logs nothing, never retries
 * (`withRetry` owns retries). Sends only content type, accept and the key header. Every failure is a
 * `ProviderError`; an abort ends with `stop { reason: "aborted" }`.
 */
export function createGeminiProvider(config: GeminiProviderConfig): Provider {
	const baseURL = config.baseURL ?? DEFAULT_GEMINI_BASE_URL;
	const doFetch = config.fetch ?? globalThis.fetch;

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
		let cancel: (() => void) | undefined;
		try {
			let response: Response;
			try {
				response = await doFetch(streamUrl(baseURL, request.model.model), {
					method: "POST",
					headers: {
						"content-type": "application/json",
						accept: "text/event-stream",
						"x-goog-api-key": apiKey,
					},
					body: JSON.stringify(toGeminiRequest(request)),
					signal,
				});
			} catch (error) {
				if (signal.aborted) {
					yield ABORTED_STOP;
					return;
				}
				throw isProviderError(error) ? error : otherError("network", ctx);
			}
			if (!response.ok) {
				throw httpError(
					response.status,
					await response.text().catch(() => ""),
					response.headers.get("retry-after"),
					ctx,
				);
			}
			if (response.body === null) throw otherError("stream_broken", ctx);
			const reader = response.body.getReader();
			cancel = () => void reader.cancel().catch(() => undefined);
			const decoder = new TextDecoder();
			let sse = SSE_START;
			let state = INITIAL_STATE;
			const handle = function* (data: string): Generator<ProviderStreamEvent> {
				let raw: unknown;
				try {
					raw = JSON.parse(data);
				} catch {
					throw otherError("bad_chunk", ctx);
				}
				const chunk = Chunk.safeParse(raw);
				if (!chunk.success) throw otherError("bad_chunk", ctx);
				const step = mapChunk(state, chunk.data, config.newId);
				state = step.state;
				yield* step.events;
			};
			while (true) {
				const read = await reader.read().catch((error: unknown) => {
					if (signal.aborted) return undefined;
					throw isProviderError(error) ? error : otherError("network", ctx);
				});
				if (read === undefined || signal.aborted) {
					yield ABORTED_STOP;
					return;
				}
				if (read.done) break;
				const fed = feedSse(sse, decoder.decode(read.value, { stream: true }));
				sse = fed.state;
				for (const data of fed.data) {
					for (const event of handle(data)) {
						yield event;
						if (signal.aborted) break;
					}
					if (signal.aborted) break;
				}
				if (signal.aborted) {
					yield ABORTED_STOP;
					return;
				}
			}
			for (const data of endSse(sse)) yield* handle(data);
			const done = finishStream(state);
			if ("failure" in done) throw otherError("stream_broken", ctx);
			yield* done.events;
		} catch (error) {
			if (signal.aborted) {
				yield ABORTED_STOP;
				return;
			}
			throw isProviderError(error) ? error : otherError("network", ctx);
		} finally {
			// A consumer that stopped early (or an error) must not leave the request open.
			cancel?.();
		}
	}

	return {
		id: config.id,
		api: "gemini",
		stream: (request, options) => run(request, options.signal),
	};
}
