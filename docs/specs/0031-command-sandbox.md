# 0031. Command sandbox: sandbox-exec on macOS and bubblewrap on Linux, with the project writable, the network off, and a per call opt out that always asks

**Date**: 2026-12-08
**Status**: Proposed

## Summary

Every `bash` tool command runs inside an OS sandbox by default. On macOS it runs under `/usr/bin/sandbox-exec` with a generated profile. On Linux it runs under `bwrap` (bubblewrap). The sandbox allows:

- Reading the whole file system.
- Writing only to the project root, the temp folders and any `sandbox.allowWrite` paths.
- No network, unless `sandbox.network` is true.

When a sandboxed command fails and its output looks like the sandbox blocked it ("Operation not permitted", "Read-only file system", a failed host lookup or connection), the result gets a note. The note says what the sandbox blocks and how to ask for an unsandboxed run.

The model can ask for one command to run outside the sandbox with `unsandboxed: true`. That call always asks for permission, with reason `unsandboxed`, whatever the mode or allow rules (except `--dangerously-skip-permissions`). It never shares a session allow with the sandboxed form. `sandbox.enabled: false` turns the sandbox off. When no sandbox tool exists (Linux without `bwrap`), commands run unsandboxed and a startup notice says so once.

## Requirements

**User stories**:
- As a user, I want commands pk runs to be unable to change files outside my project or reach the network unless I allow it.
- As a user, I want to know when the sandbox blocked something, and to approve an unsandboxed run case by case.

**Acceptance criteria**:
- **AC-1**: `Settings.sandbox` is `{ enabled?: boolean (default true), network?: boolean (default false), allowWrite?: string[] }`. Paths are absolute or start with `~/`.
- **AC-2**: `sandboxPrefix(policy)` is pure and returns the argv put before `<shell> -c <command>`. On macOS:
  - It is `["/usr/bin/sandbox-exec", "-p", profile]`.
  - The profile is `(allow default)`, then `(deny file-write*)` with write exceptions for the writable paths, `/dev/null`, `/dev/tty`, `/dev/fd` and `/dev/dtracehelper`.
  - It also has `(deny network*)` with local Unix sockets allowed, unless the network is allowed.
  - Paths are escaped for the profile.

  On Linux it is `["bwrap", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--bind", p, p, ...]` for each writable path that exists, plus `--unshare-net` unless the network is allowed, then `--die-with-parent --`.
- **AC-3**: The writable paths are the project root, the system temp folders (`/tmp`, `/private/tmp`, `/private/var/folders` on macOS, `/var/tmp`, and `TMPDIR`) and `allowWrite` with `~` expanded. They are given as real paths.
- **AC-4**: `CommandRequest.prefix` (optional argv) is honored by `nodeCommandRunner`. The `bash` tool takes `sandbox?: { prefix, active }` from `cli`. A sandboxed failure whose output matches a blocked pattern gets `SANDBOX_NOTE` appended.
- **AC-5**: `bash` input gains `unsandboxed?: boolean`. Such a call has the target `{ type: "command", command, unsandboxed: true }` and the session key `unsandboxed:<command>`. `decide` asks with reason `unsandboxed` in every mode but `skip_all`, even when allow rules match. Deny rules still block. Plan mode still blocks.
- **AC-6**: `AskReason` gains `unsandboxed`, and the permission panel shows "always asks: runs outside the sandbox".
- **AC-7**: On macOS, real tests check what a sandboxed shell can and cannot do: writing inside the project works, writing in the home folder fails, and a network connection fails. They are skipped elsewhere. On Linux, the argv is unit tested.

## Options considered

- **Mechanism**: (1) the OS tools `sandbox-exec` and `bwrap` (chosen: no daemon or root needed, and no container image); (2) containers (heavy, and not on every machine); (3) no sandbox, permissions only (the scope asks for OS level limits).
- **Default**: (1) on by default, network off (chosen: safe by default; one setting relaxes it); (2) off by default (most users would never turn it on).
- **When no sandbox tool exists**: (1) run unsandboxed with a notice (chosen: pk stays usable, and the user knows); (2) refuse every command (unusable on minimal Linux systems).

## Decision

**Chosen**: OS sandboxes on by default, network off, a per call opt out that always asks, and a notice when no sandbox tool exists.

## Feature design

- `packages/tools/src/sandbox.ts`: `SandboxPolicy`, `sandboxPrefix`, `macProfile`, `bwrapArgs`, `writablePaths`, `looksBlocked`, `SANDBOX_NOTE`.
- `packages/tools/src/command-runner.ts`: `prefix`.
- `packages/tools/src/bash.ts`: `unsandboxed`, sandbox deps, the note.
- `packages/tools/src/tool.ts` and `packages/permissions/src/rules.ts`: the `unsandboxed` flag on command targets.
- `packages/permissions/src/decide.ts`, `packages/schema/src/events.ts`: the `unsandboxed` reason.
- `packages/schema/src/settings.ts`: `sandbox`.
- `packages/cli/src/sandbox-setup.ts`: availability (`/usr/bin/sandbox-exec`, `bwrap` on `PATH`), the policy from settings, the notice.
- `packages/tui/src/ui/permission.tsx`: the reason words.

**Critical test scenarios**: profile and argv generation; path escaping; the opt out always asks, even with an allow rule; the note on a blocked failure only; the macOS sandbox for real (write inside, write outside, network).

## Build plan

1. The policy, the profile and argv, and the runner prefix; tests, plus the real macOS test.
2. Bash input, permissions and reason, settings, cli setup, tui words; `bun run check`.

## Consequences

**Positive**: a command run by mistake or by a misled model cannot change files outside the project or send data out.
**Negative**:
- Installs that need the network or a cache in the home folder fail until the user allows it (`sandbox.network`, `allowWrite`) or approves an unsandboxed run.
- `sandbox-exec` is marked deprecated by Apple, but it still ships and works.

## Follow-up

- Per command network allow lists (a proxy with a host allow list).
- Sandboxing hooks and MCP servers.

## Rationale

The OS sandbox tools give real file and network limits with no extra install on macOS and one common package on Linux. The opt out stays in the user's hands through the permission prompt.
