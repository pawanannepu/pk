# Epic: Providers

The one shared provider layer, so the agent loop and tools never depend on a particular vendor. Part of the [pk scope](index.md).

## Slice 1: First working conversation

### 5. Provider layer & OpenAI compatible adapter · done
The provider interface (streaming, tool calls, usage, errors, retries) and its first adapter for the OpenAI compatible format, configurable by base URL and an API key from an environment variable. Also a scripted fake provider so the loop and tools can be tested offline.
**Done when:** the same code path talks to OpenAI, OpenRouter, Groq or a local Ollama by changing only base URL, key and model; rate limits and network errors surface as clear messages, not crashes; tests run against the scripted provider with no network. (basis: the OpenAI compatible format is the widest reaching single adapter)
spec [0004](../specs/0004-provider-layer-openai-adapter/index.md) · code in [packages/provider/](../../packages/provider/), [packages/provider-openai/](../../packages/provider-openai/), [packages/cli/src/providers.ts](../../packages/cli/src/providers.ts)
- [x] Design it (spec): `/architect provider layer & OpenAI compatible adapter`
- [x] Build it: `/develop provider layer & OpenAI compatible adapter`
  - [x] Tracer thread: error codes and fake script schemas, the aborted stream amendment, the provider interface and fake provider, a text only adapter over a fixture, the `cli` registry and `PK_FAKE_SCRIPT` (AC-1, AC-5, AC-9, AC-10, AC-13)
  - [x] Tool calls and full translation: request mapping, stream mapping, tool call grouping, usage and cost, stop reasons (AC-3, AC-4)
  - [x] Failure, retry and abort: error mapping, abort, `withRetry`, `withTimeouts`, logging (AC-5, AC-6, AC-7, AC-8, AC-9, AC-12)
  - [x] Compatible servers and live smoke: OpenRouter, Ollama and Groq fixtures, the opt in live test, `bun run check` green (AC-2, AC-11, AC-13)
- [x] Verify it: `/check verify provider layer & OpenAI compatible adapter`
- [x] Test it: `/test provider layer & OpenAI compatible adapter`
- [x] Review it (fresh model): `/check review provider layer & OpenAI compatible adapter`
- [x] Document it: `/document provider layer & OpenAI compatible adapter`

## Slice 6: Providers and accounts

### 18. Login & keychain storage · in-progress
`pk login` and `/login` add a provider and store its API key in the OS keychain (macOS Keychain, Linux Secret Service), never in plain text, config files or logs.
**Done when:** a user logs in once and pk works across restarts; secrets never appear in files, logs, session transcripts, errors or headless JSON; logout removes them; a clear message shows when no keychain is available. (basis: secrets belong in the OS credential store)
spec [0017](../specs/0017-login-keychain.md) · code in packages/cli/src/keychain.ts (KeyStore for security and secret-tool), login.ts (pk login/logout, /login, /logout), secret-input.ts; resolveApiKey keychain lookup in packages/provider/src/keys.ts; TUI secret field in shell.tsx
- [x] Design it (spec): `/architect login & keychain storage`
- [x] Build it: `/develop login & keychain storage`
  - [x] The keychain lookup in resolveApiKey, the KeyStore for macOS and Linux with a fake runner, key validation, tests (AC-1 to AC-3, AC-6)
  - [x] pk login and logout, the TUI secret field with /login and /logout, cache and redaction wiring, tests (AC-4, AC-5, AC-7, AC-8)
- [ ] Verify it: `/check verify login & keychain storage`
- [ ] Test it: `/test login & keychain storage`
- [ ] Review it (fresh model): `/check review login & keychain storage`
- [ ] Document it: `/document login & keychain storage`

### 19. Model catalog & provider presets · in-progress
Known providers (Anthropic, OpenAI, Gemini, xAI, Mistral, DeepSeek, OpenRouter, Groq, Together, Ollama, LM Studio) as presets, and per model facts: context size, tool calling support, image support, prices.
**Done when:** picking a preset needs only a key (or nothing, for local servers); models without tool calling are clearly flagged before use; unknown models still work with sensible defaults; local model prices are zero.
spec [0018](../specs/0018-model-catalog-presets.md) · code in docs/specs/0018-model-catalog-presets.md
- [x] Design it (spec): `/architect model catalog & provider presets`
- [x] Build it: `/develop model catalog & provider presets`
  - [x] Settings models schema, the preset and model tables, modelInfo and priceUsage, with tests (AC-1 to AC-5)
  - [x] Agent costs and output cap, cli presets and start notices, TUI context window (AC-6 to AC-8)
- [ ] Verify it: `/check verify model catalog & provider presets`
- [ ] Test it: `/test model catalog & provider presets`
- [ ] Review it (fresh model): `/check review model catalog & provider presets`
- [ ] Document it: `/document model catalog & provider presets`

### 20. Anthropic native adapter · in-progress
The second API style: Anthropic's Messages API behind the same provider interface, including streaming, tool use and prompt caching.
**Done when:** every tool and the loop behave the same on Anthropic and OpenAI compatible models; cache and usage tokens are reported so costs are exact; the conversation can switch between the two styles mid session.
spec [0019](../specs/0019-anthropic-adapter.md) · code in docs/specs/0019-anthropic-adapter.md
- [x] Design it (spec): `/architect anthropic native adapter`
- [x] Build it: `/develop anthropic native adapter`
  - [x] Package skeleton, request mapping and cache breakpoints, with tests (AC-1 to AC-3)
  - [x] Stream and error mapping, SSE fixtures, the adapter, with tests (AC-4 to AC-6)
  - [x] cli registry wiring and the built in anthropic provider (AC-7)
