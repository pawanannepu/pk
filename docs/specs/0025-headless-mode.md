# 0025. Headless mode: `pk -p` runs one prompt with no screen and prints text or a versioned JSON result

**Date**: 2026-12-08
**Status**: Proposed

## Summary

`pk -p "<prompt>"` (or `pk -p -` to read the prompt from stdin) builds the same session as interactive pk, saved sessions and cost records included, and runs one prompt to its end with no screen and no questions. `@pk/headless` holds the runner: it submits the prompt, reads the event stream, answers every permission request with a deny that carries a note (so the model can adapt instead of the run stopping), and folds the events into a result. With `--output-format text` (the default) stdout gets only the final answer. With `--output-format json` stdout gets one `HeadlessResult` object, version 1, whose Zod schema lives in `@pk/schema` and is published as `schemas/headless-result.schema.json`. Exit codes tell the outcomes apart: 0 done, 1 error, 3 turn limit, 4 denied, 130 interrupted. Permissions come from the start mode flags, settings rules and repeatable `--allow <rule>` flags. A `--timeout` bounds the whole run, so a run never hangs.

## Requirements

**User stories**:
- As a script author, I want to run pk on a task and read a stable JSON result.
- As a script author, I want exit codes that tell success, failure and the turn limit apart.
- As a pk user, I want headless runs to follow my permission rules and never wait for input.

**Acceptance criteria**:
- **AC-1**: `HeadlessResult` (Zod, in `@pk/schema`) has `v: 1`, `status` (`done`, `error`, `turn_limit`, `denied`, `interrupted`, `timeout`), `result` (the final assistant text, empty when none), `sessionId?`, `model`, `turns` (model calls), `usage` (summed tokens), `cost` (`knownMicroUsd`, `unknownCalls`), `durationMs`, `filesChanged` (paths from successful `write_file` and `edit_file` calls, in first seen order, without repeats), `permissionDenials` and `error?` (`code`, `message`). `bun run schemas` writes `schemas/headless-result.schema.json` and `--check` covers it.
- **AC-2**: `runHeadless({ session, prompt, now, timeoutMs?, setTimer })` in `@pk/headless` submits the prompt, answers each `permission_request` with `deny` and the note `pk is running without a screen, so nobody can approve this. Allow it with --allow "<tool>(<pattern>)", a permission rule, or --mode.`, reads until the turn's `turn_end`, and returns the result. A timeout interrupts the session and the status is `timeout`. It never reads stdin.
- **AC-3**: `headlessText(result)` is the final answer plus a newline (nothing when empty); `headlessJson(result)` is one JSON line. Both are passed through `redact()` with the known secrets before writing.
- **AC-4**: `cli`: `-p, --print [prompt]` selects headless mode; `-p -` or a bare `-p` reads the whole of stdin as the prompt; an empty prompt is a usage error. `--output-format text|json`, `--max-turns <n>`, `--allow <rule>` (repeatable, added to the settings allow rules), `--timeout <seconds>` (default none), and the existing `--model`, `--mode`, `--dangerously-skip-permissions`, `--continue` and `--resume <id>` apply. Headless never needs a terminal and never loads `@pk/tui`.
- **AC-5**: Exit codes: `done` 0, `error` 1, `turn_limit` 3, `denied` 4, `interrupted` 130, `timeout` 124. Setup errors (no model, bad flags) keep their codes (1, 2). Warnings and notices go to stderr, never stdout.
- **AC-6**: `bun run check` passes.

## Options considered

- **Permission requests with nobody to ask**: (1) deny with a note so the turn continues (chosen: the model can try another way and the result reports the denials); (2) a plain deny that ends the turn (one blocked command would end every run).
- **Where the contract lives**: (1) a Zod schema in `@pk/schema` plus a published JSON Schema (chosen: one definition gives the type, the runtime check and the document); (2) prose only (drifts).
- **Changed files**: (1) paths from successful edit tools (chosen: exact and cheap); (2) a git diff (misses non git folders, needs a subprocess); shell commands that change files are not counted (follow-up).

## Decision

**Chosen**: `HeadlessResult` in schema, `runHeadless` and the formatters in `@pk/headless`, `-p` and its flags in `cli`, deny with a note, the exit code table extended.

## Feature design

- `@pk/schema/src/headless.ts`: `HEADLESS_OUTPUT_VERSION`, `HeadlessStatus`, `HeadlessResult`, `headlessResultJsonSchema`.
- `@pk/headless/src/run.ts`: `HeadlessSession` port, `HEADLESS_DENY_NOTE`, `foldHeadless` (pure), `runHeadless`, `headlessText`, `headlessJson`, `HEADLESS_EXIT`.
- `cli/src/headless-run.ts`: reads the prompt, builds the session with `prepareSession`, runs, writes, exits.
- `cli/src/exit-codes.ts`: `turnLimit: 3`, `denied: 4`, `timeout: 124`.
- `scripts/schemas.ts`: both schema files.

**Critical test scenarios**: fold over a scripted event stream (result text, turns, usage, files, denials) (AC-1, AC-2); deny note answered; timeout (AC-2); formats (AC-3); `pk -p` end to end on the fake provider for text and JSON, stdin prompt, exit codes for done, turn limit and error (AC-4, AC-5).

## Build plan

1. Schema contract and JSON Schema file; runner and fold with tests.
2. `cli` flags and wiring, exit codes; `bun run check`.

## Consequences

**Positive**: pk is scriptable and benchmarkable (#27 builds on it).
**Negative**: edits by shell commands are not listed in `filesChanged`.

## Follow-up

- `--output-format stream-json` (one event per line).
- Counting files changed by shell commands through a before and after snapshot.

## Rationale

The event stream already carries everything a result needs, so the runner is a fold plus a deny policy. Putting the contract in `@pk/schema` makes it versioned like every other saved shape.
