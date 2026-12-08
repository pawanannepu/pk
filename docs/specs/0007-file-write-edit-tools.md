# 0007. File write and exact edit tools: read first, stale check, one unified diff

**Date**: 2026-12-08
**Status**: In Progress

## Summary

pk gets two `write` kind tools. `write_file` creates a file or replaces a whole file, and `edit_file` replaces one exact piece of text (or every copy of it, when asked). Both refuse to touch an existing file the session has not read, or one that changed on disk since it was read, and say why in words the model can act on. Every change returns a unified diff (the `diff -u` text format) that the screen already knows how to draw, and the plus and minus signs keep it readable with color off. Writes go through the `FileSystem` port, which `cli` builds on `atomicWriteFile`, so a crash never leaves half a file.

## Requirements

**User stories**:
- As a pk user, I want pk to change only files it has actually looked at, so it never overwrites code it guessed about.
- As a pk user, I want a clear diff for every change, so I can see exactly what pk did, with or without color.
- As a pk user, I want pk to notice when I changed a file myself, so it never writes over my edit.

**Acceptance criteria**:
- **AC-1**: `write_file { path, content }` creates a missing file (and its missing parent folders) without a prior read. For an existing file it needs a ledger stamp for that real path; with none it fails `tool.not_read`: `<path> has not been read in this session. Call read_file on it first, then try again.`
- **AC-2**: `edit_file { path, old_string, new_string, replace_all? }` needs an existing, read file (else `tool.not_found` or `tool.not_read`, same text as AC-1).
- **AC-3**: Stale check: before writing an existing file, its current `stat` must match the ledger stamp's `mtimeMs` and `size`. Otherwise it fails `tool.stale`: `<path> changed on disk since it was last read. Call read_file on it again before changing it.`
- **AC-4**: `edit_file` counts exact matches of `old_string` in the file text. Zero fails `tool.no_match` (`old_string was not found in <path>. Read the file again and copy the text exactly, including whitespace.`). More than one without `replace_all: true` fails `tool.multiple_matches` (`old_string appears <n> times in <path>. Add more surrounding lines so it matches once, or set replace_all to true.`). `old_string` equal to `new_string` fails `tool.no_change`. An empty `old_string` is invalid input.
- **AC-5**: Line endings and BOM are kept: when the file uses CRLF, `\n` in `old_string` and `new_string` is matched and written as `\r\n`; a leading BOM stays. `write_file` on an existing CRLF file writes CRLF.
- **AC-6**: A successful change returns `details.files = [{ path, action: "write" | "edit", added, removed }]` and `details.diff`, a unified patch with `--- a/<path>` and `+++ b/<path>` headers and 3 lines of context, and a fresh `FileStamp` for the new content so the next edit needs no new read. A new file's patch has `--- /dev/null`.
- **AC-7**: The model sees a short text: `Created <path> (<n> lines).`, `Wrote <path> (<n> lines, +a -r).` or `Edited <path>: replaced <k> occurrence(s), +a -r.` It never sees the diff (it already knows what it asked for).
- **AC-8**: Both tools are kind `write`, so every mode rule of spec 0006 applies unchanged (plan blocks them, accept edits allows them, normal asks). Both resolve `path` with `resolveInProject`; the error text names the right tool.
- **AC-9**: Files over 10 MB, binary files (a NUL in the first 8 KB), directories and other non regular files are refused with the `read_file` codes and texts, naming the tool.
- **AC-10**: The diff uses only `+`, `-` and space prefixes, so it reads correctly as plain text when `NO_COLOR` is set or output is not a terminal.
- **AC-11**: `bun run check` passes; the tools are wired into `prepareSession` after `read_file`.

## Options considered

- **Diff engine**: (1) a small Myers line diff written in `@pk/tools` (chosen: pure, about 100 lines, no new dependency, easy to cap); (2) the `diff` npm package (runner up: mature, but a new pinned dependency for one function).
- **Edit model**: (1) exact string replace (chosen: the scope asks for it; models are trained on it; easy to verify); (2) line range patches (fragile when line numbers shift); (3) apply a model written unified diff (models get hunk headers wrong).
- **Read rule**: (1) any read of the file counts (chosen: a partial read is enough to aim an edit, and the stale check still protects the rest); (2) a full read required (runner up: safer but wastes context on large files).

## Decision

**Chosen**: exact string replacement plus whole file write, gated by the read ledger and a stale check, with a built in Myers diff.
**Implementation skills**: `zod` (`.claude/skills/zod/`) for the input schemas.

## Feature design

**FileSystem port** (in `@pk/tools`, built by `cli`): adds `writeFile(path: string, data: Uint8Array): Promise<void>`. `cli` implements it as `mkdir -p` of the parent then `atomicWriteFile`, keeping the existing file's permission bits (it passes the old `mode`, `0o644` for a new file).

**Value sourcing**:
- The file text: `fs.readFile` of the real path from `resolveInProject`, decoded as `read_file` does, but keeping `\r` and the BOM for the rewrite.
- The read check: `ctx.ledger.get(real)`. The stale check: `fs.stat(real)` against that stamp.
- The new stamp: `fs.stat` after the write; `lines` is `{ from: 1, to: total, total }` of the new text.
- `added` and `removed`: counted from the diff's `+` and `-` lines.

**Diff** (`src/diff.ts`, pure): `lineDiff(a, b)` returns edit operations by Myers' O(ND) algorithm, falling back to "remove all, add all" when the edit distance passes 4000 (keeps huge rewrites fast). `unifiedPatch(path, before, after, { context: 3, created })` builds the hunks.

**Error codes**: `tool.not_read`, `tool.stale`, `tool.no_match`, `tool.multiple_matches`, `tool.no_change` join `ToolErrorCode`.

**Critical test scenarios**: write new file in a new folder (AC-1, AC-6); overwrite without read refused (AC-1); edit after a partial read works (AC-2); stale after an outside change (AC-3); zero, two, replace_all matches (AC-4); CRLF file edit keeps CRLF (AC-5); second edit without a new read works from the returned stamp (AC-6); session level: the stamp reaches the ledger and plan mode blocks (AC-8).

## Build plan

1. `diff.ts`: Myers line diff, unified patch, counts; unit tests.
2. Error codes; `writeFile` on the port; `write-file.ts` and `edit-file.ts` with shared `file-guard.ts` (resolve, read check, stale check, decode, encode); tests on an in memory file system.
3. Export from `index.ts`; wire both tools and the node `writeFile` in `cli` `session-setup.ts`; update the agent test `memoryFs`.
4. An agent integration test: read, edit, edit again through the fake provider; plan mode blocks the edit. `bun run check`.

## Consequences

**Positive**: pk can change code safely; the ledger from spec 0005 finally pays off; diffs show with no screen work.
**Negative**: a file changed by a formatter between pk's own edits needs a new read (by design). Writes outside the project wait for #10.
**Neutral**: the screen's diff view, cut at its line cap, is reused as is.

## Follow-up

- #10 decides whether writes outside the project become possible behind an always ask prompt.
- #33 (undo) will read the before text these tools see; keep the write path single.

## Rationale

The read ledger and stamps from spec 0005 exist to make this rule cheap. Exact replacement is the most reliable edit format across providers, and a refusal with a precise reason lets the model fix its own call in one step.
