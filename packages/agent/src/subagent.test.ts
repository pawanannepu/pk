import { describe, expect, test } from "bun:test";
import { MAIN_AGENT_ID } from "@pk/schema";
import {
	lastAssistantText,
	parseTaskInput,
	SUBAGENT_DENY_NOTE,
	subagentPrompt,
	taskOutcome,
} from "./subagent.ts";
import {
	callEvents,
	resultTexts,
	startSession,
	testTool,
	textStep,
	toolStep,
} from "./test-support.ts";

const task = (n: number, prompt: string) =>
	toolStep(callEvents(n, "task", { description: "find it", prompt }));

describe("task helpers (spec 0037)", () => {
	test("parseTaskInput", () => {
		expect(parseTaskInput({ prompt: "look for x\nmore" })).toEqual({
			prompt: "look for x\nmore",
			description: "look for x",
		});
		expect(parseTaskInput({ prompt: " " })).toHaveProperty("error");
		expect(parseTaskInput({ prompt: "x", description: 3 })).toHaveProperty(
			"error",
		);
	});
	test("prompt, summary and outcome", () => {
		expect(subagentPrompt("do x")).toContain("# Task\n\ndo x");
		expect(lastAssistantText([])).toBeUndefined();
		const cut = taskOutcome("d", "done", "x".repeat(20_010), 2);
		expect(cut.content[0]?.type === "text" && cut.content[0].text).toContain(
			"[summary cut at 20000 characters]",
		);
		const early = taskOutcome("d", "turn_limit", undefined, 9);
		expect(early.content[0]?.type === "text" && early.content[0].text).toBe(
			'Subagent stopped early on "d" (turn_limit, 9 tool calls). What it had so far:\n\n(the subagent wrote no summary)',
		);
	});
});

describe("subagents in the loop (spec 0037)", () => {
	test("the child works in its own context; only its summary comes back (AC-1, AC-2, AC-4)", async () => {
		const h = startSession(
			[
				task(1, "what is in hello.txt?"),
				toolStep(callEvents(2, "read_file", { path: "hello.txt" })),
				textStep("hello.txt says hello."),
				textStep("Done: it says hello."),
			],
			{ files: { "hello.txt": "hello\n" }, subagents: true },
		);
		h.session.submit("check hello.txt with a subagent");
		await h.turns();

		const requests = h.fake.requests();
		expect(requests).toHaveLength(4);
		const names = (i: number) => requests[i]?.tools.map((t) => t.name) ?? [];
		expect(names(0)).toContain("task");
		expect(names(1)).not.toContain("task");
		expect(names(1)).not.toContain("todo_write");
		// The child starts fresh: one user message holding the task.
		expect(requests[1]?.messages).toHaveLength(1);

		expect(resultTexts(h.events)).toEqual([
			'Subagent finished "find it" (1 tool calls).\n\nhello.txt says hello.',
		]);
		// Nothing of the child's run enters the parent's conversation.
		const parentText = JSON.stringify(h.session.conversation);
		expect(parentText).not.toContain("read_file");

		const usages = h.events.filter((e) => e.type === "usage");
		expect(usages).toHaveLength(4);
		expect(usages.filter((e) => e.agentId !== MAIN_AGENT_ID)).toHaveLength(2);
		expect(h.session.costReport().rows.at(-1)?.calls).toBe(4);
	});

	test("a child's permission ask is denied with a note, never shown (AC-3)", async () => {
		const write = testTool("write_thing", "write", async () => ({
			content: [{ type: "text", text: "wrote" }],
			isError: false,
		}));
		const h = startSession(
			[
				task(1, "change a"),
				toolStep(callEvents(2, "write_thing", { path: "a" })),
				textStep("I could not write a."),
				textStep("ok"),
			],
			{ tools: [write], subagents: true },
		);
		h.session.submit("go");
		await h.turns();
		expect(h.types()).not.toContain("permission_request");
		const childResult = h.fake.requests()[2]?.messages.at(-1);
		expect(JSON.stringify(childResult)).toContain(SUBAGENT_DENY_NOTE);
		expect(resultTexts(h.events)[0]).toContain("I could not write a.");
	});

	test("interrupting the parent interrupts the child (AC-5)", async () => {
		const started = Promise.withResolvers<void>();
		const slow = testTool("slow", "read", (signal) => {
			started.resolve();
			return new Promise((resolve) => {
				signal.addEventListener("abort", () =>
					resolve({
						content: [{ type: "text", text: "stopped" }],
						isError: true,
					}),
				);
			});
		});
		const h = startSession(
			[task(1, "wait"), toolStep(callEvents(2, "slow", { path: "a" }))],
			{ tools: [slow], subagents: true },
		);
		h.session.submit("go");
		await started.promise;
		h.session.interrupt();
		await h.turns();
		const end = h.events.findLast((e) => e.type === "turn_end");
		expect(end?.type === "turn_end" && end.reason).toBe("interrupted");
	});

	test("off by default", async () => {
		const h = startSession([textStep("hi")]);
		h.session.submit("x");
		await h.turns();
		expect(h.fake.requests()[0]?.tools.map((t) => t.name)).not.toContain(
			"task",
		);
	});
});
