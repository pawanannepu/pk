# 0009. Permission rules and the always ask list: `tool(pattern)` rules, split commands, deny first

**Date**: 2026-12-08
**Status**: In Progress

## Summary

`permissions.allow`, `permissions.deny` and `permissions.ask` in settings become real rules, written `tool` or `tool(pattern)`, like `bash(npm test)`, `bash(git log *)`, `edit_file(src/**)` or `read_file(.env)`. A shell command is split into its parts at `&&`, `||`, `;`, `|` and new lines (quotes respected) before matching: a deny or ask rule matching any part applies, and an allow rule must match every part. A built in always ask list catches destructive commands (recursive deletes, force pushes, hard resets and others) and every file path outside the project; those ask even in accept edits mode and even after an allow rule, and only skip all mode passes them. Deny rules beat everything, skip all included. The file tools may now reach paths outside the project, but only through that prompt.

## Requirements

**User stories**:
- As a pk user, I want to allow the commands I trust (`npm test`) once in settings and never be asked again.
- As a pk user, I want `rm -rf` or `git push --force` to always ask me, whatever mode I am in, except a sandbox run.
- As a team, we want a project deny list (`bash(curl *)`, `read_file(.env)`) that any member's allow cannot override.

**Acceptance criteria**:
- **AC-1** (grammar): a rule is `<tool>` or `<tool>(<pattern>)`; `<tool>` is a tool name or `*`. In a pattern, `*` matches any run of characters (for paths, any characters except `/`), `**` matches across `/`, and a trailing `:*` means ` *` (prefix). A rule that does not parse is skipped with a `permissions.bad_rule` warning notice naming it.
- **AC-2** (targets): a tool declares its permission target: `path` for `read_file`, `write_file`, `edit_file`; `command` for `bash`. A path target is resolved lexically against the project root and matched as the project relative path (inside) or the absolute path (outside). A rule with no pattern matches every call of its tool.
- **AC-3** (command split): `splitCommand` splits at `&&`, `||`, `;`, `|`, `&` and new lines outside single and double quotes, trims each part and drops empty ones. A command containing `$(`, a backtick, or `<(` / `>(` is marked `complex`: no allow rule matches it.
- **AC-4** (order): `decide` checks, first match wins: (1) a deny rule matching (any command part) blocks with reason `deny_rule`; (2) `skip_all` allows; (3) `plan` blocks `write` and `execute`; (4) the always ask list or an `ask` rule asks, with a reason; (5) `read` kind allows; (6) `accept_edits` allows `write`; (7) allow rules matching every part allow; (8) a session allow key allows; (9) otherwise ask.
- **AC-5** (always ask list): commands whose part matches a built in pattern: `rm` with `-r`, `-R`, `-f` combined or `--recursive`; `git push` with `--force`, `-f` or `--force-with-lease`; `git reset --hard`; `git clean` with `-f`; `git checkout -- .` or `git restore .`; `sudo`; `dd`; `mkfs*`; `shred`; `chmod -R`; `chown -R`; `find ... -delete`; `> /dev/sd*`. Plus any path target outside the project, for any file tool, reads included. Reasons: `destructive`, `outside_project`, `ask_rule`.
- **AC-6**: the `permission_request` event carries an optional `reason`; the panel shows it as `always asks: destructive command`, `always asks: outside the project` or `always asks: ask rule`. `allow_session` on such a call allows only that call.
- **AC-7**: a call blocked by a deny rule gets the result `blocked by a deny rule (<rule>). Do not try to reach the same result another way; tell the user if it is needed.` `classifyResultText` reports it as `blocked`, so the screen counts it like a plan block.
- **AC-8**: file tools accept paths outside the project (absolute, or through `..`) once allowed; a path that is inside lexically but whose real path leaves the project (a symlink) is still refused `tool.outside_project`.
- **AC-9**: rules come from merged settings; project files add `deny` and `ask` but never `allow` (spec 0002, unchanged). `bun run check` passes, with table tests for the order, chained and quoted commands, and globs.

## Options considered

- **Rule syntax**: (1) `tool(pattern)` with globs (chosen: readable, one syntax for paths and commands); (2) regular expressions (powerful but easy to get wrong in a deny list); (3) structured JSON objects (verbose).
- **Chained commands**: (1) split and require every part for allow, any part for deny (chosen: `npm test && curl evil` cannot ride an allow); (2) match the whole string (a prefix allow would let anything follow).
- **Outside paths**: (1) allowed through an always ask prompt (chosen: the scope asks for it, and editing a sibling repo is a real need); (2) refused outright (runner up: simpler, but the scope's always ask rule would then be dead).

## Decision

**Chosen**: glob rules over declared targets, split commands, deny first then skip all then plan then always ask, as in AC-4.

## Feature design

- `@pk/permissions`: `rules.ts` (`parseRule`, `compileRules`, `matchRule`), `command.ts` (`splitCommand`), `always-ask.ts` (`destructiveReason`), and `decide` taking `PermissionState.rules`. `PermissionRequest` gains `target?: { type: "path", path, outside } | { type: "command", command }`.
- `@pk/tools`: `ToolSpec.target?(input)` returns `{ type: "path", path } | { type: "command", command }`; `Tool.permissionTarget(input)`. `resolveInProject` gains `{ allowOutside: true }`.
- `@pk/agent`: builds the request target (lexical resolve, relative display), passes the compiled rules from `AgentDeps.rules`, emits `reason` on `permission_request`, and writes the deny text.
- `@pk/schema`: `permission_request.reason?`, `DENY_RULE_TEXT`, `classifyResultText` extended.
- `cli`: compiles `settings.permissions` rules, adds `bad_rule` notices to the start notices.
- `tui`: reason line on the panel.

**Critical test scenarios**: deny beats allow and skip all (AC-4); `npm test && rm -rf x` asks in accept edits even with `bash(npm test)` allowed (AC-3, AC-5); quoted `"a && b"` stays one part (AC-3); `$(...)` never auto allowed (AC-3); `edit_file(src/**)` allows `src/a/b.ts` and not `lib/x` (AC-1); outside path asks in accept edits (AC-5, AC-8); bad rule notice (AC-1).

## Build plan

1. Permissions core: rule parse and glob compile, `splitCommand`, destructive list, new `decide` with the order table; tests.
2. Tool targets: `target` on the spec and `Tool`, file and bash tools declare it, `allowOutside` path resolution with the symlink guard; tests.
3. Loop and schema: request target building, rules in deps, `reason` on the event, deny text and classify; agent tests.
4. `cli` wiring with bad rule notices, the panel reason line; `bun run check`.

## Consequences

**Positive**: fewer prompts for trusted commands, a real safety net for destructive ones, team deny lists.
**Negative**: shell parsing is approximate (no full grammar); anything clever is treated as complex and asks.
**Neutral**: MCP tools (#36) and web tools (#37) declare targets the same way later.

## Follow-up

- #26 headless uses the same `decide`; an `ask` there becomes a deny with a reason.
- #32 sandbox can relax the always ask list for commands that run sandboxed.

## Rationale

Splitting commands and requiring every part to match is the simplest rule that stops a chained command from riding a narrow allow. Putting deny first and always ask before the mode shortcuts keeps the dangerous cases from depending on what mode you happen to be in.
