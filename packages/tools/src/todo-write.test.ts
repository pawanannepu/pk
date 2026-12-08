import { expect, test } from "bun:test";
import { createMemoryFileSystem } from "./memory-fs.ts";
import { todoSummary, todoWriteTool } from "./todo-write.ts";

test("summary text and outcome carry the list (spec 0011 AC-4)", async () => {
	const todos = [
		{ content: "a", status: "done" },
		{ content: "b", status: "in_progress" },
		{ content: "c", status: "pending" },
	] as const;
	expect(todoSummary(todos)).toBe(
		"Todo list updated: 1 done, 1 in progress, 1 pending.\n[x] a\n[>] b\n[ ] c",
	);
	const v = todoWriteTool.validate({ todos: [...todos] });
	if (!v.ok) throw new Error("invalid");
	const out = await todoWriteTool.execute(v.input, {
		signal: new AbortController().signal,
		projectRoot: "/p",
		fs: createMemoryFileSystem("/p"),
		ledger: new Map(),
	});
	expect(out.todos).toEqual(todos);
	expect(todoWriteTool.definition.kind).toBe("read");
	expect(
		todoWriteTool.validate({ todos: [{ content: "", status: "done" }] }).ok,
	).toBe(false);
});
