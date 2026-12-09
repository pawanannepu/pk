import { z } from "zod";
import {
	Message,
	ToolCallBlock,
	ToolName,
	ToolResultBlock,
} from "./conversation.ts";
import {
	AgentId,
	CallId,
	EffortLevel,
	MessageId,
	ModelRef,
	ModelRole,
	RequestId,
	Timestamp,
	TurnId,
} from "./primitives.ts";
import { Cost, ToolKind, Usage } from "./provider.ts";
import { PermissionMode } from "./settings.ts";

/** An item on the visible to do list (#12). Any status may move back, because the model rewrites the whole list. */
export const TodoItem = z
	.object({
		content: z.string().min(1),
		status: z.enum(["pending", "in_progress", "done"]),
	})
	.readonly();
/** An item on the to do list. */
export type TodoItem = z.infer<typeof TodoItem>;

/** Your answer to a permission request, passed to `session.respond(requestId, answer)`. */
export const PermissionAnswer = z.discriminatedUnion("decision", [
	z.object({ decision: z.literal("allow_once") }).readonly(),
	z.object({ decision: z.literal("allow_session") }).readonly(),
	z
		.object({ decision: z.literal("deny"), note: z.string().optional() })
		.readonly(),
]);
/** Your answer to a permission request. */
export type PermissionAnswer = z.infer<typeof PermissionAnswer>;

/**
 * The text a denied call's result starts with. The loop adds ` (note: <note>)` when your answer has
 * one, so the screen matches denials with `startsWith(DENIED_TEXT)` and keeps them out of the error count.
 */
export const DENIED_TEXT = "denied by user";

/**
 * The text a call blocked by plan mode gets as its result start (spec 0006 AC-3). The loop adds a
 * sentence telling the model to keep exploring, so the screen matches with `startsWith`.
 */
export const PLAN_BLOCKED_TEXT = "blocked by plan mode";

/**
 * The whole result text of every call after a plain deny in the same reply (spec 0006 AC-5). None of
 * them was validated, decided or run.
 */
export const NOT_RUN_TEXT =
	"not run: the user denied an earlier call in this reply";

/**
 * The text a call blocked by a deny rule gets as its result start (spec 0009 AC-7). The loop adds the
 * rule and a sentence telling the model not to work around it.
 */
export const DENY_RULE_TEXT = "blocked by a deny rule";

/**
 * The text a call the auto mode reviewer blocked gets as its result start (spec 0043). The loop adds
 * the reviewer's reason and what to do next.
 */
export const AUTO_BLOCKED_TEXT = "blocked by auto mode";

/** Why a permission request asks even where a mode or rule would allow (spec 0009 AC-6). */
export const AskReason = z.enum([
	"destructive",
	"outside_project",
	"ask_rule",
	"unsandboxed",
	/** A write to a protected path such as `.git/` or a shell rc file (spec 0043). */
	"protected_path",
	/** Auto mode paused after too many blocks, so the reviewer's call asks you (spec 0043). */
	"auto_paused",
	/** `exit_plan_mode`: the plan waits for your approval (spec 0043). */
	"plan_approval",
]);
/** Why a permission request asks. */
export type AskReason = z.infer<typeof AskReason>;

/** What an error result's text says happened to the call, from `classifyResultText`. */
export type ResultOutcome = "denied" | "blocked" | "not_run";

/**
 * Says whether an error result's text is a denial, a plan mode block or a call not run after a plain
 * deny (spec 0006 AC-13), so the screen and headless share one matcher. `undefined` for any other text.
 */
export function classifyResultText(text: string): ResultOutcome | undefined {
	if (text === NOT_RUN_TEXT) return "not_run";
	if (text.startsWith(DENIED_TEXT)) return "denied";
	if (
		text.startsWith(PLAN_BLOCKED_TEXT) ||
		text.startsWith(DENY_RULE_TEXT) ||
		text.startsWith(AUTO_BLOCKED_TEXT)
	)
		return "blocked";
	return undefined;
}

/** How a turn ended. */
export const TurnEndReason = z.enum([
	"done",
	"interrupted",
	"turn_limit",
	"error",
	"denied",
]);
/** How a turn ended. */
export type TurnEndReason = z.infer<typeof TurnEndReason>;

/** The error a turn ended with, by stable `PkError` code. */
export const TurnError = z
	.object({ code: z.string(), message: z.string() })
	.readonly();
/** The error a turn ended with. */
export type TurnError = z.infer<typeof TurnError>;

