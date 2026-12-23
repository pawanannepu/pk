# 0018. Model catalog and provider presets: a dated table in `@pk/provider`, overridable per model in settings

**Date**: 2026-12-08
**Status**: In Progress

## Summary

`@pk/provider` gains a pure, dated catalog with two parts. The first is provider presets: Anthropic, OpenAI, Gemini, xAI, Mistral, DeepSeek, OpenRouter, Groq, Together, Ollama and LM Studio, each with its API style, endpoint and key variable. The second is model facts: context window, output limit, tool calling, image input, and prices per million tokens. The presets become pk's built in providers, so picking one needs only a key, or nothing for local servers. `modelInfo(ref, overrides)` returns the facts for any model. A model in no table gets safe defaults marked `known: false`. A local preset prices every model at zero, and a model with no verified price stays unknown, never zero. Settings gain `models` to add or correct facts per `provider/model`. The session uses the facts to cap output tokens, to price usage when the provider reports no cost, and to warn at start when the main model has no tool calling.

## Requirements

**User stories**:
- As a pk user, I want to pick a known provider and only add a key.
- As a pk user, I want to know before I start that my model cannot call tools.
- As a pk user, I want costs priced when pk knows the price, and shown as unknown when it does not.

**Acceptance criteria**:
- **AC-1**: `PROVIDER_PRESETS` lists 11 presets: `anthropic` (`anthropic_messages`, `ANTHROPIC_API_KEY`), and the OpenAI compatible `openai` (`https://api.openai.com/v1`, `OPENAI_API_KEY`), `gemini` (`https://generativelanguage.googleapis.com/v1beta/openai`, `GEMINI_API_KEY`), `xai` (`https://api.x.ai/v1`, `XAI_API_KEY`), `mistral` (`https://api.mistral.ai/v1`, `MISTRAL_API_KEY`), `deepseek` (`https://api.deepseek.com/v1`, `DEEPSEEK_API_KEY`), `openrouter` (`https://openrouter.ai/api/v1`, `OPENROUTER_API_KEY`), `groq` (`https://api.groq.com/openai/v1`, `GROQ_API_KEY`), `together` (`https://api.together.xyz/v1`, `TOGETHER_API_KEY`), `ollama` (`http://localhost:11434/v1`, no key, local) and `lmstudio` (`http://localhost:1234/v1`, no key, local). `cli`'s built in providers are these presets. A user `providers.<id>` entry still replaces one whole.
- **AC-2**: `MODEL_CATALOG` holds Claude models with facts taken from Anthropic's model table (cached 2026-11-03): ids, context, a 128,000 output limit (64,000 for Haiku 4.5), input and output prices, cache read prices where published, and cache write at 1.25 times input. Every entry has `tools: true` and `images: true`. `CATALOG_DATE` records the date. Models of other vendors are added only with a verified source (none in this version).
- **AC-3**: `modelInfo(ref, overrides?)` returns `{ contextWindow, maxOutput, tools, images, prices?, known }`. The order is: the settings override (fields merge over the rest), then the catalog entry for `provider/model` (and for `openrouter`, the vendor model `anthropic/<id>` is looked up by `<id>`), then defaults. The defaults are `contextWindow` 128,000, `maxOutput` 8,192, `tools: true`, `images: false`, no prices and `known: false`. A local preset gives zero prices.
  _Amended in v1.0.2:_ `known` means the context window is the model's real one. It is true for a catalog entry and for an override that sets `contextWindow`; an override with only prices (or tools, images, output limit) leaves it false. In `cli`, the live model directory folds each provider's `/models` list into the override. For an `openai`, `anthropic`, `gemini`, `xai` or `mistral` model whose list gives no window, it uses the context length of the same vendor model in OpenRouter's public model list (ids with a `:` variant are skipped). DeepSeek is left out, because OpenRouter serves its models on other hosts with other windows.