- [ ] Verify it: `/check verify anthropic native adapter`
- [ ] Test it: `/test anthropic native adapter`
- [ ] Review it (fresh model): `/check review anthropic native adapter`
- [ ] Document it: `/document anthropic native adapter`

### 21. Model switching & model roles · in-progress
`/model` switches provider and model at any time; roles map different models to different jobs (main conversation, context summarizing, later subagents).
**Done when:** switching mid conversation keeps the history; a cheaper model can be set for summarizing; choosing a model without tool calling warns before it is used as the main model; choices persist per user and project.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0020-model-switching-roles.md)
- [x] Design it (spec): `/architect model switching & model roles`
- [x] Build it: `/develop model switching & model roles`
  - [x] Agent setModel, roles and the model_change context window
  - [x] TUI HUD context window and port methods
  - [x] /model command, project persistence and --model flag
- [ ] Verify it: `/check verify model switching & model roles`
- [ ] Test it: `/test model switching & model roles`
- [ ] Review it (fresh model): `/check review model switching & model roles`
- [ ] Document it: `/document model switching & model roles`

### 22. Cost tracking · in-progress
Track tokens and cost per provider and model, per session and over time, all stored locally. `/cost` shows the breakdown.
**Done when:** `/cost` shows tokens and cost per provider and model for this session; cached tokens are priced correctly; providers that report their own cost (like OpenRouter) use that figure; unknown prices show as unknown, never as zero.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0021-cost-tracking.md)
- [x] Design it (spec): `/architect cost tracking`
- [x] Build it: `/develop cost tracking`
  - [x] Cost breakdown and session tallies
  - [x] Usage ledger and /cost
- [ ] Verify it: `/check verify cost tracking`
- [ ] Test it: `/test cost tracking`
- [ ] Review it (fresh model): `/check review cost tracking`
- [ ] Document it: `/document cost tracking`

## Slice 9: Subscription and more providers

### 30. Subscription sign in · in-progress
Sign in with an existing paid subscription only where the provider officially allows third party tools, such as "Sign in with ChatGPT" for participating apps. Tokens go to the keychain. Consumer subscriptions restricted to a provider's own apps (such as Claude Free, Pro or Max) are never used.
**Done when:** a ChatGPT subscriber signs in through the browser and uses pk without an API key; tokens refresh and are stored only in the keychain; any provider without official third party permission is not offered; the spec records each provider's terms as checked. (basis: OAuth for native apps with PKCE; each provider's published terms)
Heads up: as of November 2026, OpenAI's developer docs describe using a ChatGPT plan in third party apps as a limited trial for approved partners, so pk must apply and be approved before this ships. Anthropic's Claude Code docs say third party apps may not offer Claude.ai login or route requests through Free, Pro or Max credentials. See [References](index.md#references).
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0029-subscription-sign-in.md)
- [x] Design it (spec): `/architect subscription sign in`
- [x] Build it: `/develop subscription sign in`
  - [x] Schemas and pure OAuth helpers
  - [x] Keychain secrets, browser flow, login wiring
- [ ] Verify it: `/check verify subscription sign in`
- [ ] Test it: `/test subscription sign in`
- [ ] Review it (fresh model): `/check review subscription sign in`
- [ ] Document it: `/document subscription sign in`

### 31. Gemini native adapter · in-progress
A native Google Gemini adapter for features the OpenAI compatible endpoint does not expose well.
**Done when:** Gemini models pass the same tool and loop tests as the other two styles, and pk-bench can compare them.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0030-gemini-native-adapter.md)
- [x] Design it (spec): `/architect gemini native adapter`
- [x] Build it: `/develop gemini native adapter`
  - [x] Schema change, request and stream mapping
  - [x] SSE, errors, adapter, wiring, fixtures
- [ ] Verify it: `/check verify gemini native adapter`
- [ ] Test it: `/test gemini native adapter`
- [ ] Review it (fresh model): `/check review gemini native adapter`
- [ ] Document it: `/document gemini native adapter`

## Slice 12: Effort levels

### 41. Effort levels · in-progress
`/effort` opens a slider (Faster to Smarter: low, medium, high, xhigh, max) that sets how hard the main model thinks. It offers only the levels the current model supports, and says plainly when it supports none. Each adapter sends its vendor's own field.
**Done when:** the bar dims levels the model lacks and explains an unsupported model; Enter saves per model for this project, `s` uses it for this session only; `--effort` works for one run, headless too; with no choice made, requests are unchanged.
spec [0045](../specs/0045-effort-levels/index.md) · code in packages/provider/src/effort.ts (resolveEffort, effortBudget) and catalog.ts; packages/agent/src/effort.ts and session.ts (setEffort); adapter request.ts files; packages/tui/src/effort-bar.ts and ui/effort-bar.tsx; packages/cli/src/effort-command.ts
- [x] Design it (spec): `/architect effort levels`
- [x] Build it: `/develop effort levels`
  - [x] Schema, catalog effort facts, resolveEffort and the budget rule (AC-1 to AC-5)
  - [x] Session effort and the Anthropic tracer thread with `--effort` (AC-6 to AC-8, AC-13, AC-15)
  - [x] OpenAI compatible and Gemini mappings, live list support (AC-3, AC-15)
  - [x] The `/effort` bar, saving, arguments, status line, `bun run check` (AC-9 to AC-12, AC-14, AC-16)
- [ ] Verify it: `/check verify effort levels`
- [ ] Test it: `/test effort levels`
- [ ] Review it (fresh model): `/check review effort levels`
- [ ] Document it: `/document effort levels`
