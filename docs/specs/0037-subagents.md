# 0037. Subagents: a `task` tool that runs a child agent in a fresh context and returns its summary

**Date**: 2026-12-08
**Status**: Accepted, amended by [0040](0040-subagent-asks-parallel-busy-line.md) (asks now reach you; tasks run in parallel)

## Summary

The session offers a `task` tool with the inputs `{description?, prompt}`. Calling it starts a child session inside the running tool call. The child session:

- **Model**: uses the `subagent` model role when it is set and resolves, and the main model otherwise.
- **Context**: starts empty. Its one user message holds the task and asks for a self contained summary at the end.
- **Tools**: has the parent's tools except `task` (so there is no nesting) and `todo_write` (the parent's to do list is the parent's).
- **Permissions**: runs under the parent's mode and rules at that moment. It cannot ask: every permission request inside it is denied with a note telling it to work around the call and say so in its summary. So a child can never do more than its parent could without asking.
- **Turn limit**: has its own, the lower of the parent's limit and 40.

The child's model calls count toward the session:

- Each one is emitted in the parent stream as a `usage` event carrying the child's own `agentId`, and goes to the cost ledger.
- The HUD adds it to the cost, but keeps it out of the main context gauge.

Interrupting the parent interrupts the child.

Only the child's last assistant text, cut at 20,000 characters, comes back as the tool result. The result is headed with how the run ended and how many tool calls it made.

## Requirements

**User stories**:
- As a user, I want the agent to push wide searches into a separate context, so my main context stays small.
- As a user, I want a subagent never to do more than I allowed the main agent, and its cost to show.

**Acceptance criteria**:
- **AC-1**: `AgentDeps.subagents: true` adds the `task` tool, of kind `read`; it is off by default. `cli` turns it on. The tool's input needs a non-empty `prompt`, and `description` is optional.
- **AC-2**: The child is a new `createAgentSession` with:
  - the subagent role model;
  - the parent's tools minus `task` and `todo_write`;
  - the parent's mode, rules, context, hooks and file system;
  - no notices, recording tap or start todos.
  
  Its first message is `subagentPrompt(prompt)`.
- **AC-3**: Every `permission_request` from the child is answered `deny` with `SUBAGENT_DENY_NOTE`. No request reaches the screen.
- **AC-4**: Each child model call is added to the parent's cost calls. It is emitted as `usage` with a fresh `agent_` ID and passed to `onUsage`. The HUD counts a subagent's `usage` toward cost and calls, and leaves the context gauge alone. Only `taskOutcome(...)` enters the parent's conversation.
- **AC-5**: An abort of the parent's call interrupts the child. The task result then says it stopped early, with the reason `interrupted`, and the parent's turn ends `interrupted`.

## Options considered

- **Permissions inside a child**:
  1. Same mode and rules, with asks denied (chosen). The child is never wider than the parent, and needs no new UI.
  2. Forward asks to your screen. This is more capable, but it needs the prompt panel to show which agent is asking. Listed as a follow-up.
  3. Read only tools only. This is safe, but wastes the parent's `accept_edits` or allow rules.
- **Where the child runs**:
  1. A child `createAgentSession` driven from the tool (chosen). It reuses the whole loop: retries, clipping, hooks and compaction.
  2. A second loop just for subagents (duplicate logic).

## Decision

**Chosen**: a `task` tool built inside the session. It runs a child session under the same permissions with asks denied, counts the child's cost toward the session, and returns only the summary.

## Feature design

- `packages/agent/src/subagent.ts`:
  - `createTaskTool`, `parseTaskInput`, `subagentPrompt`.
  - `driveSubagent`, `taskOutcome`, `lastAssistantText`.
  - The constants.
- `packages/agent/src/session.ts`:
  - `AgentDeps.subagents`.
  - `runSubagent`, `subagentModel`, `recordChildCall`.
  - `emit` takes an `agentId`.
- `packages/tui/src/hud/reduce.ts`: lets subagent `usage` through, and keeps it off the context gauge.
- `packages/cli/src/session-setup.ts`: `subagents: true`.

**Critical test scenarios**:
- The child sees no `task` and no `todo_write`, and starts with one message.
- Only the summary reaches the parent.
- Usage is counted with the child `agentId`.
- An ask is denied with the note and never surfaces.
- An interrupt reaches the child.
- The tool is off by default.

## Build plan

1. `subagent.ts` and session wiring; tests.
2. HUD and `cli`; `bun run check`.

## Consequences

**Positive**:
- Wide searches stop flooding the main context.
- A cheaper subagent model can be used for them.

**Negative**:
- Work that needs a permission prompt cannot happen in a child.
- The child's progress is not shown on screen, only its result.

## Follow-up

- Forward child asks to the prompt panel, labelled by agent.
- Show the child's progress under the task call.
- Run several tasks in parallel.

## Rationale

A child session reuses everything the loop already does well. Denying asks is the simplest rule that keeps a child no wider than its parent, and tagging usage by `agentId` keeps the cost honest without confusing the context gauge.
