# 0045. Effort levels: one pk scale, a `/effort` slider, and each adapter sending its vendor's own field

**Date**: 2026-12-09
**Status**: In Progress

## Summary

Effort is how hard a model thinks before it answers: more effort is slower and costs more, but is smarter. pk gains one scale of five levels (`low`, `medium`, `high`, `xhigh`, `max`). Each adapter turns a level into its vendor's own request field. `/effort` opens a slider bar (Faster on the left, Smarter on the right) that offers only the levels the current model supports, and says so plainly when the model supports none. With no choice made, pk sends nothing and the vendor's default applies, so nothing changes for anyone who never touches `/effort`.

## Requirements

**User stories**:
- As a pk user, I want to make the model think harder on a tough problem, or faster on an easy one, without leaving the session.
- As a pk user, I want to see only the levels my current model really supports, and be told plainly when it supports none.
- As a pk user, I want my choice remembered per model in this project, or used for this session only when I say so.
- As a pk user, I want to set effort for one run from the command line, including headless runs.

**Acceptance criteria**:
- **AC-1**: `@pk/schema` exports `EffortLevel` (`"low" | "medium" | "high" | "xhigh" | "max"`, in that order) and `EFFORT_LEVELS`. `ModelRequest` gains an optional `effort: EffortLevel`. Absent means the adapter sends no effort field at all.
- **AC-2**: `ModelInfo` gains an optional `effort: { levels, default?, source }`, where `levels` is a non empty, ordered subset of `EFFORT_LEVELS`, `default` (when known) is one of `levels`, and `source` is `"settings" | "catalog" | "live"`. Lookup order: the settings override `models.<provider/model>.effort`, then the catalog entry, then the live model directory, then absent, which means not supported. An override with an empty `levels` list turns support off.
- **AC-3**: The catalog records effort support for every Claude entry (the *Catalog effort table* below), dated with `CATALOG_DATE`. The live directory marks a model as supporting effort only when its list says so: an OpenRouter model whose `supported_parameters` includes `reasoning` gets `low, medium, high`. A Gemini model the list marks as thinking gets `low, high`. Every other live model gets nothing.
- **AC-4**: Settings gain `models.<ref>.effort: { levels, default? }` (a declaration of support) and a top level `effort: Record<"provider/model", EffortLevel>` (the saved choices). Both pass the settings schema and the schema file is regenerated.
- **AC-5**: `resolveEffort(wanted, support)` is pure. With no wanted level, or no support, it gives no effort. Otherwise it gives the wanted level if supported, else the nearest supported level below it, else the nearest above. It also reports whether it moved the level.
- **AC-6**: The session's main model effort is chosen in this order: a level picked in this run (`/effort`, either Enter or `s`), then the `--effort` flag, then the saved `effort.<provider/model>`, then none. The result passes `resolveEffort` against the main model's support. Only main model requests carry `effort`. Summarize, subagent and review calls never do.
- **AC-7**: `session.setEffort(level | undefined, scope)` works at any time, even during a turn. The call already in flight is not changed, and the next model request uses the new value. It emits `effort_change { effort?, scope }`, where `scope` is `"saved" | "session" | "run" | "default"`. A main model switch emits `effort_change` again with the new model's resolved effort. `session.effort` reads `{ level?, support? }`.
- **AC-8**: When `resolveEffort` moves a level, one info notice says `<ref> doesn't support <wanted>; using <level>.` When a level was asked for (saved, flag or session) but the model has no support, one info notice says `<ref> doesn't support effort levels; using its default.` Each notice shows once per model and level in a session. A saved value is never rewritten by a clamp.
- **AC-9**: `/effort` with no arguments opens the effort bar in place of the input: a title, `Faster` and `Smarter` at the two ends, a rule with a marker, and all five level names under it. Supported levels are normal text, the selected one is in the accent color, and unsupported ones are dimmed. A caption reads `The default effort for this model` when the marker sits on the support's `default`, `Using <level>` otherwise, and `Vendor default` when no effort is set and the default is unknown. The hint line reads `←/→ to adjust · s to use this session only · Enter to save · Esc to cancel`.
- **AC-10**: In the bar, ←/→ move the marker to the next supported level, skip dimmed ones, and stop at the ends. Enter applies the level and saves it to `<project>/.pk/settings.local.json` under `effort."provider/model"` (same write rules as spec 0020 AC-7: `atomicWriteFile`, other keys kept, an unparsable file left alone with a warning, the user file when the project root is home). `s` applies it for this run only and saves nothing. Esc changes nothing. A confirming notice follows: `Effort for <ref> is now <level> (saved for this project).` or `(this session only).`
- **AC-11**: When the main model has no effort support, `/effort` shows the same bar with every level dimmed, no marker, and the caption `<ref> doesn't support effort levels. Declare them under models."<ref>".effort in settings if it does.` The hint line reads `Esc to close`, and only Esc (or Enter) closes it.
- **AC-12**: `/effort <level>` sets and saves without opening the bar. `/effort <level> session` sets it for this run only. `/effort default` removes the saved value for the model and clears any run pick. A bad level or extra words give a warning notice with the usage. A level the model lacks is clamped and announced as in AC-8. A model with no support gets the AC-11 message as a warning.
- **AC-13**: `pk --effort <level>` and `pk -p --effort <level>` set the run level (AC-6) and never save it. A value outside `EFFORT_LEVELS` is a usage error (exit 2) naming the allowed values.
- **AC-14**: The status line shows the effort after the model (`opus-5-5 · high`) when one is in effect, and nothing when the vendor default applies. Under narrow widths the effort is the first value dropped, before the tokens (extends spec 0022 AC-2).
- **AC-15**: Adapters map a level as in the *Vendor mapping* table below and send nothing when `effort` is absent. Request tests cover every row, including the token budget rule and the OpenRouter host switch.
- **AC-16**: `bun run check` passes.

