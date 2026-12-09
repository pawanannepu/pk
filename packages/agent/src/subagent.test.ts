import { describe, expect, test } from "bun:test";
import { type CallId, MAIN_AGENT_ID, type ToolCallBlock } from "@pk/schema";
import { callBatches } from "./session.ts";
import {
	lastAssistantText,
	parseTaskInput,
	subagentPrompt,
	taskOutcome,
} from "./subagent.ts";
import {
	callEvents,
	callId,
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

	test("a child's ask reaches you, labelled with its task, and your answer lets it act (spec 0040)", async () => {
		let wrote = 0;
		const write = testTool("write_thing", "write", async () => {
			wrote += 1;
			return { content: [{ type: "text", text: "wrote" }], isError: false };
		});
		const h = startSession(
			[
				task(1, "change a"),
				toolStep(callEvents(2, "write_thing", { path: "a" })),
				textStep("Wrote a."),
				textStep("ok"),
			],
			{ tools: [write], subagents: true },
		);
		h.session.submit("go");
		const ask = await h.until("permission_request");
		expect(ask.agentId).not.toBe(MAIN_AGENT_ID);
		expect(ask.via).toEqual({ callId: callId(1), description: "find it" });
		expect(ask.call.name).toBe("write_thing");
		h.session.respond(ask.requestId, { decision: "allow_once" });
		await h.turns();
		expect(wrote).toBe(1);
		const step = h.events.find((e) => e.type === "subagent_step");
		expect(step?.type === "subagent_step" && step.call.name).toBe(
			"write_thing",
		);
		expect(step?.type === "subagent_step" && step.via.callId).toBe(callId(1));
		expect(resultTexts(h.events).at(-1)).toContain("Wrote a.");
	});

	test("a deny with a note reaches the child, which carries on (spec 0040)", async () => {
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
		const ask = await h.until("permission_request");
		h.session.respond(ask.requestId, { decision: "deny", note: "not now" });
		await h.turns();
		const childResult = h.fake.requests()[2]?.messages.at(-1);
		expect(JSON.stringify(childResult)).toContain("not now");
		expect(resultTexts(h.events).at(-1)).toContain("I could not write a.");
	});

	test("task calls in one reply run side by side, and one allow for the session settles both asks (spec 0040)", async () => {
		const arrived = Promise.withResolvers<void>();
		let waiting = 0;
		// Each run waits until both have started: run one at a time, this would never finish.
		const barrier = testTool("barrier", "write", async () => {
			waiting += 1;
			if (waiting === 2) arrived.resolve();
			await arrived.promise;
			return { content: [{ type: "text", text: "met" }], isError: false };
		});
		const h = startSession(
			[
				toolStep(
					callEvents(1, "task", { description: "one", prompt: "do one" }),
					callEvents(2, "task", { description: "two", prompt: "do two" }),
				),
				toolStep(callEvents(3, "barrier", { path: "a" })),
				toolStep(callEvents(4, "barrier", { path: "b" })),
				textStep("child done"),
				textStep("child done"),
				textStep("both done"),
			],
			{ tools: [barrier], subagents: true },
		);
		h.session.submit("go");
		const first = await h.until("permission_request");
		const second = await h.until("permission_request");
		expect(new Set([first.via?.description, second.via?.description])).toEqual(
			new Set(["one", "two"]),
		);
		h.session.respond(first.requestId, { decision: "allow_session" });
		await h.turns();
		expect(waiting).toBe(2);
		expect(
			resultTexts(h.events).filter((t) => t.includes("child done")),
		).toHaveLength(2);
		const end = h.events.findLast((e) => e.type === "turn_end");
		expect(end?.type === "turn_end" && end.reason).toBe("done");
	});

	test("callBatches groups adjacent task calls only (spec 0040)", () => {
		const block = (id: string, name: string): ToolCallBlock => ({
			type: "tool_call",
			id: id as CallId,
			name,
			input: {},
		});
		const names = callBatches([
			block("a", "read_file"),
			block("b", "task"),
			block("c", "task"),
			block("d", "bash"),
			block("e", "task"),
		]).map((batch) => batch.map((c) => c.id).join(""));
		expect(names).toEqual(["a", "bc", "d", "e"]);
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
