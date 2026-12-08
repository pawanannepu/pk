# Epic: Terminal

The interactive experience. Follows the look set in [#4 Terminal UI foundation](foundations.md). Part of the [pk scope](index.md).

## Slice 4: Interactive experience

### 13. Slash command framework & core commands · in-progress
One registry for slash commands with help text and completion, plus the core set: `/help`, `/clear`, `/exit`, `/mode`, `/todos`, `/context`. Later features add their own (`/login`, `/model`, `/cost`, `/compact`, `/resume`, `/init`).
**Done when:** `/help` lists every command with a one line description; typing `/` suggests commands; an unknown command says so instead of going to the model.
spec [0012](../specs/0012-slash-commands.md) · code in packages/tui/src/commands/ (registry.ts, builtins.ts), packages/tui/src/ui/command-ui.tsx, shell.tsx runCommand; AgentSession.clear/contextReport in packages/agent/src/session.ts
- [x] Design it (spec): `/architect slash command framework & core commands`
- [x] Build it: `/develop slash command framework & core commands`
  - [x] The registry: parsing, unknown commands, duplicates, suggestions; session clear and context report in the core (AC-1 to AC-3, AC-5, AC-8)
  - [x] Built in commands, transcript output items, the suggestion list and pick panel in the shell (AC-4 to AC-7, AC-9)
- [ ] Verify it: `/check verify slash command framework & core commands`
- [ ] Test it: `/test slash command framework & core commands`
- [ ] Review it (fresh model): `/check review slash command framework & core commands`
- [ ] Document it: `/document slash command framework & core commands`

### 14. Streaming markdown & compact tool display · in-progress
Responses stream as rendered markdown (headings, lists, code blocks with highlighting); tool calls show as compact one line summaries that can expand.
**Done when:** markdown renders while streaming without flicker; tool calls show tool name, target and result size in one line; output falls back to plain text when not a terminal or `NO_COLOR` is set.
spec [0013](../specs/0013-markdown-tool-display.md) · code in packages/tui/src/ui/markdown.tsx (ReplyMarkdown), markdown-style.ts, highlight.ts, hud previewOf and toolOutput toggle; cli passes highlight.dataPath
- [x] Design it (spec): `/architect streaming markdown & compact tool display`
- [x] Build it: `/develop streaming markdown & compact tool display`
  - [x] Style table, tool preview and the Ctrl+O toggle in the HUD, with unit tests (AC-2, AC-4, AC-6)
  - [x] Reply markdown, the pk owned highlighter, shell and cli wiring, screen tests (AC-1, AC-3, AC-5, AC-7)
- [ ] Verify it: `/check verify streaming markdown & compact tool display`
- [ ] Test it: `/test streaming markdown & compact tool display`
- [ ] Review it (fresh model): `/check review streaming markdown & compact tool display`
- [ ] Document it: `/document streaming markdown & compact tool display`

### 15. Input editing, history & Esc interrupt · in-progress
Multiline input, history across sessions, and Esc that interrupts cleanly at any point (streaming, tool running, waiting on permission).
**Done when:** a user can write and edit multiline prompts and paste large text; up arrow recalls earlier prompts; Esc stops the current turn, leaves the session usable, and tells the model what was interrupted.
spec [0014](../specs/0014-input-history-interrupt.md) · code in packages/tui/src/history.ts (cursor), shell.tsx Esc/Up/Down/backslash Enter; packages/cli/src/history.ts; INTERRUPT_NOTE_TEXT in packages/agent/src/session.ts
- [x] Design it (spec): `/architect input editing, history & Esc interrupt`
- [x] Build it: `/develop input editing, history & Esc interrupt`
  - [x] The interrupt note in the agent, the pure history cursor, the cli history file, with tests (AC-2, AC-3, AC-6)
  - [x] Shell keys: Up and Down, Esc interrupt chain, backslash Enter, esc stop hint, screen tests (AC-1, AC-4, AC-5, AC-7)
- [ ] Verify it: `/check verify input editing, history & Esc interrupt`
- [ ] Test it: `/test input editing, history & Esc interrupt`
- [ ] Review it (fresh model): `/check review input editing, history & Esc interrupt`
- [ ] Document it: `/document input editing, history & Esc interrupt`

## Slice 6: Providers and accounts

### 23. Status line · in-progress
A status line showing provider, model, permission mode, context usage and session cost.
**Done when:** the line updates live, stays readable in narrow windows, and never shows a secret.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0022-status-line.md)
- [x] Design it (spec): `/architect status line`
- [x] Build it: `/develop status line`
  - [x] Status layout with context usage and drop order
  - [x] Footer wiring and snapshots
- [ ] Verify it: `/check verify status line`
- [ ] Test it: `/test status line`
- [ ] Review it (fresh model): `/check review status line`
- [ ] Document it: `/document status line`

## Slice 11: Extensibility

### 34. Custom slash commands · in-progress
Users save reusable prompts as files (user and project level) and run them as `/name`, with arguments.
**Done when:** a prompt file in the right folder becomes a command listed in `/help`; arguments are filled in; a custom command never overrides a built in one silently.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0033-custom-slash-commands.md)
- [x] Design it (spec): `/architect custom slash commands`
- [x] Build it: `/develop custom slash commands`
  - [x] Parsing and filling
  - [x] Loading, wiring, warnings
- [ ] Verify it: `/check verify custom slash commands`
- [ ] Test it: `/test custom slash commands`
- [ ] Review it (fresh model): `/check review custom slash commands`
- [ ] Document it: `/document custom slash commands`

### 39. Image input · in-progress
Paste or attach screenshots for models that accept images.
**Done when:** an image attaches to the next message for models that support images; models that don't are flagged before sending; image cost is tracked.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0038-image-input.md)
- [x] Design it (spec): `/architect image input`
- [x] Build it: `/develop image input`
  - [x] Helpers and session API
  - [x] Commands and transcript line
- [ ] Verify it: `/check verify image input`
- [ ] Test it: `/test image input`
- [ ] Review it (fresh model): `/check review image input`
- [ ] Document it: `/document image input`