- **AC-4**: `priceUsage(prices, usage)` returns the micro dollar cost rounded to the nearest whole micro dollar: input, output, cache read and cache write tokens times their prices per million. A missing cache read or cache write price uses the input price (never an under count). No prices returns `undefined`. Haiku 5.5's long prompt tier (above 100,000 input tokens) uses its higher prices.
- **AC-5**: Settings gain `models: Record<"provider/model", { contextWindow?, maxOutput?, tools?, images?, prices?: { input, output, cacheRead?, cacheWrite? } }>`, with prices in US dollars per million tokens. The schema file is regenerated.
- **AC-6**: `AgentDeps.modelInfo?: ModelInfo`: requests send `maxOutputTokens: maxOutput`. `usage` events cost `provider` when reported, else `catalog` from `priceUsage`, else `unknown`. `contextReport` shows the context window. The TUI `info.contextWindow` comes from it.
  _Amended in v1.0.2:_ `contextReport` and the TUI `info.contextWindow` carry the window only when `known` is true, so the screen never shows the 128,000 stand in as the model's window; compaction still uses it. Before each model call the session rereads the main model's facts through `AgentDeps.priceInfo`, and when the shown window changes (a provider's list arrived after start) it emits a main `model_change` for the same model with the new window.
  _Amended 2026-12-24:_ an output limit from a provider's live model list is held to 64,000 tokens (`MAX_LIVE_OUTPUT` in `cli`), because OpenRouter refuses a request whose full `max_tokens` the account cannot pay for. Catalog limits and a settings `maxOutput` are sent as they are.
- **AC-7**: When the main model has `tools: false`, the session's first notice is a warning: `<provider>/<model> does not support tool calling; pk can only chat with it.` A model whose context window pk does not know (no catalog entry, settings `contextWindow` or provider list) gets an info notice: `pk does not know the context window of <provider>/<model>; it compacts as if it were 128k. Set contextWindow under models in your settings.` The screen then shows the window as unknown rather than the 128k stand in.
- **AC-8**: `bun run check` passes.

## Options considered

- **Where facts live**: (1) a pure table in `@pk/provider`, overridable in settings (chosen: offline, reviewable, and users can fix a fact the same day); (2) fetching vendor model lists at start (needs network and every vendor's format; prices are rarely served).
- **Unverified prices**: (1) leave them out, priced as unknown (chosen: the scope says unknown, never zero, and a wrong price misleads); (2) fill them from memory (risks silent errors in costs).
- **Missing cache prices**: (1) charge them at the input price (chosen: never under counts); (2) zero (under counts).

## Decision

**Chosen**: `PROVIDER_PRESETS` and `MODEL_CATALOG` in `@pk/provider/src/catalog.ts`, `modelInfo` and `priceUsage` as pure functions, settings `models` overrides, and the session using the facts.

## Feature design

- `@pk/schema`: `ModelPrices`, `ModelOverride` and `Settings.models`.
- `@pk/provider/src/catalog.ts`: `ProviderPreset`, `PROVIDER_PRESETS`, `ModelInfo`, `MODEL_CATALOG`, `CATALOG_DATE`, `modelInfo`, `priceUsage`.
- `cli`: `BUILTIN_PROVIDERS` from the presets; `modelInfo(main, settings.models)` goes to the agent and the TUI; the start notices.
- `agent`: the `modelInfo` deps field and its uses.

**Critical test scenarios**: preset table (AC-1); lookup order, OpenRouter vendor lookup, local zero prices, defaults (AC-3); pricing arithmetic with and without cache prices and the long prompt tier (AC-4); session cost source order and notices (AC-6, AC-7).

## Build plan

1. Schema settings, catalog, `modelInfo`, `priceUsage`, with tests.
2. Agent deps and costs, `cli` presets and notices, the TUI context window; `bun run check`.

## Consequences

**Positive**: one key gets any preset working; Claude costs are exact; a missing price is honest.
**Negative**: the table ages (dated, and settings can override); non Claude models show unknown cost until verified entries are added.

## Follow-up

- Verified entries for OpenAI, Gemini, xAI, Mistral, DeepSeek and Groq models, each with its source and date.
- `pk models` to list the catalog.

## Rationale

A small dated table plus user overrides covers what a terminal agent needs: limits, capabilities and prices. Leaving unverified prices out keeps the cost display truthful, which is the core promise of #22.
