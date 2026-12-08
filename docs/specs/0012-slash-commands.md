# 0012. Slash commands: one registry in `tui`, commands contributed by `cli`, suggestions while typing

**Date**: 2026-12-08
**Status**: In Progress

## Summary

Anything you type that starts with `/name` (a name followed by a space or the end) is a command, never a prompt. One registry in `@pk/tui` holds the built in commands (`/help`, `/clear`, `/exit`, `/mode`, `/todos`, `/context`) plus any commands `cli` passes in (later features add `/login`, `/model`, `/cost`, `/compact`, `/resume`, `/init`, `/mcp` and custom commands this way). A command gets a small context to print lines into the transcript, submit a prompt, pick from a list, quit, or reach the session. Typing `/` opens a suggestion list above the input; Up and Down move through it, Tab completes. An unknown command says so and is not sent to the model. `/clear` starts a fresh conversation through a new `session.clear()`, which emits a `cleared` event.

## Requirements

**User stories**:
- As a pk user, I want `/help` to list every command, and suggestions as I type `/`.
- As a pk user, I want to clear the conversation, switch modes, see the plan and see what fills the context without leaving pk.
- As the builder of later features, I want to add a command without touching the shell.

**Acceptance criteria**:
- **AC-1**: `parseCommandLine(text)` returns `{ name, args }` when the trimmed text matches `^/([a-z][a-z0-9:_-]*)(?:\s+([\s\S]*))?$`; otherwise `undefined` (so `/usr/bin is slow` and `//x` are prompts). Names are case folded.
- **AC-2**: A registered name runs its command and nothing goes to the model. An unregistered one prints `Unknown command /<name>. Type /help to see the commands.` as a warning notice.
- **AC-3**: `/help` prints one line per command, sorted by name: `/<name> <args hint>  <description>`; custom and contributed commands appear with the built ins. Names are unique: a contributed command with a built in's name is dropped with a warning notice (never overrides silently).
- **AC-4**: Typing `/` (with no space yet) shows up to 8 matching commands above the input (prefix match on name, then description substring), with the selected one highlighted. Up and Down move the selection, Tab replaces the input with `/<name> `, Esc closes the list. Enter runs what is typed.
- **AC-5**: `/clear` while idle calls `session.clear()`: the conversation, read ledger, to do list and session allows reset, and a `cleared` event follows; the screen clears its transcript, tools, files and plan. While a turn runs it prints `Wait for the current turn to finish, or press Esc, before /clear.`
- **AC-6**: `/exit` (alias `/quit`) quits like Ctrl+C. `/mode` prints the current mode and the choices; `/mode <normal|accept_edits|plan|skip_all>` calls `setMode` (skip all only with the flag, else it says how to get it).
- **AC-7**: `/todos` prints the list as `[x]`, `[>]`, `[ ]` lines, or `No to do list yet.`
- **AC-8**: `/context` prints `session.contextReport()`: the model, the context window when known, the system prompt and tool definition sizes, the message count, the estimated tokens in use (characters divided by 4) and the last reported input tokens. Later features add rows (instruction files #16, compaction #25).
- **AC-9**: Command output is a transcript item (title plus lines, dim), selectable and copyable, never sent to the model. Commands run while a turn is running too, except `/clear`. `bun run check` passes.

## Options considered

- **Where commands live**: (1) a registry in `tui`, with `cli` passing extra `SlashCommand` objects built on core services (chosen: `tui` owns input, `cli` owns wiring, nothing else needs to change per command); (2) commands inside `agent` (would make the core know about the screen).
- **Clear**: (1) `session.clear()` on the same session object (chosen: one event stream for the life of the screen); (2) a new session object (the screen's event pump would need replacing).

## Decision

**Chosen**: a `tui` registry of `SlashCommand { name, aliases?, description, args?, run(args, ctx) }` with a `CommandContext` port.

## Feature design

- `@pk/tui/src/commands/registry.ts` (pure): `parseCommandLine`, `buildRegistry(builtins, contributed)` returning commands and duplicate warnings, `suggest(registry, text)`.
- `@pk/tui/src/commands/builtins.ts`: the six commands.
- `CommandContext`: `print(title, lines)`, `notice(level, text)`, `submit(text)`, `quit()`, `session` (the `TuiSession`), `info`, `pick(title, options)` (a list picker panel, resolves with the chosen value or `undefined` on Esc), `running()` (a turn is running).
- `TuiSession` gains optional `clear()`, `contextReport()`, `todos`; `AgentSession` implements them. `TuiOptions.commands?: readonly SlashCommand[]`.
- `@pk/schema`: `AgentEvent` gains `cleared`; the session record mapping ignores it (a resumed file keeps its full history; #24 starts a new file on clear).
- HUD: `TranscriptItem` kind `output` (`title`, `lines`), actions `ui_output`, and the `cleared` reset.

**Critical test scenarios**: parse table (AC-1); unknown command (AC-2); duplicate dropped (AC-3); suggestions and Tab (AC-4); `/clear` resets and is refused while running (AC-5); `/mode plan` (AC-6); `/todos` and `/context` output (AC-7, AC-8).

## Build plan

1. Registry, parsing, suggestions (pure) with tests; the `cleared` event and `session.clear()`, `contextReport()` in `agent`.
2. HUD output items and the clear reset; builtins; shell wiring of submit to commands; the suggestion list and the pick panel.
3. Shell tests in memory; `bun run check`.

## Consequences

**Positive**: every later command is one object; the model never sees a typo'd command.
**Negative**: text starting with `/name ` can never be sent as a prompt (write it with a leading space).

## Follow-up

- #34 custom commands register through `TuiOptions.commands`.
- #15 history should store commands too, so Up recalls them.

## Rationale

`tui` already owns input and the transcript, and `cli` already owns wiring, so a command object that `cli` can build with any service keeps every package's role unchanged.
