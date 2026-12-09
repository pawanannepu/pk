/**
 * @pk/tools: The Tool interface (definition plus executor) and the built in tools. Tools never ask for permission themselves.
 *
 * #6 (spec 0005) ships the interface, `defineTool` and the first tool, `read_file`. Tools read the
 * disk only through the `FileSystem` port that `cli` builds, and return `FileStamp`s for the ledger.
 */

/** The `bash` tool factory and its limits (spec 0008). */
export {
	BASH_DEFAULT_TIMEOUT_MS,
	BASH_EXTRA_ENV,
	BASH_HEAD_BYTES,
	BASH_MAX_TIMEOUT_MS,
	BASH_TAIL_BYTES,
	BashInput,
	type BashToolDeps,
	bashResultText,
	createBashTool,
} from "./bash.ts";
/** The command runner port, its bounded output collector, and the real runner (spec 0008). */
export {
	appendOutput,
	type CommandRequest,
	type CommandResult,
	type CommandRunner,
	EMPTY_OUTPUT,
	KILL_GRACE_MS,
	nodeCommandRunner,
	type OutputBuffer,
	outputText,
} from "./command-runner.ts";
/** The line diff and unified patch every file change shows (spec 0007). */
export {
	DIFF_MAX_EDITS,
	type DiffOp,
	lineDiff,
	type Patch,
	type PatchOptions,
	unifiedPatch,
} from "./diff.ts";
/** `edit_file`: exact text replacement in a read file (spec 0007). */
export { countOccurrences, EditFileInput, editFileTool } from "./edit-file.ts";
/** `ToolError`, the failure a tool throws for the model to see, with its stable codes. */
export { ToolError, type ToolErrorCode } from "./errors.ts";
/** Glob matching and file filters (spec 0010). */
export { fileFilter, globToRegExp } from "./glob-match.ts";
/** `glob`: find files by name pattern (spec 0010). */
export { GLOB_MAX_RESULTS, GlobInput, globTool } from "./glob-tool.ts";
/** `grep`: search file contents (spec 0010). */
export {
	GREP_MAX_FILE_BYTES,
	GREP_MAX_FILES,
	GREP_MAX_LINES,
	GrepInput,
	grepTool,
} from "./grep-tool.ts";
/** HTML to readable text (spec 0036 AC-1). */
export { decodeEntities, htmlToText } from "./html-text.ts";
/** Gitignore format rules (spec 0010 AC-1). */
export { type IgnoreRule, isIgnored, parseIgnore } from "./ignore.ts";
/** `list_dir`: a folder as a tree (spec 0010). */
export { LIST_MAX_ENTRIES, ListDirInput, listDirTool } from "./list-dir.ts";
/** An in memory `FileSystem` for tests in any package. */
export {
	createMemoryFileSystem,
	type MemoryFileSystem,
} from "./memory-fs.ts";
/** `memory`: long term memory across sessions, through the `MemoryStore` port. */
export {
	MEMORY_MAX_CHARS,
	MEMORY_NAME,
	type MemoryHeader,
	MemoryInput,
	type MemoryNote,
	type MemoryScope,
	type MemoryStore,
	memoryTool,
	noteText,
	parseNote,
} from "./memory-tool.ts";
/** The project root check every file tool uses. */
export {
	resolveInProject,
	type ScopedPath,
	type ScopeOptions,
} from "./path-scope.ts";
/** `read_file` and its limits. */
export {
	EMPTY_FILE_TEXT,
	READ_MAX_FILE_BYTES,
	READ_MAX_LINE_CHARS,
	READ_MAX_LINES,
	READ_MAX_OUTPUT_BYTES,
	ReadFileInput,
	readFileTool,
} from "./read-file.ts";
/** The OS command sandbox: policy, macOS profile, bwrap argv, temp paths and the blocked note (spec 0031). */
export {
	bwrapArgs,
	expandHome,
	looksBlocked,
	macProfile,
	profileString,
	SANDBOX_EXEC,
	SANDBOX_NOTE,
	type SandboxPolicy,
	sandboxPrefix,
	tempPaths,
} from "./sandbox.ts";
/** `todo_write`: the visible plan (spec 0011). */
export {
	TODO_MAX_ITEMS,
	TodoWriteInput,
	todoSummary,
	todoWriteTool,
} from "./todo-write.ts";
/** The tool interface, its context and outcome, the file system port, and `defineTool`. */
export {
	type DirEntry,
	defineTool,
	type FileStamp,
	type FileStat,
	type FileSystem,
	invalidInputText,
	invalidPermissionKey,
	type Tool,
	type ToolContext,
	type ToolOutcome,
	type ToolSpec,
	type ToolTarget,
	type ToolValidation,
	textOutcome,
} from "./tool.ts";
/** The ignore aware file walker (spec 0010). */
export {
	ALWAYS_SKIPPED,
	IGNORE_FILES,
	type WalkEntry,
	type WalkOptions,
	walk,
} from "./walk.ts";
/** The `web_fetch` tool (spec 0036 AC-2). */
export {
	capText,
	createWebFetchTool,
	parseWebUrl,
	readCapped,
	WEB_DEFAULT_CHARS,
	WEB_MAX_BYTES,
	WEB_MAX_CHARS,
	WEB_MAX_REDIRECTS,
	WebFetchInput,
	type WebFetchPort,
	webDataNote,
} from "./web-fetch.ts";
/** The `web_search` tool and its backends (spec 0036 AC-3, AC-6). */
export {
	createWebSearchTool,
	formatResults,
	parseBrave,
	parseDuckDuckGo,
	parseSearxng,
	type SearchBackend,
	type SearchResult,
	searchBackend,
	WebSearchInput,
} from "./web-search.ts";
/** `write_file`: create or replace a whole file (spec 0007). */
export { WriteFileInput, writeFileTool } from "./write-file.ts";
