import { describe, expect, test } from "bun:test";
import { type AgentEvent, MAIN_AGENT_ID } from "@pk/schema";
import { type DemoEvent, demoId } from "./demo/script.ts";
import { reduceHud } from "./hud/reduce.ts";
import {
	type HudAction,
	type HudState,
	initialHudState,
	type ToolView,
} from "./hud/state.ts";
import { at, mountTui, pushSession } from "./test-support.tsx";
import { busyWord, turnTokens } from "./ui/busy.tsx";
import { resultSummary } from "./ui/transcript.tsx";

const msg = demoId("msg", 1);
const task = demoId("call", 1);
const childCall = demoId("call", 2);
const child = demoId("agent", 1);
const via = { callId: task, description: "weather app" };

/** An event from the subagent rather than the main agent. */
const fromChild = (event: DemoEvent, offsetMs = 0): AgentEvent => ({
	...at(event, offsetMs),
	agentId: child,
});

const base = () =>
	initialHudState({ provider: "demo", model: "scripted" }, "normal");
const run = (actions: readonly HudAction[], from: HudState = base()) =>
	actions.reduce(reduceHud, from);

const startTask: readonly AgentEvent[] = [
	at({ type: "turn_start", turnId: demoId("turn", 1) }),
	at({ type: "tool_call_start", messageId: msg, callId: task, name: "task" }),
	at({ type: "tool_run_start", callId: task }),
];

const childWrite = {
	type: "tool_call" as const,
	id: childCall,
	name: "write_file",
	input: { path: "weather-app/app.js", content: "x" },
};

describe("subagents on screen (spec 0040)", () => {
	test("a subagent's ask joins the queue with its task; its step settles it and shows progress", () => {
		const asked = run([
			...startTask,
			fromChild({
				type: "permission_request",
				requestId: demoId("req", 1),
				call: childWrite,
				kind: "write",
				via,
			}),
		]);
		expect(asked.permissions).toHaveLength(1);
		expect(asked.permissions[0]?.via).toEqual(via);

		const stepped = run(
			[
				fromChild({
					type: "subagent_step",
					via,
					call: childWrite,
					toolCalls: 3,
				}),
			],
			asked,
		);
		expect(stepped.permissions).toHaveLength(0);
		expect(stepped.tools[task]?.subagent).toEqual({
			step: "write_file weather-app/app.js",
			toolCalls: 3,
		});
		// The child's own events never reach the transcript.
		expect(stepped.transcript.map((i) => i.kind)).toEqual(["tool"]);
	});

	test("a subagent's ask without `via` and its other events stay off screen", () => {
		const after = run([
			...startTask,
			fromChild({
				type: "permission_request",
				requestId: demoId("req", 1),
				call: childWrite,
				kind: "write",
			}),
			fromChild({ type: "text_delta", messageId: msg, text: "hidden" }),
		]);
		expect(after.permissions).toHaveLength(0);
		expect(after.transcript.map((i) => i.kind)).toEqual(["tool"]);
	});

	test("a finished task leaves none of its subagent's asks behind", () => {
		const after = run([
			...startTask,
			fromChild({
				type: "permission_request",
				requestId: demoId("req", 1),
				call: childWrite,
				kind: "write",
				via,
			}),
			at({
				type: "tool_result",
				durationMs: 10,
				result: {
					type: "tool_result",
					callId: task,
					isError: false,
					content: [{ type: "text", text: "done" }],
				},
			}),
		]);
		expect(after.permissions).toHaveLength(0);
	});

	test("a finished turn closes with a summary line", () => {
		const after = run([
			...startTask,
			at(
				{ type: "turn_end", turnId: demoId("turn", 1), reason: "done" },
				65_000,
			),
		]);
		const last = after.transcript.at(-1);
		expect(last?.kind).toBe("turn_summary");
		if (last?.kind === "turn_summary") {
			expect(last.toolCalls).toBe(1);
			expect(last.durationMs).toBe(65_000);
		}
	});
});

