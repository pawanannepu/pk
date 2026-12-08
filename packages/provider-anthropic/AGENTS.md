# @pk/provider-anthropic

## Overview

The native Anthropic Messages API adapter (`api: "anthropic_messages"`), with prompt caching and replayed signed thinking. Shaped like `@pk/provider-openai` (request, stream map, errors, fixtures). Built by spec 0019.

## Stack

- Core package (runtime neutral). Official `@anthropic-ai/sdk`, created per call with `maxRetries: 0`.
- May depend on: `@pk/provider`, `@pk/schema`, `@pk/env`, `@anthropic-ai/sdk` (pinned 1.18.0), `zod` (event schemas) (spec 0001 module map, checked by `bun run boundaries`)

## Commands

```bash
bun --filter @pk/provider-anthropic typecheck   # type check this package
bun test packages/provider-anthropic            # this package's tests (offline, fixture SSE replies)
PK_LIVE_TEST=1 PK_LIVE_MODEL=<model> PK_LIVE_API_KEY=<key> bun test packages/provider-anthropic/src/live.test.ts   # opt in live smoke, never in check
```

## Conventions

Root `## Rules` apply here. In addition:

- The only package that may import `@anthropic-ai/sdk`; translate vendor types to `@pk/schema` shapes here and nowhere else.
- The SDK client is built per call from the config alone: explicit `apiKey` and `baseURL` (default `https://api.anthropic.com`), `webhookKey: null`, a silent logger. A guarded `fetch` drops every header but auth, `anthropic-version`, content type, accept, user agent and `x-stainless-*`, so `ANTHROPIC_*` variables can never redirect requests or add headers. SDK 1.x sends the key as `Authorization: Bearer`.
- Every stream event is parsed with `StreamEvent` (Zod), never cast. Unknown event and block types (`ping`, server tools) are skipped.
- Cache breakpoints: the system block, the last tool, the last block of the last user message (3 of the API's 4).
- Thinking: a signature (or `redacted:` plus a redacted block's data) streams as `reasoning_replay`; it goes back only when the replay's `api` is `anthropic_messages` and its `model` equals the request model. Thinking is never requested yet (spec 0019 _Follow-up_).
- Tool call ids are pk ids (`newId("call")`); the API's `toolu_` ids never leave the adapter, and pk ids go back as `tool_use` ids.
- The adapter logs nothing; `withRetry` in `@pk/provider` owns provider logging and retries.
- A new server behaviour gets a recorded reply in `src/fixtures/*.sse` and a test that replays it.

## Agent skills

- `claude-api` (bundled with Claude Code): current Messages API, SDK and model docs

## Related specs

- [spec 0001](../../docs/specs/0001-stack-architecture/index.md) (provider access)
- [spec 0004](../../docs/specs/0004-provider-layer-openai-adapter/index.md) (the `Provider` contract, `ProviderError` codes, retry and timeouts)
- [spec 0019](../../docs/specs/0019-anthropic-adapter.md) (request mapping, caching, stream mapping, error mapping)
