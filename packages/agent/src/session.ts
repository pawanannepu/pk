import { isAbsolute, relative, resolve } from "node:path";
import { isPkError, type Logger, redact } from "@pk/env";
import {
	type CompiledRules,
	decide,
	EMPTY_RULES,
	type PermissionRequest,
	type PermissionTarget,
	type StartNotice,
} from "@pk/permissions";
import {
	isProviderError,
	type ModelInfo,
	type Provider,
	pricesFor,
	priceUsage,
	type RetryInfo,
	retryNoticeText,
} from "@pk/provider";
import {
	type AgentEvent,
	type AgentId,
	type AskReason,
	type AssistantContentBlock,
	type AssistantMessage,
	type CallId,
	type Cost,
	type CostBreakdown,
	type CostCall,
	costBreakdown,
	type EffortLevel,
	formatModelRef,
	type ImageBlock,
	type JsonObject,
	MAIN_AGENT_ID,
	type Message,
	type MessageId,
	type ModelRef,
	type ModelRole,
	type NewId,
	NOT_RUN_TEXT,
	type PermissionAnswer,
	type PermissionMode,
	type ProviderStreamEvent,
	type RequestId,
	repairConversation,
	type StopReason,
	type SubagentRef,
	type TodoItem,
	type ToolCallBlock,
	type ToolResultBlock,
	type TurnEndReason,
	type TurnError,
	type TurnId,
	toolCallsOf,
} from "@pk/schema";
import type {
	FileStamp,
	FileSystem,
	MemoryHeader,
	Tool,
	ToolOutcome,
	ToolTarget,
} from "@pk/tools";
import {
	AUTO_PAUSED_TEXT,
	AUTO_START,
	type AutoState,
	afterVerdict,
	autoBlockedText,
	autoPaused,
	parseVerdict,
	REVIEW_MAX_OUTPUT_TOKENS,
	REVIEW_SYSTEM,
	reviewPrompt,
	type Verdict,
} from "./auto-review.ts";
import { type Channel, createChannel } from "./channel.ts";
import {
	type JournalEntry,
	journalFs,
	planRewind,
	REWIND_NOTE_TEXT,
	trimJournal,
	type UnrecordedWrite,
} from "./checkpoints.ts";
import {
	AUTO_COMPACT_RATIO,
	isSummary,
	planCompaction,
	SUMMARY_SYSTEM,
	summaryMessage,
	summaryRequestMessage,
} from "./compaction.ts";
import { CLEAR_RATIO, editContext, turnStarts } from "./context-window.ts";
import {
	type EffortChoice,
	effectiveEffort,
	type SessionEffort,
	wantedEffort,
} from "./effort.ts";
import { AgentError } from "./errors.ts";
import { type Attachment, IMAGE_MAX_COUNT } from "./images.ts";
import { memorySection } from "./memory.ts";
import {
	createExitPlanTool,
	EXIT_PLAN_TOOL_NAME,
	keepPlanningText,
	PLAN_MODE_SECTION,
	planApprovedText,
	planChoice,
} from "./plan-mode.ts";
import {
	environmentSection,
	instructionsSection,
	type PromptContext,
} from "./prompt-context.ts";
import { EMPTY_FOLD, foldEvent, type ReplyFold, replyBlocks } from "./reply.ts";
import {
	deniedText,
	denyNote,
	denyRuleText,
	errorOutcome,
	INTERNAL_ERROR_TEXT,
	INTERRUPT_NOTE_TEXT,
	INTERRUPTED_BEFORE_TEXT,
	INTERRUPTED_DURING_TEXT,
	inputErrorText,
	modeWords,
	PLAN_BLOCKED_RESULT_TEXT,
	REPLY_FAILED_TEXT,
	resultBlock,
	unexpectedText,
	unknownToolText,
} from "./results.ts";
import {
	createTaskTool,
	driveSubagent,
	SUBAGENT_MAX_TURNS,
	TASK_TOOL_NAME,
	type TaskInput,
	taskOutcome,
} from "./subagent.ts";
import { LATEST_PROMPT_VERSION, systemPrompt } from "./system-prompt.ts";

/** Everything a session needs, wired by `cli` with plain arguments. */
export interface AgentDeps {
	/** Already wrapped in `withRetry` (and `withTimeouts` for real adapters) by the registry. */
	readonly provider: Provider;
	readonly model: ModelRef;
	/** Offered to the model in this order. Names must be unique. */
	readonly tools: readonly Tool[];
	readonly fs: FileSystem;
	/** User scripts around tool calls and turns (spec 0034). */
	readonly hooks?: HookPort;
	/** The project root, as a real path. */
	readonly projectRoot: string;
	/** `YYYY-MM-DD`, fixed for the session. */
	readonly today: string;
	/** Model calls per prompt before the turn ends `turn_limit`. */
	readonly maxTurns: number;
	readonly newId: NewId;
	/** Epoch milliseconds. */
	readonly now: () => number;
	readonly logger: Logger;
	/** The start mode, from `resolveStartMode` (spec 0006 AC-8). */
	readonly mode: PermissionMode;
	/** Whether `skip_all` may be reached: true only with `--dangerously-skip-permissions`. */
	readonly skipAllAvailable: boolean;
	/** Emitted, in order, as the session's first events. */
	readonly notices: readonly StartNotice[];
	/** The settings permission rules, compiled (spec 0009). Absent means none. */
	readonly rules?: CompiledRules;
	/** The to do list to start with, for a resumed session (spec 0011 AC-5). No event is emitted. */
	readonly todos?: readonly TodoItem[];
	/** The system prompt version (spec 0016); the latest when absent. */
	readonly promptVersion?: number;
	/** Instruction files and the environment snapshot for the system prompt (spec 0015). */
	readonly context?: PromptContext;
	/** Facts about the main model (spec 0018 AC-6): output limit, context window and prices. */
	readonly modelInfo?: ModelInfo;
	/**
	 * Fresh facts about a model, read at each call (the live model directory in `cli`). Wins over
	 * `modelInfo` for prices and effort support, so a list fetched after start still counts.
	 */
	readonly priceInfo?: (ref: ModelRef) => ModelInfo | undefined;
	/**
	 * Long term memory: the saved notes' index goes in the system prompt, and the `memory` tool (in
	 * `tools`) reads and writes them. Absent: no memory section.
	 */
	readonly memory?: { readonly notes: readonly MemoryHeader[] };
	/** Short term memory: clear old tool output once the window is half full. On by default. */
	readonly slidingWindow?: boolean;
	/**
	 * Turns a model reference into a ready provider and its facts (spec 0020 AC-1). `cli` builds it from
	 * the registry. Absent means the main model cannot be switched. Throws `ProviderError`.
	 */
	readonly resolveModel?: (ref: ModelRef) => ResolvedModel;
	/**
	 * The main model's effort from outside this run's picks (spec 0045 AC-6): the `--effort` flag
	 * (scope `run`), else the saved `effort.<provider/model>` (scope `saved`). Absent: none.
	 */
	readonly effortFor?: (ref: ModelRef) => EffortChoice | undefined;
	/** The models for the other roles, from settings (spec 0020 AC-1). */
	readonly roles?: {
		readonly summarize?: ModelRef;
		readonly subagent?: ModelRef;
		/** The model that reviews calls in auto mode (spec 0043). Unset uses the main model. */
		readonly review?: ModelRef;
	};
	/**
	 * Called once per `usage` event, after it is emitted (spec 0021 AC-2): `cli` appends it to the usage
	 * ledger. Anything it throws is logged and ignored.
	 */
	readonly onUsage?: (call: CostCall) => void;
	/**
	 * The recording tap (spec 0023 AC-1): sees every event in `seq` order before the frontend can read
	 * it. `cli` writes the session file from it. Anything it throws is logged once and ignored.
	 */
	readonly record?: (event: AgentEvent) => void;
	/** Compact automatically near the context window (spec 0024 AC-5). On unless `false`. */
	readonly autoCompact?: boolean;
	/** Offer the `task` tool, which runs a subagent (spec 0037). Off unless `true`. */
	readonly subagents?: boolean;
	/**
	 * Decides and asks for this session's calls in its place (spec 0040). A subagent gets its parent's,
	 * so its asks reach you through the parent and follow the parent's mode, rules and session allows.
	 */
	readonly permissionGate?: PermissionGate;
}

/** How a call's permission came out: run it, or the outcome that stands in for it (`stop` ends the turn). */
export type GateResult =
	| { readonly kind: "allow" }
	| {
			readonly kind: "refuse";
			readonly outcome: ToolOutcome;
			readonly stop: boolean;
	  };

/** Decides one call and asks you when the decision is `ask` (spec 0040). */
export type PermissionGate = (
	call: ToolCallBlock,
	request: PermissionRequest,
	signal: AbortSignal,
) => Promise<GateResult>;

/** What `restore` seeds a session with: the folded context and to do list of a saved session. */
export interface RestoreInput {
	readonly messages: readonly Message[];
	readonly todos: readonly TodoItem[];
}

/** A model ready to call: its provider (already wrapped) and what pk knows about it. */
export interface ResolvedModel {
	readonly provider: Provider;
	readonly info?: ModelInfo;
}

/** The model for each role right now. */
export interface SessionModels {
	readonly main: ModelRef;
	readonly summarize?: ModelRef;
	readonly subagent?: ModelRef;
	readonly review?: ModelRef;
}

