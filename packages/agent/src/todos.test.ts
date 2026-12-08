import { describe, expect, test } from "bun:test";
import { readFileTool, todoWriteTool } from "@pk/tools";
import {
	callEvents,
	startSession,
	textStep,
	toolStep,
} from "./test-support.ts";

const tools = [readFileTool, todoWriteTool];
const list: { content: string; status: string }[] = [
	{ content: "Read the code", status: "done" },
	{ content: "Fix the bug", status: "in_progress" },
	{ content: "Run tests", status: "pending" },
];

describe("todo_write in a session (spec 0011)", () => {
	test("runs in plan mode without asking; todo_update follows the result; same list is quiet", async () => {
		const h = startSession(
			[
				toolStep(callEvents(1, "todo_write", { todos: list })),
				toolStep(callEvents(2, "todo_write", { todos: list })),
				textStep("ok"),
			],
			{ tools, mode: "plan" },
		);
		h.session.submit("plan it");
		await h.turns();
		const types = h.types();
		expect(types.filter((t) => t === "permission_request")).toEqual([]);
		expect(types.filter((t) => t === "todo_update").length).toBe(1);
		const at = types.indexOf("todo_update");
		expect(types[at - 1]).toBe("tool_result");
		expect(h.session.todos as unknown).toEqual(list);
	});

	test("two items in progress are refused and the list stays", async () => {
		const h = startSession(
			[
				toolStep(
					callEvents(1, "todo_write", {
						todos: [
							{ content: "a", status: "in_progress" },
							{ content: "b", status: "in_progress" },
						],
					}),
				),
				textStep("ok"),
			],
			{ tools, todos: [{ content: "seeded", status: "pending" }] },
		);
		expect(h.session.todos).toEqual([{ content: "seeded", status: "pending" }]);
		h.session.submit("x");
		await h.turns();
		expect(h.types()).not.toContain("todo_update");
		expect(h.session.todos).toEqual([{ content: "seeded", status: "pending" }]);
	});
});
