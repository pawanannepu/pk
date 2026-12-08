# 0021. Cost tracking: a per model breakdown in the session and a local usage ledger, shown by `/cost`

**Date**: 2026-12-08
**Status**: Proposed

## Summary

Every model call already ends in a `usage` event that carries tokens and a cost whose source is `provider`, `catalog` or `unknown` (specs 0004 and 0018). This feature adds up those events. A pure `costBreakdown` in `@pk/schema` groups calls by `provider/model` and sums tokens, known cost and unknown calls. The agent session keeps its calls and answers `costReport()`, and it hands each call to an `onUsage` callback. `cli` appends each call to a local ledger, `<state>/usage.jsonl`, holding only the time, the project folder, the model, the token counts and the cost, never any text. `/cost` prints this session's breakdown and the last 30 days from the ledger, for this project and for all projects. Unknown prices show as `unknown`, never as zero, and a total that includes unknown calls says so.

## Requirements

**User stories**:
- As a pk user, I want to see what this session cost, per provider and model.
- As a pk user, I want to see what I spent over the last month, all kept on my machine.
- As a pk user, I want to trust that a missing price is never shown as free.

**Acceptance criteria**:
- **AC-1**: `costBreakdown(calls)` in `@pk/schema` takes `{ model, usage, cost }` items and returns rows in first seen order, one per `provider/model`, each with `calls`, summed `usage` (via `sumUsage`) and `cost` (via `sumCosts`), plus a `total` row over all calls. Pure.
- **AC-2**: The agent session keeps every call's `{ model, usage, cost }` for its lifetime (`/clear` does not reset spend) and returns `costBreakdown` of them from `costReport()`. `AgentDeps.onUsage?` is called once per `usage` event, after it is emitted; anything it throws is logged and ignored.
- **AC-3**: Each call is appended by `cli` with `appendJsonl` (file `0600`, folder `0700`) as a `CostRecord` (spec 0002) with an optional `project`, to `<state>/costs/<YYYY-MM>.jsonl` for the UTC month of the call (moved there by spec 0023 AC-9, which supplies the session id). A failed append logs a warning once per session and never stops the turn.
- **AC-4**: `/cost` prints a block titled `Cost` with three sections: `This session`, `This project, last 30 days` and `All projects, last 30 days`. Each lists one line per model: `<provider/model>  <n> calls  in <tokens> (cache read <tokens>, cache write <tokens>)  out <tokens>  <cost>`, cache parts shown only when not zero, then a total line. A section with no calls says `No model calls.`. Ledger lines that do not parse are skipped and counted in a closing note.
- **AC-5**: Cost text: known cost as dollars (2 decimals from $0.01, else 4); all calls unknown is `unknown`; a mix is `<dollars> + <n> unpriced`.
- **AC-6**: Cached tokens are priced by the catalog rules of spec 0018; provider reported costs (OpenRouter) take precedence, as already emitted.
- **AC-7**: `bun run check` passes.

## Options considered

- **Where the ledger lives**: (1) spec 0002's month files `<state>/costs/<YYYY-MM>.jsonl` (chosen: survives session deletion, cheap appends, a 30 day window reads at most two files); (2) derive from session files (#24) (every `/cost` would read every session; deleted sessions lose spend).
- **Who prints `/cost`**: (1) `cli` contributes it (chosen: it owns the ledger file, and the TUI stays free of file access); (2) a TUI builtin with injected history (another port for one command).
- **Does `/clear` reset spend**: (1) no (chosen: money already spent); (2) yes (would hide spend).

## Decision

**Chosen**: `costBreakdown` in schema, session tallies with `costReport()` and `onUsage`, a JSONL ledger in the state folder written by `cli`, and a `cli` contributed `/cost`.

## Feature design

- `@pk/schema/src/cost.ts`: `CostCall`, `CostRow`, `CostBreakdown`, `costBreakdown`; `CostRecord` (spec 0002) gains `project?`.
- `@pk/agent`: `onUsage`, `costReport()`.
- `@pk/tui`: exports `formatTokens` and `formatMicroUsd`; `TuiSession.costReport?`.
- `cli/src/cost.ts`: `costText`, `rowLine`, `sectionLines`, `monthFiles`, `ledgerWindow` (pure: parse, filter by date and project), `createUsageLedger`, `costCommand`.

**Critical test scenarios**: grouping and totals with mixed sources (AC-1); tallies survive `/clear`, callback errors ignored (AC-2); ledger append and failure (AC-3); `/cost` sections, cache parts, bad lines (AC-4); cost text forms (AC-5).

## Build plan

1. Schema breakdown and ledger entry; agent tallies and callback; tests.
2. `cli` ledger and `/cost`; `bun run check`.

## Consequences

**Positive**: spend is visible per model and over time without any network service.
**Negative**: the ledger grows without bound (about 300 bytes per call); trimming is a follow-up.

## Follow-up

- Trim ledger entries older than a year on start.
- `pk cost` outside the TUI, and a budget warning setting.

## Rationale

The events already carry honest costs, so tracking is a fold over them plus an append only file. Keeping the fold pure in `@pk/schema` lets the session, the ledger reader and later the headless runner share one definition of a total.
