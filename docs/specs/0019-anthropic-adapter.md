# 0019. Anthropic native adapter: the Messages API behind `Provider`, with prompt caching and replayed thinking

**Date**: 2026-12-08
**Status**: In Progress

## Summary

A new package, `@pk/provider-anthropic`, implements `Provider` for the `anthropic_messages` API style with the official `@anthropic-ai/sdk`. It mirrors `@pk/provider-openai`. The request mapper turns a pk `ModelRequest` into a Messages API request: a top level system prompt, alternating roles, `tool_use` and `tool_result` blocks, and images. The stream mapper turns the SSE events into pk `ProviderStreamEvent`s, and the error mapper turns failures into `ProviderError` codes. Prompt caching marks up to three cache breakpoints: the system prompt, the last tool definition, and the last user message. Usage reports cache reads and writes separately, so costs are exact. Thinking blocks stream as reasoning, and their signatures come back as `reasoning_replay`. They are sent back only to the same API and model, so a conversation can move between OpenAI style and Anthropic models mid session. `cli` registers the adapter for `anthropic_messages` entries and adds a built in `anthropic` provider.

## Requirements

**User stories**:
- As a pk user, I want Claude models through their native API, with caching, so long sessions are cheap and fast.
- As a pk user, I want to switch between an OpenAI style model and a Claude model in one conversation.

**Acceptance criteria**:
- **AC-1**: `createAnthropicProvider({ id, baseURL?, apiKey: () => string, keyHint, newId, fetch? })` returns a `Provider` with `api: "anthropic_messages"`. The SDK client is built per call with `maxRetries: 0`, the given base URL (default `https://api.anthropic.com`), and nothing read from the environment.
- **AC-2**: Request mapping: `system` becomes a top level text block. `max_tokens` is `request.maxOutputTokens` or 8192. Messages keep their order. Consecutive same role messages are merged into one (the API needs alternating roles), and a tool results message becomes a user message of `tool_result` blocks, with `is_error` and text or image content. Each assistant `tool_call` becomes `tool_use` with the same id, and images become base64 `image` blocks. A `reasoning` block with a replay whose `api` is `anthropic_messages` and whose `model` equals the request model becomes a `thinking` block (text plus signature). Its redacted form becomes `redacted_thinking`. Every other reasoning block is dropped. Tools map to `{ name, description, input_schema }`.
- **AC-3**: Caching: `cache_control: { type: "ephemeral" }` goes on the system block, on the last tool definition, and on the last content block of the last user message (at most 3 of the API's 4 breakpoints).
- **AC-4**: Stream mapping: `text_delta` gives text deltas. `thinking_delta` gives reasoning deltas, and `signature_delta` gives `reasoning_replay` (data = signature), as does a `redacted_thinking` block (data = `redacted:` + its data). A `tool_use` block start gives `tool_call_start` with a fresh `newId("call")` (the adapter keeps a map from the API id). `input_json_delta` gives `tool_call_delta`, and the block's stop gives `tool_call_end` with the parsed input (bad JSON gives `{}` plus `inputError`). On the way back, a pk call id is sent as the `tool_use` id. Usage: one `usage` event at the end, from `message_start` (`input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`) and the last `message_delta` (`output_tokens`). Stop: `end_turn` and `stop_sequence` become `end_turn`; `tool_use`, `max_tokens` and `refusal` keep their names; anything else becomes `other`. An abort ends with `stop aborted` and never throws. The stream passes `checkStreamOrder`.
- **AC-5**: Error mapping to `ProviderError` codes. HTTP 401 and 403 become `provider.auth`, with a message naming `keyHint`. 404 becomes `provider.not_found`, and 413, or 400 with "prompt is too long", becomes `provider.context_length`. Other 400s become `provider.bad_request`, 429 becomes `provider.rate_limited` (with `retry-after`), 529 or an `overloaded_error` event becomes `provider.overloaded`, 5xx becomes `provider.server`, a fetch failure becomes `provider.network`, and a stream ending before `message_stop` becomes `provider.network`. Messages pass `redact()` and never hold the key.
- **AC-6**: Tests run offline: recorded SSE fixtures replayed through an injected `fetch`, covering text, a tool call, thinking with signature, cache usage, each error class, a cut stream and an abort. An opt in live test runs only with `PK_LIVE_TEST=1`.
- **AC-7**: `cli` builds `withRetry(withTimeouts(createAnthropicProvider(...)))` for `anthropic_messages` entries and adds a built in `anthropic: { api: "anthropic_messages", apiKey: { env: "ANTHROPIC_API_KEY" } }`. `bun run check` passes.

## Options considered

- **Client**: (1) the official `@anthropic-ai/sdk`, exactly pinned (chosen: the project rule puts vendor SDKs inside their adapter; it parses SSE and types events); (2) raw fetch plus an SSE parser (more code to own).
- **Cache breakpoints**: (1) system, last tool, last user message (chosen: the stable prefix and the growing conversation each get a hit); (2) system only (misses the conversation, which is most of a long session).
- **Thinking**: (1) stream and replay it, but do not request it yet (chosen: a model role or catalog setting turns it on later in #19 or #21; replay keeps tool use valid once it is on); (2) request it always (cost and latency nobody asked for).

## Decision

**Chosen**: a `provider-anthropic` package on the official SDK, shaped like `provider-openai` (request, stream map, errors, fixtures).

## Feature design

- `packages/provider-anthropic/src/`: `adapter.ts` (`createAnthropicProvider`), `request.ts` (pure mapping), `stream-map.ts` (pure fold over SDK events), `errors.ts` (`toProviderError`), `test-support.ts`, `fixtures/*.sse`.
- The boundary rule for `provider-anthropic` allows `@anthropic-ai/sdk` and `zod` (to parse event payloads it does not trust).
- `cli/src/providers.ts`: the `anthropic_messages` case and the built in entry.

**Critical test scenarios**: see AC-6, plus role merging and the reasoning replay filter (AC-2) and breakpoint placement (AC-3).

## Build plan

1. Package skeleton, request mapping and caching with tests.
2. Stream mapping, error mapping, fixtures and the adapter with tests.
3. `cli` registry wiring; `bun run check`.

## Consequences

**Positive**: native Claude access with exact cache accounting; mixed provider conversations work.
**Negative**: a second SDK to keep pinned; thinking stays off until a setting turns it on.

## Follow-up

- A thinking budget per model role (#21) and in the catalog (#19).
- 1 hour cache TTL as an option for long sessions.

## Rationale

The native API is the only way to get exact cache accounting and signed thinking for Claude models. Keeping the adapter shaped like the OpenAI one keeps the core free of vendor detail and lets both share every test of the loop.