/**
 * A tool's target as permission rules see it (spec 0009 AC-2): a path resolved lexically against the
 * project root, shown relative inside it and absolute outside it. Pure.
 */
export function permissionTargetOf(
	target: ToolTarget | undefined,
	projectRoot: string,
): PermissionTarget | undefined {
	if (target === undefined) return undefined;
	switch (target.type) {
		case "command":
		case "url":
			return target;
		case "path": {
			const full = resolve(projectRoot, target.path);
			const rel = relative(projectRoot, full);
			const outside = rel === ".." || rel.startsWith("../") || isAbsolute(rel);
			return {
				type: "path",
				path: outside ? full : rel === "" ? "." : rel,
				outside,
			};
		}
		default: {
			const _exhaustive: never = target;
			return _exhaustive;
		}
	}
}

/**
 * One conversation with the model. Satisfies the screen's `TuiSession` port, plus `close()`, and a
 * read only view of its conversation and read ledger.
 */
export interface AgentSession {
	/** Every event, in order, for exactly one reader. Ends after `close()`. */
	readonly events: AsyncIterable<AgentEvent>;
	/**
	 * Runs your prompt as a turn, or queues it while a turn runs. Empty prompts are ignored. Pending
	 * attachments go with it, unless the main model takes no images (spec 0038 AC-3).
	 */
	submit(text: string): void;
	/**
	 * Adds an image to your next prompt (spec 0038 AC-2). Returns a warning when the main model takes
	 * no images, or a refusal past the count limit.
	 */
	attach(
		attachment: Attachment,
	):
		| { readonly ok: true; readonly warning?: string }
		| { readonly ok: false; readonly error: string };
	/** The images waiting for your next prompt. */
	readonly attachments: readonly Attachment[];
	/** Drops every pending image; returns how many there were. */
	clearAttachments(): number;
	/** Answers the pending permission request. A stale or unknown `requestId` is ignored. */
	respond(requestId: RequestId, answer: PermissionAnswer): void;
	/**
	 * Changes the permission mode at once and emits `mode_change` (spec 0006 AC-9). The same mode, a
	 * call after `close()`, or `skip_all` without the skip flag does nothing. A pending permission
	 * request is decided again under the new mode.
	 */
	setMode(mode: PermissionMode): void;
	/** The permission mode right now, changed synchronously by `setMode`. */
	readonly mode: PermissionMode;
	/** Stops the running turn and drops the queue. Does nothing while idle. */
	interrupt(): void;
	/** Ends the running turn, drops the queue silently and ends `events`. Safe to call twice. */
	close(): Promise<void>;
	/** The conversation so far. */
	readonly conversation: readonly Message[];
	/** Real path to the latest `FileStamp` of each file read this session. */
	readonly ledger: ReadonlyMap<string, FileStamp>;
	/** The visible to do list (spec 0011). */
	readonly todos: readonly TodoItem[];
	/**
	 * Sets the model for a role between turns (spec 0020 AC-1): `false` while a turn runs, after
	 * `close()`, or for `main` with no resolver. Emits `model_change`. A resolver error is thrown and
	 * nothing changes.
	 */
	setModel(role: ModelRole, ref: ModelRef): boolean;
	/** The model for each role right now. */
	readonly models: SessionModels;
	/**
	 * Sets the main model's effort for this run, at any time (spec 0045 AC-7): the call in flight
	 * keeps its value and the next request uses the new one. `scope` says whether `cli` saved it
	 * (`saved`), it is for this session only (`session`), or the vendor default is wanted (`default`,
	 * with no level). Emits `effort_change`. `false` after `close()`.
	 */
	setEffort(
		level: EffortLevel | undefined,
		scope: "saved" | "session" | "default",
	): boolean;
	/** The main model's effort now and its support (spec 0045 AC-7). */
	readonly effort: SessionEffort;
	/** Every model call of this session by model, kept across `clear()` (spec 0021 AC-2). */
	costReport(): CostBreakdown;
	/**
	 * Replaces the conversation with a saved one between turns (spec 0023 AC-2): resets like `clear()`,
	 * then emits a `message` per message and `todo_update` when there are todos. `false` while a turn
	 * runs or after `close()`.
	 */
	restore(input: RestoreInput): boolean;
	/**
	 * Summarizes older messages as its own turn (spec 0024 AC-4): `false` while a turn runs or after
	 * `close()`. Esc interrupts it.
	 */
	compact(focus?: string): boolean;
	/** Emits a `notice` event in order with the rest of the stream (code `pk.notice`). Ignored after close. */
	notify(level: "info" | "warning", text: string): void;
	/**
	 * Starts a fresh conversation (spec 0012 AC-5): history, read ledger, to do list and session
	 * allows reset, then `cleared` is emitted. Returns false, changing nothing, while a turn runs.
	 */
	clear(): boolean;
	/** What fills the model's context right now (spec 0012 AC-8). */
	contextReport(): ContextReport;
	/** Earlier prompts with file changes from them onward, newest first (spec 0032 AC-3). */
	checkpoints(): readonly Checkpoint[];
	/**
	 * Restores the files pk changed since before `turnId`'s prompt (spec 0032 AC-3, AC-4). `false`
	 * while a turn runs, after `close()`, or for an unknown turn.
	 */
	rewindFiles(turnId: TurnId): Promise<RewindResult | false>;
}

/** What a beforeTool hook decided, and any hook warnings (spec 0034 AC-4). */
export interface HookBefore {
	readonly block?: string;
	readonly warnings: readonly string[];
}

/** What afterTool hooks add, and any hook warnings (spec 0034 AC-4). */
export interface HookAfter {
	readonly note?: string;
	readonly warnings: readonly string[];
}

/** The hooks the loop calls (spec 0034 AC-4). `cli` builds it; it never throws. */
export interface HookPort {
	beforeTool(
		call: { readonly tool: string; readonly input: JsonObject },
		signal: AbortSignal,
	): Promise<HookBefore>;
	afterTool(
		call: { readonly tool: string; readonly input: JsonObject },
		result: { readonly isError: boolean; readonly text: string },
		signal: AbortSignal,
	): Promise<HookAfter>;
	/** Fire and forget. */
	turnEnd(reason: string): void;
}

/** A prompt the files can be rewound to (spec 0032 AC-3). */
export interface Checkpoint {
	readonly turnId: TurnId;
	/** The prompt's first line, cut to 80 characters. */
	readonly prompt: string;
	readonly at: string;
	/** Files that would be restored or removed. */
	readonly files: number;
}

/** What a rewind did (spec 0032 AC-3). Paths are as tools wrote them. */
export interface RewindResult {
	readonly restored: readonly string[];
	readonly removed: readonly string[];
	/** Changed outside pk since pk last wrote them: left alone. */
	readonly conflicts: readonly string[];
	/** Too large, or past the journal's memory: left alone. */
	readonly unrecorded: readonly string[];
}

/** One row of the context report: what part of the model's input, and its size in characters. */
export interface ContextRow {
	readonly label: string;
	readonly chars: number;
}

/** What fills the model's context window right now (spec 0012 AC-8). */
export interface ContextReport {
	readonly model: ModelRef;
	/** The parts of every request, in order: system prompt, tool definitions, messages. */
	readonly rows: readonly ContextRow[];
	readonly messageCount: number;
	/** All rows' characters divided by 4, rounded up. */
	readonly estimatedTokens: number;
	/** The model's real context window in tokens; absent when pk only has the stand in default. */
	readonly contextWindow?: number;
	/** Input tokens (cached included) the provider reported for the last call, when any. */
	readonly lastInputTokens?: number;
	/** The memory tiers (short term window, rolling summary, long term notes). */
	readonly memory?: MemoryReport;
}

/** What each memory tier holds right now. */
export interface MemoryReport {
	/** Long term notes in the index. */
	readonly notes: number;
	/** Turns in the conversation. */
	readonly turns: number;
	/** Turns sent verbatim (short term window). */
	readonly keptTurns: number;
	/** The sliding window is clearing old tool output. */
	readonly sliding: boolean;
	/** Tool results cleared from the last request. */
	readonly clearedResults: number;
	/** Tokens the clearing saved on the last request (estimated). */
	readonly savedTokens: number;
	/** Rolling summaries made since the conversation started. */
	readonly compactions: number;
	/** The conversation starts with a summary message. */
	readonly summarized: boolean;
}

/** An `AgentEvent` without its envelope, which `emit` adds. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
	? Omit<T, K>
	: never;
type EventBody = DistributiveOmit<AgentEvent, "seq" | "at" | "agentId">;

/** How a turn ended. */
interface TurnEnd {
	readonly reason: TurnEndReason;
	readonly error?: TurnError;
}

/** The reply being streamed: its id and the calls whose `tool_call_start` was emitted. */
interface Streaming {
	readonly messageId: MessageId;
	readonly started: readonly CallId[];
}

/** What a permission wait resolved with: your answer, or a mode change that settled it. */
type Waited =
	| { readonly kind: "answer"; readonly answer: PermissionAnswer }
	| { readonly kind: "mode_allow"; readonly mode: PermissionMode }
	| { readonly kind: "mode_block" }
	/** Another answer allowed this key for the session (spec 0040: one "always" covers sibling asks). */
	| { readonly kind: "session_allow" };

