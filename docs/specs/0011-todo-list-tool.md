# 0011. To do list tool: whole list writes, owned by the session, emitted as `todo_update`

**Date**: 2026-12-08
**Status**: In Progress

## Summary

pk gets a `todo_write` tool. The model sends the whole list each time (content and status per item), the loop keeps it as session state, and every change is emitted as the existing `todo_update` event, which the screen's PLAN rail already draws and the session file already records. The list is readable as `session.todos`, can be seeded when a session starts (resume, #24), and stays outside the model context so compaction (#25) cannot lose it. `/todos` (#13) prints it when the rail is hidden.

## Requirements

**User stories**:
- As a pk user, I want to see pk's plan and where it is in it while it works.
- As a pk user, I want the plan to survive a long session and a resume.

**Acceptance criteria**:
- **AC-1**: `todo_write { todos: [{ content, status }] }` with `status` one of `pending`, `in_progress`, `done`; 0 to 50 items; `content` 1 to 500 characters. More than one `in_progress` item is refused `tool.invalid_todos`: `Only one item may be in_progress at a time. Mark the others pending or done.`
- **AC-2**: The tool is kind `read` (it changes nothing outside pk), so it runs in every mode, plan mode included, without asking.
- **AC-3**: A successful call replaces the session's list and the loop emits `todo_update` with the new list right after the call's `tool_result`. An identical list emits nothing.
- **AC-4**: The model sees `Todo list updated: <d> done, <i> in progress, <p> pending.` followed by the list, one line each as `[x]`, `[>]` or `[ ]` plus content.
- **AC-5**: `AgentSession.todos` returns the current list; `AgentDeps.todos` seeds it (default empty) without emitting an event.
- **AC-6**: Headless output (#26) reads the final list from the session; nothing more is needed here. `bun run check` passes.

## Options considered

- **Update shape**: (1) the whole list each time (chosen: idempotent, matches `TodoItem` and the `todo` record, models handle it well); (2) add, update and remove operations (more calls, more ways to drift).
- **Where the state lives**: (1) the session, outside the conversation (chosen: survives compaction, cheap to show); (2) only in the tool call history (lost when compacted).

## Decision

**Chosen**: a whole list `todo_write` tool whose outcome carries the new list; the loop owns the state.

## Feature design

`ToolOutcome.todos?: readonly TodoItem[]` (new). The loop, on a successful outcome with `todos`, replaces its `todos` and emits `todo_update` when the list changed. `todoWriteTool` in `@pk/tools`; `ToolErrorCode` gains `tool.invalid_todos`.

**Critical test scenarios**: in plan mode the call runs (AC-2); `todo_update` follows the result (AC-3); two in progress refused (AC-1); identical list emits no event (AC-3); seeded list readable (AC-5).

## Build plan

1. Tool, input schema, result text, `ToolOutcome.todos`; tool tests.
2. Loop state, event, `todos` getter and seed; agent tests; wire in `cli`. `bun run check`.

## Consequences

**Positive**: a visible plan with no screen work.
**Negative**: the model must resend the whole list; lists are capped at 50.

## Follow-up

- #13 `/todos`; #24 seeds from the session file; #25 adds the open items to the summary prompt.

## Rationale

The schema, event, record and rail already exist from #3 and #4; the only missing piece is a tool that feeds them, so the smallest design reuses all of it.
