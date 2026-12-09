/**
 * @pk/provider-gemini: the native Gemini API adapter (`api: "gemini"`) over plain `fetch`, with thought
 * signatures replayed. Spec: docs/specs/0030-gemini-native-adapter.md.
 */

/** The adapter factory, its config, its default base URL, the endpoint builder and the `fetch` shape tests inject. */
export {
	createGeminiProvider,
	DEFAULT_GEMINI_BASE_URL,
	type FetchLike,
	type GeminiProviderConfig,
	streamUrl,
} from "./adapter.ts";
/** The stream chunk schema. */
export { Chunk } from "./chunk.ts";
/** HTTP status mapping and error building, per spec 0030 AC-4. */
export { codeForStatus, type ErrorContext, httpError } from "./errors.ts";
/** The `models.list` parser. */
export { parseGeminiModels } from "./models.ts";
/** Builds the request body from a pk `ModelRequest` (pure). */
export {
	type GeminiContent,
	type GeminiPart,
	type GeminiRequest,
	toGeminiRequest,
} from "./request.ts";
/** The SSE reader (pure). */
export { endSse, feedSse, SSE_START, type SseState } from "./sse.ts";
/** The pure stream mapper: chunk by chunk, then once at the end, plus stop reason and usage mapping. */
export {
	finishStream,
	INITIAL_STATE,
	type MapperState,
	mapChunk,
	type StreamFailure,
	toStopReason,
	toUsage,
} from "./stream-map.ts";
