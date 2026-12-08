# 0035. MCP server support: stdio and HTTP servers, their tools under pk's permissions, and `/mcp`

**Date**: 2026-12-08
**Status**: Proposed

## Summary

`mcpServers` in user settings names external tool servers that speak the Model Context Protocol. A server is either:

- a local command, `{command, args?, env?, cwd?}`, which talks over stdio; or
- a remote URL, `{url, headers?}`, which talks over streamable HTTP.

At start, pk connects to every server at once, with a 10 second limit each. It runs `initialize`, then `tools/list`. Each server tool becomes a pk tool named `mcp__<server>__<tool>`, with the server's description and JSON Schema.

Every call goes through `decide` like any other tool:

- Tools default to the `execute` kind, so they ask, plan mode blocks them, and `[a]` allows that one tool for the session.
- A tool the server marks `readOnlyHint` gets the `network` kind instead: it still asks, but plan mode allows it.
- Permission rules match by tool name, like `mcp__github__*`.

A server that fails to start, or crashes later, never takes pk down:

- A failed start gives a notice, and that server's tools are left out.
- A call to a server that has crashed tries one restart. If that fails, the call returns an error result.

`/mcp` lists each server with its transport, state and tool count, plus the last error.

## Requirements

**User stories**:
- As a user, I want my MCP servers' tools available to the model, without giving up permission prompts.
- As a user, I want a broken server to cost me only that server's tools.

**Acceptance criteria**:
- **AC-1**: `Settings.mcpServers` is a record from a server name (`^[a-zA-Z0-9_-]{1,32}$`) to a stdio or HTTP config, plus an optional `disabled` flag. It is user only: a project file's `mcpServers` is dropped with a `user_only_key` warning.
- **AC-2**: The client speaks JSON-RPC 2.0. It sends `initialize` (protocol `2025-06-18`, client `pk`), then `notifications/initialized`. It pages through `tools/list` using `nextCursor`. `tools/call` is sent with the arguments. An abort sends `notifications/cancelled` and settles the call as interrupted. A request with no answer in time fails with `mcp.timeout`.
- **AC-3**: The stdio transport runs the command without a shell, writes one JSON message per line, and reads lines from stdout. Stderr goes to the log, capped. A process exit fails every pending request with `mcp.closed` and marks the server `crashed`.
- **AC-4**: The HTTP transport POSTs each message with `Accept: application/json, text/event-stream`. It reads a JSON body or SSE `data:` events, and keeps any `Mcp-Session-Id` it is given.
- **AC-5**: `mcpTool(server, tool, client)` builds a `Tool`:
  - Its name is `mcp__<server>__<tool>`, cleaned to the tool name pattern and cut to 64 characters.
  - Its kind is `network` when `annotations.readOnlyHint` is true, and `execute` otherwise.
  - Its permission key is its name.
  - It accepts any JSON object as input; the server checks the input.
  - Text content is kept. An image with a supported media type stays an image. Other content becomes a short placeholder line, and `isError` is passed through.
- **AC-6**: `connectMcpServers` connects every enabled server in parallel. It returns the tools, a status for each server, and a warning notice (`mcp.failed`) for each failure. A tool whose name is already taken is skipped with a warning. A crashed server restarts once on its next call.
- **AC-7**: `/mcp` prints one line per server: name, `stdio` or `http`, state (`connected`, `failed`, `crashed` or `disabled`), tool count, and the last error. With no servers configured, it says how to add one.

## Options considered

- **Client**:
  1. A small client written in pk (chosen). pk needs only `initialize`, `tools/list` and `tools/call` over two transports, which is a few hundred lines that we control and test with fakes.
  2. The official TypeScript SDK. It brings a large dependency tree into the binary, and pk would use only a sliver of it.
- **Where project servers come from**:
  1. User settings only for now (chosen). Running a command named by a cloned repository needs the same trust as hooks.
  2. Project servers behind trust. This is listed as a follow-up.
- **Permission kind**:
  1. `execute`, or `network` for read only tools (chosen). It is safe by default and still useful in plan mode.
  2. `read` for read only tools. That would trust a server's own hint enough to skip the prompt, which is too much.

## Decision

**Chosen**: pk's own MCP client, in a new core package `@pk/mcp`, with stdio and streamable HTTP transports and user only configuration. Server tools are named `mcp__server__tool` and go through pk's permissions.

## Feature design

- `packages/mcp/src/`:
  - `protocol.ts`: JSON-RPC and MCP shapes in Zod, `encodeLine`, `LineSplitter`, `parseSse`.
  - `client.ts`: `createMcpClient(transport, opts)`.
  - `stdio.ts`: `stdioTransport` (`node:child_process`).
  - `http.ts`: `httpTransport` (`fetch`).
  - `tool.ts`: `mcpToolName`, `mcpTool`, `resultOutcome`.
  - `servers.ts`: `connectMcpServers`, `McpStatus`, and restart on next call.
  - `errors.ts`: `McpError` (`mcp.timeout`, `mcp.closed`, `mcp.protocol`, `mcp.server`).
- `schema`: `McpServerConfig` and `Settings.mcpServers`. `env`: adds it to the user only keys.
- `cli`: session-setup takes extra tools. Program connects servers for the screen and for `pk -p`, adds `/mcp`, and closes servers on exit.

**Critical test scenarios**:
- The handshake and paging against a fake transport.
- A timeout.
- An abort sends a cancel.
- A stdio server written as a small script in the test, through a real child process.
- An exit while a call is pending.
- SSE parsing.
- Names, kinds and content mapping.
- A failing server alongside a good one.
- A restart after a crash.

## Build plan

1. Schema, protocol, client, transports, tool mapping; tests.
2. Server manager, cli wiring, `/mcp`; `bun run check`.

## Consequences

**Positive**:
- Any MCP server works, from local scripts to hosted services.
- Permissions are unchanged.

**Negative**:
- Servers are not sandboxed.
- Every server is spawned at start, even if it is never used.
- Resources, prompts and OAuth for HTTP servers are not supported yet.

## Follow-up

- Project servers, gated by trust.
- OAuth for remote servers.
- Resources and prompts.
- Running stdio servers inside the command sandbox.

## Rationale

The protocol pk needs is small and stable, so owning it keeps the binary lean and the behavior testable. Naming tools by server keeps them unique and lets permission rules target a whole server with one pattern.