describe("busy line and tool summaries (spec 0040)", () => {
	test("busyWord names what is happening", () => {
		const running = run(startTask);
		expect(busyWord(running)).toBe("subagent working");
		const idle = run([at({ type: "turn_start", turnId: demoId("turn", 1) })]);
		expect(busyWord(idle)).toBe("working");
		const writing = run(
			[at({ type: "text_delta", messageId: msg, text: "hi" })],
			idle,
		);
		expect(busyWord(writing)).toBe("writing");
	});

	test("turnTokens counts usage and estimates the streaming reply", () => {
		const streamed = run([
			at({ type: "turn_start", turnId: demoId("turn", 1) }),
			at({ type: "text_delta", messageId: msg, text: "x".repeat(40) }),
		]);
		expect(turnTokens(streamed)).toBe(10);
		const counted = run(
			[
				at({
					type: "usage",
					model: { provider: "demo", model: "scripted" },
					usage: {
						inputTokens: 5,
						cacheReadTokens: 0,
						cacheWriteTokens: 0,
						outputTokens: 120,
					},
					cost: { source: "unknown" },
				}),
			],
			streamed,
		);
		expect(turnTokens(counted)).toBe(120);
		expect(counted.turn.outputTokens).toBe(120);
	});

	test("resultSummary says what a call did in a few words", () => {
		const tool = (more: Partial<ToolView>): ToolView => ({
			callId: task,
			name: "x",
			state: "done",
			...more,
		});
		expect(
			resultSummary(tool({ subagent: { step: "read", toolCalls: 12 } })),
		).toBe("12 tool calls");
		expect(
			resultSummary(
				tool({
					display: {
						files: [{ path: "a", action: "edit", added: 64, removed: 2 }],
					},
				}),
			),
		).toBe("+64 -2");
		expect(resultSummary(tool({ display: { exitCode: 1 } }))).toBe("exit 1");
		expect(resultSummary(tool({ preview: ["a", "b"], previewMore: 3 }))).toBe(
			"5 lines",
		);
		expect(resultSummary(tool({ sizeBytes: 512, preview: ["a"] }))).toBe(
			"512 B",
		);
	});
});

describe("rendered (spec 0040)", () => {
	test("the busy line shows the state, the interrupt key and a quote; the panel names the subagent", async () => {
		const session = pushSession();
		const t = await mountTui({ session, width: 120, height: 40 });
		try {
			for (const event of startTask) session.push(event);
			// The reply that holds the task call's input, which labels its line.
			session.push(
				at({
					type: "message",
					message: {
						id: msg,
						role: "assistant",
						at: "2026-11-22T10:00:00.000Z",
						model: { provider: "demo", model: "scripted" },
						stopReason: "tool_use",
						content: [
							{
								type: "tool_call",
								id: task,
								name: "task",
								input: { description: "weather app", prompt: "build it" },
							},
						],
					},
				}),
			);
			session.push(
				fromChild({
					type: "subagent_step",
					via,
					call: childWrite,
					toolCalls: 2,
				}),
			);
			await t.advance(200);
			const busy = t.frame();
			expect(busy).toContain("subagent working");
			expect(busy).toContain("esc to interrupt");
			expect(busy).toMatch(/— \S/);
			expect(busy).toContain("weather app");
			expect(busy).toMatch(
				/┃ .* write_file weather-app\/app\.js · 2 tool calls/,
			);
			expect(busy).toContain("subagent weather app");

			session.push(
				fromChild({
					type: "permission_request",
					requestId: demoId("req", 1),
					call: { ...childWrite, id: demoId("call", 3) },
					kind: "write",
					via,
				}),
			);
			await t.advance(200);
			expect(t.frame()).toContain("PERMISSION");
			expect(t.frame()).toContain("subagent · weather app");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("the main agent's events still come first: an ask from it has no subagent line", async () => {
		const session = pushSession();
		const t = await mountTui({ session, width: 120, height: 40 });
		try {
			session.push(at({ type: "turn_start", turnId: demoId("turn", 1) }));
			session.push({
				...at({
					type: "permission_request",
					requestId: demoId("req", 1),
					call: childWrite,
					kind: "write",
				}),
				agentId: MAIN_AGENT_ID,
			});
			await t.advance(200);
			expect(t.frame()).toContain("PERMISSION");
			expect(t.frame()).not.toContain("subagent ·");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});
