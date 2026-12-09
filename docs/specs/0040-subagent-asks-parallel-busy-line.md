# 0040. Subagent asks reach you, tasks run in parallel, and a busy line with quotes

**Date**: 2026-12-09
**Status**: Accepted
**Amends**: [0037](0037-subagents.md) (permissions inside a child, one task at a time), [0003](0003-terminal-ui-foundation/index.md) (tool line right side, prompt block)

## Summary

Spec 0037 denied every permission ask a subagent made. In `normal` mode that meant a subagent could not write a single file: asked to build three apps with three subagents, each one reported "writes were denied" and the main agent did the work itself. The three tasks also ran one after another.

This spec changes four things:

- **A subagent asks you.** Its asks go through the parent session's permission gate, show in the same panel with a `subagent · <task>` line, and follow the parent's mode, rules and session allows *at that moment*. An "always" answer to one ask settles every waiting ask it now covers, including a sibling subagent's.
- **Task calls run side by side.** A run of adjacent `task` calls in one reply starts together. Every other call still runs alone, in order.
- **You see each subagent's progress.** A new `subagent_step` event names the tool a subagent started; the screen shows it under the task line.
- **The chat reads closer to a production agent.** A busy line above the input (spinner, what pk is doing, elapsed time, output tokens, `esc to interrupt`, and a quote that changes every 12 s), a tinted block for your prompts, a summary rule closing each finished turn, and tool lines that end in a short result (`+64 -2`, `exit 1`, `12 lines`, `7 tool calls`) instead of a byte count.

## Requirements

**User stories**:
- As a user, I want a subagent to be able to change files when I approve it, just like the main agent.
- As a user, I want several subagents to work at the same time.
- As a user, I want to see what pk is doing while it works, and something pleasant to read while I wait.

**Acceptance criteria**:
- **AC-1**: `AgentDeps.permissionGate` replaces a session's own decide-and-ask. `runSubagent` gives the child a gate that calls the parent's `gate` with the child's `agentId` and `via` (the parent's task `callId` and description). The parent emits the ask as `permission_request` with the child's `agentId` and `via`; `respond(requestId, answer)` answers it.
- **AC-2**: A session holds any number of waiting asks, keyed by `requestId`. `setMode` decides every one again. `allow_session` adds the key and settles every other waiting ask that `decide` now allows. A turn's end drops them all.
- **AC-3**: `callBatches` groups adjacent `task` calls; a group runs with `Promise.all`, each result emitted as it finishes, and results enter the conversation in call order. A plain deny still skips every later group (spec 0006 AC-5).
- **AC-4**: `subagent_step { via, call, toolCalls }` is emitted, with the child's `agentId`, each time the child starts running a tool. The recorder does not persist it.
- **AC-5**: The HUD shows a subagent's `usage`, `subagent_step`, and `permission_request` with `via`, and nothing else from it. A step drops the ask for that call; a task's result drops any ask still tagged with it.
- **AC-6**: While a turn runs and no ask is open, the busy line shows `<spinner> <what>… (<elapsed> · ↓ <n> tokens · esc to interrupt)` and a quote under it. `quoteAt(turnId, elapsedMs)` is pure: a hash of the turn ID and the 12 s step picks the quote.
- **AC-7**: The quotes are `packages/tui/src/quotes/quotes.json`: 1,424 quotes, each at most 220 characters, all attributed, merged from three MIT licensed collections credited in `THIRD_PARTY_NOTICES.md`.
- **AC-8**: A turn that ends `done` adds a `turn_summary` item: `── <duration> · <n> tool calls · <cost> ──`.
- **AC-9**: Headless mode is unchanged: it denies every ask, a subagent's included, with its note.

## Options considered

- **A subagent's asks**: forward to you (chosen); let it write without asking while the parent is in `normal` (wider than the parent, rejected); keep denying (the reported bug).
- **Several subagents**: in parallel (chosen); one at a time (slow for independent work).
- **Busy text**: famous quotes from permissively licensed collections (chosen by the user); original status phrases; both. Collections without a license (quotable's data, JamesFT) and with GPL (dwyl) were left out.

## Consequences

**Positive**: subagents can do real work under your approval; independent tasks finish in the time of the slowest one; the screen says what is happening at all times.

**Negative**: several subagents can queue several asks at once (the panel shows `1 of n`); a subagent's file edits are not yet shown as diffs on screen; the release archive ships only the binary, so `THIRD_PARTY_NOTICES.md` should be added to it when #29 packages releases.
