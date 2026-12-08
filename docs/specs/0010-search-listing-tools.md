# 0010. Search and listing tools: one ignore aware walker, built in glob and regex search

**Date**: 2026-12-08
**Status**: In Progress

## Summary

pk gets three `read` kind tools that share one file walker: `glob` finds files by name pattern, `grep` searches file contents with a regular expression, and `list_dir` shows a folder as a small tree. The walker reads `.gitignore` and `.ignore` files at every level (with the gitignore pattern rules, negation included), always skips `.git`, never follows symlinked folders, skips binary and very large files for search, checks the turn's signal between folders, and stops at fixed caps. Everything runs in process through the `FileSystem` port, so it needs no outside program and works the same on macOS and Linux.

## Requirements

**User stories**:
- As a pk user, I want the model to find files and code quickly without me pointing at them.
- As a pk user, I want `node_modules`, build output and other ignored files left out unless the model asks for them.

**Acceptance criteria**:
- **AC-1**: The walker honours `.gitignore` and `.ignore` in the start folder and every folder below it, plus the project root's files when the search starts deeper: blank lines and `#` comments skipped, `!` negates, a trailing `/` matches folders only, a pattern with a `/` (other than at the end) is anchored to its file's folder, `*` and `?` stay within one path segment, `**` spans segments, `\` escapes. A later matching pattern wins; a folder that is ignored is never entered. `.git` is always skipped. Every tool takes `include_ignored: true` to turn the ignore files off (`.git` stays skipped).
- **AC-2**: `glob { pattern, path?, include_ignored? }`: a pattern without `/` matches file names at any depth (`*.ts`); with `/` it matches the path relative to `path` (`src/**/*.test.ts`). Brace sets `{a,b}` and classes `[abc]` work. Results are project relative paths, newest change first, at most 200, with `[showing 200 of <n> files; narrow the pattern]` when cut.
- **AC-3**: `grep { pattern, path?, glob?, ignore_case?, output?, context? }`: `pattern` is a JavaScript regular expression (an invalid one fails `tool.bad_pattern` with the parser's message); `glob` filters files like AC-2; `output` is `files` (default: matching paths, newest first), `content` (`path:line: text`, with `context` lines 0 to 5 around each match, `--` between groups) or `count` (`path: n`). At most 200 files and 300 content lines; lines are cut at 300 characters; the cut is stated.
- **AC-4**: Search skips files over 2 MB and files with a NUL byte in their first 8 KB, and never reads more than 5000 files in one call (stated when hit).
- **AC-5**: `list_dir { path?, depth?, include_ignored? }`: a tree with folders first then files, each sorted by name, folders ending in `/`, indented two spaces per level, `depth` 1 to 5 (default 2), at most 400 entries, with `(<n> more)` lines where a folder is cut.
- **AC-6**: `path` resolves with `resolveInProject` (`allowOutside`, so an outside search asks first, spec 0009); a file `path` for `grep` searches that one file. All three are kind `read` with a `path` target.
- **AC-7**: An abort stops the walk at the next folder; a folder that cannot be read is skipped silently. `bun run check` passes; tools are wired after `read_file`.

## Options considered

- **Engine**: (1) a built in walker and the JavaScript regex engine (chosen: no outside binary, same results everywhere, testable on the memory file system); (2) run `rg` when installed (runner up: faster on huge trees, but results and flags would differ by machine and the binary is not always there).
- **Ignore rules**: (1) `.gitignore` plus `.ignore` at every level (chosen: matches what users expect from git and ripgrep); (2) `git ls-files` (needs git and a repository).
- **Result order**: newest change first for file lists (chosen: recently touched files are usually the relevant ones), path order for content lines.

## Decision

**Chosen**: in process walker with a gitignore matcher, three tools with fixed caps.

## Feature design

- `src/glob-match.ts`: `globToRegExp(pattern, { segment })`, pure.
- `src/ignore.ts`: `parseIgnore(text, base)` and `isIgnored(rules, relPath, isDir)`, pure.
- `src/walk.ts`: `walkFiles(fs, root, start, options)` async generator of `{ rel, real, kind }`, carrying the stacked ignore rules; reads ignore files through `fs.readFile`.
- `src/glob-tool.ts`, `src/grep-tool.ts`, `src/list-dir.ts`.

**Value sourcing**: names and kinds from `fs.readdir`; mtimes from `fs.stat` (only for listed results); contents from `fs.readFile`; root and signal from the context.

**Critical test scenarios**: nested `.gitignore` with negation (AC-1); `*.ts` at depth and anchored patterns (AC-2); bad regex, content with context, count (AC-3); binary skipped (AC-4); tree cut (AC-5); include_ignored (AC-1).

## Build plan

1. Glob matcher and ignore parser with table tests.
2. The walker on the memory file system.
3. The three tools and their tests; export and wire in `cli`. `bun run check`.

## Consequences

**Positive**: the model can orient itself in any project; no dependency.
**Negative**: slower than ripgrep on very large repositories; the 5000 file cap keeps it bounded.
**Neutral**: global git excludes (`core.excludesFile`) are not read.

## Follow-up

- A faster engine can replace the walker behind the same tools if pk-bench shows search time matters.

## Rationale

One walker shared by three tools keeps ignore behaviour identical everywhere, and running in process keeps results reproducible for pk-bench.
