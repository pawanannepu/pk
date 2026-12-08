# 0016. System prompt: pk's own versioned prompt, built from parts, chosen by version

**Date**: 2026-12-08
**Status**: In Progress

## Summary

The placeholder prompt (spec 0005, version 1) gives way to pk's own clean room prompt, version 2. It is written in plain words and built by a pure function from fixed parts: who pk is, how to work, how to use the tools (only the tools the session actually has), safety, and how to report. The environment and instruction sections from spec 0015 follow it. Every prompt version stays in the repo, in `SYSTEM_PROMPTS`, keyed by number. The session uses the latest unless `PK_PROMPT_VERSION` picks another, so pk-bench (#27) can compare versions. The prompt uses no provider specific syntax, so it works the same through every adapter.

## Requirements

**User stories**:
- As a pk user, I want pk to look before it changes anything, change as little as needed in the project's own style, check its work by running it, and report briefly and honestly.
- As a pk user, I want pk never to take destructive actions, commit, push, or touch secrets unless I ask.
- As the pk maintainer, I want prompt versions side by side so a benchmark can compare them.

**Acceptance criteria**:
- **AC-1**: `systemPrompt(version, input)` returns the text for a known version: 1 is the old placeholder (kept unchanged), 2 is the new prompt. `LATEST_PROMPT_VERSION` is 2. An unknown version throws `agent.unknown_prompt_version`.
- **AC-2**: Version 2 holds these parts in order: identity, working method, tool notes, safety, reporting. The working method says to explore before changing, keep changes minimal and in the existing style, plan multi step work with `todo_write` when it is present, check changes by running the project's tests or build, and never claim success without seeing it. Safety says: no destructive or irreversible commands, no commits, pushes, tags or publishing, unless asked; never read, print or send secrets; a denied tool call is the user's decision and must not be retried another way. Reporting says: be brief, say what changed and how it was checked, and say plainly what failed or was not checked.
- **AC-3**: Tool notes mention only tools in `toolNames`: a note for each known tool (read before edit, search tools before shell search, and so on), and nothing for a tool the session lacks.
- **AC-4**: The text has no provider specific markup (no XML style tags), and its version 2 text is the same for every provider.
- **AC-5**: `AgentDeps.promptVersion?: number` (default latest). `cli` reads `PK_PROMPT_VERSION`; a value that is not a known version stops start up with `pk: unknown prompt version <v>; known: 1, 2.` (exit 1).
- **AC-6**: `/context` labels the row `system prompt (v2)`. `bun run check` passes.

## Options considered

- **Where the text lives**: (1) TypeScript string parts in `agent` (chosen: core packages may not read files through Bun, the binary needs no asset, and parts can depend on the tool list); (2) a markdown file read at run time (needs a file in the binary and an I/O port).
- **Versioning**: (1) every version kept in a map, chosen by number (chosen: a benchmark run can pick any version, and old ones never drift); (2) git history only (cannot run two versions in one build).
- **Behavior tests**: (1) structure and rule presence in unit tests, behavior in pk-bench (chosen: a scripted fake provider cannot show what a real model does with a prompt); (2) recorded real model transcripts in CI (needs keys and network, breaks the offline test rule).

## Decision

**Chosen**: `SYSTEM_PROMPTS` in `@pk/agent/src/system-prompt.ts`, version 2 built from parts and the tool list, picked by `promptVersion`.

## Feature design

- `system-prompt.ts`: `PromptInput { projectRoot, today, toolNames }`, `SYSTEM_PROMPTS: Readonly<Record<number, (input) => string>>`, `LATEST_PROMPT_VERSION`, `systemPrompt(version, input)`, `isPromptVersion(n)`, `TOOL_NOTES: Readonly<Record<string, string>>`.
- `AgentError` gains `agent.unknown_prompt_version`.
- `cli`: `promptVersionFrom(env)` parses `PK_PROMPT_VERSION`.

**Critical test scenarios**: each part present in order (AC-2); tool notes follow the tool list (AC-3); no `<` tags (AC-4); unknown version throws, env parsing (AC-1, AC-5); the context row label (AC-6).

## Build plan

1. Prompt parts, the map and selection, with tests.
2. Deps field, `cli` env parsing, context label; `bun run check`.

## Consequences

**Positive**: one honest, reviewable prompt; versions can be compared later.
**Negative**: whether the prompt changes model behavior is only measured once pk-bench exists (#27, #28).

## Follow-up

- Tune version 3 from pk-bench results.
- Per provider additions only if a benchmark shows a gap.

## Rationale

The prompt is pk's main behavior lever, so it is plain text in the repo, built from named parts and kept per version. Tool notes come from the real tool list, so the prompt never describes a tool the model cannot call.
