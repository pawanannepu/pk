import type { TodoItem } from "@pk/schema";
import { z } from "zod";
import { ToolError } from "./errors.ts";
import { defineTool } from "./tool.ts";

const NAME = "todo_write";

/** The most items a list holds. */
export const TODO_MAX_ITEMS = 50;

/** The `todo_write` input (spec 0011 AC-1). */
export const TodoWriteInput = z.object({
	todos: z
		.array(
			z.object({
				content: z.string().min(1).max(500).describe("What the step does."),
				status: z
					.enum(["pending", "in_progress", "done"])
					.describe("pending, in_progress (at most one item) or done."),
			}),
		)
		.max(TODO_MAX_ITEMS)
		.describe("The whole list, in order. It replaces the previous list."),
});
/** The `todo_write` input. */
export type TodoWriteInput = z.infer<typeof TodoWriteInput>;

const MARK: Readonly<Record<TodoItem["status"], string>> = {
	done: "[x]",
	in_progress: "[>]",
	pending: "[ ]",
};

/** The text the model sees after an update (spec 0011 AC-4). Pure. */
export function todoSummary(todos: readonly TodoItem[]): string {
	const count = (status: TodoItem["status"]) =>
		todos.filter((t) => t.status === status).length;
	return [
		`Todo list updated: ${count("done")} done, ${count("in_progress")} in progress, ${count("pending")} pending.`,
		...todos.map((t) => `${MARK[t.status]} ${t.content}`),
	].join("\n");
}

/**
 * `todo_write`: replaces the session's visible to do list (spec 0011). Kind `read`: it changes
 * nothing outside pk, so it runs in every mode. The loop owns the list and emits `todo_update`.
 */
export const todoWriteTool = defineTool<TodoWriteInput>({
	name: NAME,
	kind: "read",
	description:
		"Keep a short visible plan for multi step work. Send the whole list every time; mark one item in_progress while you work on it and done as soon as it is finished. Skip it for simple one step tasks.",
	input: TodoWriteInput,
	async run(input) {
		const todos: readonly TodoItem[] = input.todos;
		if (todos.filter((t) => t.status === "in_progress").length > 1) {
			throw new ToolError(
				"tool.invalid_todos",
				"Only one item may be in_progress at a time. Mark the others pending or done.",
			);
		}
		return {
			content: [{ type: "text", text: todoSummary(todos) }],
			isError: false,
			todos,
		};
	},
});
