# 0032. Undo and checkpoints: a per prompt journal of file writes, and /undo to restore files to before a chosen prompt

**Date**: 2026-12-08
**Status**: Proposed

## Summary

Each prompt you send is a checkpoint. While a turn runs, the agent wraps the `FileSystem` port the tools use. Before each write, it records the file's earlier content (or that it did not exist) and the content pk wrote, keyed by the turn. This covers `write_file`, `edit_file` and any later tool that writes through the port.

`/undo` lists earlier prompts that have file changes after them, newest first, with how many files each would restore. You pick one, confirm, and every file pk changed since then goes back to how it was before that prompt. A file pk created is removed.

Before restoring a file, pk checks that it still holds what pk last wrote. If it was changed outside pk (by you, an editor or a shell command), it is left alone and reported. Files are never silently overwritten.

After a rewind:

- A notice lists what was restored and what was skipped.
- The next prompt starts with a short note, so the model knows the files changed.
- The journal entries after the checkpoint are dropped.

The journal lives in memory for the session, up to 50 MB of content. Files over 5 MB are not recorded, and `/undo` says so. Changes made by shell commands are not tracked.

## Requirements

**User stories**:
- As a user, I want to rewind the files pk changed to an earlier point in the conversation.
- As a user, I want my own edits never overwritten by an undo.

**Acceptance criteria**:
- **AC-1**: `journalFs(fs, turnId, record)` wraps `writeFile`. It reads the file's bytes before writing (`undefined` when missing), writes, then records `{turnId, path, before, after}`. Reads pass through untouched.
- **AC-2**: `planRewind(entries, turnIds, current)` is pure. For every path written in the chosen turn or later, the plan restores the earliest `before`, or deletes when that was `undefined`. When the current content differs from the latest `after`, it is a conflict instead.
- **AC-3**: The session adds `checkpoints()`, which returns `{turnId, prompt, at, files}` per prompt with changes from it onward, newest first. It also adds `rewindFiles(turnId)`, which returns `{restored, removed, conflicts, unrecorded}`, or `false` while a turn runs or for an unknown turn.
- **AC-4**: A rewind writes through the real port and removes files with `FileSystem.removeFile`. It drops journal entries from the chosen turn on, emits a notice and puts a note before the next prompt. That note is `[pk: files were restored to before an earlier prompt; re-read files before editing them]`.
- **AC-5**: The journal keeps at most 50 MB of `before` plus `after` bytes, dropping whole oldest turns first, and skips files over 5 MB. A file whose history was dropped or skipped is listed as `unrecorded` and never touched.
- **AC-6**: `/undo` in the screen picks a checkpoint, confirms with the file count, runs the rewind and shows the outcome. With no checkpoints it says there is nothing to undo.

## Options considered

- **What to track**: (1) writes through pk's file port (chosen: exact, cheap, no repository assumptions); (2) git stash or commits (needs a git repository, touches your history); (3) snapshotting the whole project per prompt (slow on large trees).
- **Conflicts**: (1) skip and report (chosen: the scope forbids silent overwrites); (2) ask per file (more prompts for a rare case; can follow).

## Decision

**Chosen**: a per turn write journal in the agent, conflict checked restores, and `/undo` in the screen.

## Feature design

- `packages/agent/src/checkpoints.ts`: `JournalEntry`, `journalFs`, `planRewind`, `trimJournal`, the limits.
- `packages/agent/src/session.ts`: the journal per turn, `checkpoints()`, `rewindFiles()`, the note.
- `packages/tools/src/tool.ts`: an optional `FileSystem.removeFile`; `memory-fs.ts` and the `cli` file system implement it.
- `packages/tui/src/commands/builtins.ts` and `session.ts`: `/undo`.
- `packages/cli`: passes the methods through.

**Critical test scenarios**:
- Write, then edit, then undo restores the original.
- A created file is removed.
- An outside change is a conflict and stays.
- The trim drops whole old turns.
- Undo while a turn runs is refused.
- The note reaches the next request.

## Build plan

1. The journal and the plan; tests.
2. Session methods, the port's remove, `/undo`; `bun run check`.

## Consequences

**Positive**: mistakes by the model can be undone file by file, safely.
**Negative**:
- Shell command changes are not undone.
- The journal is lost when pk exits.

## Follow-up

- Persist the journal beside the session, so a resumed session can undo.
- Rewind the conversation together with the files.

## Rationale

Journaling at the file port is the narrowest point every file change by pk passes through. A content check before restoring is what keeps your own edits safe.