/** One call's result. `stop` is true only for a plain deny, which ends the turn (spec 0006 AC-5). */
interface CallRun {
	readonly result: ToolResultBlock;
	readonly durationMs: number;
	readonly stop: boolean;
	/** A new to do list from the call's outcome (spec 0011). */
	readonly todos?: readonly TodoItem[];
}

/** What a race between a tool run and the turn's abort came to. */
type Settled<T> =
	| { readonly kind: "done"; readonly value: T }
	| { readonly kind: "threw"; readonly error: unknown }
	| { readonly kind: "aborted" };

/** Resolves with the promise's outcome, or `aborted` if the signal aborts first. */
function settle<T>(
	promise: Promise<T>,
	signal: AbortSignal,
): Promise<Settled<T>> {
	return new Promise((resolve) => {
		const onAbort = () => resolve({ kind: "aborted" });
		if (signal.aborted) onAbort();
		else signal.addEventListener("abort", onAbort, { once: true });
		void promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve({ kind: "done", value });
			},
			(error: unknown) => {
				signal.removeEventListener("abort", onAbort);
				resolve({ kind: "threw", error });
			},
		);
	});
}

/** The ledger with `stamps` folded in, last read wins. Pure. */
export function foldStamps(
	ledger: ReadonlyMap<string, FileStamp>,
	stamps: readonly FileStamp[],
): ReadonlyMap<string, FileStamp> {
	if (stamps.length === 0) return ledger;
	return new Map([
		...ledger,
		...stamps.map((s): [string, FileStamp] => [s.path, s]),
	]);
}

/**
 * Splits a reply's calls into the groups that run together (spec 0040): each run of adjacent `task`
 * calls is one group, every other call a group of its own. Order is kept. Pure.
 */
export function callBatches(
	calls: readonly ToolCallBlock[],
): readonly (readonly ToolCallBlock[])[] {
	// Local arrays only, built here and returned; nothing outside is changed.
	const batches: ToolCallBlock[][] = [];
	for (const call of calls) {
		const last = batches.at(-1);
		if (
			call.name === TASK_TOOL_NAME &&
			last !== undefined &&
			last[0]?.name === TASK_TOOL_NAME
		)
			last.push(call);
		else batches.push([call]);
	}
	return batches;
}

