import { redact } from "@pk/env";
import {
	type AgentEvent,
	type CostTotals,
	HEADLESS_OUTPUT_VERSION,
	type HeadlessResult,
	type HeadlessStatus,
	type JsonValue,
	type ModelRef,
	type PermissionAnswer,
	type RequestId,
	type SessionId,
	sumCosts,
	sumUsage,
	type TurnEndReason,
	type Usage,
} from "@pk/schema";

/** The note every permission request gets in headless mode (spec 0025 AC-2). */
export const HEADLESS_DENY_NOTE =
	'pk is running without a screen, so nobody can approve this. Allow it with --allow "<tool>(<pattern>)", a permission rule, or --mode.';

/** The session calls the runner needs: the agent session satisfies it. */
export interface HeadlessSession {
	readonly events: AsyncIterable<AgentEvent>;
	submit(text: string): void;
	respond(requestId: RequestId, answer: PermissionAnswer): void;
	interrupt(): void;
}

/** Arms a timer and returns its cancel function. */
export type HeadlessTimer = (ms: number, fire: () => void) => () => void;

/** What `runHeadless` needs. */
export interface HeadlessRunInput {
	readonly session: HeadlessSession;
	readonly prompt: string;
	readonly model: ModelRef;
	readonly sessionId?: () => SessionId;
	/** Epoch milliseconds. */
	readonly now: () => number;
	/** Interrupts the run after this long; absent means no limit. */
	readonly timeoutMs?: number;
	readonly setTimer: HeadlessTimer;
}

/** The tools whose successful calls count as changed files. */
const EDIT_TOOLS: ReadonlySet<string> = new Set(["write_file", "edit_file"]);

/** What the fold keeps while reading the events of one run. */
export interface HeadlessFold {
	readonly result: string;
	readonly usages: readonly Usage[];
	readonly costs: CostTotals;
	readonly model: ModelRef;
	/** Edit calls by call id, with their path. */
	readonly edits: ReadonlyMap<string, string>;
	readonly filesChanged: readonly string[];
	readonly denials: number;
	readonly end?: {
		readonly reason: TurnEndReason;
		readonly error?: { readonly code: string; readonly message: string };
	};
}

/** The fold before any event. */
export function emptyFold(model: ModelRef): HeadlessFold {
	return {
		result: "",
		usages: [],
		costs: { knownMicroUsd: 0, unknownCalls: 0 },
		model,
		edits: new Map(),
		filesChanged: [],
		denials: 0,
	};
}

const pathOf = (input: JsonValue): string | undefined => {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		return undefined;
	}
	const path = Reflect.get(input, "path");
	return typeof path === "string" ? path : undefined;
};

/** Folds one event into the run's result (spec 0025 AC-1). Pure. */
export function foldHeadless(
	fold: HeadlessFold,
	event: AgentEvent,
): HeadlessFold {
	switch (event.type) {
		case "message": {
			const { message } = event;
			if (message.role !== "assistant") return fold;
			const text = message.content
				.flatMap((block) => (block.type === "text" ? [block.text] : []))
				.join("");
			const edits = message.content.reduce((acc, block) => {
				if (block.type !== "tool_call" || !EDIT_TOOLS.has(block.name))
					return acc;
				const path = pathOf(block.input);
				return path === undefined ? acc : new Map([...acc, [block.id, path]]);
			}, fold.edits);
			return {
				...fold,
				edits,
				...(text.trim() === "" ? {} : { result: text, model: message.model }),
			};
		}
		case "tool_result": {
			const path = fold.edits.get(event.result.callId);
			if (path === undefined || event.result.isError === true) return fold;
			if (fold.filesChanged.includes(path)) return fold;
			return { ...fold, filesChanged: [...fold.filesChanged, path] };
		}
		case "usage": {
			const added = sumCosts([event.cost]);
			return {
				...fold,
				usages: [...fold.usages, event.usage],
				costs: {
					knownMicroUsd: fold.costs.knownMicroUsd + added.knownMicroUsd,
					unknownCalls: fold.costs.unknownCalls + added.unknownCalls,
				},
			};
		}
		case "permission_request":
			return { ...fold, denials: fold.denials + 1 };
		case "model_change":
			return event.role === "main" ? { ...fold, model: event.model } : fold;
		case "turn_end":
			return {
				...fold,
				end: {
					reason: event.reason,
					...(event.error === undefined ? {} : { error: event.error }),
				},
			};
		case "turn_start":
		case "text_delta":
		case "reasoning_delta":
		case "tool_call_start":
		case "tool_run_start":
		case "subagent_step":
		case "todo_update":
		case "mode_change":
		case "effort_change":
		case "notice":
		case "compaction":
		case "cleared":
			return fold;
		default: {
			const unhandled: never = event;
			return unhandled;
		}
	}
}

