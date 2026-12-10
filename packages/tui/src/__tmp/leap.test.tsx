import { test } from "bun:test";
import { type DemoStep, type DemoTurn, demoId } from "../demo/script.ts";
import { mountTui } from "../test-support.tsx";

const OUT = "/private/tmp/claude-501/s/406575556792/scratchpad/frames";
const MODEL = { provider: "demo", model: "scripted" } as const;
const AT = "2026-11-22T00:00:00.000Z";
const msg = (n: number) => demoId("msg", n);
const call = (n: number) => demoId("call", n);
const req = (n: number) => demoId("req", n);
const words = (
	kind: "text_delta" | "reasoning_delta",
	m: ReturnType<typeof msg>,
	text: string,
): DemoStep[] =>
	(text.match(/\S+\s*/g) ?? []).map((chunk) => ({
		delayMs: 20,
		event: { type: kind, messageId: m, text: chunk },
	}));
const file = (path: string, n: number) =>
	Array.from({ length: n }, (_, i) => ` line ${i}`).join("\n");
const patch = [
	"--- a/src/date.ts",
	"+++ b/src/date.ts",
	"@@ -10,7 +10,7 @@",
	" ",
	" /** True when `year` has a 29 February. */",
	" export function isLeapYear(year: number): boolean {",
	"-  return year % 4 === 0;",
	"+  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);",
	" }",
	" ",
	" export function parseDate(text: string): Date {",
	"",
].join("\n");
const EDIT = {
	path: "src/date.ts",
	old_text: "  return year % 4 === 0;",
	new_text:
		"  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);",
};
const TURN: DemoTurn = [
	...words("reasoning_delta", msg(1), "Find the leap year check first. "),
	...words("text_delta", msg(1), "I'll find the leap year check. "),
	{
		delayMs: 20,
		event: {
			type: "tool_call_start",
			messageId: msg(1),
			callId: call(1),
			name: "grep",
		},
	},
	{
		delayMs: 20,
		event: {
			type: "tool_call_start",
			messageId: msg(1),
			callId: call(2),
			name: "read_file",
		},
	},
	{
		delayMs: 20,
		event: {
			type: "message",
			message: {
				id: msg(1),
				at: AT,
				role: "assistant",
				model: MODEL,
				stopReason: "tool_use",
				content: [
					{ type: "text", text: "I'll find the leap year check." },
					{
						type: "tool_call",
						id: call(1),
						name: "grep",
						input: { pattern: "isLeapYear" },
					},
					{
						type: "tool_call",
						id: call(2),
						name: "read_file",
						input: { path: "src/date.ts" },
					},
				],
			},
		},
	},
	{ delayMs: 20, event: { type: "tool_run_start", callId: call(1) } },
	{
		delayMs: 100,
		event: {
			type: "tool_result",
			durationMs: 96,
			result: {
				type: "tool_result",
				callId: call(1),
				isError: false,
				content: [
					{
						type: "text",
						text: "src/date.ts:12: export function isLeapYear\nsrc/date.ts:31:   if (isLeapYear(y))\nsrc/date.test.ts:4: import { isLeapYear }",
					},
				],
			},
		},
	},
	{ delayMs: 20, event: { type: "tool_run_start", callId: call(2) } },
	{
		delayMs: 40,
		event: {
			type: "tool_result",
			durationMs: 31,
			result: {
				type: "tool_result",
				callId: call(2),
				isError: false,
				content: [{ type: "text", text: file("src/date.ts", 64) }],
				details: { files: [{ path: "src/date.ts", action: "read" }] },
			},
		},
	},
	...words(
		"text_delta",
		msg(2),
		"Years divisible by 100 are leap years only when they are also divisible by 400. The check misses that, so 1900 counts as a leap year. ",
	),
	{
		delayMs: 20,
		event: {
			type: "tool_call_start",
			messageId: msg(2),
			callId: call(3),
			name: "edit_file",
		},
	},
	{
		delayMs: 20,
		event: {
			type: "tool_call_start",
			messageId: msg(2),
			callId: call(4),
			name: "bash",
		},
	},
	{
		delayMs: 20,
		event: {
			type: "message",
			message: {
				id: msg(2),
				at: AT,
				role: "assistant",
				model: MODEL,
				stopReason: "tool_use",
				content: [
					{
						type: "text",
						text: "Years divisible by 100 are leap years only when they are also divisible by 400. The check misses that, so 1900 counts as a leap year.",
					},
					{ type: "tool_call", id: call(3), name: "edit_file", input: EDIT },
					{
						type: "tool_call",
						id: call(4),
						name: "bash",
						input: { command: "bun test src/date.test.ts" },
					},
				],
			},
		},
	},
	{
		delayMs: 20,
		event: {
			type: "usage",
			model: MODEL,
			usage: {
				inputTokens: 14_200,
				cacheReadTokens: 9_000,
				cacheWriteTokens: 0,
				outputTokens: 420,
			},
			cost: { source: "catalog", microUsd: 14_000 },
		},
	},
	{
		delayMs: 20,
		event: {
			type: "permission_request",
			requestId: req(1),
			kind: "write",
			call: { type: "tool_call", id: call(3), name: "edit_file", input: EDIT },
		},
	},
	{
		delayMs: 0,
		awaitRequest: req(1),
		allowed: [
			{ delayMs: 20, event: { type: "tool_run_start", callId: call(3) } },
			{
				delayMs: 40,
				event: {
					type: "tool_result",
					durationMs: 22,
					result: {
						type: "tool_result",
						callId: call(3),
						isError: false,
						content: [{ type: "text", text: "edited src/date.ts" }],
						details: {
							files: [
								{ path: "src/date.ts", action: "edit", added: 1, removed: 1 },
							],
							diff: patch,
						},
					},
				},
			},
		],
		denied: [],
	},
	{
		delayMs: 20,
		event: {
			type: "permission_request",
			requestId: req(2),
			kind: "execute",
			call: {
				type: "tool_call",
				id: call(4),
				name: "bash",
				input: { command: "bun test src/date.test.ts" },
			},
		},
	},
	{
		delayMs: 0,
		awaitRequest: req(2),
		allowed: [
			{ delayMs: 20, event: { type: "tool_run_start", callId: call(4) } },
			{
				delayMs: 400,
				event: {
					type: "tool_result",
					durationMs: 412,
					result: {
						type: "tool_result",
						callId: call(4),
						isError: false,
						content: [
							{
								type: "text",
								text: "12 pass\n0 fail\nRan 12 tests across 1 file.",
							},
						],
					},
				},
			},
		],
		denied: [],
	},
	...words(
		"text_delta",
		msg(3),
		"Fixed: 1900 is no longer a leap year, and all 12 date tests pass. ",
	),
	{
		delayMs: 20,
		event: {
			type: "usage",
			model: MODEL,
			usage: {
				inputTokens: 18_900,
				cacheReadTokens: 14_000,
				cacheWriteTokens: 0,
				outputTokens: 160,
			},
			cost: { source: "catalog", microUsd: 6_000 },
		},
	},
	{
		delayMs: 20,
		event: { type: "turn_end", turnId: demoId("turn", 1), reason: "done" },
	},
];