/** True when two to do lists hold the same items in the same order. Pure. */
export function sameTodos(
	a: readonly TodoItem[],
	b: readonly TodoItem[],
): boolean {
	return (
		a.length === b.length &&
		a.every(
			(item, i) =>
				item.content === b[i]?.content && item.status === b[i]?.status,
		)
	);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function errorStack(error: unknown): string | undefined {
	return error instanceof Error ? error.stack : undefined;
}

/**
 * Builds a session (spec 0005). Each turn streams the conversation to the model, runs the calls in
 * the reply one at a time, except adjacent `task` calls, which run together (spec 0040), asking
 * `decide` first, sends the results back, and repeats until the
 * model is done, you interrupt, you deny a call plainly, or `maxTurns` model calls were made.
 * Building replies and results are pure functions; this is the shell around them. Throws
 * `agent.duplicate_tool` or `agent.invalid_mode` for a wiring bug.
 */
export function createAgentSession(deps: AgentDeps): AgentSession {
	if (deps.mode === "skip_all" && !deps.skipAllAvailable) {
		throw new AgentError(
			"agent.invalid_mode",
			"The skip_all mode needs skipAllAvailable, which only --dangerously-skip-permissions gives.",
		);
	}
	// spec 0037 AC-1: the task tool, whose runs are wired below once the session state exists.
	const taskTool = createTaskTool((input, signal, callId) =>
		runSubagent(input, signal, callId),
	);
	// spec 0043 AC-4: the plan approval tool, wired below once the session state exists.
	const exitPlanTool = createExitPlanTool((plan, signal, callId) =>
		approvePlan(plan, signal, callId),
	);
	const tools: readonly Tool[] =
		deps.subagents === true ? [...deps.tools, taskTool] : deps.tools;
	// A session whose permissions another session decides (a subagent) never approves plans.
	const planTools: readonly Tool[] =
		deps.permissionGate === undefined ? [exitPlanTool] : [];
	const toolNames = tools.map((t) => t.definition.name);
	const allNames = [...tools, ...planTools].map((t) => t.definition.name);
	const duplicate = allNames.find((name, i) => allNames.indexOf(name) !== i);
	if (duplicate !== undefined) {
		throw new AgentError(
			"agent.duplicate_tool",
			`Two tools are named "${duplicate}". Tool names must be unique.`,
		);
	}
	const toolsByName: ReadonlyMap<string, Tool> = new Map(
		[...tools, ...planTools].map((t) => [t.definition.name, t]),
	);
	const definitions = tools.map((t) => t.definition);
	/** The tools offered in plan mode: every tool plus `exit_plan_mode` (spec 0043). */
	const planDefinitions = [
		...definitions,
		...planTools.map((t) => t.definition),
	];
	const promptVersion = deps.promptVersion ?? LATEST_PROMPT_VERSION;
	const base = systemPrompt(promptVersion, {
		projectRoot: deps.projectRoot,
		today: deps.today,
		toolNames,
	});
	const instructions =
		deps.context === undefined ? "" : instructionsSection(deps.context.files);
	const environment =
		deps.context === undefined
			? ""
			: environmentSection(deps.context.environment);
	const memoryText =
		deps.memory === undefined ? "" : memorySection(deps.memory.notes);
	const system = [base, environment, instructions, memoryText]
		.filter((part) => part !== "")
		.join("\n\n");
	/** The main model, its provider and facts: replaced as a whole by `setModel` between turns. */
	let current: {
		readonly model: ModelRef;
		readonly provider: Provider;
		readonly info: ModelInfo | undefined;
	} = { model: deps.model, provider: deps.provider, info: deps.modelInfo };
	/** The main model's window as screens show it: only a real one, never the stand in default. */
	const shownWindow = (info: ModelInfo | undefined): number | undefined =>
		info?.known === true ? info.contextWindow : undefined;
	/**
	 * Facts that arrive after start (a provider's model list fetched behind the screen): the main
	 * model takes them before its next call, and a changed window is announced with `model_change`.
	 */
	const refreshInfo = (): void => {
		if (current.info === undefined) return;
		const fresh = deps.priceInfo?.(current.model);
		if (fresh === undefined) return;
		const before = shownWindow(current.info);
		current = { ...current, info: fresh };
		const after = shownWindow(fresh);
		if (after === before) return;
		emit({
			type: "model_change",
			role: "main",
			model: current.model,
			...(after === undefined ? {} : { contextWindow: after }),
		});
	};
	let roles: Omit<SessionModels, "main"> = deps.roles ?? {};
	/** Effort picked in this run, by `"provider/model"` (spec 0045 AC-6). */
	let effortPicks: ReadonlyMap<string, EffortChoice> = new Map();
	/** Effort notices already shown, by model and level (spec 0045 AC-8). */
	let effortNoticed: ReadonlySet<string> = new Set();
	const log = deps.logger;
	const channel: Channel<AgentEvent> = createChannel();

	// Session state. Every field is replaced, never changed in place.
	let seq = 0;
	let conversation: readonly Message[] = [];
	let queue: readonly {
		readonly text: string;
		readonly images: readonly ImageBlock[];
	}[] = [];
	let attachments: readonly Attachment[] = [];
	/** The last turn was interrupted: the next user message starts with the note (spec 0014 AC-6). */
	let noteNext = false;
	/** Files were rewound: the next user message starts with the note (spec 0032 AC-4). */
	let rewindNext = false;
	let journal: readonly JournalEntry[] = [];
	let unrecordedWrites: readonly UnrecordedWrite[] = [];
	let prompts: readonly { turnId: TurnId; prompt: string; at: string }[] = [];
	let ledger: ReadonlyMap<string, FileStamp> = new Map();
	let sessionAllows: ReadonlySet<string> = new Set();
	/** Auto mode's block counts (spec 0043). */
	let auto: AutoState = AUTO_START;
	let todos: readonly TodoItem[] = deps.todos ?? [];
	let lastInputTokens: number | undefined;
	/** Short term memory: once on, old tool output stays cleared until the conversation resets. */
	let windowSliding = false;
	let lastEdit: {
		cleared: number;
		savedChars: number;
		keptTurns: number;
		turns: number;
	} = {
		cleared: 0,
		savedChars: 0,
		keptTurns: 0,
		turns: 0,
	};
	let compactions = 0;
	let calls: readonly CostCall[] = [];
	let mode: PermissionMode = deps.mode;
	const rules = deps.rules ?? EMPTY_RULES;
	let running:
		| { readonly turnId: TurnId; readonly controller: AbortController }
		| undefined;
	/** Asks waiting for your answer, by request: several when subagents run side by side (spec 0040). */
	let pending: ReadonlyMap<
		RequestId,
		{
			readonly request: PermissionRequest;
			readonly resolve: (waited: Waited) => void;
			/** A plan approval (spec 0043): only your answer settles it, never a mode change. */
			readonly fixed?: true;
		}
	> = new Map();
	const withoutPending = (requestId: RequestId): void => {
		if (!pending.has(requestId)) return;
		pending = new Map([...pending].filter(([id]) => id !== requestId));
	};
	let turnDone: Promise<void> = Promise.resolve();
	let closed = false;
	let closing: Promise<void> | undefined;

	const iso = (): string => new Date(deps.now()).toISOString();

	let tapFailed = false;
	const emit = (body: EventBody, agentId: AgentId = MAIN_AGENT_ID): void => {
		const event: AgentEvent = {
			...body,
			seq,
			at: iso(),
			agentId,
		};
		seq += 1;
		if (deps.record !== undefined) {
			try {
				deps.record(event);
			} catch (error) {
				if (!tapFailed) {
					tapFailed = true;
					log.warn("recording tap failed", { error: errorMessage(error) });
				}
			}
		}
		channel.push(event);
	};

	for (const notice of deps.notices) emit({ type: "notice", ...notice });

	/** The main model's wanted effort, and what will be sent for it (spec 0045 AC-6). */
	const effortNow = (): {
		readonly wanted: EffortChoice;
		readonly level?: EffortLevel;
		readonly notice?: { readonly key: string; readonly text: string };
	} => {
		const wanted = wantedEffort(
			effortPicks.get(formatModelRef(current.model)),
			deps.effortFor?.(current.model),
		);
		return {
			wanted,
			...effectiveEffort(current.model, wanted, effortSupportNow()),
		};
	};
	/**
	 * The main model's effort support now (spec 0045 AC-2): the fresh facts when `cli` gives them, so a
	 * live list that arrives after start counts without a restart, else the facts from start.
	 */
	const effortSupportNow = () => {
		const fresh = deps.priceInfo?.(current.model);
		return fresh === undefined ? current.info?.effort : fresh.effort;
	};
	/** The level the last `effort_change` announced, so a change in support is announced again. */
	let effortAnnounced: EffortLevel | undefined;
	/** Emits `effort_change` and, once per model and level, the clamp or unsupported notice. */
	const announceEffort = (): void => {
		const now = effortNow();
		effortAnnounced = now.level;
		emit({
			type: "effort_change",
			...(now.level === undefined ? {} : { effort: now.level }),
			scope: now.wanted.scope,
			model: current.model,
		});
		if (now.notice !== undefined && !effortNoticed.has(now.notice.key)) {
			effortNoticed = new Set([...effortNoticed, now.notice.key]);
			emit({
				type: "notice",
				level: "info",
				code: "agent.effort_adjusted",
				text: now.notice.text,
			});
		}
	};
	if (effortNow().wanted.level !== undefined) announceEffort();

	/** Starts a fresh conversation (spec 0012 AC-5); `false` while a turn runs or after close. */
	const clearNow = (): boolean => {
		if (closed || running !== undefined) return false;
		conversation = [];
		ledger = new Map();
		todos = [];
		sessionAllows = new Set();
		lastInputTokens = undefined;
		windowSliding = false;
		compactions = 0;
		noteNext = false;
		emit({ type: "cleared" });
		log.info("conversation cleared");
		return true;
	};

	const append = (message: Message): void => {
		conversation = [...conversation, message];
		emit({ type: "message", message });
	};

	/** Emits each result's `tool_result` event, then the one results message. */
	const appendResults = (results: readonly ToolResultBlock[]): void => {
		if (results.length === 0) return;
		append({
			id: deps.newId("msg"),
			role: "user",
			at: iso(),
			content: results,
		});
	};

	const onRetry = (info: RetryInfo): void =>
		emit({
			type: "notice",
			level: "warning",
			code: "provider.retrying",
			text: retryNoticeText(info),
		});

	/** Waits for `respond` or a settling `setMode`, or `undefined` when the turn aborts first. */
	const waitForAnswer = (
		requestId: RequestId,
		request: PermissionRequest,
		signal: AbortSignal,
		fixed = false,
	): Promise<Waited | undefined> =>
		new Promise((resolve) => {
			if (signal.aborted) {
				resolve(undefined);
				return;
			}
			const onAbort = () => {
				withoutPending(requestId);
				resolve(undefined);
			};
			signal.addEventListener("abort", onAbort, { once: true });
			pending = new Map([
				...pending,
				[
					requestId,
					{
						request,
						resolve: (waited: Waited) => {
							signal.removeEventListener("abort", onAbort);
							resolve(waited);
						},
						...(fixed ? { fixed: true as const } : {}),
					},
				],
			]);
		});

	/**
	 * Decides a call under this session's mode, rules and session allows, and asks you when the answer
	 * is `ask` (spec 0006, 0009). A subagent's calls come here too (spec 0040), tagged with its `agentId`
	 * and the task it runs under, so its asks show on your screen like the main agent's.
	 */
	const gate = async (
		call: ToolCallBlock,
		request: PermissionRequest,
		signal: AbortSignal,
		from:
			| { readonly agentId: AgentId; readonly via: SubagentRef }
			| undefined = undefined,
	): Promise<GateResult> => {
		const agentId = from?.agentId ?? MAIN_AGENT_ID;
		const refuse = (text: string, stop = false): GateResult => ({
			kind: "refuse",
			outcome: errorOutcome(text),
			stop,
		});
		const decision = decide(request, { mode, sessionAllows, rules });
		let askReason: AskReason | undefined =
			decision.decision === "ask" || decision.decision === "review"
				? decision.reason
				: undefined;
		switch (decision.decision) {
			case "allow":
				return { kind: "allow" };
			case "review": {
				// spec 0043: a paused auto mode asks you; otherwise the reviewer model decides.
				if (autoPaused(auto)) {
					askReason = "auto_paused";
					break;
				}
				const verdict = await review(
					call,
					request,
					decision.reason,
					from?.via.description,
					signal,
				);
				if (signal.aborted) return refuse(INTERRUPTED_BEFORE_TEXT);
				const blocked = verdict.verdict === "block";
				const wasPaused = autoPaused(auto);
				auto = afterVerdict(auto, blocked);
				log.info("auto mode review", {
					agentId,
					tool: call.name,
					callId: call.id,
					verdict: verdict.verdict,
				});
				if (!blocked) return { kind: "allow" };
				emit(
					{
						type: "notice",
						level: "warning",
						code: "permissions.auto_blocked",
						text: `auto mode blocked ${call.name}: ${verdict.reason}`,
					},
					agentId,
				);
				if (!wasPaused && autoPaused(auto)) {
					emit({
						type: "notice",
						level: "warning",
						code: "permissions.auto_paused",
						text: AUTO_PAUSED_TEXT,
					});
				}
				return refuse(autoBlockedText(verdict.reason));
			}
			case "block":
				log.info("tool call blocked", {
					agentId,
					tool: call.name,
					callId: call.id,
					reason: decision.reason,
				});
				return refuse(
					decision.reason === "deny_rule"
						? denyRuleText(decision.rule ?? call.name)
						: PLAN_BLOCKED_RESULT_TEXT,
				);
			case "ask":
				break;
			default: {
				const _exhaustive: never = decision;
				return _exhaustive;
			}
		}
		const requestId = deps.newId("req");
		emit(
			{
				type: "permission_request",
				requestId,
				call,
				kind: request.kind,
				...(askReason === undefined ? {} : { reason: askReason }),
				...(from === undefined ? {} : { via: from.via }),
			},
			agentId,
		);
		const waited = await waitForAnswer(requestId, request, signal);
		if (waited === undefined || signal.aborted) {
			return refuse(INTERRUPTED_BEFORE_TEXT);
		}
		switch (waited.kind) {
			case "mode_block":
				return refuse(PLAN_BLOCKED_RESULT_TEXT);
			case "session_allow":
				return { kind: "allow" };
			case "mode_allow":
				emit(
					{
						type: "notice",
						level: "info",
						code: "permissions.allowed_by_mode",
						text: `allowed by ${modeWords(waited.mode)} mode`,
					},
					agentId,
				);
				log.info("tool call allowed by mode", {
					agentId,
					tool: call.name,
					callId: call.id,
					mode: waited.mode,
				});
				return { kind: "allow" };
			case "answer": {
				const { answer } = waited;
				switch (answer.decision) {
					case "deny":
						return refuse(deniedText(answer), denyNote(answer) === undefined);
					case "allow_session":
						resumeAuto(askReason);
						allowForSession(request.key);
						return { kind: "allow" };
					case "allow_once":
						resumeAuto(askReason);
						return { kind: "allow" };
					default: {
						const _exhaustive: never = answer;
						return _exhaustive;
					}
				}
			}
			default: {
				const _exhaustive: never = waited;
				return _exhaustive;
			}
		}
	};

	/** Changes the mode and decides every waiting ask again (spec 0006 AC-9). */
	const changeMode = (next: PermissionMode) => {
		if (closed || next === mode) return;
		if (next === "skip_all" && !deps.skipAllAvailable) {
			log.debug("skip_all mode ignored without the skip flag");
			return;
		}
		const from = mode;
		mode = next;
		emit({ type: "mode_change", mode: next });
		log.info("mode change", { from, to: next });
		// Every waiting ask, the subagents' included, is decided again under the new mode.
		for (const [requestId, waiting] of pending) {
			if (waiting.fixed === true) continue;
			const again = decide(waiting.request, {
				mode: next,
				sessionAllows,
				rules,
			});
			switch (again.decision) {
				case "ask":
				// A pending ask stays open when auto mode would review it: you are already deciding.
				case "review":
					break;
				case "allow":
					withoutPending(requestId);
					waiting.resolve({ kind: "mode_allow", mode: next });
					break;
				case "block":
					withoutPending(requestId);
					waiting.resolve({ kind: "mode_block" });
					break;
				default: {
					const _exhaustive: never = again;
					return _exhaustive;
				}
			}
		}
	};

	/**
	 * Shows a plan and waits for your choice (spec 0043 AC-4): approve into auto or manual mode, or keep
	 * planning with a note. Outside plan mode it returns an error the model reads.
	 */
	const approvePlan = async (
		plan: string,
		signal: AbortSignal,
		callId: CallId | undefined,
	): Promise<ToolOutcome> => {
		if (mode !== "plan") {
			return errorOutcome(
				`${EXIT_PLAN_TOOL_NAME} only works in plan mode, and pk is in ${modeWords(mode)} mode. Carry on with the task.`,
			);
		}
		const requestId = deps.newId("req");
		const call: ToolCallBlock = {
			type: "tool_call",
			id: callId ?? deps.newId("call"),
			name: EXIT_PLAN_TOOL_NAME,
			input: { plan },
		};
		const request: PermissionRequest = {
			tool: EXIT_PLAN_TOOL_NAME,
			kind: "read",
			key: EXIT_PLAN_TOOL_NAME,
		};
		emit({
			type: "permission_request",
			requestId,
			call,
			kind: "read",
			reason: "plan_approval",
		});
		const waited = await waitForAnswer(requestId, request, signal, true);
		if (waited === undefined || signal.aborted) {
			return errorOutcome(INTERRUPTED_BEFORE_TEXT);
		}
		if (waited.kind !== "answer") {
			return errorOutcome(keepPlanningText(undefined));
		}
		const choice = planChoice(waited.answer);
		switch (choice.kind) {
			case "approve":
				changeMode(choice.mode);
				log.info("plan approved", { mode: choice.mode });
				return {
					content: [{ type: "text", text: planApprovedText(choice.mode) }],
					isError: false,
				};
			case "keep_planning":
				log.info("plan sent back", { note: choice.note !== undefined });
				return {
					content: [{ type: "text", text: keepPlanningText(choice.note) }],
					isError: false,
				};
			default: {
				const _exhaustive: never = choice;
				return _exhaustive;
			}
		}
	};

	/** Allowing a paused auto mode's ask resumes auto mode (spec 0043). */
	const resumeAuto = (reason: AskReason | undefined): void => {
		if (reason !== "auto_paused" || !autoPaused(auto)) return;
		auto = AUTO_START;
		emit({
			type: "notice",
			level: "info",
			code: "permissions.auto_resumed",
			text: "Auto mode resumed.",
		});
	};

	/** Adds a session allow, and settles every other ask it now covers (spec 0040). */
	const allowForSession = (key: string): void => {
		sessionAllows = new Set([...sessionAllows, key]);
		for (const [requestId, waiting] of pending) {
			if (
				waiting.fixed === true ||
				decide(waiting.request, { mode, sessionAllows, rules }).decision !==
					"allow"
			)
				continue;
			withoutPending(requestId);
			waiting.resolve({ kind: "session_allow" });
		}
	};

	/** Runs one call to its result: checks, permission, the raced run, and the ledger fold. */
	const runCall = async (
		turnId: TurnId,
		call: ToolCallBlock,
		signal: AbortSignal,
	): Promise<CallRun> => {
		const finish = (outcome: ToolOutcome, durationMs = 0, stop = false) => ({
			result: resultBlock(call.id, outcome),
			durationMs,
			stop,
		});
		if (signal.aborted) return finish(errorOutcome(INTERRUPTED_BEFORE_TEXT));
		const tool = toolsByName.get(call.name);
		if (tool === undefined) {
			return finish(errorOutcome(unknownToolText(call.name, toolNames)));
		}
		if (call.inputError !== undefined) {
			return finish(errorOutcome(inputErrorText(call.inputError)));
		}
		const validated = tool.validate(call.input);
		if (!validated.ok) return finish(validated.outcome);

		const kind = tool.definition.kind;
		const target = permissionTargetOf(
			tool.permissionTarget(validated.input),
			deps.projectRoot,
		);
		const request: PermissionRequest = {
			tool: call.name,
			kind,
			key: tool.permissionKey(validated.input),
			...(target === undefined ? {} : { target }),
		};
		const gated = await (deps.permissionGate ?? gate)(call, request, signal);
		if (gated.kind === "refuse") return finish(gated.outcome, 0, gated.stop);

		// spec 0034 AC-4: beforeTool hooks run once the call is allowed, and may block it.
		if (deps.hooks !== undefined) {
			const before = await deps.hooks
				.beforeTool({ tool: call.name, input: call.input }, signal)
				.catch(
					(error: unknown): HookBefore => ({
						warnings: [`A hook failed: ${errorMessage(error)}`],
					}),
				);
			for (const text of before.warnings) {
				emit({ type: "notice", level: "warning", code: "hooks.failed", text });
			}
			if (before.block !== undefined) {
				return finish(errorOutcome(`Blocked by hook: ${before.block}`));
			}
		}
		const afterHooks = async (run: CallRun): Promise<CallRun> => {
			if (deps.hooks === undefined || signal.aborted) return run;
			const text = run.result.content
				.flatMap((b) => (b.type === "text" ? [b.text] : []))
				.join("\n");
			const after = await deps.hooks
				.afterTool(
					{ tool: call.name, input: call.input },
					{ isError: run.result.isError, text },
					signal,
				)
				.catch(
					(error: unknown): HookAfter => ({
						warnings: [`A hook failed: ${errorMessage(error)}`],
					}),
				);
			for (const warning of after.warnings) {
				emit({
					type: "notice",
					level: "warning",
					code: "hooks.failed",
					text: warning,
				});
			}
			return after.note === undefined
				? run
				: {
						...run,
						result: {
							...run.result,
							content: [
								...run.result.content,
								{ type: "text", text: `[hook: ${after.note}]` },
							],
						},
					};
		};
		emit({ type: "tool_run_start", callId: call.id });
		const startedAt = deps.now();
		const settled = await settle(
			tool.execute(validated.input, {
				signal,
				projectRoot: deps.projectRoot,
				fs: journalFs(
					deps.fs,
					turnId,
					(entry) => {
						const trimmed = trimJournal([...journal, entry]);
						journal = trimmed.kept;
						unrecordedWrites = [...unrecordedWrites, ...trimmed.dropped];
					},
					(write) => {
						unrecordedWrites = [...unrecordedWrites, write];
					},
				),
				ledger,
				callId: call.id,
			}),
			signal,
		);
		const durationMs = Math.max(0, Math.floor(deps.now() - startedAt));
		log.debug("tool run", {
			turnId,
			tool: call.name,
			callId: call.id,
			durationMs,
		});
		switch (settled.kind) {
			case "aborted":
				return finish(errorOutcome(INTERRUPTED_DURING_TEXT), durationMs);
			case "threw": {
				const { error } = settled;
				if (isPkError(error)) {
					return afterHooks(finish(errorOutcome(error.message), durationMs));
				}
				log.error("tool failed unexpectedly", {
					turnId,
					tool: call.name,
					error: errorMessage(error),
					stack: errorStack(error),
				});
				return afterHooks(
					finish(
						errorOutcome(unexpectedText(call.name, errorMessage(error))),
						durationMs,
					),
				);
			}
			case "done": {
				const outcome = settled.value;
				if (!outcome.isError) ledger = foldStamps(ledger, outcome.stamps ?? []);
				const run = await afterHooks(finish(outcome, durationMs));
				return !outcome.isError && outcome.todos !== undefined
					? { ...run, todos: outcome.todos }
					: run;
			}
			default: {
				const _exhaustive: never = settled;
				return _exhaustive;
			}
		}
	};

	const assistant = (
		id: MessageId,
		stopReason: StopReason,
		content: readonly AssistantContentBlock[],
	): AssistantMessage => ({
		id,
		role: "assistant",
		at: iso(),
		model: current.model,
		stopReason,
		content,
	});

	type Priced = {
		readonly model: ModelRef;
		readonly info: ModelInfo | undefined;
	};

	const costOf = (usage: NonNullable<ReplyFold["usage"]>, by: Priced): Cost => {
		if (usage.providerCostMicroUsd !== undefined) {
			return { source: "provider", microUsd: usage.providerCostMicroUsd };
		}
		const fresh = deps.priceInfo?.(by.model);
		const info = fresh?.prices !== undefined ? fresh : by.info;
		const microUsd =
			info === undefined
				? undefined
				: priceUsage(pricesFor(by.model, info, usage.usage), usage.usage);
		return microUsd === undefined
			? { source: "unknown" }
			: { source: "catalog", microUsd };
	};

	/** Emits a call's `usage`; only a main model call updates `lastInputTokens`. */
	const emitUsage = (
		usage: NonNullable<ReplyFold["usage"]>,
		by: Priced = current,
	): void => {
		if (by === current) {
			lastInputTokens =
				usage.usage.inputTokens +
				usage.usage.cacheReadTokens +
				usage.usage.cacheWriteTokens;
		}
		const call: CostCall = {
			model: by.model,
			usage: usage.usage,
			cost: costOf(usage, by),
		};
		calls = [...calls, call];
		emit({ type: "usage", ...call });
		try {
			deps.onUsage?.(call);
		} catch (error) {
			log.warn("usage callback failed", { error: errorMessage(error) });
		}
	};

	/** Emits the screen event for one stream event, if it has one. Returns the started calls. */
	const emitStreamEvent = (
		event: ProviderStreamEvent,
		streaming: Streaming,
	): Streaming => {
		const { messageId } = streaming;
		switch (event.type) {
			case "text_delta":
				emit({ type: "text_delta", messageId, text: event.text });
				return streaming;
			case "reasoning_delta":
				emit({ type: "reasoning_delta", messageId, text: event.text });
				return streaming;
			case "tool_call_start":
				emit({
					type: "tool_call_start",
					messageId,
					callId: event.callId,
					name: event.name,
				});
				return { ...streaming, started: [...streaming.started, event.callId] };
			case "reasoning_replay":
			case "tool_call_delta":
			case "tool_call_end":
			case "usage":
			case "stop":
				return streaming;
			default: {
				const _exhaustive: never = event;
				return _exhaustive;
			}
		}
	};

	/** Every synthetic result for these calls, each emitted, then the results message. */
	const closeCalls = (calls: readonly ToolCallBlock[], text: string): void => {
		const results = calls.map((call) =>
			resultBlock(call.id, errorOutcome(text)),
		);
		for (const result of results)
			emit({ type: "tool_result", result, durationMs: 0 });
		appendResults(results);
	};

	/** Counts a subagent's model call toward this session (spec 0037 AC-4). */
	const recordChildCall = (call: CostCall, agentId: AgentId): void => {
		calls = [...calls, call];
		emit({ type: "usage", ...call }, agentId);
		try {
			deps.onUsage?.(call);
		} catch (error) {
			log.warn("usage callback failed", { error: errorMessage(error) });
		}
	};

	/** The subagent model: the `subagent` role when it resolves, else the main model (AC-2). */
	const subagentModel = (): typeof current => {
		const ref = roles.subagent;
		if (ref === undefined || deps.resolveModel === undefined) return current;
		try {
			const resolved = deps.resolveModel(ref);
			return { model: ref, provider: resolved.provider, info: resolved.info };
		} catch (error) {
			log.warn("subagent model unavailable", { error: errorMessage(error) });
			return current;
		}
	};

	/**
	 * Runs one task on a fresh child session (spec 0037 AC-2 to AC-5): the parent's tools but `task`
	 * and `todo_write`, the parent's mode and rules, asks denied, usage counted here.
	 */
	const runSubagent = async (
		input: TaskInput,
		signal: AbortSignal,
		callId: CallId | undefined,
	): Promise<ToolOutcome> => {
		const by = subagentModel();
		const agentId = deps.newId("agent");
		const via: SubagentRef = {
			callId: callId ?? deps.newId("call"),
			description: input.description,
		};
		const child = createAgentSession({
			provider: by.provider,
			model: by.model,
			...(by.info === undefined ? {} : { modelInfo: by.info }),
			...(deps.priceInfo === undefined ? {} : { priceInfo: deps.priceInfo }),
			tools: deps.tools.filter((t) => t.definition.name !== "todo_write"),
			fs: deps.fs,
			...(deps.hooks === undefined ? {} : { hooks: deps.hooks }),
			projectRoot: deps.projectRoot,
			today: deps.today,
			maxTurns: Math.min(deps.maxTurns, SUBAGENT_MAX_TURNS),
			newId: deps.newId,
			now: deps.now,
			logger: log,
			mode,
			skipAllAvailable: deps.skipAllAvailable,
			notices: [],
			rules,
			...(deps.promptVersion === undefined
				? {}
				: { promptVersion: deps.promptVersion }),
			...(deps.context === undefined ? {} : { context: deps.context }),
			onUsage: (call) => recordChildCall(call, agentId),
			autoCompact: true,
			// spec 0040: the child asks through this session, so its asks reach your screen.
			permissionGate: (call, request, childSignal) =>
				gate(call, request, childSignal, { agentId, via }),
		});
		log.info("subagent started", {
			model: `${by.model.provider}/${by.model.model}`,
		});
		const done = await driveSubagent(
			child,
			input.prompt,
			signal,
			(call, toolCalls) =>
				emit({ type: "subagent_step", via, call, toolCalls }, agentId),
		);
		log.info("subagent ended", {
			reason: done.reason,
			toolCalls: done.toolCalls,
		});
		return taskOutcome(
			input.description,
			done.reason,
			done.summary,
			done.toolCalls,
		);
	};

	/** The model that writes summaries: the `summarize` role when it resolves, else the main model. */
	const summarizer = (): typeof current => {
		const ref = roles.summarize;
		if (ref === undefined || deps.resolveModel === undefined) return current;
		try {
			const resolved = deps.resolveModel(ref);
			return { model: ref, provider: resolved.provider, info: resolved.info };
		} catch (error) {
			log.warn("summarize model unavailable", { error: errorMessage(error) });
			return current;
		}
	};

	/** The model that reviews calls in auto mode: the `review` role when it resolves, else the main model. */
	const reviewer = (): typeof current => {
		const ref = roles.review;
		if (ref === undefined || deps.resolveModel === undefined) return current;
		try {
			const resolved = deps.resolveModel(ref);
			return { model: ref, provider: resolved.provider, info: resolved.info };
		} catch (error) {
			log.warn("review model unavailable", { error: errorMessage(error) });
			return current;
		}
	};

	/**
	 * Asks the reviewer model about one call (spec 0043): one real model call with no tools. Any
	 * failure, or a reply without a clear verdict, is a block whose reason says what went wrong.
	 */
	const review = async (
		call: ToolCallBlock,
		request: PermissionRequest,
		reason: AskReason | undefined,
		via: string | undefined,
		signal: AbortSignal,
	): Promise<Verdict> => {
		const by = reviewer();
		const prompt = reviewPrompt({
			conversation,
			instructions,
			call,
			request,
			...(reason === undefined ? {} : { reason }),
			...(via === undefined ? {} : { via }),
		});
		let fold = EMPTY_FOLD;
		try {
			for await (const event of by.provider.stream(
				{
					model: by.model,
					system: REVIEW_SYSTEM,
					messages: [
						{
							id: deps.newId("msg"),
							role: "user",
							at: iso(),
							content: [{ type: "text", text: prompt }],
						},
					],
					tools: [],
					maxOutputTokens: Math.min(
						REVIEW_MAX_OUTPUT_TOKENS,
						by.info?.maxOutput ?? REVIEW_MAX_OUTPUT_TOKENS,
					),
				},
				{ signal, onRetry },
			)) {
				if (signal.aborted) break;
				fold = foldEvent(fold, event);
			}
		} catch (error) {
			const why = isProviderError(error)
				? redact(error.message)
				: errorMessage(error);
			log.warn("auto mode review failed", { error: why });
			return {
				verdict: "block",
				reason: `the safety review could not run (${why})`,
			};
		}
		if (fold.usage !== undefined) emitUsage(fold.usage, by);
		const text = replyBlocks(fold, { api: by.provider.api, model: by.model })
			.flatMap((block) => (block.type === "text" ? [block.text] : []))
			.join("")
			.trim();
		return (
			parseVerdict(text) ?? {
				verdict: "block",
				reason: "the safety review gave no clear answer",
			}
		);
	};

	/**
	 * Replaces older messages with a summary (spec 0024 AC-2, AC-3). `all` replaces everything. Returns
	 * whether it compacted; on failure the conversation is unchanged and a warning notice says why.
	 */
	const compactNow = async (
		signal: AbortSignal,
		trigger: "manual" | "auto",
		options: { readonly focus?: string; readonly all?: boolean } = {},
	): Promise<boolean> => {
		const planned = planCompaction(conversation);
		const plan =
			options.all === true && conversation.length > 0
				? { replaced: conversation, tail: [] }
				: planned;
		const last = plan?.replaced.at(-1);
		if (plan === undefined || last === undefined) {
			if (trigger === "manual") {
				emit({
					type: "notice",
					level: "info",
					code: "agent.nothing_to_compact",
					text: "Nothing to compact yet.",
				});
			}
			return false;
		}
		const by = summarizer();
		const messages = [
			...repairConversation(plan.replaced, {
				newId: deps.newId,
				closePendingTail: true,
			}).messages,
			summaryRequestMessage(deps.newId("msg"), iso(), options.focus),
		];
		let fold = EMPTY_FOLD;
		try {
			for await (const event of by.provider.stream(
				{
					model: by.model,
					system: SUMMARY_SYSTEM,
					messages,
					tools: [],
					...(by.info === undefined
						? {}
						: { maxOutputTokens: by.info.maxOutput }),
				},
				{ signal, onRetry },
			)) {
				if (signal.aborted) break;
				fold = foldEvent(fold, event);
			}
		} catch (error) {
			const why = isProviderError(error)
				? redact(error.message)
				: errorMessage(error);
			log.warn("compaction failed", { error: why });
			emit({
				type: "notice",
				level: "warning",
				code: "agent.compaction_failed",
				text: `Could not compact the conversation: ${why}`,
			});
			return false;
		}
		if (fold.usage !== undefined) emitUsage(fold.usage, by);
		if (signal.aborted) return false;
		const text = replyBlocks(fold, { api: by.provider.api, model: by.model })
			.flatMap((block) => (block.type === "text" ? [block.text] : []))
			.join("")
			.trim();
		if (text === "") {
			emit({
				type: "notice",
				level: "warning",
				code: "agent.compaction_failed",
				text: "Could not compact the conversation: the summary was empty.",
			});
			return false;
		}
		const summary = summaryMessage(deps.newId("msg"), iso(), text);
		conversation = [summary, ...plan.tail];
		lastInputTokens = undefined;
		windowSliding = false;
		compactions += 1;
		emit({
			type: "compaction",
			summary,
			replacesThrough: last.id,
			replaced: plan.replaced.length,
			trigger,
		});
		log.info("conversation compacted", {
			trigger,
			replaced: plan.replaced.length,
			kept: plan.tail.length,
		});
		return true;
	};

	/** Whether the previous call's input passed the automatic threshold (spec 0024 AC-5). */
	const nearlyFull = (): boolean => {
		const window = current.info?.contextWindow;
		return (
			deps.autoCompact !== false &&
			window !== undefined &&
			lastInputTokens !== undefined &&
			lastInputTokens >= window * AUTO_COMPACT_RATIO
		);
	};

	const runTurn = async (
		turnId: TurnId,
		signal: AbortSignal,
	): Promise<void> => {
		let modelCalls = 0;
		let streaming: Streaming | undefined;
		let results: readonly ToolResultBlock[] | undefined;
		let end: TurnEnd = {
			reason: "error",
			error: { code: "agent.internal", message: INTERNAL_ERROR_TEXT },
		};

		const loop = async (): Promise<TurnEnd> => {
			// Lets an interrupt() in the same tick as submit() land before any model call.
			await Promise.resolve();
			let retriedAfterCompaction = false;
			for (;;) {
				if (signal.aborted) return { reason: "interrupted" };
				refreshInfo();
				if (nearlyFull()) await compactNow(signal, "auto");
				if (signal.aborted) return { reason: "interrupted" };
				modelCalls += 1;
				const messageId = deps.newId("msg");
				streaming = { messageId, started: [] };
				let fold = EMPTY_FOLD;
				const model = current;
				const sendEffort = effortNow().level;
				// Support can arrive after start (a live list): say so before the call that uses it.
				if (sendEffort !== effortAnnounced) announceEffort();
				// Short term memory: past half the window, old tool output is cleared from the request.
				const window = model.info?.contextWindow;
				if (
					deps.slidingWindow !== false &&
					window !== undefined &&
					lastInputTokens !== undefined &&
					lastInputTokens >= window * CLEAR_RATIO
				) {
					windowSliding = true;
				}
				const edit = editContext(conversation, { active: windowSliding });
				lastEdit = {
					cleared: edit.cleared,
					savedChars: edit.savedChars,
					keptTurns: edit.keptTurns,
					turns: edit.turns,
				};
				const request = {
					model: model.model,
					// spec 0043: plan mode adds its section; the rest of the prompt is unchanged.
					system:
						mode === "plan" && toolsByName.has(EXIT_PLAN_TOOL_NAME)
							? `${system}\n\n${PLAN_MODE_SECTION}`
							: system,
					messages: edit.messages,
					// spec 0020 AC-3: a model without tool calling is sent no tools.
					tools:
						model.info?.tools === false
							? []
							: mode === "plan"
								? planDefinitions
								: definitions,
					...(model.info === undefined
						? {}
						: { maxOutputTokens: model.info.maxOutput }),
					// spec 0045 AC-6: only main model requests carry effort, read at each call.
					...(sendEffort === undefined ? {} : { effort: sendEffort }),
				};
				try {
					for await (const event of model.provider.stream(request, {
						signal,
						onRetry,
					})) {
						if (signal.aborted) break;
						fold = foldEvent(fold, event);
						streaming = emitStreamEvent(event, streaming);
					}
				} catch (error) {
					// spec 0024 AC-5: one compaction and retry after a context length error.
					const nothingStreamed =
						streaming?.started.length === 0 && fold === EMPTY_FOLD;
					if (
						isProviderError(error) &&
						error.code === "provider.context_length" &&
						!retriedAfterCompaction &&
						nothingStreamed &&
						deps.autoCompact !== false
					) {
						retriedAfterCompaction = true;
						streaming = undefined;
						modelCalls -= 1;
						if (await compactNow(signal, "auto", { all: true })) continue;
					}
					throw error;
				}
				streaming = undefined;
				if (fold.usage !== undefined) emitUsage(fold.usage);
				const blocks = replyBlocks(fold, {
					api: model.provider.api,
					model: model.model,
				});

				if (signal.aborted || fold.stop === "aborted") {
					if (blocks.length > 0) {
						const reply = assistant(messageId, "aborted", blocks);
						append(reply);
						closeCalls(toolCallsOf(reply), INTERRUPTED_BEFORE_TEXT);
					}
					return { reason: "interrupted" };
				}
				if (blocks.length === 0) {
					emit({
						type: "notice",
						level: "warning",
						code: "agent.empty_reply",
						text: "The model sent an empty reply.",
					});
					return { reason: "done" };
				}
				const stopReason = fold.stop ?? "other";
				const reply = assistant(messageId, stopReason, blocks);
				append(reply);
				const calls = toolCallsOf(reply);
				if (calls.length === 0) {
					if (stopReason === "max_tokens") {
						emit({
							type: "notice",
							level: "warning",
							code: "agent.output_cut",
							text: "The reply hit the output limit. Ask pk to continue.",
						});
					}
					return { reason: "done" };
				}

				results = [];
				let denied = false;
				const notRun = (call: ToolCallBlock): CallRun => ({
					result: resultBlock(call.id, errorOutcome(NOT_RUN_TEXT)),
					durationMs: 0,
					stop: false,
				});
				/** Runs one call and emits its result the moment it is done. */
				const runAndShow = async (call: ToolCallBlock): Promise<CallRun> => {
					const ran = await runCall(turnId, call, signal);
					emit({
						type: "tool_result",
						result: ran.result,
						durationMs: ran.durationMs,
					});
					return ran;
				};
				// spec 0040: a run of task calls side by side starts together; every other call runs alone.
				for (const batch of callBatches(calls)) {
					// After a plain deny, no later call is validated, decided or run (spec 0006 AC-5).
					const ran: readonly CallRun[] = denied
						? batch.map((call) => {
								const skipped = notRun(call);
								emit({
									type: "tool_result",
									result: skipped.result,
									durationMs: 0,
								});
								return skipped;
							})
						: await Promise.all(batch.map(runAndShow));
					for (const one of ran) {
						results = [...results, one.result];
						if (one.todos !== undefined && !sameTodos(todos, one.todos)) {
							todos = one.todos;
							emit({ type: "todo_update", todos });
						}
						if (one.stop) denied = true;
					}
				}
				appendResults(results);
				results = undefined;
				if (signal.aborted) return { reason: "interrupted" };
				if (denied) return { reason: "denied" };
				if (modelCalls >= deps.maxTurns) {
					log.info(`turn limit ${deps.maxTurns} reached`, { turnId });
					return { reason: "turn_limit" };
				}
			}
		};

		/** Closes what the failure left open and picks the turn's end. */
		const fail = (thrown: unknown): TurnEnd => {
			for (const callId of streaming?.started ?? []) {
				emit({
					type: "tool_result",
					result: resultBlock(callId, errorOutcome(REPLY_FAILED_TEXT)),
					durationMs: 0,
				});
			}
			if (results !== undefined) appendResults(results);
			conversation = repairConversation(conversation, {
				newId: deps.newId,
				closePendingTail: true,
			}).messages;
			if (signal.aborted) return { reason: "interrupted" };
			if (isProviderError(thrown)) {
				log.info("turn failed", { turnId, code: thrown.code });
				return {
					reason: "error",
					error: { code: thrown.code, message: redact(thrown.message) },
				};
			}
			log.error("turn failed with an internal error", {
				turnId,
				error: errorMessage(thrown),
				stack: errorStack(thrown),
			});
			return {
				reason: "error",
				error: { code: "agent.internal", message: INTERNAL_ERROR_TEXT },
			};
		};

		try {
			end = await loop();
		} catch (thrown) {
			try {
				end = fail(thrown);
			} catch (again) {
				log.error("could not close a failed turn", {
					turnId,
					error: errorMessage(again),
				});
			}
		} finally {
			finishTurn(turnId, end);
		}
	};

	/** Emits `turn_end`, clears the turn and starts the next queued prompt, in one synchronous step. */
	const finishTurn = (turnId: TurnId, end: TurnEnd): void => {
		emit({
			type: "turn_end",
			turnId,
			reason: end.reason,
			...(end.error === undefined ? {} : { error: end.error }),
		});
		log.info("turn end", { turnId, reason: end.reason, code: end.error?.code });
		// spec 0034 AC-4: turnEnd hooks never hold up the session.
		try {
			deps.hooks?.turnEnd(end.reason);
		} catch {
			// The port reports its own failures.
		}
		running = undefined;
		pending = new Map();
		noteNext = end.reason === "interrupted";
		const [next, ...rest] = queue;
		if (closed || next === undefined) return;
		queue = rest;
		startTurn(next.text, next.images);
	};

	const startTurn = (
		text: string,
		images: readonly ImageBlock[] = [],
	): void => {
		const turnId = deps.newId("turn");
		const controller = new AbortController();
		running = { turnId, controller };
		emit({ type: "turn_start", turnId });
		const note = noteNext;
		noteNext = false;
		const rewound = rewindNext;
		rewindNext = false;
		const at = iso();
		prompts = [
			...prompts,
			{
				turnId,
				prompt: (text.trim().split("\n")[0] ?? "").slice(0, 80),
				at,
			},
		];
		append({
			id: deps.newId("msg"),
			role: "user",
			at,
			content: [
				...(rewound ? [{ type: "text" as const, text: REWIND_NOTE_TEXT }] : []),
				...(note ? [{ type: "text" as const, text: INTERRUPT_NOTE_TEXT }] : []),
				{ type: "text" as const, text },
				...images,
			],
		});
		log.info("turn start", { turnId, images: images.length });
		turnDone = runTurn(turnId, controller.signal);
	};

	return {
		events: channel.iterable,
		submit(text) {
			if (closed || text.trim() === "") return;
			// spec 0038 AC-3: a model without images gets the text only; the images stay attached.
			let images: readonly ImageBlock[] = [];
			if (attachments.length > 0) {
				if (current.info?.images === false) {
					emit({
						type: "notice",
						level: "warning",
						code: "images.unsupported",
						text: `${current.model.provider}/${current.model.model} does not take images, so your prompt went without the ${attachments.length} attached. They stay attached: switch models with /model, or drop them with /image clear.`,
					});
				} else {
					images = attachments.map((a) => a.image);
					attachments = [];
				}
			}
			if (running !== undefined) {
				queue = [...queue, { text, images }];
				return;
			}
			startTurn(text, images);
		},
		attach(attachment) {
			if (attachments.length >= IMAGE_MAX_COUNT) {
				return {
					ok: false,
					error: `At most ${IMAGE_MAX_COUNT} images can go with one prompt.`,
				};
			}
			attachments = [...attachments, attachment];
			return current.info?.images === false
				? {
						ok: true,
						warning: `${current.model.provider}/${current.model.model} does not take images. Switch models with /model before you send, or the image stays behind.`,
					}
				: { ok: true };
		},
		get attachments() {
			return attachments;
		},
		clearAttachments() {
			const count = attachments.length;
			attachments = [];
			return count;
		},
		respond(requestId, answer) {
			const waiting = pending.get(requestId);
			if (waiting === undefined) {
				log.debug("permission answer ignored", { requestId });
				return;
			}
			withoutPending(requestId);
			waiting.resolve({ kind: "answer", answer });
		},
		setMode(next) {
			changeMode(next);
		},
		get mode() {
			return mode;
		},
		interrupt() {
			if (running === undefined) return;
			const dropped = queue.length;
			queue = [];
			running.controller.abort();
			if (dropped > 0) {
				emit({
					type: "notice",
					level: "info",
					code: "agent.queue_cleared",
					text: `Dropped ${dropped} queued message(s).`,
				});
			}
		},
		close() {
			if (closing !== undefined) return closing;
			closed = true;
			queue = [];
			const turn = running;
			closing = (async () => {
				if (turn !== undefined) {
					turn.controller.abort();
					await turnDone;
				}
				channel.end();
			})();
			return closing;
		},
		get conversation() {
			return conversation;
		},
		get ledger() {
			return ledger;
		},
		get todos() {
			return todos;
		},
		setModel(role, ref) {
			if (closed || running !== undefined) return false;
			if (role === "main") {
				if (deps.resolveModel === undefined) return false;
				const resolved = deps.resolveModel(ref);
				current = {
					model: ref,
					provider: resolved.provider,
					info: resolved.info,
				};
			} else {
				roles = { ...roles, [role]: ref };
			}
			const window = role === "main" ? shownWindow(current.info) : undefined;
			emit({
				type: "model_change",
				role,
				model: ref,
				...(window === undefined ? {} : { contextWindow: window }),
			});
			log.info("model change", { role, model: `${ref.provider}/${ref.model}` });
			if (role === "main") announceEffort();
			return true;
		},
		setEffort(level, scope) {
			if (closed) return false;
			const key = formatModelRef(current.model);
			effortPicks = new Map(effortPicks).set(
				key,
				level === undefined || scope === "default"
					? { scope: "default" }
					: { level, scope },
			);
			log.info("effort change", { model: key, effort: level ?? "default" });
			announceEffort();
			return true;
		},
		get effort() {
			const level = effortNow().level;
			const support = effortSupportNow();
			return {
				...(level === undefined ? {} : { level }),
				...(support === undefined ? {} : { support }),
			};
		},
		costReport() {
			return costBreakdown(calls);
		},
		get models() {
			return { main: current.model, ...roles };
		},
		compact(focus) {
			if (closed || running !== undefined) return false;
			const turnId = deps.newId("turn");
			const controller = new AbortController();
			running = { turnId, controller };
			emit({ type: "turn_start", turnId });
			log.info("compaction start", { turnId });
			const signal = controller.signal;
			turnDone = compactNow(signal, "manual", {
				...(focus === undefined ? {} : { focus }),
			})
				.then(
					(): TurnEnd =>
						signal.aborted ? { reason: "interrupted" } : { reason: "done" },
					(error: unknown): TurnEnd => {
						log.error("compaction failed with an internal error", {
							error: errorMessage(error),
						});
						return {
							reason: "error",
							error: { code: "agent.internal", message: INTERNAL_ERROR_TEXT },
						};
					},
				)
				.then((end) => finishTurn(turnId, end));
			return true;
		},
		checkpoints() {
			const touched = (from: number): number => {
				const later = new Set(prompts.slice(from).map((p) => p.turnId));
				return new Set(
					[...journal, ...unrecordedWrites]
						.filter((e) => later.has(e.turnId))
						.map((e) => e.path),
				).size;
			};
			return prompts
				.map((p, index) => ({ ...p, files: touched(index) }))
				.filter((c) => c.files > 0)
				.reverse();
		},
		async rewindFiles(turnId) {
			if (closed || running !== undefined) return false;
			const index = prompts.findIndex((p) => p.turnId === turnId);
			if (index < 0) return false;
			const scope = new Set(prompts.slice(index).map((p) => p.turnId));
			const paths = [
				...new Set(
					journal.filter((e) => scope.has(e.turnId)).map((e) => e.path),
				),
			];
			const current = new Map(
				await Promise.all(
					paths.map(
						async (path) =>
							[
								path,
								await deps.fs.readFile(path).then(
									(bytes) => bytes,
									() => undefined,
								),
							] as const,
					),
				),
			);
			const plan = planRewind(journal, unrecordedWrites, scope, current);
			const restored: string[] = [];
			const removed: string[] = [];
			const failed: string[] = [];
			for (const file of plan.restore) {
				await deps.fs.writeFile(file.path, file.data).then(
					() => restored.push(file.path),
					() => failed.push(file.path),
				);
			}
			for (const path of plan.remove) {
				const remove = deps.fs.removeFile;
				if (remove === undefined) {
					failed.push(path);
					continue;
				}
				await remove(path).then(
					() => removed.push(path),
					() => failed.push(path),
				);
			}
			journal = journal.filter((e) => !scope.has(e.turnId));
			unrecordedWrites = unrecordedWrites.filter((w) => !scope.has(w.turnId));
			prompts = prompts.slice(0, index);
			if (restored.length + removed.length > 0) rewindNext = true;
			const result: RewindResult = {
				restored,
				removed,
				conflicts: [...plan.conflicts, ...failed],
				unrecorded: plan.unrecorded,
			};
			log.info("files rewound", {
				turnId,
				restored: restored.length,
				removed: removed.length,
				conflicts: result.conflicts.length,
			});
			return result;
		},
		notify(level, text) {
			if (closed) return;
			emit({ type: "notice", level, code: "pk.notice", text });
		},
		restore(input) {
			if (!clearNow()) return false;
			conversation = input.messages;
			for (const message of input.messages) emit({ type: "message", message });
			if (input.todos.length > 0) {
				todos = input.todos;
				emit({ type: "todo_update", todos });
			}
			log.info("conversation restored", { messages: input.messages.length });
			return true;
		},
		clear: () => clearNow(),
		contextReport() {
			const messagesChars = JSON.stringify(conversation).length;
			const rows: readonly ContextRow[] = [
				{ label: `system prompt (v${promptVersion})`, chars: base.length },
				...(environment === ""
					? []
					: [{ label: "environment", chars: environment.length }]),
				...(deps.context?.files ?? []).map((file) => ({
					label: `${file.path} (${file.label})`,
					chars: file.text.length,
				})),
				{
					label: `tool definitions (${definitions.length})`,
					chars: JSON.stringify(definitions).length,
				},
				...(memoryText === ""
					? []
					: [{ label: "long-term memory", chars: memoryText.length }]),
				{ label: "messages", chars: messagesChars - lastEdit.savedChars },
			];
			const total = rows.reduce((sum, row) => sum + row.chars, 0);
			const window = shownWindow(current.info);
			return {
				model: current.model,
				rows,
				messageCount: conversation.length,
				estimatedTokens: Math.ceil(total / 4),
				memory: {
					notes: deps.memory?.notes.length ?? 0,
					turns: turnStarts(conversation).length,
					keptTurns: windowSliding
						? lastEdit.keptTurns
						: turnStarts(conversation).length,
					sliding: windowSliding,
					clearedResults: lastEdit.cleared,
					savedTokens: Math.round(lastEdit.savedChars / 4),
					compactions,
					summarized:
						conversation[0] !== undefined && isSummary(conversation[0]),
				},
				...(lastInputTokens === undefined ? {} : { lastInputTokens }),
				...(window === undefined ? {} : { contextWindow: window }),
			};
		},
	};
}
