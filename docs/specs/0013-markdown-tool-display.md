# 0013. Streaming markdown and compact tool display: OpenTUI `<markdown>`, a pk owned highlighter, Ctrl+O for tool output

**Date**: 2026-12-08
**Status**: In Progress

## Summary

Reply text renders as markdown while it streams, through OpenTUI's native `<markdown>` renderable in streaming mode: headings, emphasis, lists, quotes, tables, links and fenced code blocks, with markers hidden. Code blocks in a bundled grammar (JavaScript, TypeScript, JSX, TSX, Markdown, Zig) are colored token by token by a tree-sitter client that pk owns, with its data folder in pk's cache, never OpenTUI's default folder in the home directory. Other languages, `NO_COLOR` and the test and demo screens show code blocks as plain text in one code color. Tool calls stay one line each (glyph, name, target, size and time); Ctrl+O shows or hides the first lines of every tool's output under its line.

## Requirements

**User stories**:
- As a pk user, I want replies to read like formatted documents, with code that is easy to scan, while they arrive.
- As a pk user, I want tool calls to take one line each, and to see what a tool returned when I ask.
- As a pk user with `NO_COLOR`, I want the same structure without color.

**Acceptance criteria**:
- **AC-1**: A `text` transcript item renders through `<markdown>`, with `streaming` true while its segment is the open one during a running turn and false after. Markers are hidden (`conceal`). The rendered text never flickers between block kinds (OpenTUI holds an undecided last line).
- **AC-2**: The markdown styles come from the theme: headings bold in the title color, inline code and code blocks amber, quotes and list markers dim, links underlined, strikethrough struck. In `none` color mode they carry attributes only.
- **AC-3**: With a highlighter (cli passes `highlight: { dataPath }`, `<cache>/tree-sitter`) and a color mode other than `none`, fenced code in a bundled grammar is colored by token (keyword, string, comment, number, type, function). The client is created on first use and destroyed when the screen closes.
- **AC-4**: With no highlighter, or in `none` mode, every fenced code block shows as plain text in the code style, and pk never touches OpenTUI's global tree-sitter client.
- **AC-5**: A tool call is one line: status glyph, name, target (middle truncated), then size and duration, `running <elapsed>`, the error line, or the outcome word. Unchanged from spec 0003, now stated here as the contract.
- **AC-6**: A finished tool keeps a preview: the first 8 lines of its text output (each cut to 200 characters) and the count of lines left. Ctrl+O toggles tool output for the whole transcript: when on, each finished tool with a preview shows it under its line, dim and indented, followed by `… N more lines` when cut. Diffs keep showing as before. The footer hint line names Ctrl+O, and `/help` mentions it.
- **AC-7**: Selecting and copying a reply copies its rendered text. `bun run check` passes.

## Options considered

- **Renderer**: (1) OpenTUI `<markdown>` (chosen: native streaming parse, stable block kinds while streaming, tables and code built in, already in the pinned 0.9.7); (2) a pk markdown parser into styled `<text>` spans (more code, worse streaming, no tables).
- **Highlighting**: (1) a pk owned `TreeSitterClient` with `dataPath` under pk's cache (chosen: bundled grammars work inside `bun build --compile`, checked with a compiled probe; nothing written to `~/.local/share/opentui`); (2) the OpenTUI global client (writes to the home folder, also from tests); (3) no token highlighting (runner up: simplest, but the scope asks for highlighting).
- **Expanding tools**: (1) one global Ctrl+O toggle (chosen: no focus model needed for single rows); (2) per row expansion with a cursor (needs row focus and its own keys; later if asked).

## Decision

**Chosen**: `<markdown>` for reply text, a pk owned tree-sitter client passed from `cli` as a data path, and a global Ctrl+O tool output toggle backed by a short preview kept in `ToolView`.

## Feature design

- `@pk/tui/src/markdown-style.ts` (pure): `markdownStyles(theme)` returns the scope to style table for `SyntaxStyle.fromStyles` (`default`, `markup.heading`, `markup.heading.1` to `.6`, `markup.strong`, `markup.italic`, `markup.raw`, `markup.raw.block`, `markup.quote`, `markup.list`, `markup.link.label`, `markup.link.url`, `markup.strikethrough`, `conceal`, and code tokens `keyword`, `string`, `comment`, `number`, `type`, `function`, `constant`, `operator`, `punctuation`, `variable`).
- `@pk/tui/src/ui/markdown.tsx`: `ReplyMarkdown` builds one `SyntaxStyle` per theme (destroyed on change), and passes `treeSitterClient` when one is available, else a `renderBlock` that turns code blocks into plain text.
- `@pk/tui/src/highlight.ts`: `createHighlighter(dataPath)` returns a lazy holder of a `TreeSitterClient`; the shell destroys it on exit.
- `TuiOptions.highlight?: { readonly dataPath: string }`; `cli` passes `join(paths.cache, "tree-sitter")`.
- HUD: `ToolView.preview?: readonly string[]`, `previewMore?: number`; `HudState.toolOutput: boolean`; action `ui_tool_output_toggle`. `previewOf(text)` is pure.

**Critical test scenarios**: style table per color mode (AC-2, AC-4); a streamed reply with a heading, list and code renders without markers (AC-1); preview cut and Ctrl+O toggle (AC-6); tool row unchanged (AC-5).

## Build plan

1. `markdownStyles`, `previewOf`, the HUD fields and toggle, with unit tests.
2. `ReplyMarkdown`, the highlighter holder, shell wiring (Ctrl+O, destroy on exit), `cli` data path; screen tests; `bun run check`.

## Consequences

**Positive**: replies read as documents; tool noise stays at one line until asked for.
**Negative**: tree-sitter starts a worker on the first highlighted block (about one second before colors land; the text shows plain meanwhile). Copying a reply copies rendered text, not the markdown source.

## Follow-up

- More grammars (Python, Go, Rust, shell) need parser files shipped with the binary; decide with #29 release packaging.
- Per row tool expansion if one global toggle proves too coarse.

## Rationale

OpenTUI already solves streaming markdown natively, including the hard part (a block's kind never flips while streaming). The compiled probe showed bundled grammars highlight inside the standalone binary, so the only change pk needs is to own the client's data path, which keeps the home folder rule.
