# 0034. Hooks: shell commands before and after tool calls and at session events, with timeouts, and trust for project hooks

**Date**: 2026-12-08
**Status**: Proposed

## Summary

`hooks` in settings lists shell commands for four events:

- `beforeTool` and `afterTool`, each with an optional `matcher` on the tool name.
- `sessionStart`.
- `turnEnd`.

Each hook runs in the project root with `/bin/sh -c`. It gets the event as JSON on stdin and has a timeout (default 30 seconds, at most 600).

A `beforeTool` hook can block the call:

- It exits 2, and its stderr is the reason, or
- it prints `{"decision":"block","reason":"..."}`.

The model then gets the tool result `Blocked by hook: <reason>`. An `afterTool` hook that exits 2 adds its stderr to the result as a note the model sees. Any other failure (a non zero exit, a timeout, a missing shell) is a warning notice, and the call goes on. Hooks never crash or stall the session.

Hooks from your user settings run as written. Hooks from a project's `.pk/settings.json` or `.pk/settings.local.json` are kept apart and stay off until you trust them with `/hooks`. Trust is recorded per project with a hash of the hooks, so any change to them needs trust again. Headless runs use trusted project hooks only.

## Requirements

**User stories**:
- As a user, I want my own scripts to check, format or block tool calls.
- As a user, I want hooks from a repository I cloned never to run without my say.

**Acceptance criteria**:
- **AC-1**: `Settings.hooks` is `{beforeTool?, afterTool?, sessionStart?, turnEnd?}`. Each is a list of `{command, matcher?, timeout?}`. `matcher` is tool names separated by `|`, where `*` matches any run of characters. No matcher means every tool.
- **AC-2**: The settings loader returns project hooks separately (`projectHooks`) and leaves them out of `settings.hooks`, with no warning. `--no-project-settings` drops them too.
- **AC-3**: `hookTrustKey(projectRoot, hooks)` is a SHA 256 over the JSON. `<state>/hook-trust.json` maps project roots to keys. Project hooks run only when the stored key matches.
- **AC-4**: The agent asks `deps.hooks.beforeTool` after the permission decision allows a call and before it runs. A block becomes an error result with the text `Blocked by hook: <reason>`. `afterTool` runs after the result and may add `[hook: <text>]`. `turnEnd` runs after `turn_end` without being awaited by the turn. A hook warning becomes a `notice` (`hooks.failed`).
- **AC-5**: The runner writes the JSON event to stdin, with `event`, `projectRoot`, and `tool`, `input` and `result` when they apply. It runs hooks of one event in order, stops `beforeTool` at the first block, and kills on timeout or abort. It reads up to 64 KB of stdout and stderr.
- **AC-6**: `/hooks` lists the active hooks and any untrusted project hooks. When there are untrusted ones, it offers to trust and turn them on. At start, untrusted project hooks give one notice that points to `/hooks`.

## Options considered

- **Protocol**: (1) JSON on stdin, with exit 2 or a JSON decision to block (chosen: works from any language, and is easy to test by hand); (2) arguments and environment variables only (tool input can be large and nested).
- **Project hooks**: (1) off until trusted, keyed by content hash (chosen: the scope requires explicit trust, and a changed hook is a new hook); (2) user only (no team hooks at all).

## Decision

**Chosen**: four events, JSON over stdin, block by exit 2, warnings for failures, and hash keyed trust for project hooks.

## Feature design

- `packages/schema/src/settings.ts`: `HookCommand`, `Hooks`, `Settings.hooks`.
- `packages/env/src/settings.ts`: `projectHooks` split out.
- `packages/agent/src/session.ts`: the `HookPort` (`beforeTool`, `afterTool`, `turnEnd`) in `AgentDeps`.
- `packages/cli/src/hooks.ts`:
  - The pure parts: `matchesTool`, `hookTrustKey`, `beforeDecision`.
  - `runHook` on `node:child_process`.
  - `createHookPort`, the trust file and `/hooks`.

**Critical test scenarios**:
- A matcher match and miss.
- A block by exit 2, and a block by JSON.
- An afterTool note.
- A timeout warning, and a failing hook that does not stop the call.
- Project hooks split out and off until trusted.
- The trust key changes when the hooks change.

## Build plan

1. Schema, loader split, pure helpers; tests.
2. Agent port, runner, trust and `/hooks`; `bun run check`.

## Consequences

**Positive**: checks, formatters and policies can plug in without changing pk.
**Negative**:
- Hooks are not sandboxed.
- A slow hook slows every matching call, up to its timeout.

## Follow-up

- Run hooks in the command sandbox.
- More events: prompt submit and compaction.

## Rationale

A small stdin and exit code protocol is the most portable way to run user scripts. Hash keyed trust keeps hooks from a cloned repository from running without your consent.
