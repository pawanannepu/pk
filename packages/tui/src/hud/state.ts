import type {
	AgentEvent,
	AskReason,
	CallId,
	EffortLevel,
	JsonObject,
	MessageId,
	ModelRef,
	PermissionMode,
	RequestId,
	ResultOutcome,
	SubagentRef,
	TodoItem,
	ToolCallBlock,
	ToolDisplayDetails,
	ToolKind,
	TurnId,
} from "@pk/schema";

/** A tool call's state on screen. */
export type ToolState = "pending" | "running" | "done" | "failed";

/** One tool call, by `CallId`. */
export interface ToolView {
	readonly callId: CallId;
	readonly name: string;
	/** From `toolTarget`, once the call's input has arrived. */
	readonly target?: string;
	readonly input?: JsonObject;
	readonly state: ToolState;
	/**
	 * Set from `classifyResultText` on an error result: denied, blocked by plan mode, or not run after
	 * a plain deny. Any outcome shows dim and stays out of the error count (spec 0006 AC-12).
	 */
	readonly outcome?: ResultOutcome;
	/** Clock time of `tool_run_start`, for the elapsed time while running. */
	readonly runAt?: number;
	readonly durationMs?: number;
	readonly sizeBytes?: number;
	readonly errorLine?: string;
	readonly display?: ToolDisplayDetails;
	/** The first lines of the text output, shown under the line while tool output is on (spec 0013 AC-6). */
	readonly preview?: readonly string[];
	/** Lines of output beyond `preview`. */
	readonly previewMore?: number;
	/** A `task` call's subagent (spec 0040): the tool it runs now and its tool calls so far. */
	readonly subagent?: {
		readonly step: string;
		readonly toolCalls: number;
	};
}

/** How loud a transcript notice is. */
export type NoticeLevel = "info" | "warning" | "danger";

/** The red line the transcript gets each time the mode enters `skip_all` (spec 0006 AC-11). */
export const SKIP_ALL_LINE = "skip all: every tool runs without asking";

/** One item of the transcript, keyed so Solid keeps its slot while it streams. */
export type TranscriptItem =
	| {
			readonly kind: "user";
			readonly key: string;
			readonly text: string;
			/** Clock time the prompt was sent, shown on its block. */
			readonly at?: number;
	  }
	| {
			readonly kind: "text";
			readonly key: string;
			readonly messageId: MessageId;
			readonly text: string;
	  }
	| {
			readonly kind: "reasoning";
			readonly key: string;
			readonly messageId: MessageId;
			readonly text: string;
			/** Clock times of the first and last delta. */
			readonly firstAt: number;
			readonly lastAt: number;
	  }
	| { readonly kind: "tool"; readonly key: string; readonly callId: CallId }
	| {
			readonly kind: "notice";
			readonly key: string;
			/** `danger` is the screen only red line for skip all (spec 0006 AC-11), counted as a warning. */
			readonly level: NoticeLevel;
			readonly text: string;
	  }
	| {
			/** A slash command's printed block (spec 0012 AC-9). */
			readonly kind: "output";
			readonly key: string;
			readonly title: string;
			readonly lines: readonly string[];
	  }
	| {
			/** The dim line that closes a finished turn (spec 0040): how long, how many calls, the cost. */
			readonly kind: "turn_summary";
			readonly key: string;
			readonly durationMs: number;
			readonly toolCalls: number;
			/** Known cost of the turn; absent when nothing was priced. */
			readonly microUsd?: number;
	  }
	| {
			/** A plan waiting for your approval (spec 0043): markdown in a framed block. */
			readonly kind: "plan";
			readonly key: string;
			readonly text: string;
	  }
	| {
			readonly kind: "error";
			readonly key: string;
			readonly code: string;
			readonly message: string;
			readonly hint?: string;
	  };

/** The reply or reasoning segment new deltas of that kind extend. */
export interface OpenSegment {
	readonly messageId: MessageId;
	readonly kind: "text" | "reasoning";
	readonly key: string;
}

/** A permission request waiting for your answer. */
export interface PendingPermission {
	readonly requestId: RequestId;
	readonly call: ToolCallBlock;
	readonly kind: ToolKind;
	/** Why it asks even where a mode or rule would allow (spec 0009 AC-6). */
	readonly reason?: AskReason;
	/** Set when a subagent asks (spec 0040): its task call and label. */
	readonly via?: SubagentRef;
}

/** One file the session touched, by first touch. */
export interface FileView {
	readonly path: string;
	readonly read: boolean;
	readonly added: number;
	readonly removed: number;
}