/** The result for a finished fold. Pure. */
export function headlessResult(
	fold: HeadlessFold,
	options: {
		readonly durationMs: number;
		readonly timedOut: boolean;
		readonly sessionId?: SessionId;
	},
): HeadlessResult {
	const reason = fold.end?.reason;
	const status: HeadlessStatus = options.timedOut
		? "timeout"
		: reason === undefined
			? "error"
			: reason;
	const error =
		fold.end?.error ??
		(reason === undefined && !options.timedOut
			? {
					code: "headless.no_end",
					message: "The run ended without finishing its turn.",
				}
			: undefined);
	return {
		v: HEADLESS_OUTPUT_VERSION,
		status,
		result: fold.result,
		...(options.sessionId === undefined
			? {}
			: { sessionId: options.sessionId }),
		model: fold.model,
		turns: fold.usages.length,
		usage: sumUsage(fold.usages),
		cost: fold.costs,
		durationMs: Math.max(0, Math.round(options.durationMs)),
		filesChanged: fold.filesChanged,
		permissionDenials: fold.denials,
		...(error === undefined ? {} : { error }),
	};
}

/**
 * Runs one prompt to its end with nobody to ask (spec 0025 AC-2): every permission request is denied
 * with `HEADLESS_DENY_NOTE`, and a timeout interrupts the session. Never reads stdin.
 */
export async function runHeadless(
	input: HeadlessRunInput,
): Promise<HeadlessResult> {
	const started = input.now();
	let timedOut = false;
	const cancel =
		input.timeoutMs === undefined
			? () => {}
			: input.setTimer(input.timeoutMs, () => {
					timedOut = true;
					input.session.interrupt();
				});
	let fold = emptyFold(input.model);
	let submitted = false;
	try {
		const reader = input.session.events[Symbol.asyncIterator]();
		// Start notices already queued are read along with the turn's events.
		input.session.submit(input.prompt);
		submitted = true;
		for (;;) {
			const next = await reader.next();
			if (next.done) break;
			const event = next.value;
			fold = foldHeadless(fold, event);
			if (event.type === "permission_request") {
				input.session.respond(event.requestId, {
					decision: "deny",
					note: HEADLESS_DENY_NOTE,
				});
			}
			if (event.type === "turn_end") break;
		}
	} finally {
		cancel();
	}
	const sessionId = submitted ? input.sessionId?.() : undefined;
	return headlessResult(fold, {
		durationMs: input.now() - started,
		timedOut,
		...(sessionId === undefined ? {} : { sessionId }),
	});
}

/** The text output: the final answer and a newline, or nothing (spec 0025 AC-3). */
export function headlessText(
	result: HeadlessResult,
	secrets: readonly string[] = [],
): string {
	const text = redact(result.result, { secrets });
	return text === "" ? "" : `${text.replace(/\n+$/, "")}\n`;
}

/** The JSON output: one line (spec 0025 AC-3). */
export function headlessJson(
	result: HeadlessResult,
	secrets: readonly string[] = [],
): string {
	return `${JSON.stringify(redact(result, { secrets }))}\n`;
}

/** The exit code for each status (spec 0025 AC-5). */
export const HEADLESS_EXIT: Readonly<Record<HeadlessStatus, number>> = {
	done: 0,
	error: 1,
	turn_limit: 3,
	denied: 4,
	interrupted: 130,
	timeout: 124,
};
