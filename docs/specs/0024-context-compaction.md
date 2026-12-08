# 0024. Context compaction: summarize older messages with the summarize model, by hand or when the window fills

**Date**: 2026-12-08
**Status**: Proposed

## Summary

When a session's context nears the main model's window, the agent replaces older messages with one summary message. The summary is written by the `summarize` role model (spec 0020), or by the main model when no summarize model is set. The messages from the latest prompt onward are kept as they are unless they are most of the context themselves, so the current task stays verbatim. The summary prompt asks the model to keep the current task, open to do items, files being edited and decisions made. Compaction runs in three ways: `/compact [focus]` by hand, automatically before a model call once the last call's input passed 85% of the window, and once after a `provider.context_length` error. A new `compaction` event carries the summary; the session writer stores it as the summary `message` record plus spec 0002's `compaction` record, so a resumed session folds to the same context. The screen shows one notice line, not the summary text.

## Requirements

**User stories**:
- As a pk user, I want long sessions to keep working past the model's context limit.
- As a pk user, I want to compact by hand, with a note on what to keep.
- As a pk user, I want the current task, open todos and files being edited to survive.

**Acceptance criteria**:
- **AC-1**: `planCompaction(conversation)` (pure) splits the conversation into `replaced` and `tail`. A conversation of fewer than two messages has nothing to compact. The tail starts at the latest user message that has text (a prompt). When the tail holds more than half the conversation's characters (always the case when it starts at the first message), everything is replaced and the tail is empty.
- **AC-2**: The summary request sends the replaced messages (repaired) plus a user message with `SUMMARY_PROMPT` and, when given, `Focus: <note>`, with no tools and the summarize model's output limit. Text is collected without streaming to the screen; its `usage` event is emitted and priced like any call.
- **AC-3**: On success the conversation becomes `[summary, ...tail]`, where the summary is a user message starting `[Summary of the earlier conversation]`. The event `compaction { summary, replacesThrough, replaced, trigger }` is emitted, and the next request's input reflects it. On failure (a provider error, an empty summary, or an abort) the conversation is unchanged and a warning notice says why.
- **AC-4**: `session.compact(focus?)` returns `false` while a turn runs or after `close()`. Otherwise it runs as a turn (`turn_start`, the compaction, `turn_end` with `done`, `error` or `interrupted`); Esc interrupts it; queued prompts run after it.
- **AC-5**: With `AgentDeps.autoCompact` not `false` and known model facts, the loop compacts before a model call when the previous call's input tokens were at least 85% of the context window. A `provider.context_length` error compacts (everything replaced) and retries the call once.
- **AC-6**: `sessionRecordFromEvent` maps `compaction` to the `compaction` record; the session writer writes the summary `message` record first. A session folded after a compaction has the summary and the tail as its context.
- **AC-7**: The TUI shows `Compacted <n> earlier messages into a summary.` for a `compaction` event. `/compact [focus]` calls `session.compact`; `/compact` while a turn runs says to wait.
- **AC-8**: `bun run check` passes.

## Options considered

- **What to keep verbatim**: (1) from the latest prompt onward (chosen: the current task stays exact, and the cut lands on a message boundary with every tool call answered); (2) a fixed number of recent messages (could cut between a call and its result).
- **When to compact automatically**: (1) before a model call at 85% of the window, and after a context length error (chosen: leaves room for the reply and recovers from a wrong window size); (2) only after errors (every long session would hit a failed call first).
- **Who writes the summary**: (1) the `summarize` role, else the main model (chosen: the scope asks for a cheaper summarizer; the fallback works with no setup).

## Decision

**Chosen**: `planCompaction` and the summary prompt in `agent/src/compaction.ts`, `compact` and automatic compaction in the session, a `compaction` event, the writer and fold path of spec 0002, and `/compact`.

## Feature design

- `@pk/schema`: the `compaction` event; `sessionRecordFromEvent` case.
- `@pk/agent/src/compaction.ts`: `SUMMARY_PROMPT`, `SUMMARY_HEADING`, `planCompaction`, `summaryMessage`, `AUTO_COMPACT_RATIO`.
- `@pk/agent/src/session.ts`: `compact`, `autoCompact`, the loop checks.
- `@pk/tui`: the reducer notice, `TuiSession.compact?`, `/compact` built in.
- `cli/src/session-store.ts`: the writer writes the summary message, then the compaction record.

**Critical test scenarios**: plan split, nothing to compact, big tail (AC-1); manual compaction request and result, focus text, failure leaves the conversation (AC-2, AC-3, AC-4); automatic at 85% and after a context length error (AC-5); write then fold round trip (AC-6); TUI notice and command (AC-7).

## Build plan

1. Schema event, `compaction.ts`, session `compact` and automatic paths; tests.
2. Writer and fold round trip, TUI notice and `/compact`; `bun run check`.

## Consequences

**Positive**: sessions are no longer bounded by the context window; the summary survives resume.
**Negative**: a summary loses detail; tool output from before the cut is gone from the model's view.

## Follow-up

- A setting for the automatic ratio, and a way to turn automatic compaction off.
- Keeping the contents of files being edited, not only their names, across a compaction.

## Rationale

The session format already had a compaction record and a fold that honors it, so compaction is one summary call and a swap of the conversation. Keeping the latest prompt onward verbatim protects the task in progress, which is the scope's main requirement.