/** Everything the screen shows, built only by `reduceHud`. Plain readonly data. */
export interface HudState {
	readonly turn: {
		readonly status: "idle" | "running";
		readonly turnId?: TurnId;
		/** Clock time of `turn_start`, for the busy line's elapsed time. */
		readonly startedAt?: number;
		/** Output tokens this turn: counted from `usage`, plus an estimate for the reply streaming now. */
		readonly outputTokens?: number;
		/** Characters streamed since the last `usage`, estimated at four per token. */
		readonly streamedChars?: number;
		/** The main agent's tool calls this turn. */
		readonly toolCalls?: number;
	};
	readonly submitting: boolean;
	readonly transcript: readonly TranscriptItem[];
	readonly openSegment?: OpenSegment;
	/** Segments made so far per message, for `<messageId>:<n>` keys. */
	readonly segmentCounts: Readonly<Record<string, number>>;
	/** Messages that streamed any text, so their final `message` adds no second copy. */
	readonly streamedText: Readonly<Record<string, true>>;
	readonly tools: Readonly<Record<string, ToolView>>;
	readonly permissions: readonly PendingPermission[];
	readonly files: readonly FileView[];
	readonly usage: {
		readonly totalTokens: number;
		readonly lastContextTokens: number;
		readonly calls: number;
		/** Session totals over every call (subagents included), by kind. */
		readonly inputTokens: number;
		readonly outputTokens: number;
		readonly cacheReadTokens: number;
		readonly cacheWriteTokens: number;
		readonly recentOutput: readonly number[];
	};
	readonly cost: {
		readonly knownMicroUsd: number;
		readonly pricedCalls: number;
		readonly unknownCalls: number;
		readonly lastTurnMicroUsd: number;
	};
	readonly todos: readonly TodoItem[];
	readonly model: ModelRef;
	/** The main model's effort, from the last `effort_change`; absent is the vendor default (spec 0045 AC-14). */
	readonly effort?: EffortLevel;
	/** The main model's context window: `info.contextWindow`, then each main `model_change` (spec 0020 AC-4). */
	readonly contextWindow?: number;
	/** The permission mode: `info.mode`, then each `mode_change`. */
	readonly mode: PermissionMode;
	/** Session total, never reset. */
	readonly warnings: number;
	/** Since the last `turn_start`. */
	readonly errors: number;
	/** A prompt was submitted or a message arrived: the hero gives way (spec 0006 AC-11). */
	readonly hasMessage: boolean;
	/** Counter for keys of items that have no ID of their own. */
	readonly nextKey: number;
	/** Ctrl+O: every finished tool shows its output preview (spec 0013 AC-6). */
	readonly toolOutput: boolean;
}

/** The screen's own actions, beside the `AgentEvent`s. */
export type UiAction =
	| { readonly type: "ui_submit"; readonly text: string }
	| { readonly type: "ui_respond"; readonly requestId: RequestId }
	| {
			readonly type: "ui_notice";
			readonly level: "info" | "warning";
			readonly code: string;
			readonly text: string;
	  }
	| {
			readonly type: "ui_output";
			readonly title: string;
			readonly lines: readonly string[];
	  }
	| { readonly type: "ui_tool_output_toggle" }
	| { readonly type: "ui_stream_end" }
	| { readonly type: "ui_stream_failed"; readonly message: string };

/** What `reduceHud` takes: an event from the session or one of the screen's own actions. */
export type HudAction = AgentEvent | UiAction;

/**
 * The state before any event, in the start mode. Starting in `skip_all` adds the red skip all line,
 * counted as a warning (spec 0006 AC-11).
 */
export function initialHudState(
	model: ModelRef,
	mode: PermissionMode,
	contextWindow?: number,
): HudState {
	const base: HudState = {
		turn: { status: "idle" },
		submitting: false,
		transcript: [],
		segmentCounts: {},
		streamedText: {},
		tools: {},
		permissions: [],
		files: [],
		usage: {
			totalTokens: 0,
			lastContextTokens: 0,
			calls: 0,
			inputTokens: 0,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			recentOutput: [],
		},
		cost: {
			knownMicroUsd: 0,
			pricedCalls: 0,
			unknownCalls: 0,
			lastTurnMicroUsd: 0,
		},
		todos: [],
		model,
		mode,
		warnings: 0,
		errors: 0,
		hasMessage: false,
		nextKey: 0,
		toolOutput: false,
		...(contextWindow === undefined ? {} : { contextWindow }),
	};
	return mode === "skip_all" ? withSkipAllLine(base) : base;
}

/** Adds the red skip all line and counts it as a warning. */
export function withSkipAllLine(state: HudState): HudState {
	return {
		...state,
		transcript: [
			...state.transcript,
			{
				kind: "notice",
				key: `notice:${state.nextKey}`,
				level: "danger",
				text: SKIP_ALL_LINE,
			},
		],
		openSegment: undefined,
		nextKey: state.nextKey + 1,
		warnings: state.warnings + 1,
	};
}

/** Lines a tool preview keeps. */
export const TOOL_PREVIEW_LINES = 8;
/** Characters each preview line keeps. */
export const TOOL_PREVIEW_CHARS = 200;

/**
 * The preview of a tool's text output: the first lines, each cut, and how many lines are left
 * (spec 0013 AC-6). Trailing blank lines do not count. Pure.
 */
export function previewOf(text: string): {
	readonly lines: readonly string[];
	readonly more: number;
} {
	const all = text.replace(/\s+$/, "").split(/\r?\n/);
	if (all.length === 1 && all[0] === "") return { lines: [], more: 0 };
	const lines = all
		.slice(0, TOOL_PREVIEW_LINES)
		.map((line) => line.slice(0, TOOL_PREVIEW_CHARS));
	return { lines, more: Math.max(0, all.length - TOOL_PREVIEW_LINES) };
}
