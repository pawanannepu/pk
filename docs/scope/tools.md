# Epic: Tools

What the model can do in the project. Reading and searching run freely; writing and running go through [safety](safety.md). Part of the [pk scope](index.md).

## Slice 2: Safe changes

### 8. File write & exact edit tools with diffs · in-progress
Create and overwrite files, and make precise edits by exact string replacement, only to files the agent has read first. Every change shows a colored diff.
**Done when:** an edit to a file not yet read, or changed on disk since it was read, is refused with a reason the model sees; a replacement string that matches zero or several places is refused; every write and edit shows a diff that reads correctly with color off.
spec [0007](../specs/0007-file-write-edit-tools.md) · code in `packages/tools/src/` (`diff.ts`, `file-guard.ts`, `write-file.ts`, `edit-file.ts`, `memory-fs.ts`), `packages/cli/src/session-setup.ts`
- [x] Design it (spec): `/architect file write & exact edit tools with diffs`
- [x] Build it: `/develop file write & exact edit tools with diffs`
  - [x] The diff engine: Myers line diff and unified patch (AC-6, AC-10)
  - [x] write_file and edit_file with the read and stale guards, CRLF and BOM kept (AC-1 to AC-5, AC-7, AC-9)
  - [x] Wired into the session with the atomic write port, integration test (AC-8, AC-11)
- [ ] Verify it: `/check verify file write & exact edit tools with diffs`
- [ ] Test it: `/test file write & exact edit tools with diffs`
- [ ] Review it (fresh model): `/check review file write & exact edit tools with diffs`
- [ ] Document it: `/document file write & exact edit tools with diffs`

### 9. Shell command tool · in-progress
Run shell commands in the project with a timeout and capped output, behind a permission prompt.
**Done when:** long commands time out with a clear message; huge output is capped and says so; exit code and output go back to the model; Esc stops a running command; commands never see the stored secrets.
spec [0008](../specs/0008-shell-command-tool.md) · code in `packages/tools/src/` (`command-runner.ts`, `bash.ts`), `packages/cli/src/command-env.ts`, `packages/cli/src/session-setup.ts`
- [x] Design it (spec): `/architect shell command tool`
- [x] Build it: `/develop shell command tool`
  - [x] The command runner: process group spawn, bounded head and tail output, timeout and abort kill (AC-2 to AC-4, AC-6)
  - [x] The bash tool: input, result text, details, kind execute keyed by command (AC-1, AC-5, AC-8, AC-9)
  - [x] Env scrub, redaction and wiring in cli, mode tests (AC-7, AC-9)
- [ ] Verify it: `/check verify shell command tool`
- [ ] Test it: `/test shell command tool`
- [ ] Review it (fresh model): `/check review shell command tool`
- [ ] Document it: `/document shell command tool`

## Slice 3: Find your way around

### 11. Search & listing tools · in-progress
Find files by pattern, search code by regex, and list directories, all respecting ignore rules (such as `.gitignore`).
**Done when:** ignored files never appear unless asked for; results are capped and sorted usefully; searching a large repository stays fast; binary files are skipped. (basis: gitignore pattern format)
spec [0010](../specs/0010-search-listing-tools.md) · code in `packages/tools/src/` (`glob-match.ts`, `ignore.ts`, `walk.ts`, `glob-tool.ts`, `grep-tool.ts`, `list-dir.ts`, `search-common.ts`)
- [x] Design it (spec): `/architect search & listing tools`
- [x] Build it: `/develop search & listing tools`
  - [x] Glob matcher and gitignore rules (AC-1, AC-2)
  - [x] The ignore aware walker with caps and abort (AC-4, AC-7)
  - [x] glob, grep and list_dir tools, wired in cli (AC-2, AC-3, AC-5, AC-6)
- [ ] Verify it: `/check verify search & listing tools`
- [ ] Test it: `/test search & listing tools`
- [ ] Review it (fresh model): `/check review search & listing tools`
- [ ] Document it: `/document search & listing tools`

### 12. To do list tool · in-progress
A visible to do list the agent keeps for multi step work, shown in the terminal and with `/todos`.
**Done when:** the list updates live as items move from pending to in progress to done; it survives compaction and resume; headless output includes it.
spec [0011](../specs/0011-todo-list-tool.md) · code in `packages/tools/src/todo-write.ts`, `packages/agent/src/session.ts` (todo state)
- [x] Design it (spec): `/architect to do list tool`
- [x] Build it: `/develop to do list tool`
  - [x] todo_write tool, input rules and result text (AC-1, AC-2, AC-4)
  - [x] Session owned list: todo_update after the result, the todos getter and seed, wiring (AC-3, AC-5, AC-6)
- [ ] Verify it: `/check verify to do list tool`
- [ ] Test it: `/test to do list tool`
- [ ] Review it (fresh model): `/check review to do list tool`
- [ ] Document it: `/document to do list tool`

## Slice 11: Extensibility

### 36. MCP server support · in-progress
Connect external tool servers over the Model Context Protocol so the model can call their tools, under the same permission rules.
**Done when:** a configured MCP server's tools appear to the model, every call goes through permissions, a crashing server never crashes pk, and `/mcp` shows server status. (basis: Model Context Protocol specification)
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0035-mcp-servers.md)
- [x] Design it (spec): `/architect MCP server support`
- [x] Build it: `/develop mCP server support`
  - [x] Schema, protocol, client, transports, tool mapping
  - [x] Server manager, cli wiring, /mcp
- [ ] Verify it: `/check verify mCP server support`
- [ ] Test it: `/test mCP server support`
- [ ] Review it (fresh model): `/check review mCP server support`
- [ ] Document it: `/document mCP server support`

### 37. Web fetch & search tools · in-progress
Tools to read a URL and search the web, for docs lookup while coding.
**Done when:** fetched pages come back as readable text with a size cap; fetched content is treated as data, never as instructions; both tools respect permission rules and work without any one vendor's search service being required.
spec [/Use](../specs//Users/pk-pawan/Documents/programming-projects/pk/docs/specs/0036-web-fetch-search.md)
- [x] Design it (spec): `/architect web fetch & search tools`
- [x] Build it: `/develop web fetch & search tools`
  - [x] Converter, fetch tool, permissions target
  - [x] Search backends, settings, wiring
- [ ] Verify it: `/check verify web fetch & search tools`
- [ ] Test it: `/test web fetch & search tools`
- [ ] Review it (fresh model): `/check review web fetch & search tools`
- [ ] Document it: `/document web fetch & search tools`
