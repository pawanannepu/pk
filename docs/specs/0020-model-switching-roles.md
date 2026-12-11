# 0020. Model switching and model roles: `/model` swaps the session's provider between turns and saves the choice per project

**Date**: 2026-12-08
**Status**: Proposed

## Summary

The agent session can switch its main model between turns, without losing the conversation. `cli` passes it a resolver that turns a model reference into a ready provider plus the model's facts (spec 0018). The session also holds the `summarize` role, which compaction (#25) will use, and the `subagent` role, which subagents (#38) will use. Each switch emits the existing `model_change` event, which now carries the new context window, so the header and the context gauge follow. `/model` lists known models in a pick list, or takes `provider/model` (and an optional role first). It asks before making a model without tool calling the main model. The choice is saved to the project's `.pk/settings.local.json`, which is per user and per project and is not committed, so the next `pk` in that folder starts with it. `pk --model provider/model` picks the main model for one run without saving.

## Requirements

**User stories**:
- As a pk user, I want to switch models mid conversation and keep the history.
- As a pk user, I want a cheaper model for summarizing.
- As a pk user, I want a warning before I pick a model that cannot call tools.
- As a pk user, I want my choice remembered for this project.

**Acceptance criteria**:
- **AC-1**: `AgentDeps.resolveModel?: (ref) => { provider, info? }` and `AgentDeps.roles?: { summarize?, subagent? }`. `session.setModel(role, ref)` returns `false` while a turn runs, when the session is closed, or with no resolver for `main`. Otherwise it resolves (a `ProviderError` from the resolver is thrown to the caller and nothing changes), switches, emits `model_change { role, model, contextWindow? }` and returns `true`. `session.models` reads `{ main, summarize?, subagent? }`.
- **AC-2**: After a `main` switch the conversation is unchanged; the next request uses the new provider, model, output limit and prices; `contextReport` names the new model. Reasoning replays from the old model are left to the adapters, which already drop them.
- **AC-3**: A main model whose facts say `tools: false` is sent no tool definitions.
- **AC-4**: `model_change` gains an optional `contextWindow`. The TUI HUD keeps the context window in state (from `info.contextWindow`, then each main `model_change`); the gauge and `/context` read it.
  _Amended in v1.0.2:_ `contextWindow` is set only when the window is real (`ModelInfo.known`, see [spec 0018](0018-model-catalog-presets.md) AC-3); without it the HUD clears its window and the screen shows it as unknown. The session also emits a main `model_change` for the current model when a later model list changes its known window.
- **AC-5**: `/model` with no arguments shows a pick list: the current main model first, then catalog models of providers that have a key source or are local, then `models` entries from settings, without repeats. Each row's detail shows the context window (or `context unknown`, since v1.0.2) and input and output prices per million, or `price unknown`. `/model <provider/model>` sets `main`; `/model summarize <ref>` and `/model subagent <ref>` set those roles. A bad reference or role is a warning notice with the usage. While a turn runs, `/model` says to wait.
- **AC-6**: Choosing a main model with `tools: false` first asks `<ref> cannot call tools; pk can only chat with it.` with `Switch anyway` and `Keep <current>`.
- **AC-7**: A successful switch is saved to `<project>/.pk/settings.local.json` under `model.<role>` as a `provider/model` string, keeping every other key, written with `atomicWriteFile`. When the project root is the home folder it is saved to the user settings file instead. A file that does not parse is not touched: the switch still happens and a warning says the choice was not saved. A notice confirms: `Main model is now <ref> (saved for this project).`
- **AC-8**: `pk --model <provider/model>` sets the main model for this run, over settings, and is not saved. A bad reference is a usage error (exit 2).
- **AC-9**: `bun run check` passes.

## Options considered

- **Where the choice persists**: (1) `.pk/settings.local.json` (chosen: already per user and per project, already loaded with the right precedence, readable and editable, and not committed); (2) a pk state file keyed by project path (hidden, and it would silently beat settings); (3) the user file (not per project).
- **When a switch applies**: (1) between turns only (chosen: a turn keeps one provider, so usage, cost and replays stay consistent); (2) at the next model call inside a running turn (mixes models inside one turn).
- **Who builds providers**: (1) a resolver passed in by `cli` (chosen: the registry stays the only place adapters are built, and `agent` stays vendor free); (2) the agent holding the registry (couples `agent` to `cli`'s wiring).

## Decision

**Chosen**: a `setModel` method on the session with a `cli` resolver, the `model_change` event with the context window, a `cli` contributed `/model` command with a pick list and a tool calling guard, persistence in `.pk/settings.local.json`, and a one run `--model` flag.

## Feature design

- `@pk/schema`: `model_change.contextWindow?`.
- `@pk/agent`: `resolveModel`, `roles`, `setModel`, `models`; the current main model, provider and facts are session state; tools are omitted for `tools: false`.
- `@pk/tui`: HUD `contextWindow`; `TuiSession.setModel?` and `models?` (the demo has neither); rails and `/context` read the HUD value.
- `cli/src/model-command.ts`: `parseModelArgs`, `modelOptions`, `saveModelChoice` (pure edit of a settings object plus the write), `modelCommand(deps)`.
- `cli/src/program.ts`: `--model`, `resolveModel` from the registry and `modelInfo`.

**Critical test scenarios**: switch keeps history and uses the new provider (AC-1, AC-2); refused while running; tools omitted (AC-3); HUD follows the event (AC-4); argument parsing and pick list order (AC-5); the tool guard (AC-6); saving keeps other keys and skips unparsable files (AC-7); the flag (AC-8).

## Build plan

1. Schema and agent: event field, `setModel`, roles, tools guard, tests.
2. TUI: HUD context window, port methods.
3. `cli`: `/model`, persistence, `--model`; `bun run check`.

## Consequences

**Positive**: switching is cheap and safe; the summarize role is ready for compaction; choices survive restarts per project.
**Negative**: `.pk/settings.local.json` is rewritten by pk, so its key order may change and it cannot hold comments (it is plain JSON already).

## Follow-up

- Recently used models at the top of the pick list.
- Per role facts (a summarize model's own output limit) once compaction uses it.

## Rationale

The registry already turns a reference into a wrapped provider; handing that to the session as a function keeps every boundary in place. The local settings file is the existing per user, per project layer, so the saved choice follows the same precedence rules users already know.
