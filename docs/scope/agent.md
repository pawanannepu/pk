# Epic: Agent

The agent loop and everything that shapes what the model knows and how it behaves. Part of the [pk scope](index.md).

## Slice 1: First working conversation

### 6. Agent loop & read file tool · done
The loop: send the conversation, run the tool calls the model makes, feed results back, repeat until the task is done, the user interrupts, or the turn limit is reached. First tool: read a file with line numbers. A minimal placeholder system prompt until #17.
**Done when:** you run `pk`, ask about a file, the model reads it through a real tool call and the answer streams back; a failing tool call goes back to the model as an error and the session continues; the turn limit stops a runaway loop with a clear message. This is the walking skeleton. (basis: tracer bullet, the first slice touches every layer)
spec [0005](../specs/0005-agent-loop-read-file/index.md)
code in `packages/agent/src/`, `packages/tools/src/`, `packages/permissions/src/`, `packages/cli/src/session-setup.ts`
- [x] Design it (spec): `/architect agent loop & read file tool`
- [x] Build it: `/develop agent loop & read file tool`
  - [x] The thread runs end to end: tool interface, thin read_file, permission seam, session, `pk` wired to the screen, PTY e2e (AC-1, AC-2, AC-10, AC-15, AC-16)
  - [x] The loop handles every outcome: turn limit, usage and retries, error results, stop reasons, provider and internal errors (AC-3, AC-4, AC-7, AC-8, AC-9)
  - [x] Control: queue, interrupt and its races, close, the permission ask path (AC-5, AC-6, AC-10)
  - [x] read_file complete: path scope, windowing and caps, errors, ledger (AC-11, AC-12, AC-13, AC-14)
- [x] Verify it: `/check verify agent loop & read file tool`
- [x] Test it: `/test agent loop & read file tool`
- [x] Review it (fresh model): `/check review agent loop & read file tool`
- [x] Document it: `/document agent loop & read file tool`

## Slice 5: Project awareness and behavior

### 16. Project instructions & environment context · in-progress
Load PK.md instruction files (user level and project level) into context, plus environment details (OS, shell, working directory, date) and git state (branch, status, recent commits). `/init` writes a starter PK.md from the real project.
**Done when:** instructions from both levels are applied with a clear precedence; git state appears only inside a repository; `/init` writes a useful PK.md and never overwrites an existing one without asking; `/context` can show what was loaded.
spec [0015](../specs/0015-project-instructions-context.md) · code in packages/agent/src/prompt-context.ts (sections, init prompts), packages/cli/src/project-context.ts (loading, git snapshot), packages/cli/src/commands.ts (/init)
- [x] Design it (spec): `/architect project instructions & environment context`
- [x] Build it: `/develop project instructions & environment context`
  - [x] Prompt sections, init prompts, the context deps field and context rows in the agent, with tests (AC-2 to AC-4, AC-6)
  - [x] Instruction loading, git snapshot, /init command and cli wiring, with tests (AC-1, AC-3, AC-5)
- [ ] Verify it: `/check verify project instructions & environment context`
- [ ] Test it: `/test project instructions & environment context`
- [ ] Review it (fresh model): `/check review project instructions & environment context`
- [ ] Document it: `/document project instructions & environment context`

### 17. System prompt · in-progress
pk's own clean room system prompt: explore before changing anything, make minimal changes in the project's existing style, check work by actually running it, report concisely, never claim success it hasn't verified, and never take destructive actions, commit, or touch secrets without being asked.
**Done when:** the prompt is versioned in the repo and works across providers; tests show the agent reads before editing and runs a check after changing code; pk-bench (#27) can compare prompt versions later.
spec [0016](../specs/0016-system-prompt.md) · code in packages/agent/src/system-prompt.ts (SYSTEM_PROMPTS v1, v2, TOOL_NOTES), packages/cli/src/prompt-version.ts (PK_PROMPT_VERSION)
- [x] Design it (spec): `/architect system prompt`
- [x] Build it: `/develop system prompt`
  - [x] Prompt parts, the version map and selection, tool notes, with tests (AC-1 to AC-4)
  - [x] The promptVersion deps field, PK_PROMPT_VERSION in cli, the context row label (AC-5, AC-6)
- [ ] Verify it: `/check verify system prompt`
- [ ] Test it: `/test system prompt`
- [ ] Review it (fresh model): `/check review system prompt`
- [ ] Document it: `/document system prompt`

## Slice 7: Long sessions

### 24. Session save, continue & resume · in-progress
Every session is saved locally as it goes. `pk --continue` picks up the last one; `/resume` and `pk --resume` pick from a list.
**Done when:** a session interrupted or closed can be continued with full history, todos and model choice; the resume list shows when, where and what each session was; saved sessions contain no secrets.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0023-session-save-resume.md)
- [x] Design it (spec): `/architect session save, continue & resume`
- [x] Build it: `/develop session save, continue & resume`
  - [x] Agent recording tap and restore
  - [x] Session writer, list, load and resume
  - [x] Flags, /resume and cost month files
- [ ] Verify it: `/check verify session save, continue & resume`
- [ ] Test it: `/test session save, continue & resume`
- [ ] Review it (fresh model): `/check review session save, continue & resume`
- [ ] Document it: `/document session save, continue & resume`

### 25. Context compaction · in-progress
When the context window fills, summarize older parts of the conversation (using the summarizing model role) so long sessions keep working. `/compact` does it on demand; `/context` shows usage.
**Done when:** a session that passes the model's context limit keeps going without losing the current task, open todos or files being edited; `/compact` accepts an optional focus note; `/context` shows what fills the window.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0024-context-compaction.md)
- [x] Design it (spec): `/architect context compaction`
- [x] Build it: `/develop context compaction`
  - [x] Compaction event, plan and session compact
  - [x] Automatic compaction and context length recovery
  - [x] Writer and fold round trip, TUI notice and /compact
- [ ] Verify it: `/check verify context compaction`
- [ ] Test it: `/test context compaction`
- [ ] Review it (fresh model): `/check review context compaction`
- [ ] Document it: `/document context compaction`

## Slice 11: Extensibility

### 35. Hooks · in-progress
User scripts that run before or after tool calls and at session events, for custom checks, formatting or blocking.
**Done when:** a hook can block a tool call with a reason the model sees; hooks run with timeouts and their failures never crash the session; hooks are configured at user or project level and project hooks need explicit trust.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0034-hooks.md)
- [x] Design it (spec): `/architect hooks`
- [x] Build it: `/develop hooks`
  - [x] Schema, loader split, pure helpers
  - [x] Agent port, runner, trust, /hooks
- [ ] Verify it: `/check verify hooks`
- [ ] Test it: `/test hooks`
- [ ] Review it (fresh model): `/check review hooks`
- [ ] Document it: `/document hooks`

### 38. Subagents · in-progress
The agent hands a focused task (such as a wide code search) to a child agent with its own context and model role, and gets back a summary.
**Done when:** a subagent runs with its own context and permissions no wider than its parent's, its cost counts toward the session, it can be interrupted with the parent, and only its summary enters the main context.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0037-subagents.md)
- [x] Design it (spec): `/architect subagents`
- [x] Build it: `/develop subagents`
  - [x] subagent.ts and session wiring
  - [x] HUD and cli
- [ ] Verify it: `/check verify subagents`
- [ ] Test it: `/test subagents`
- [ ] Review it (fresh model): `/check review subagents`
- [ ] Document it: `/document subagents`