## Decision

**Chosen option**: Option 1: One pk scale, support facts per model, adapters translate.

pk adds `EffortLevel` to the request, `effort` support facts to `ModelInfo` (settings, then catalog, then live list), a pure clamp, a session setter with an `effort_change` event, a `/effort` slider panel in `tui`, saved choices in `.pk/settings.local.json`, a `--effort` flag, and a status line value. Each adapter maps the level to its vendor field.

**Implementation skills**: `opentui` (`anomalyco/opentui`, `.claude/skills/opentui/`) · `solid-js-1x-best-practices-and-api` (`doeixd/solid-skill`, `.claude/skills/solid-js-1x-best-practices-and-api/`) · `zod` (`pproenca/dot-skills`, `.claude/skills/zod/`)

## Rationale

Reasoning and options: see [rationale.md](rationale.md).

## Feature design

**Data model sketch** (no database; Zod schemas and settings keys):

| Shape | Where | Fields |
|---|---|---|
| `EffortLevel` | `@pk/schema` primitives | enum `low, medium, high, xhigh, max`; `EFFORT_LEVELS` keeps the order |
| `EffortSupport` | `@pk/schema` | `levels: EffortLevel[]` (ordered, unique, may be empty only in an override), `default?: EffortLevel` (must be in `levels`) |
| `ModelRequest.effort` | `@pk/schema` provider | `EffortLevel`, optional |
| `ModelOverride.effort` | `@pk/schema` settings | `EffortSupport`, optional |
| `Settings.effort` | `@pk/schema` settings | `Record<"provider/model", EffortLevel>`, optional; same key regex as `models` |
| `ModelInfo.effort` | `@pk/provider` catalog | `{ levels, default?, source: "settings" \| "catalog" \| "live" }`, absent when not supported |
| `CatalogEntry.effort` | `@pk/provider` catalog | `{ levels, default, mode: "effort" \| "budget" }` |
| `LiveModel.effort` | `@pk/schema` live model | `EffortSupport`, optional |
| `effort_change` event | `@pk/schema` events | `effort?: EffortLevel`, `scope: "saved" \| "session" \| "run" \| "default"`, `model: ModelRef` |

