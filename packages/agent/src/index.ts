/**
 * @pk/agent: The agent loop, context assembly, sessions, and compaction. Emits the typed event stream and asks permissions before each tool run.
 *
 * #6 (spec 0005) ships `createAgentSession`: one session object per conversation, an imperative shell
 * around pure step functions (the reply fold, result wrapping). It satisfies the screen's
 * `TuiSession` port plus `close()`.
 */

/** The file write journal behind /undo, and the rewind plan (spec 0032). */
export {
	JOURNAL_MAX_BYTES,
	JOURNAL_MAX_FILE_BYTES,
	type JournalEntry,
	journalFs,
	planRewind,
	REWIND_NOTE_TEXT,
	type RewindPlan,
	trimJournal,
	type UnrecordedWrite,
} from "./checkpoints.ts";
/** Context compaction (spec 0024): the plan, the summary prompt and message, and the automatic ratio. */
export {
	AUTO_COMPACT_RATIO,
	type CompactionPlan,
	planCompaction,
	SUMMARY_HEADING,
	SUMMARY_PROMPT,
	SUMMARY_SYSTEM,
	summaryMessage,
	summaryRequestMessage,
} from "./compaction.ts";
/** `AgentError`, for wiring bugs such as two tools with one name. */
export { AgentError, type AgentErrorCode } from "./errors.ts";
/** Image attachments (spec 0038). */
export {
	type Attachment,
	attachmentLabel,
	IMAGE_MAX_BYTES,
	IMAGE_MAX_COUNT,
	IMAGE_TOKEN_ESTIMATE,
	imageAttachment,
	sniffImageType,
} from "./images.ts";
/** The prompt context `cli` gathers (instruction files, environment snapshot) and the `/init` prompts (spec 0015). */
export {
	type EnvironmentInfo,
	environmentSection,
	type GitInfo,
	INIT_PROMPT,
	INIT_UPDATE_PROMPT,
	type InstructionFile,
	instructionsSection,
	type PromptContext,
} from "./prompt-context.ts";
/** The fixed result texts the loop writes for interrupted, failed, denied and plan blocked calls. */
export {
	denyRuleText,
	ERROR_TEXT_MAX,
	INTERNAL_ERROR_TEXT,
	INTERRUPT_NOTE_TEXT,
	INTERRUPTED_BEFORE_TEXT,
	INTERRUPTED_DURING_TEXT,
	PLAN_BLOCKED_RESULT_TEXT,
	REPLY_FAILED_TEXT,
} from "./results.ts";
/** The session: its factory, deps and port, and the pure ledger fold. */
export {
	type AgentDeps,
	type AgentSession,
	type Checkpoint,
	type ContextReport,
	type ContextRow,
	createAgentSession,
	foldStamps,
	type HookAfter,
	type HookBefore,
	type HookPort,
	permissionTargetOf,
	type ResolvedModel,
	type RestoreInput,
	type RewindResult,
	type SessionModels,
	sameTodos,
} from "./session.ts";
/** The task tool and subagent helpers (spec 0037). */
export {
	createTaskTool,
	driveSubagent,
	lastAssistantText,
	parseTaskInput,
	SUBAGENT_DENY_NOTE,
	SUBAGENT_MAX_TURNS,
	SUBAGENT_SUMMARY_LIMIT,
	subagentPrompt,
	TASK_TOOL_NAME,
	type TaskInput,
	taskOutcome,
} from "./subagent.ts";
/** The versioned system prompts (spec 0016), the default turn limit, and the local date helper. */
export {
	DEFAULT_MAX_TURNS,
	isPromptVersion,
	LATEST_PROMPT_VERSION,
	localDate,
	PLACEHOLDER_SYSTEM_PROMPT_VERSION,
	type PlaceholderPromptInput,
	type PromptInput,
	placeholderSystemPrompt,
	SYSTEM_PROMPTS,
	systemPrompt,
	TOOL_NOTES,
} from "./system-prompt.ts";
