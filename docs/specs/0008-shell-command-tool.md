# 0008. Shell command tool: one fresh shell per call, process group kill, head and tail output cap

**Date**: 2026-12-08
**Status**: In Progress

## Summary

pk gets a `bash` tool of kind `execute`. Each call runs one command in a fresh `bash -c` (or `sh -c` where bash is missing) in the project root, with stdin closed, a timeout (2 minutes by default, 10 at most), and output capped to the first 10 KB plus the last 20 KB. The model gets the output and the exit code. Esc, a timeout or closing pk stops the whole process group: SIGTERM, then SIGKILL two seconds later. The child gets a scrubbed copy of the environment: every variable pk reads an API key from is removed, so commands never see stored secrets, and output passes `redact()` before the model sees it.

## Requirements

**User stories**:
- As a pk user, I want pk to run builds and tests for me, only after I allow each command (or the exact command for the session).
- As a pk user, I want a stuck command to stop on its own, and Esc to stop any command at once.
- As a pk user, I want my API keys kept out of any command pk runs.

**Acceptance criteria**:
- **AC-1**: `bash { command, timeout_ms?, description? }` is kind `execute` with `sessionKey = command` (exact string), so spec 0006 rules apply: normal asks, accept edits asks, plan blocks.
- **AC-2**: The command runs as `<shell> -c <command>` with `cwd` = project root, stdin from `/dev/null`, its own process group, and env = the scrubbed env plus `PAGER=cat`, `GIT_PAGER=cat`, `GIT_TERMINAL_PROMPT=0`, `PK=1`.
- **AC-3**: `timeout_ms` defaults to 120000 and must be 1000 to 600000. On timeout the group is killed and the result is an error: `<output>\n[timed out after <s>s: the command was stopped. Run long tasks with a larger timeout_ms, or in the background with output to a file.]`.
- **AC-4**: stdout and stderr are merged in arrival order. When more than 30 KB arrive, the result keeps the first 10 KB and the last 20 KB with `[... <n> bytes of output cut ...]` between them; memory use stays bounded by the cap. Invalid UTF-8 becomes U+FFFD.
- **AC-5**: The result text is the output (or `(no output)`), then a line `[exit code <n>]` (or `[killed by signal <SIG>]`). `isError` is true when the exit code is not 0 or the process was killed.
- **AC-6**: When the turn's signal aborts (Esc), the group gets SIGTERM, then SIGKILL after 2 s; the loop's interrupted text is the result (spec 0005). No child outlives pk's session close.
- **AC-7**: The scrubbed env removes every variable named by a `{ env }` key source in settings and in the built in providers, plus `PK_FAKE_SCRIPT`. Output passes `redact()` with the known key values before it reaches the model.
- **AC-8**: `details` carries `{ command, exitCode, timedOut, cutBytes }` for the screen; the transcript line shows the command as its target.
- **AC-9**: A spawn failure (shell missing) is a `tool.not_found` error naming the shell. `bun run check` passes.

## Options considered

- **Shell session**: (1) a fresh process per call (chosen: no hidden state, easy to kill, simple permissions); (2) one persistent shell (runner up: keeps `cd` and exports, but hidden state and hard cancellation).
- **Which shell**: (1) `/bin/bash`, else `/bin/sh` (chosen: models write bash); (2) the user's `$SHELL` (zsh and fish quirks, rc files).
- **Output cap**: (1) head plus tail (chosen: build errors are at the end, the command echo at the start); (2) head only (loses the failure).
- **Secret scrubbing**: (1) remove exactly the variables pk reads keys from (chosen: precise; tokens the user wants for `gh` still work); (2) remove anything named like a secret (breaks real workflows).

## Decision

**Chosen**: fresh `bash -c` per call through a `CommandRunner` port; process group kill; head and tail cap; precise env scrub plus `redact()`.

## Feature design

**Port**: `CommandRunner` in `@pk/tools`: `(request: { shell, command, cwd, env, timeoutMs, signal, maxHeadBytes, maxTailBytes }) => Promise<CommandResult>` with `{ output, cutBytes, exitCode?, signal?, timedOut, aborted }`. `nodeCommandRunner()` uses `node:child_process.spawn` with `detached: true` and kills `-pid`. Tests use a fake runner and one real run of `sh`.

**Tool factory**: `createBashTool({ run, shell, env, secrets })` returns the `Tool`; `cli` builds it with the scrubbed env (`scrubEnv(processEnv, keyEnvNames)`, pure, in `cli`) and `shell` from `existsSync("/bin/bash")`.

**Value sourcing**: command and timeout from the input; root from `ctx.projectRoot`; signal from `ctx.signal`; env and secrets from `cli` (settings key sources plus `BUILTIN_PROVIDERS`).

**Critical test scenarios**: exit 0 and 3 (AC-5); timeout (AC-3); 100 KB output cut (AC-4); abort kills a `sleep` child (AC-6); env lacks the key var and output is redacted (AC-7); plan mode blocks, session allow is per exact command (AC-1).

## Build plan

1. `command-runner.ts`: the port, the bounded head and tail collector (pure), `nodeCommandRunner`; tests with real `sh`.
2. `bash.ts`: input schema, result text, `createBashTool`; tests with a fake runner.
3. `cli`: `scrubEnv`, shell pick, wiring in `prepareSession`; agent test for modes. `bun run check`.

## Consequences

**Positive**: pk can build, test and inspect; Esc is safe.
**Negative**: `cd` does not carry over between calls (the description says so). Interactive commands fail fast instead of hanging.
**Neutral**: the OS sandbox (#32) wraps this same runner later.

## Follow-up

- #10 adds the always ask list for destructive commands and rule matching for chained commands.
- #32 wraps `CommandRunner` in a sandbox.

## Rationale

A fresh process per call keeps permission keys honest (what you allowed is exactly what runs) and makes cancellation reliable. Head and tail capping keeps the part of the output that matters inside the context budget.