**Catalog effort table** (from Anthropic's effort and thinking pages, read 2026-12-09; `mode` says which request shape the adapter uses):

| Catalog ids | Levels | Default | Mode |
|---|---|---|---|
| `claude-fable-5-2`, `claude-fable-5-1`, `claude-fable-5` | low, medium, high, xhigh, max | high | effort |
| `claude-opus-5-5`, `claude-haiku-5-5` | low, medium, high, xhigh, max | medium | effort |
| `claude-opus-5`, `claude-opus-4-8`, `claude-opus-4-7`, `claude-sonnet-5-5`, `claude-sonnet-5` | low, medium, high, xhigh, max | high | effort |
| `claude-opus-4-6`, `claude-sonnet-4-6` | low, medium, high, max | high | effort |
| `claude-haiku-4-5` | low, medium, high, xhigh, max | (none) | budget |

**Vendor mapping** (inside each adapter only):

| API | Condition | Request shape |
|---|---|---|
| `anthropic_messages` | catalog `mode: effort` (or unknown model) | `output_config: { effort: <level> }` plus `thinking: { type: "adaptive" }`, so the level also governs thinking |
| `anthropic_messages` | catalog `mode: budget` | `thinking: { type: "enabled", budget_tokens: B }`, with B from the budget rule |
| `openai_chat`, host `openrouter.ai` | any | `reasoning: { effort: <level> }` (OpenRouter accepts all five names) |
| `openai_chat`, any other host | any | `reasoning_effort: <level>` |
| `gemini` | model id starts `gemini-2.` | `generationConfig.thinkingConfig.thinkingBudget: B` |
| `gemini` | otherwise | `generationConfig.thinkingConfig.thinkingLevel: <level>` |

**Budget rule**: B = `floor(maxOutputTokens × share)`, with shares low 0.20, medium 0.50, high 0.80, xhigh 0.90, max 0.95. B is at least 1,024 and at most `maxOutputTokens − 1` (Anthropic needs the budget below `max_tokens`). When `maxOutputTokens` is under 2,048 the adapter sends no thinking and logs once.

**Interface surface** (no network API; these are the functions, methods, commands and flags):

| Surface | Kind | Key inputs | Key outputs | Errors |
|---|---|---|---|---|
| `resolveEffort(wanted?, support?)` | pure fn, `@pk/provider` | level, support | `{ level?, moved: boolean }` | none |
| `effortSupport(ref, overrides, live?)` | pure fn, `@pk/provider` (folded into `modelInfo`) | ref, settings `models`, live entry | `ModelInfo.effort` | none |
| `effortBudget(level, maxOutputTokens)` | pure fn, `@pk/provider` (shared by adapters) | level, limit | `number \| undefined` | none |
| `session.setEffort(level?, scope)` | `@pk/agent` | level or none, scope | `true`; `false` when closed | none thrown |
| `session.effort` | `@pk/agent` getter | none | `{ level?, support? }` | none |
| `AgentDeps.effortFor?(ref)` | `cli` → agent | main model ref | saved or flag level | none |
| `TuiSession.setEffort?`, `effort?` | `@pk/tui` port | as above | as above | demo has neither: `/effort` says unavailable |
| `CommandContext.effort(state)` | `@pk/tui` | support, current level, ref | `{ level, scope: "saved" \| "session" } \| undefined` | Esc gives `undefined` |
| `/effort [level\|default] [session]` | slash command, contributed by `cli` | args | notice, save | warning with usage |
| `--effort <level>` | `cli` flag | level | run level | exit 2 on a bad value |
| `saveEffortChoice(settings, ref, level?)` | pure edit plus write, `cli` | object, ref | new object | unparsable file: warning, not written |

**Value sourcing**:

| Action | Value produced / displayed | Source |
|---|---|---|
| Bar opens | which levels are bright or dimmed | `ModelInfo.effort.levels` of the main model (settings, catalog, live) |
| Bar opens | marker start | the session's current resolved level, else `ModelInfo.effort.default`, else the middle supported level |
| Bar caption | "The default effort for this model" | marker level equals `ModelInfo.effort.default` |
| Bar title, notices | the model ref | `session.models.main` |
| Enter | saved key | `"<provider>/<model>"` of the main model |
| Enter | target file | the project root from `cli` (spec 0020 AC-7 rule) |
| Request | `effort` field | AC-6 order, then `resolveEffort` |
| Adapter budget | B | `request.maxOutputTokens` (from `ModelInfo.maxOutput`, spec 0018 AC-6) and the share table |
| Adapter shape | effort vs budget for Claude | the Anthropic adapter calls `catalogEntry(request.model)` from `@pk/provider` (already its dependency) and reads `effort.mode`; a model with no entry uses `effort` |
| Status line | level text | last `effort_change` in HUD state |
| Clamp notice | wanted and used level | `resolveEffort` result |

**Key invariants**:
- A request never carries an `effort` the model's `ModelInfo.effort.levels` lacks, and never carries one when support is absent.
- With no choice made anywhere, requests are byte for byte what they are today.
- Only the main model's requests carry effort.
- Saved values are only written by Enter or `/effort <level>` and `/effort default`, never by a clamp or a model switch.
- Vendor field names appear only inside adapter packages.

**Security model**: no new secrets or data. Saved choices sit in the existing per user, per project file. Model refs shown in the bar and the status line pass `redact()` and `sanitizeForScreen`, as spec 0022 AC-4 requires.

**Failure modes**:
- The vendor rejects the field anyway (a stale fact): the existing `ProviderError` path ends the turn with the API's message. The notice hint names `models."<ref>".effort` so the user can turn it off. No silent retry without effort, because that would hide a wrong catalog fact.
- Live list missing or stale: support falls back to "not supported" for models outside the catalog, which is honest.
- `/effort` during a turn: allowed (AC-7). Saving while another pk writes the same file is the same last write wins race spec 0020 already accepts.

**Critical test scenarios**:
- Happy path: open `/effort` on Opus 5.5, move to `high`, Enter; the file holds `effort."anthropic/claude-opus-5-5": "high"`, the next request carries `output_config.effort: "high"`, and the status line shows `high`. Verifies **AC-6**, **AC-9**, **AC-10**, **AC-14**, **AC-15**.
- Skip and clamp: on Sonnet 4.6, → from `high` lands on `max`; a saved `xhigh` becomes `high` with one notice, and the file still says `xhigh`. Verifies **AC-5**, **AC-8**, **AC-10**.
- Unsupported: `ollama/qwen3` shows the dimmed bar with the declare hint; requests carry no effort even with `--effort high`, and one notice explains. Verifies **AC-8**, **AC-11**, **AC-13**.
- Default untouched: a session with no choice sends requests identical to today's fixtures in all three adapters. Verifies **AC-1**, **AC-15**.
- Mid turn: `setEffort` during a scripted fake provider turn changes only the following request. Verifies **AC-7**.
- Sources: a settings override beats the catalog, an empty `levels` turns support off, and an OpenRouter live model with `reasoning` gets `low, medium, high`. Verifies **AC-2**, **AC-3**, **AC-4**.
- Budget: Haiku 4.5 at `low` with a 64,000 limit sends `budget_tokens: 12800`; a 1,500 limit sends no thinking. Verifies **AC-15**.
- Flag: `pk -p --effort huge` exits 2 naming the levels. Verifies **AC-13**.
- Commands: `/effort high session` does not write; `/effort default` deletes the key; `/effort bogus` warns with usage. Verifies **AC-12**.

## Build plan

Ordered as a tracer bullet: one real level travels from the command line through the session into one adapter first, then each segment is thickened.

1. Schema: `EffortLevel`, `EFFORT_LEVELS`, `EffortSupport`, `ModelRequest.effort`, `ModelOverride.effort`, `Settings.effort`, `LiveModel.effort`, the `effort_change` event (handled in every exhaustive switch: headless fold, HUD reducer); `bun run schemas`. Satisfies **AC-1**, **AC-4**, **AC-7**.
2. Provider: `CatalogEntry.effort` and the catalog effort table, `ModelInfo.effort` with the lookup order, `resolveEffort`, `effortBudget`, with tests. Satisfies **AC-2**, **AC-3**, **AC-5**.
3. Agent: `AgentDeps.effortFor`, the run pick, `setEffort`, `session.effort`, effort on main requests only, re resolve on main model switch, clamp and unsupported notices, with fake provider tests. Satisfies **AC-6**, **AC-7**, **AC-8**.
4. Anthropic adapter: `output_config.effort` plus adaptive thinking, and the budget shape for `mode: budget`, with request tests. Then `cli` `--effort` and `effortFor` from settings, so a real run works end to end (the tracer). Satisfies **AC-13**, **AC-15**.
5. OpenAI compatible adapter (OpenRouter host and the `reasoning_effort` default) and Gemini adapter (level and budget), with request tests; live directory parsers fill `LiveModel.effort` for OpenRouter and Gemini. Satisfies **AC-3**, **AC-15**.
6. TUI: `CommandContext.effort`, the `EffortBar` panel (marker, dimmed slots, captions, keys), the unsupported state, `TuiSession.setEffort?`, and HUD state from `effort_change`, with in memory render tests. Satisfies **AC-9**, **AC-10**, **AC-11**.
7. `cli`: the `/effort` command (bar and arguments), `saveEffortChoice` and its notices, the status line value and its drop order. Satisfies **AC-10**, **AC-12**, **AC-14**.
8. `bun run check`, then `bun run test:e2e` for the new flag. Satisfies **AC-16**.

## Consequences

**Positive**:
- One control works across every provider pk supports, and only offers what the model accepts.
- Claude models can think on request for the first time (spec 0019's deferred item), with replay already in place.
- Nothing changes for users who never touch it.

**Negative / tradeoffs**:
- The catalog effort table ages like the prices do. Anthropic changes level sets between model generations, so each catalog refresh must recheck it.
- OpenAI direct models are not in the catalog and the OpenAI `/models` list says nothing about reasoning, so they show "not supported" until a settings override or a verified catalog entry is added.
- Five pk names hide vendor extras (`minimal`, `none`, Gemini's three level models collapse to the live default `low, high`).
- Turning on adaptive thinking with an effort raises cost and latency on Claude models; that is the point, but `/cost` will show it.

**Neutral**:
- A new event type (`effort_change`) joins the stream; headless folds ignore it.
- `.pk/settings.local.json` gains an `effort` key, rewritten by pk like `model`.

## Follow-up

- [ ] Recheck at build time, against Anthropic's effort page, which catalog models take `max` (the read on 2026-12-09 was ambiguous for Opus 5, Opus 4.8 and Opus 4.7), and the `budget_tokens` minimum and "below `max_tokens`" rule (not confirmed from an official page).
- [ ] Recheck the Gemini REST field names (`thinkingConfig.thinkingLevel` and `thinkingBudget`) and which models the list marks as thinking; the page read showed SDK style names.
- [ ] Verified catalog effort entries for OpenAI, Gemini and xAI models, each with its source and date (joins spec 0018's follow-up).
- [ ] Effort for the summarize, subagent and review roles, if ever wanted.
- [x] Enrolled on the scope as feature #41 (providers epic).
