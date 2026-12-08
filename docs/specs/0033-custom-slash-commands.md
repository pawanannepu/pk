# 0033. Custom slash commands: Markdown prompt files in user and project folders, with arguments

**Date**: 2026-12-08
**Status**: Proposed

## Summary

A Markdown file becomes a slash command:

- At user level: `<config>/commands/<name>.md` (`~/.pk/commands` on macOS, `~/.config/pk/commands` on Linux).
- At project level: `<project>/.pk/commands/<name>.md`.
- A file in a subfolder is named with the folder as a prefix: `git/review.md` becomes `/git:review`.

A file may start with front matter between `---` lines, holding `description` and `args` (a hint shown in `/help`). The rest is the prompt.

Running `/name some args` sends the prompt, filled in:

- `$ARGUMENTS` becomes the whole argument text.
- `$1` to `$9` become arguments split like a shell would, with quotes grouping words.
- `$$` becomes `$`.
- When the prompt uses no placeholder and arguments are given, they are added after a blank line.

Commands are loaded at start. A name already taken is skipped with a warning in the transcript. Built ins come first, then pk's own commands, then user files, then project files. So nothing ever replaces a built in, and a project cannot replace a user command. `/help` marks each custom command `(user)` or `(project)`.

## Requirements

**User stories**:
- As a user, I want to save prompts I reuse and run them as `/name`, with arguments.
- As a team, we want project commands checked into the repository.

**Acceptance criteria**:
- **AC-1**: `parseCommandFile(text)` is pure. It returns `{description?, args?, body}`. Front matter is `key: value` lines, and quoted values are unquoted. A file with an empty body is refused.
- **AC-2**: `commandName(relativePath)` gives lowercase `folder:name` from `folder/name.md`. A name that does not match `^[a-z][a-z0-9_-]*(:[a-z][a-z0-9_-]*)*$` is refused with a warning.
- **AC-3**: `fillPrompt(body, args)` is pure and fills `$ARGUMENTS`, `$1` to `$9` (empty when missing) and `$$`. With no placeholder, it adds the arguments after a blank line.
- **AC-4**: `loadCustomCommands({userDir, projectDir, read})` finds `*.md` files up to 3 folders deep. It returns commands with `source: "user"` or `"project"` and warnings for bad files. A missing folder is no error. A file over 64 KB is refused.
- **AC-5**: Each command's `run` sends the filled prompt through `ctx.submit`. Its `description` defaults to the body's first line, cut to 60 characters.
- **AC-6**: Load warnings and registry skips appear as warning notices when the screen opens. `/help` lists custom commands with their source.

## Options considered

- **Format**: (1) Markdown with optional front matter (chosen: readable, and diffs well in a repository); (2) JSON or TOML (awkward for long prompts).
- **Precedence**: (1) built in, then pk, then user, then project, with later names skipped (chosen: a repository can never shadow a command you rely on); (2) project over user (a cloned repository could change what a familiar command does).

## Decision

**Chosen**: Markdown prompt files, folder namespaces, placeholders, and first come wins with warnings.

## Feature design

- `packages/cli/src/custom-commands.ts`: `parseCommandFile`, `commandName`, `splitArgs`, `fillPrompt`, `loadCustomCommands`.
- `packages/cli/src/program.ts`: loads them for the screen and passes them with pk's own commands; warnings become start notices.

**Critical test scenarios**:
- Front matter parsing.
- Name rules and namespaces.
- Each placeholder kind, and appended arguments.
- Quotes in arguments.
- A project command named like a built in is skipped with a warning.
- A missing folder.

## Build plan

1. Pure parsing and filling; tests.
2. Loading, wiring and warnings; `bun run check`.

## Consequences

**Positive**: workflows can be shared as files, and adding one needs no code.
**Negative**: commands load only at start; edits need a restart.

## Follow-up

- Reload on change.
- Command files that pick a model or allowed tools.

## Rationale

Prompt files are the simplest extension point, and first come precedence keeps them from ever surprising you.