/** Which subagent an event is about (spec 0040): the parent's `task` call and that task's label. */
export const SubagentRef = z
	.object({ callId: CallId, description: z.string() })
	.readonly();
/** Which subagent an event is about. */
export type SubagentRef = z.infer<typeof SubagentRef>;

/**
 * The envelope every event carries. `seq` starts at 0 for each session object and rises by one with
 * each event, across turns.
 */
const envelope = {
	seq: z.number().int().min(0),
	at: Timestamp,
	agentId: AgentId,
} as const;

/**
 * The one typed stream the core emits and every frontend (`tui`, `headless`, tests) reads,
 * discriminated on `type`. A turn is `turn_start`, then any number of the others, then exactly one
 * `turn_end`, which comes last. A subagent's events reuse this union with their own `agentId` (#38).
 */
export const AgentEvent = z.discriminatedUnion("type", [
	z
		.object({ ...envelope, type: z.literal("turn_start"), turnId: TurnId })
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("text_delta"),
			messageId: MessageId,
			text: z.string(),
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("reasoning_delta"),
			messageId: MessageId,
			text: z.string(),
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("tool_call_start"),
			messageId: MessageId,
			callId: CallId,
			name: ToolName,
		})
		.readonly(),
	z
		.object({ ...envelope, type: z.literal("message"), message: Message })
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("permission_request"),
			requestId: RequestId,
			call: ToolCallBlock,
			kind: ToolKind,
			/** Set when the call is on the always ask list or matched an ask rule. */
			reason: AskReason.optional(),
			/**
			 * Set when a subagent asks (spec 0040): the parent's `task` call it runs under and that task's
			 * label. Its `agentId` is the subagent's; answer it with `respond` like any other request.
			 */
			via: SubagentRef.optional(),
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("subagent_step"),
			/** The parent's `task` call and its label. */
			via: SubagentRef,
			/** The tool the subagent is running now. */
			call: ToolCallBlock,
			/** Tool calls the subagent has made so far, this one included. */
			toolCalls: z.number().int().min(1),
		})
		.readonly()
		.describe(
			"A subagent started running a tool (spec 0040), so the screen can show its progress under the task call.",
		),
	z
		.object({ ...envelope, type: z.literal("tool_run_start"), callId: CallId })
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("tool_result"),
			result: ToolResultBlock,
			durationMs: z.number().int().min(0),
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("usage"),
			model: ModelRef,
			usage: Usage,
			cost: Cost,
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("todo_update"),
			todos: z.array(TodoItem).readonly(),
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("model_change"),
			role: ModelRole,
			model: ModelRef,
			/** The new main model's context window in tokens, when pk knows it (spec 0020 AC-4). */
			contextWindow: z.number().int().positive().optional(),
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("effort_change"),
			/** The main model's effort now; absent means the vendor default (spec 0045 AC-7). */
			effort: EffortLevel.optional(),
			/** Where the level came from: saved, this session only, a flag for this run, or the default. */
			scope: z.enum(["saved", "session", "run", "default"]),
			model: ModelRef,
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("mode_change"),
			mode: PermissionMode,
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("notice"),
			level: z.enum(["info", "warning"]),
			code: z.string(),
			text: z.string(),
		})
		.readonly(),
	z
		.object({
			...envelope,
			type: z.literal("compaction"),
			/** The user message that now stands for every message up to `replacesThrough`. */
			summary: Message,
			replacesThrough: MessageId,
			/** How many messages the summary replaced. */
			replaced: z.number().int().min(1),
			trigger: z.enum(["manual", "auto"]),
		})
		.readonly()
		.describe(
			"Older messages were replaced by one summary message (spec 0024).",
		),
	z
		.object({ ...envelope, type: z.literal("cleared") })
		.readonly()
		.describe(
			"/clear started a fresh conversation: history, read ledger, to do list and session allows were reset (spec 0012).",
		),
	z
		.object({
			...envelope,
			type: z.literal("turn_end"),
			turnId: TurnId,
			reason: TurnEndReason,
			error: TurnError.optional(),
		})
		.readonly(),
]);
/** One event of the agent's stream. */
export type AgentEvent = z.infer<typeof AgentEvent>;

/** The `type` of an `AgentEvent`. */
export type AgentEventType = AgentEvent["type"];

/** The `AgentEvent` variant with this `type`, like `AgentEventOf<"turn_end">`. */
export type AgentEventOf<T extends AgentEventType> = Extract<
	AgentEvent,
	{ readonly type: T }
>;
