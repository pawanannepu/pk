import type {
	AgentEvent,
	CallId,
	JsonObject,
	Message,
	RequestId,
	ToolCallBlock,
	TurnEndReason,
} from "@pk/schema";
import type { Tool, ToolOutcome } from "@pk/tools";

/** The task tool's name (spec 0037). */
export const TASK_TOOL_NAME = "task";
/** Model calls a subagent may make for one task. */
export const SUBAGENT_MAX_TURNS = 40;
/** The longest summary handed back to the parent, in characters. */
export const SUBAGENT_SUMMARY_LIMIT = 20_000;
/**
 * The note a permission ask is denied with when it reaches the driver itself. Since spec 0040 a child
 * asks through its parent's gate, so this is only a fallback for a child wired without one.
 */
export const SUBAGENT_DENY_NOTE =
	"A subagent cannot ask the user for permission. Work without this call, and say in your summary what the parent agent should do instead.";

/** What the task tool takes. */
export interface TaskInput {
	readonly description: string;
	readonly prompt: string;
}

/** Parses the task tool's raw input, or explains what is wrong. Pure. */
export function parseTaskInput(
	raw: JsonObject,
): TaskInput | { readonly error: string } {
	const prompt = raw.prompt;
	const description = raw.description;
	if (typeof prompt !== "string" || prompt.trim() === "") {
		return { error: "task needs a non-empty prompt string." };
	}
	if (description !== undefined && typeof description !== "string") {
		return { error: "task's description must be a string." };
	}
	return {
		prompt,
		description:
			(description ?? prompt).trim().split("\n")[0]?.slice(0, 80) ?? "",
	};
}

/** The first user message of a subagent: its task, and how to answer (AC-2). Pure. */
export function subagentPrompt(prompt: string): string {
	return [
		"You are a subagent: another agent handed you this task and will read only your final message.",
		"Work on the task with your tools, then end with a concise, self-contained summary of what you found or did: name the files, symbols and facts that matter, and say what you could not do.",
		"",
		"# Task",
		"",
		prompt,
	].join("\n");
}

const INPUT_SCHEMA: JsonObject = {
	type: "object",
	properties: {
		description: {
			type: "string",
			description:
				"A short label for the task, shown to the user (3 to 8 words).",
		},
		prompt: {
			type: "string",
			description:
				"The full task for the subagent. It sees nothing of this conversation, so include every detail it needs.",
		},
	},
	required: ["prompt"],
	additionalProperties: false,
};

/**
 * The `task` tool (AC-1): runs `run` for a parsed input, with the call's ID so the run can tag its
 * events (spec 0040). Kind `read`: the subagent's own calls are checked.
 */
export function createTaskTool(
	run: (
		input: TaskInput,
		signal: AbortSignal,
		callId: CallId | undefined,
	) => Promise<ToolOutcome>,
): Tool {
	const textError = (text: string): ToolOutcome => ({
		content: [{ type: "text", text }],
		isError: true,
	});
	return {
		definition: {
			name: TASK_TOOL_NAME,
			description:
				"Hand a focused, self-contained task to a subagent with its own fresh context: a wide code search, a question that needs many files read, or a separate piece of work such as building one component or app. It uses your tools under the same permissions (its permission asks go to the user like yours) and returns only a summary. Several task calls in one reply run at the same time, so split independent work into one task each. Do small lookups yourself.",
			inputSchema: INPUT_SCHEMA,
			kind: "read",
		},
		validate(raw) {
			const parsed = parseTaskInput(raw);
			return "error" in parsed
				? { ok: false, outcome: textError(parsed.error) }
				: { ok: true, input: parsed };
		},
		async execute(input, ctx) {
			if (typeof input !== "object" || input === null) {
				return textError("task needs a prompt.");
			}
			const parsed = parseTaskInput(Object.fromEntries(Object.entries(input)));
			if ("error" in parsed) return textError(parsed.error);
			return run(parsed, ctx.signal, ctx.callId);
		},
		permissionKey: () => TASK_TOOL_NAME,
		permissionTarget: () => undefined,
	};
}

