# 0014. Input editing, history and Esc interrupt: a history port from `cli`, Esc wired to `interrupt()`, a note to the model

**Date**: 2026-12-08
**Status**: In Progress

## Summary

The input already grows to 8 rows and takes Shift+Enter or Ctrl+J for a newline (spec 0003). This feature adds a third newline key that works in every terminal (a trailing `\` before Enter) and confirms that large bracketed pastes land whole. It also adds prompt history across sessions: every submitted line is appended to `<state>/history.jsonl` as a `HistoryEntry`, and Up and Down step through this project's earlier prompts, newest first. Esc interrupts the running turn at any point: while text streams, while a tool runs, or while a permission prompt waits. The agent then starts the next user message with a short note, so the model knows its last reply was cut off.

## Requirements

**User stories**:
- As a pk user, I want to write and edit multiline prompts and paste large text.
- As a pk user, I want Up to bring back what I asked before, even in a new session.
- As a pk user, I want Esc to stop pk at once and leave the session ready for my next prompt.

**Acceptance criteria**:
- **AC-1**: Enter on text that ends with `\` removes the `\` and inserts a newline instead of sending. Shift+Enter and Ctrl+J keep working. A bracketed paste of any size (tested with 2,000 lines) lands whole in the input, and its newlines never submit.
- **AC-2**: Every submitted text (prompts and slash commands, trimmed and not blank) is appended to `<state>/history.jsonl` as `{ v: 1, at, projectRoot, text }` after `redact()`. The same text twice in a row is stored once. A write failure logs a warning and never interrupts the screen.
- **AC-3**: At start, `cli` reads the file (a missing file is empty; bad lines are skipped) and gives the TUI this project's entries, oldest first, the last 500 at most.
- **AC-4**: Up, when the cursor is on the input's first line, replaces the input with the previous entry (newest first) and saves the draft first. Down, on the last line, moves to the next entry, and past the newest one restores the draft. Editing a recalled entry keeps the edit. Submitting resets browsing. While browsing, the slash suggestion list stays closed.
- **AC-5**: Esc while a turn runs calls `session.interrupt()`: during streaming, during a tool run (the tool's signal aborts), and with a permission prompt open (the abort beats any answer). The turn ends `interrupted`, the transcript keeps the partial reply, and the input stays usable. Esc first closes an open suggestion list, pick list or note field; it interrupts only when none is open. While a turn runs, the footer hints show `esc stop` at the right end, the last to drop.
- **AC-6**: After a turn ends `interrupted`, the next user message the session sends starts with the text block `[The user interrupted the previous reply; it may be incomplete.]`, followed by the prompt. `clear()` drops a pending note.
- **AC-7**: `bun run check` passes.

## Options considered

- **History scope**: (1) per project, from one shared file (chosen: what you asked here is what you want back here; one file is simple to append to); (2) global across projects (noisy); (3) a file per project (more files, the same result).
- **Telling the model**: (1) a note block at the start of the next user message (chosen: no extra message, so the alternating roles stay intact for every provider); (2) a separate synthetic user message right after the abort (two user messages in a row, which some providers refuse).
- **Up and Down**: (1) only at the first or last line (chosen: multiline editing keeps its arrows); (2) always (breaks moving the cursor in a multiline prompt).

## Decision

**Chosen**: a `TuiOptions.history` port (`entries`, `append`) that `cli` fills from `history.jsonl`, a pure history cursor in `tui`, Esc wired to `session.interrupt()`, and an interrupt note in `agent`.

## Feature design

- `@pk/tui/src/history.ts` (pure): `HistoryCursor { index?: number; draft: string }`, `historyUp(entries, cursor, text)`, `historyDown(entries, cursor, text)`, each returning `{ cursor, text } | undefined` (undefined: nothing to do).
- `TuiOptions.history?: { readonly entries: readonly string[]; append(text: string): void }`.
- Shell: the Up and Down keys go to the cursor when the textarea's cursor row is 0 or the last row; Esc runs a priority chain (suggestions, pick, note, interrupt); the `\` Enter rule; `esc stop` added to the hints while running.
- `@pk/cli/src/history.ts`: `parseHistory(text, projectRoot, max)` (pure, Zod checked per line) and `createHistory({ path, projectRoot, read, append, logger, clock })`.
- `@pk/agent`: `INTERRUPT_NOTE_TEXT` in `results.ts`; a `noteNext` flag set by `finishTurn` on `interrupted` and read by `startTurn`.

**Critical test scenarios**: cursor steps and draft restore (AC-4); parse skips bad lines and other projects (AC-3); append dedupe and redact (AC-2); Esc during streaming and during a permission prompt (AC-5); the note on the next message (AC-6); `\` Enter and a large paste (AC-1).

## Build plan

1. Agent note with tests; the pure history cursor; cli history file with tests.
2. Shell keys (Up, Down, Esc, `\` Enter, hints) and screen tests; `bun run check`.

## Consequences

**Positive**: Esc is always the way out; past prompts are one key away.
**Negative**: history holds prompt text on disk (redacted, in pk's private state folder); a prompt that starts with `[The user interrupted` is indistinguishable from the note to the model (harmless).

## Follow-up

- Collapse very large pastes into a `[pasted N lines]` chip, if long prompts prove hard to edit.
- Ctrl+R search over history.

## Rationale

Esc and Up are the two keys every terminal user reaches for first. Keeping history behind a port keeps file I/O in `cli`, as the rules require, and the note keeps the model honest about a reply it never finished.
