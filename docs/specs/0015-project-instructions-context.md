# 0015. Project instructions and environment context: PK.md files at three levels, an environment and git snapshot, `/init` through the model

**Date**: 2026-12-08
**Status**: In Progress

## Summary

At session start `cli` gathers the prompt context: instruction files and an environment snapshot. The instruction files are the user's `<config>/PK.md`, then the project's `PK.md` at the project root, then a `PK.md` in each folder from the root down to the working directory. In a folder without `PK.md`, an `AGENTS.md` is read in its place. The environment snapshot holds the OS, shell, project root, working directory and date. Inside a git repository it adds the branch, a short status and the last five commits. The agent places this context in the system prompt under fixed headings, says that the more specific file wins a conflict, and lists every loaded file in `/context`. `/init` asks the model to study the project and write a starter `PK.md`. If one exists, the pick panel asks first, and the write still passes the normal permission prompt.

## Requirements

**User stories**:
- As a pk user, I want my standing instructions (style, commands, do and don't) applied in every session, at user and project level.
- As a pk user, I want pk to know my OS, shell, branch and what changed without my saying so.
- As a pk user, I want `/init` to write a useful PK.md for a project that has none.

**Acceptance criteria**:
- **AC-1**: Instruction files load in this order: user (`<config>/PK.md`), project root, then each folder below the root on the way to the working directory. In each project folder `PK.md` wins, else `AGENTS.md` is used. A missing or unreadable file is skipped (unreadable logs a warning). A file is cut to 40,000 characters with a `[cut: N more characters]` line, and loading stops at 100,000 characters in all, with a notice.
- **AC-2**: The system prompt gets a section `# Instructions` holding each file under `## <label> (<path>)`, where the label is `user`, `project` or `folder`. One line states the order: later files are more specific and win where they conflict, and the user's direct requests win over all files.
- **AC-3**: The system prompt gets a section `# Environment`: platform and OS release, shell, project root, working directory, today's date. Inside a git repository only, it adds the branch (or `detached at <sha>`), up to 20 lines of `git status --short` with the count of lines left, and the last 5 commits as `<short sha> <subject>`. Git runs with a 2 second timeout, and a failure or timeout leaves the git lines out. The snapshot is taken once, at session start, and the section says so.
- **AC-4**: `/context` adds one row per instruction file (`PK.md (project)` and its characters) and one for the environment section.
- **AC-5**: `/init` with no `PK.md` at the project root submits the fixed init prompt to the model. With one present, a pick list asks `Update the existing PK.md` or `Cancel`. Cancel does nothing, and update submits the init prompt in its update form. The model writes through `write_file` or `edit_file`, so the permission prompt and the read before write rule apply.
- **AC-6**: Everything placed in the prompt passes `redact()`. `bun run check` passes.

## Options considered

- **File names**: (1) `PK.md`, falling back to `AGENTS.md` (chosen: pk's own name first, and the cross tool standard most repos already have works without copying); (2) only `PK.md` (repos with AGENTS.md get nothing); (3) read both (duplicates when one imports the other).
- **Levels**: (1) user, project root, and folders down to the working directory (chosen: matches how monorepos nest context); (2) user and root only (misses package level files).
- **`/init`**: (1) the model explores and writes it (chosen: the result reflects the real project, and it reuses tools and permissions); (2) a fixed template (generic, rarely useful).
- **Git snapshot**: (1) once at start (chosen: a stable prompt keeps provider prompt caching working); (2) every turn (fresher but changes the prompt each turn).

## Decision

**Chosen**: `cli` gathers a `PromptContext` (files plus environment) through injected readers and a git runner, and `agent` renders it into the system prompt with pure functions.

## Feature design

- `@pk/schema`: none (internal types).
- `@pk/agent/src/prompt-context.ts` (pure): `InstructionFile { label: "user" | "project" | "folder"; path; text; cut }`, `EnvironmentInfo { platform, release, shell, projectRoot, cwd, today, git?: { branch, status: string[], statusMore, commits: string[] } }`, `PromptContext { files, environment, notices }`, `instructionsSection(files)`, `environmentSection(env)`, and `INIT_PROMPT` / `INIT_UPDATE_PROMPT`.
- `AgentDeps.context?: PromptContext`. The system prompt is the base prompt plus the two sections. `contextReport` adds the rows.
- `@pk/cli/src/project-context.ts`: `instructionPaths(configDir, projectRoot, cwd)` (pure), `loadInstructions(paths, read, logger)`, `parseGit(...)` (pure), `gitSnapshot(run)`, `gatherContext(...)`.
- `@pk/cli`: `/init` is a contributed `SlashCommand`.

**Critical test scenarios**: path order and AGENTS.md fallback (AC-1); cut and total limit (AC-1); sections rendered (AC-2, AC-3); no git lines outside a repo or on timeout (AC-3); `/init` both paths (AC-5); redaction (AC-6).

## Build plan

1. Pure sections and init prompts in `agent`, the deps field and context rows, with tests.
2. `cli` loading, git snapshot, `/init` command, wiring, with tests; `bun run check`.

## Consequences

**Positive**: a project's conventions reach every session, and the model starts knowing where it is.
**Negative**: instruction files cost context on every call (capped at 100,000 characters); the git snapshot goes stale within a session (stated in the prompt).

## Follow-up

- `PK.local.md` for personal, git ignored instructions.
- `@path` imports inside PK.md.
- Reload instructions on `/clear` if users expect edits to apply without a restart.

## Rationale

The instruction files are the user's strongest lever on behavior, so they load from predictable places with a stated precedence. Reading AGENTS.md costs nothing and makes pk useful at once in repos prepared for other agents.
