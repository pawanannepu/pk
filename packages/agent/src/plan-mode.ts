import type { CallId, JsonObject, PermissionAnswer } from "@pk/schema";
import type { Tool, ToolOutcome } from "@pk/tools";

/** The plan approval tool's name (spec 0043). */
export const EXIT_PLAN_TOOL_NAME = "exit_plan_mode";
/** The longest plan pk accepts, in characters. */
export const PLAN_MAX_CHARS = 40_000;

/**
 * The system prompt section added while the session is in plan mode (spec 0043). The rest of the
 * system prompt stays the same, so leaving plan mode drops only this part.
 */
export const PLAN_MODE_SECTION = `# Plan mode

The user turned on plan mode. Do not change anything yet: no file edits and no commands that change state. Explore with read tools and read-only commands until you understand what is needed, then call ${EXIT_PLAN_TOOL_NAME} with a concise, concrete plan in markdown: the files you will change, what you will change in each, and how you will check the result. The user approves the plan or tells you what to change. If the request is only a question, answer it without calling ${EXIT_PLAN_TOOL_NAME}.`;

/** Parses the tool's raw input, or explains what is wrong. Pure. */
export function parsePlanInput(
	raw: JsonObject,
): { readonly plan: string } | { readonly error: string } {
	const plan = raw.plan;
	if (typeof plan !== "string" || plan.trim() === "") {
		return { error: `${EXIT_PLAN_TOOL_NAME} needs a non-empty plan string.` };
	}
	if (plan.length > PLAN_MAX_CHARS) {
		return {
			error: `The plan is ${plan.length} characters; keep it under ${PLAN_MAX_CHARS}.`,
		};
	}
	return { plan: plan.trim() };
}

/** What your answer to a plan approval does (spec 0043 AC-4). Pure. */
export function planChoice(
	answer: PermissionAnswer,
):
	| { readonly kind: "approve"; readonly mode: "auto" | "normal" }
	| { readonly kind: "keep_planning"; readonly note?: string } {
	switch (answer.decision) {
		case "allow_session":
			return { kind: "approve", mode: "auto" };
		case "allow_once":
			return { kind: "approve", mode: "normal" };
		case "deny": {
			const note = answer.note?.trim();
			return note === undefined || note === ""
				? { kind: "keep_planning" }
				: { kind: "keep_planning", note };
		}
		default: {
			const unreachable: never = answer;
			return unreachable;
		}
	}
}

/** The tool result for an approved plan. Pure. */
export function planApprovedText(mode: "auto" | "normal"): string {
	return mode === "auto"
		? "The user approved your plan and switched to auto mode: routine edits and commands run without asking, and a reviewer blocks risky ones. Start implementing the plan now."
		: "The user approved your plan and switched to manual mode: edits and commands will ask the user first. Start implementing the plan now.";
}

/** The tool result when you keep planning. Pure. */
export function keepPlanningText(note: string | undefined): string {
	return note === undefined
		? "The user chose to keep planning and will tell you what to change. Stop here and wait for their message; stay in plan mode."
		: `The user wants changes to the plan before you start: ${note}\nStay in plan mode: revise the plan, explore more if needed, then call ${EXIT_PLAN_TOOL_NAME} again.`;
}

const INPUT_SCHEMA: JsonObject = {
	type: "object",
	properties: {
		plan: {
			type: "string",
			description:
				"The plan in markdown: the steps, the files you will change and how you will check the result.",
		},
	},
	required: ["plan"],
	additionalProperties: false,
};

const textError = (text: string): ToolOutcome => ({
	content: [{ type: "text", text }],
	isError: true,
});

/**
 * The `exit_plan_mode` tool (spec 0043 AC-4): `run` shows the plan to the user and waits for their
 * choice. Kind `read`, so it never asks a permission of its own.
 */
export function createExitPlanTool(
	run: (
		plan: string,
		signal: AbortSignal,
		callId: CallId | undefined,
	) => Promise<ToolOutcome>,
): Tool {
	return {
		definition: {
			name: EXIT_PLAN_TOOL_NAME,
			description:
				"Only in plan mode: present your finished plan to the user for approval. The user either approves it (pk leaves plan mode and you implement it) or tells you what to change. Do not use it outside plan mode or for plain questions.",
			inputSchema: INPUT_SCHEMA,
			kind: "read",
		},
		validate(raw) {
			const parsed = parsePlanInput(raw);
			return "error" in parsed
				? { ok: false, outcome: textError(parsed.error) }
				: { ok: true, input: parsed };
		},
		async execute(input, ctx) {
			if (typeof input !== "object" || input === null) {
				return textError(`${EXIT_PLAN_TOOL_NAME} needs a plan.`);
			}
			const parsed = parsePlanInput(Object.fromEntries(Object.entries(input)));
			if ("error" in parsed) return textError(parsed.error);
			return run(parsed.plan, ctx.signal, ctx.callId);
		},
		permissionKey: () => EXIT_PLAN_TOOL_NAME,
		permissionTarget: () => undefined,
	};
}
