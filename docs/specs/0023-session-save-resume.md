# 0023. Session save, continue and resume: a recording tap in the agent, a JSONL writer in `cli`, and resume as a new linked session

**Date**: 2026-12-08
**Status**: Proposed

## Summary

Spec 0002 fixed the session file format (`<state>/sessions/<projectKey>/<SessionId>.jsonl`, a header and typed records, blobs beside them) and the fold that rebuilds a session. This feature writes and reads those files. The agent gets a recording tap, `AgentDeps.record`, which sees every event in order as it is emitted. `cli` turns the events into records with `sessionRecordFromEvent`, stores images as blobs, redacts every record with the known secrets, and appends them. The header is written with the first record, so a session where nothing happened leaves no file. `/clear` starts a new file. Resuming never appends to an old file: it starts a new session whose header names the old one as `parentSessionId` and is seeded with the folded context. This keeps one writer per file, so two pk processes never interleave, and it makes old format files work the same way. `pk --continue` resumes the newest session of this project; `pk --resume <id>` resumes one by id; `pk --resume` and `/resume` show a pick list of this project's sessions with when, where and the first prompt. The cost ledger of spec 0021 moves to spec 0002's `CostRecord` files, `<state>/costs/<YYYY-MM>.jsonl`, now that each call has a session id.

## Requirements

**User stories**:
- As a pk user, I want every session saved as it goes, without doing anything.
- As a pk user, I want to continue my last session, or pick an older one, with its history, to do list and model.
- As a pk user, I want saved sessions to never contain my keys.

**Acceptance criteria**:
- **AC-1**: `AgentDeps.record?: (event) => void` is called synchronously for every event, in `seq` order, before the frontend can read it. Anything it throws is logged once and ignored.
- **AC-2**: `session.restore({ messages, todos })` returns `false` while a turn runs or after `close()`. Otherwise it resets like `clear()` (emitting `cleared`), sets the conversation to `messages`, emits one `message` event per message (so the screen shows them and the tap records them), and emits `todo_update` when `todos` is not empty.
- **AC-3**: `createSessionWriter` in `cli/src/session-store.ts` writes `<state>/sessions/<projectKey>/<SessionId>.jsonl` (folders `0700`, files `0600`). The header (`v: 1`, `sessionId`, `createdAt`, `cwd`, `projectRoot`, `pkVersion`, `model`, `parentSessionId?`) is written with the first record. `message`, `usage`, `todo_update`, `model_change` and `turn_end` events become records; images become blob files under `blobs/<sha256>`. Every record passes `redact()` with the current secrets (key variables and keychain keys) before it is written. Writes are chained in order; a failed write logs a warning once and pk keeps going.
- **AC-4**: A `cleared` event makes the next record open a new file with a new `SessionId`. The header's `model` is the main model at the time the file opens. `writer.linkNext(parentId)` sets `parentSessionId` on the next file.
- **AC-5**: `listSessions` reads a project's session folder and returns, newest first by the last record time, each session's id, path, `createdAt`, last activity, `cwd`, message count and first prompt (cut to 60 cells). Files that do not parse are skipped. A session that another session names as its parent is hidden.
- **AC-6**: `loadSession(path)` reads the file with `readSessionFile`, reads its blobs and folds it with `foldSessionRecords`. Resuming sets the main model from the folded `models.main` when it resolves (otherwise a warning notice and the current model stays), calls `writer.linkNext(old id)` and `session.restore` with the folded context and todos, and shows `Resumed session from <date> (<n> messages).` plus notices for skipped records and missing images.
- **AC-7**: `pk --continue` (`-c`) resumes the newest session of this project, or says `No saved session for this project.` and starts fresh. `pk --resume <id>` resumes the session whose id starts with `<id>` (an unknown or ambiguous id is a usage error, exit 2). `pk --resume` with no id opens the screen with the `/resume` pick list. `--continue` and `--resume` together are a usage error. `--model` still wins over the resumed model.
- **AC-8**: `/resume` shows a pick list of this project's sessions (the current one left out); each row's label is the first prompt and its detail is when and how many messages. It does nothing while a turn runs.
- **AC-9**: Cost records: `CostRecord` gains an optional `project`. The ledger writes `<state>/costs/<YYYY-MM>.jsonl` (the UTC month of `at`) with the current session id and agent id; `/cost` reads the month files covering the last 30 days.
- **AC-10**: `bun run check` passes.

## Options considered

- **Resume target**: (1) a new file linked by `parentSessionId` (chosen: one writer per file even with two pk processes, the same path for old format files, and the old file never changes); (2) append to the old file (two processes could interleave; old versions need a special case).
- **Where events are recorded**: (1) a tap in the agent's `emit` (chosen: spec 0001 says the tap is inside `agent`, so no frontend forwards events); (2) the TUI forwarding events (headless would need a copy).
- **Showing resumed history**: (1) `restore` emits `message` events (chosen: the screen and the writer already handle them); (2) a separate screen option (a second path to keep in step).

## Decision

**Chosen**: the `record` tap and `restore` in `agent`; `createSessionWriter`, `listSessions`, `loadSession` and `/resume` in `cli`; resume as a new linked session; `--continue` and `--resume`; cost records per month.

## Feature design

- `@pk/agent`: `record`, `restore`.
- `@pk/schema`: `CostRecord.project?`.
- `@pk/tui`: `TuiOptions.startCommand?` (runs a slash command once at mount, for `pk --resume`).
- `cli/src/session-store.ts`: `SessionFiles` port (`append`, `writeBlob`, `readText`, `readBytes`, `list`), `createSessionWriter`, `listSessions`, `loadSession`, `resumeInto`, `resumeCommand`.
- `cli/src/cost.ts`: month files, session ids.
- `cli/src/program.ts`: flags, wiring.

**Critical test scenarios**: tap order and errors (AC-1); restore emits and refuses while running (AC-2); writer header laziness, records, blobs, redaction, rotation on clear, link (AC-3, AC-4); listing order, hiding parents, bad files (AC-5); round trip write, load, restore with todos and model (AC-6); flags (AC-7); cost month files (AC-9).

## Build plan

1. Agent tap and restore; tests.
2. Writer, list, load and resume with an in memory `SessionFiles`; tests.
3. Wiring, flags, `/resume`, cost month files; `bun run check`.

## Consequences

**Positive**: sessions survive crashes and quits; resuming is safe with several pk windows open.
**Negative**: each resume copies the context into a new file; blobs are never cleaned up yet.

## Follow-up

- `pk sessions` to list and delete sessions, and blob cleanup.
- Showing tool calls (not only text) in a resumed transcript.

## Rationale

The format and fold already existed, so the work is a tap, an append only writer and two entry points. Treating every resume as a new linked session removes the hardest problem, concurrent writers, without any locking.
