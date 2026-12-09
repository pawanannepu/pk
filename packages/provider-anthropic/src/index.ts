/**
 * @pk/provider-anthropic: the native Anthropic Messages API adapter, with prompt caching and replayed
 * signed thinking. Shaped like `@pk/provider-openai`. Spec: docs/specs/0019-anthropic-adapter.md.
 *
 * The only package that imports `@anthropic-ai/sdk`. No vendor type crosses its exports, except the
 * request body type `MessagesRequest`, kept for tests and tooling.
 */

/** The adapter factory, its config, its default base URL, and the `fetch` shape tests inject. */
export {
	type AnthropicProviderConfig,
	createAnthropicProvider,
	DEFAULT_ANTHROPIC_BASE_URL,
	type FetchLike,
} from "./adapter.ts";
/** Maps any call failure to a `ProviderError`, per spec 0019 AC-5. */
export { type ErrorContext, toProviderError } from "./errors.ts";
/** The `/v1/models` list parser. */
export { parseAnthropicModels } from "./models.ts";
/** Builds the Messages API request from a pk `ModelRequest` (pure), its default `max_tokens`, and the redacted replay prefix. */
export {
	DEFAULT_MAX_TOKENS,
	type MessagesRequest,
	REDACTED_PREFIX,
	toMessagesRequest,
} from "./request.ts";
/** The pure stream mapper: event by event, then once at the end, plus the stop reason mapping. */
export {
	finish,
	INITIAL_STATE,
	type MapperState,
	mapEvent,
	type StreamFailure,
	toStopReason,
} from "./stream-map.ts";
