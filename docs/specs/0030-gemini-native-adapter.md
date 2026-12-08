# 0030. Gemini native adapter: the Gemini API's streamGenerateContent over fetch, with thought signatures replayed

**Date**: 2026-12-08
**Status**: Proposed

## Summary

A new package, `@pk/provider-gemini`, speaks the Gemini API natively (`api: "gemini"`). It posts to `<baseURL>/v1beta/models/<model>:streamGenerateContent?alt=sse` with the key in the `x-goog-api-key` header. It parses each server sent event as a `GenerateContentResponse` chunk with Zod, and maps the chunks to pk's `ProviderStreamEvent`s.

The adapter maps these things:

- Text parts become text.
- Thought parts (`thought: true`) become reasoning.
- `functionCall` parts become tool calls with pk call ids.
- `thoughtSignature` values become `reasoning_replay` events. Each one is emitted just before the part that carried it, so the conversation keeps the signature next to that part. Requests put it back on that same part when the replay's `api` and `model` match.
- `usageMetadata` maps to pk usage. Uncached input is the prompt count minus the cached count. Output is the candidate count plus the thought count.

The built in `gemini` provider moves from the OpenAI compatible endpoint to this adapter. The adapter uses plain `fetch` instead of the official `@google/genai` SDK, which departs from spec 0001's "official SDKs inside adapters". The reasons are under Options considered. Retries stay with `withRetry`, and timeouts with `withTimeouts`.

## Requirements

**User stories**:
- As a Gemini user, I want tool calls, streaming, thinking and usage to work natively.
- As a maintainer, I want Gemini compared to the other API styles in pk-bench with the same loop.

**Acceptance criteria**:
- **AC-1**: `ApiStyle` gains `gemini`. A settings provider with `api: "gemini"` builds the adapter. The `gemini` preset uses it with base URL `https://generativelanguage.googleapis.com` and `GEMINI_API_KEY`.
- **AC-2**: `toGeminiRequest(request)` is pure. It maps:
  - The system prompt to `systemInstruction`, and tools to `functionDeclarations` with `parametersJsonSchema`.
  - User text and images to `text` and `inlineData` parts.
  - Tool results to `functionResponse` parts, named from the matching call, with `{output}` or `{error}`. Images in a result follow it as `inlineData` parts.
  - Assistant text and tool calls to `model` parts (`text` and `functionCall` with `args`).
  - `maxOutputTokens` to `generationConfig`, with `thinkingConfig.includeThoughts: true`.

  Reasoning text is never sent back. A reasoning block whose replay matches (`api: "gemini"`, same model) gives its signature to the next part of that message, or to the last part when none follows.
- **AC-3**: `mapChunk` and `finishStream` are pure. Text deltas, thought deltas and tool calls stream in order. Each `functionCall` emits `tool_call_start`, one `tool_call_delta` holding its JSON and `tool_call_end`. Usage is taken from the last chunk that has it. The stop reason is `tool_use` when any call was made, `end_turn` for `STOP`, `max_tokens` for `MAX_TOKENS`, `refusal` for `SAFETY`, `PROHIBITED_CONTENT`, `BLOCKLIST`, `SPII` or `RECITATION`, and `other` otherwise. A stream that ends with no finish reason is `provider.stream_broken`.
- **AC-4**: HTTP errors map to `ProviderError` codes from the status and the JSON `error.status`:
  - 400 is `bad_request`, or `context_length` when the message says the input is too long.
  - 401 and 403 are `auth`, and so is a 400 whose message mentions `API key`.
  - 404 is `not_found`.
  - 429 is `rate_limited`, or `quota_exceeded` when the message names quota or billing.
  - 500 is `server`, 503 is `overloaded`, and 504 is `timeout`.
  - Fetch failures are `network`.
  - The key never appears in a message.
- **AC-5**: The adapter sends only `content-type`, `accept` and `x-goog-api-key`. It never reads the environment, and on abort it ends with `stop { reason: "aborted" }`.
- **AC-6**: Offline tests replay recorded SSE fixtures through an injected `fetch`: text, thinking with a signature, a tool call, an error body, and a broken stream. The tool round trip is covered by the stream test (a call streams out) and the request test (its signature and result go back); the `cli` registry test shows the `gemini` preset builds this adapter. pk-bench runs the full loop against the real API.

## Options considered

- **Transport**:
  1. `fetch` with a small SSE reader (chosen). The REST stream is simple and documented. It adds no dependencies to the binary. Nothing reads `GOOGLE_*` variables or credential files.
  2. `@google/genai` 3.8. This is the official SDK, but it pulls in `google-auth-library`, `protobufjs` and `ws`, has its own retry layer, and supports features pk does not use.
- **Where signatures live**: (1) a `reasoning_replay` placed before the part that carried the signature (chosen: uses the existing reasoning block and fold, with no schema change); (2) a new field on tool call blocks (a schema change for one vendor).

## Decision

**Chosen**: a fetch based native adapter, with signature positions carried by reasoning replay blocks.

## Feature design

- `packages/provider-gemini/src/{request.ts,chunk.ts,stream-map.ts,sse.ts,errors.ts,adapter.ts,index.ts}` with tests and fixtures.
- `packages/schema/src/primitives.ts`: `ApiStyle` adds `gemini`.
- `packages/provider/src/catalog.ts`: the `gemini` preset.
- `packages/cli/src/providers.ts`: the `gemini` case.
- `scripts/check-boundaries.ts`: `provider-gemini` may use `zod`; `cli` may import it.

**Critical test scenarios**: request mapping with tool results, images and signatures; chunk mapping of text, thoughts, calls and usage; each stop reason; each error status; abort; a broken stream; a loop round trip.

## Build plan

1. The schema change, request and stream mapping; tests.
2. SSE, errors, the adapter, wiring and fixtures; `bun run check`.

## Consequences

**Positive**: Gemini works natively, with thinking and signatures, and joins pk-bench comparisons.
**Negative**: pk maintains its own small SSE reader and chunk schema for Gemini.

## Follow-up

- Context caching (`cachedContents`) for long sessions.
- Vertex AI endpoints and authentication.

## Rationale

The Gemini REST stream is small and stable. Mapping it directly keeps the binary lean and keeps all vendor shapes inside one package.