const entries = [
	{ name: "src", kind: "dir" },
	{ name: "test", kind: "dir" },
	{ name: "package.json", kind: "file" },
	{ name: "README.md", kind: "file" },
	{ name: "tsconfig.json", kind: "file" },
] as const;

test("leap", async () => {
	const t = await mountTui({
		width: 140,
		height: 38,
		contextWindow: 200_000,
		script: [TURN],
		workspace: {
			list: async (dir) =>
				dir === "" || dir === "." || dir.endsWith("demo") ? entries : [],
			read: async () => undefined,
		},
	});
	Object.defineProperty(t.setup.renderer, "capabilities", {
		get: () => ({ rgb: true }),
	});
	t.setup.renderer.emit("capabilities");
	await t.advance(10);
	const dump = async (name: string) => {
		const lines = t.setup
			.captureSpans()
			.lines.map((l) =>
				l.spans.map((s) => ({
					t: s.text,
					fg: [s.fg.r, s.fg.g, s.fg.b, s.fg.a],
					bg: [s.bg.r, s.bg.g, s.bg.b, s.bg.a],
					a: s.attributes,
				})),
			);
		await Bun.write(`${OUT}/${name}.json`, JSON.stringify(lines));
	};
	await t.submit("find why the date parser fails on leap years and fix it");
	await t.advance(3_000, 10);
	await dump("leap-1");
	t.setup.mockInput.pressKey("y");
	await t.advance(400, 10);
	await dump("leap-2");
	t.setup.mockInput.pressKey("y");
	await t.advance(3_000, 10);
	await dump("leap-3");
	t.setup.renderer.destroy();
});