/** The text of the last assistant message, or `undefined`. Pure. */
export function lastAssistantText(
	conversation: readonly Message[],
): string | undefined {
	const last = [...conversation].reverse().find((m) => m.role === "assistant");
	if (last === undefined) return undefined;
	const text = last.content
		.flatMap((b) => (b.type === "text" ? [b.text] : []))
		.join("\n")
		.trim();
	return text === "" ? undefined : text;
}

/** What a subagent run gives the parent (AC-4). Pure. */
export function taskOutcome(
	description: string,
	reason: TurnEndReason,
	summary: string | undefined,
	toolCalls: number,
): ToolOutcome {
	const body =
		summary === undefined
			? "(the subagent wrote no summary)"
			: summary.length > SUBAGENT_SUMMARY_LIMIT
				? `${summary.slice(0, SUBAGENT_SUMMARY_LIMIT)}\n\n[summary cut at ${SUBAGENT_SUMMARY_LIMIT} characters]`
				: summary;
	const head =
		reason === "done"
			? `Subagent finished "${description}" (${toolCalls} tool calls).`
			: `Subagent stopped early on "${description}" (${reason}, ${toolCalls} tool calls). What it had so far:`;
	return {
		content: [{ type: "text", text: `${head}\n\n${body}` }],
		isError: reason === "error",
	};
}

/** The parts of a session the driver uses. */
export interface ChildSession {
	readonly events: AsyncIterable<AgentEvent>;
	submit(text: string): void;
	respond(
		requestId: RequestId,
		answer: { readonly decision: "deny"; readonly note?: string },
	): void;
	interrupt(): void;
	close(): Promise<void>;
	readonly conversation: readonly Message[];
}

/**
 * Runs one prompt on a child session to its `turn_end` (AC-2, AC-5): `onStep` hears each tool the
 * child starts running (spec 0040), a permission ask that reaches the driver is denied with a note,
 * and an abort interrupts the child. Closes the child.
 */
export async function driveSubagent(
	child: ChildSession,
	prompt: string,
	signal: AbortSignal,
	onStep: (call: ToolCallBlock, toolCalls: number) => void = () => {},
): Promise<{
	readonly reason: TurnEndReason;
	readonly summary: string | undefined;
	readonly toolCalls: number;
}> {
	const onAbort = () => child.interrupt();
	signal.addEventListener("abort", onAbort, { once: true });
	let reason: TurnEndReason = "interrupted";
	let toolCalls = 0;
	/** The child's calls by ID, from its assistant messages, so a run start can be named. */
	let calls: ReadonlyMap<CallId, ToolCallBlock> = new Map();
	try {
		child.submit(subagentPrompt(prompt));
		if (signal.aborted) child.interrupt();
		for await (const event of child.events) {
			if (event.type === "permission_request") {
				child.respond(event.requestId, {
					decision: "deny",
					note: SUBAGENT_DENY_NOTE,
				});
			} else if (event.type === "tool_call_start") {
				toolCalls += 1;
			} else if (
				event.type === "message" &&
				event.message.role === "assistant"
			) {
				const blocks = event.message.content.flatMap((b) =>
					b.type === "tool_call" ? [b] : [],
				);
				calls = new Map([...calls, ...blocks.map((b) => [b.id, b] as const)]);
			} else if (event.type === "tool_run_start") {
				const call = calls.get(event.callId);
				if (call !== undefined) onStep(call, Math.max(1, toolCalls));
			} else if (event.type === "turn_end") {
				reason = event.reason;
				break;
			}
		}
	} finally {
		signal.removeEventListener("abort", onAbort);
	}
	const summary = lastAssistantText(child.conversation);
	await child.close();
	return { reason, summary, toolCalls };
}
