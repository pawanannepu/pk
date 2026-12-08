import { describe, expect, test } from "bun:test";
import { PLAN_BLOCKED_TEXT } from "@pk/schema";
import {
	createMemoryFileSystem,
	editFileTool,
	readFileTool,
	writeFileTool,
} from "@pk/tools";
import {
	callEvents,
	ROOT,
	resultTexts,
	startSession,
	textStep,
	toolStep,
} from "./test-support.ts";

const tools = [readFileTool, writeFileTool, editFileTool];

describe("file tools in a session (spec 0007)", () => {
	test("read, edit, then edit again without a new read: the stamp reaches the ledger", async () => {
		const fs = createMemoryFileSystem(ROOT, {
			"a.ts": "let x = 1;\nlet y = 2;\n",
		});
		const h = startSession(
			[
				toolStep(callEvents(1, "read_file", { path: "a.ts" })),
				toolStep(
					callEvents(2, "edit_file", {
						path: "a.ts",
						old_string: "x = 1",
						new_string: "x = 10",
					}),
				),
				toolStep(
					callEvents(3, "edit_file", {
						path: "a.ts",
						old_string: "y = 2",
						new_string: "y = 20",
					}),
				),
				textStep("done"),
			],
			{ tools, fs, mode: "accept_edits" },
		);
		h.session.submit("change it");
		await h.turns();
		expect(resultTexts(h.events)).toEqual([
			expect.stringContaining("let x = 1;"),
			"Edited a.ts: replaced 1 occurrence, +1 -1.",
			"Edited a.ts: replaced 1 occurrence, +1 -1.",
		]);
		expect(fs.text(`${ROOT}/a.ts`)).toBe("let x = 10;\nlet y = 20;\n");
		const results = h.events.filter((e) => e.type === "tool_result");
		const last = results.at(-1);
		expect(last?.type === "tool_result" && last.result.details).toMatchObject({
			files: [{ path: "a.ts", action: "edit", added: 1, removed: 1 }],
		});
	});

	test("plan mode blocks write_file before it runs", async () => {
		const fs = createMemoryFileSystem(ROOT, {});
		const h = startSession(
			[
				toolStep(callEvents(1, "write_file", { path: "n.txt", content: "x" })),
				textStep("ok"),
			],
			{ tools, fs, mode: "plan" },
		);
		h.session.submit("write");
		await h.turns();
		expect(resultTexts(h.events)[0]?.startsWith(PLAN_BLOCKED_TEXT)).toBe(true);
		expect(fs.writes).toEqual([]);
	});
});

describe("permission rules in a session (spec 0009)", () => {
	test("a deny rule blocks with its text, and an outside path asks with a reason", async () => {
		const { compileRules } = await import("@pk/permissions");
		const fs = createMemoryFileSystem(ROOT, { ".env": "SECRET=1\n" });
		const h = startSession(
			[
				toolStep(callEvents(1, "read_file", { path: ".env" })),
				toolStep(
					callEvents(2, "write_file", { path: "/tmp/out.txt", content: "x" }),
				),
				textStep("ok"),
			],
			{
				tools,
				fs,
				mode: "accept_edits",
				rules: compileRules({ deny: ["read_file(.env)"] }).rules,
			},
		);
		h.session.submit("go");
		const request = await h.until("permission_request");
		expect(request.reason).toBe("outside_project");
		h.session.respond(request.requestId, { decision: "allow_once" });
		await h.turns();
		expect(resultTexts(h.events)[0]).toBe(
			"blocked by a deny rule (read_file(.env)). Do not try to reach the same result another way; tell the user if it is needed.",
		);
		expect(fs.text("/tmp/out.txt")).toBe("x");
	});
});
