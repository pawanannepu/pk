# 0045. Effort levels: rationale

The decision record behind [index.md](index.md). `/develop` builds from the index; this file explains why.

## Context

Every major API now has a reasoning control, but each names it differently and accepts different values. Anthropic takes `output_config.effort`. Older Claude models take a thinking token budget instead. OpenAI takes `reasoning_effort`, OpenRouter `reasoning.effort`, and Gemini a thinking level or a thinking budget. Many OpenAI compatible servers (Ollama, LM Studio, Groq for most models) reject the field outright. Spec 0019 chose to stream and replay thinking but not request it yet, and left a per model budget to "a model role or catalog setting" later (spec 0019, Follow-up). Today pk never sends any of these fields.

Support differs per model, not per vendor. Claude Opus 5.5 takes all five levels and defaults to `medium`. Sonnet 4.6 has no `xhigh`. Haiku 4.5 takes only a token budget. A local model may take nothing. Sending a value a model does not accept is a 400 error that ends the turn, so pk must know what each model accepts before it sends anything.

The forces are: the core packages must stay vendor free (spec 0001 boundaries); the catalog (spec 0018) is the one place model facts live, with settings overrides and the live model directory beside it; a choice must survive restarts per project the way `/model` does (spec 0020); and a missing fact must be honest ("not supported"), never guessed.

## Options considered

### Option 1: One pk scale, support facts per model, adapters translate (chosen)

pk defines five levels. The catalog, settings and live lists say which levels each model takes, and each adapter turns a level into its own field.

**Pros**:
- The core stays vendor free, and one slider works for every provider.
- Never sends a value a model rejects, because the bar and the clamp only use declared levels.
- A user can enable any model the same day through settings.

**Cons**:
- Support facts must be kept current per model, and they age.
- The five pk names do not match every vendor's names (`minimal`, `none` and Gemini's two level models are folded in).

### Option 2: Pass the vendor's own value through

The setting holds a raw string (`"minimal"`, `"xhigh"`, a budget number) that the adapter sends as it is.

**Pros**:
- No mapping, and every vendor value is reachable.

**Cons**:
- The slider cannot be one shared scale, and switching models can carry an invalid value into a request that fails.
- Vendor names leak into settings and the core.

### Option 3: Per API style defaults, no per model facts

Assume every `openai_chat` model takes `low, medium, high`, and every Claude model takes all five.

**Pros**:
- No catalog work.

**Cons**:
- Sends effort to servers that reject it (Ollama, LM Studio, Groq), which ends turns with 400 errors.
- The "only show supported levels" requirement cannot be met honestly.

## Rationale

The deciding force is that sending a value a model rejects ends the turn, and support differs per model. Only per model facts can satisfy "show only the levels the model supports", and the catalog plus its settings override is already where pk keeps per model facts, with the honest "unknown means not supported" rule from spec 0018 (basis: spec 0018, unknown is never guessed). The live directory is added as a third source because the engineer chose it, and because OpenRouter publishes `reasoning` in `supported_parameters`, which makes most reasoning models usable without a catalog entry.

Sending nothing by default keeps today's behavior and cost exactly, and lets the vendor's own default stand (basis: Anthropic's effort page, which says an explicit default equals omitting it). Saving per model in `.pk/settings.local.json` reuses spec 0020's persistence, so precedence and editing work the way users already know (basis: spec 0020 AC-7). Allowing a change mid turn is safe because effort is one request field and affects only the next call, unlike a model switch, which changes usage and replay. The clamp goes lower first because an unasked jump to a more expensive level is worse than a slightly lighter one.

Token budgets use a share of the model's output limit rather than a fixed table, so they fit small and large models alike. The shares follow OpenRouter's published ratios, so pk and OpenRouter agree on what `high` costs (basis: OpenRouter reasoning tokens docs). Runner up: a fixed token table, which is simpler but wrong at both ends of model size.

## References

**Project sources**:
- Spec 0018 (catalog, settings overrides, unknown is never guessed)
- Spec 0019 (thinking streamed and replayed, budget deferred)
- Spec 0020 (`/model`, `.pk/settings.local.json` persistence, `--model`)
- Spec 0022 (status line drop order, redaction)
- Spec 0012 (slash command registry and pick panels)
- `AGENTS.md` boundaries (vendor fields only in adapters)

**Practices & standards**:
- Fail closed on unknown capabilities (send nothing rather than guess)
- Pure core with effects at the edges (the clamp and budget are pure functions)

**Links** (web verified 2026-12-09):
- Anthropic, Effort: https://platform.claude.com/docs/en/build-with-claude/effort.md
- Anthropic, Thinking: https://platform.claude.com/docs/en/build-with-claude/thinking.md
- Anthropic, Steering thinking and cost: https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost
- OpenAI, Chat API reference (`reasoning_effort`): https://developers.openai.com/api/reference/resources/chat
- Google, Gemini thinking: https://aistudio.google.com/docs/thinking
- OpenRouter, Reasoning tokens: https://openrouter.ai/docs/use-cases/reasoning-tokens
