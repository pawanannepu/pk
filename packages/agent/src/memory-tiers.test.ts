import { describe, expect, test } from "bun:test";
import { createIdFactory } from "@pk/env";
import type { Message } from "@pk/schema";
import {
	COMPACT_KEEP_TURNS,
	isSummary,
	planCompaction,
	summaryMessage,
} from "./compaction.ts";
import {
	CLEAR_STEP,
	clearedStub,
	editContext,
	KEEP_TURNS,
	turnStarts,
} from "./context-window.ts";
import { MEMORY_INDEX_MAX_CHARS, memorySection } from "./memory.ts";
import { callId } from "./test-support.ts";

const newId = createIdFactory({
	now: () => 1_765_000_000_000,
	randomBytes: (n) => new Uint8Array(n).fill(3),
});
const AT = "2026-12-09T10:00:00.000Z";
const prompt = (text: string): Message => ({
	id: newId("msg"),
	role: "user",
	at: AT,
	content: [{ type: "text", text }],
});
const call = (n: number): Message => ({
	id: newId("msg"),
	role: "assistant",
	at: AT,
	model: { provider: "fake", model: "fake" },
	stopReason: "tool_use",
	content: [{ type: "tool_call", id: callId(n), name: "read_file", input: {} }],
});
const result = (n: number, text: string): Message => ({
	id: newId("msg"),
	role: "user",
	at: AT,
	content: [
		{
			type: "tool_result",
			callId: callId(n),
			content: [{ type: "text", text }],
			isError: false,
		},
	],
});

/** `turns` turns, each a prompt, a tool call and a big tool result. */
const conversation = (turns: number): Message[] =>
	Array.from({ length: turns }, (_, i) => [
		prompt(`task ${i}`),
		call(i),
		result(i, `output ${i}\n${"x".repeat(2_000)}`),
	]).flat();

const resultText = (m: Message | undefined): string => {
	const block = m?.content[0];
	if (block?.type !== "tool_result") return "";
	const first = block.content[0];
	return first?.type === "text" ? first.text : "";
};

describe("short term memory: the sliding window", () => {
	test("nothing changes until the window is half full", () => {
		const messages = conversation(KEEP_TURNS + CLEAR_STEP);
		const edit = editContext(messages, { active: false });
		expect(edit.messages).toBe(messages);
		expect(edit.cleared).toBe(0);
	});

	test("once active, old tool output is cleared in steps; recent turns stay whole", () => {
		const messages = conversation(KEEP_TURNS + CLEAR_STEP + 1);
		const edit = editContext(messages, { active: true });
		expect(edit.turns).toBe(KEEP_TURNS + CLEAR_STEP + 1);
		expect(edit.cleared).toBe(CLEAR_STEP);
		expect(edit.keptTurns).toBe(KEEP_TURNS + 1);
		expect(resultText(edit.messages[2])).toStartWith(
			"[older tool output cleared",
		);
		expect(resultText(edit.messages.at(-1))).toStartWith("output");
		expect(edit.savedChars).toBeGreaterThan(CLEAR_STEP * 1_500);
		// The stored conversation is never changed.
		expect(resultText(messages[2])).toStartWith("output 0");
	});

	test("the cut only moves every CLEAR_STEP turns, so the prefix stays cacheable", () => {
		const a = editContext(conversation(KEEP_TURNS + CLEAR_STEP), {
			active: true,
		});
		const b = editContext(conversation(KEEP_TURNS + CLEAR_STEP + 2), {
			active: true,
		});
		expect(a.cleared).toBe(CLEAR_STEP);
		expect(b.cleared).toBe(CLEAR_STEP);
	});

	test("small results are kept and the stub says how to get it back", () => {
		const messages = [
			...conversation(1),
			prompt("a"),
			call(9),
			result(9, "short"),
			...conversation(KEEP_TURNS + CLEAR_STEP),
		];
		const edit = editContext(messages, { active: true });
		expect(resultText(edit.messages[5])).toBe("short");
		expect(clearedStub("first line\nsecond")).toContain("Run the tool again");
		expect(turnStarts(messages).length).toBe(KEEP_TURNS + CLEAR_STEP + 2);
	});
});

describe("rolling summary keeps the latest turns", () => {
	test(`up to ${COMPACT_KEEP_TURNS} recent turns stay verbatim when they fit`, () => {
		const old = conversation(4);
		const recent = [prompt("now one"), prompt("now two")];
		const plan = planCompaction([...old, ...recent]);
		expect(plan?.tail).toEqual(recent);
		expect(plan?.replaced).toEqual(old);
	});

	test("a summary message is recognized", () => {
		expect(isSummary(summaryMessage(newId("msg"), AT, "done so far"))).toBe(
			true,
		);
		expect(isSummary(prompt("hello"))).toBe(false);
	});
});

describe("long term memory index", () => {
	test("lists notes newest first and points at the memory tool", () => {
		const text = memorySection([
			{
				name: "old-note",
				description: "older",
				scope: "project",
				updatedAt: "2026-01-01T00:00:00Z",
			},
			{
				name: "test-cmd",
				description: "run bun run check",
				scope: "user",
				updatedAt: "2026-12-01T00:00:00Z",
			},
		]);
		expect(text).toStartWith("# Long-term memory");
		expect(text.indexOf("test-cmd")).toBeLessThan(text.indexOf("old-note"));
		expect(text).toContain("- test-cmd (user): run bun run check");
		expect(memorySection([])).toContain("(no notes yet)");
	});

	test("the index is capped", () => {
		const notes = Array.from({ length: 400 }, (_, i) => ({
			name: `note-${i}`,
			description: "d".repeat(60),
			scope: "project" as const,
			updatedAt: AT,
		}));
		const text = memorySection(notes);
		expect(text.length).toBeLessThanOrEqual(MEMORY_INDEX_MAX_CHARS + 120);
		expect(text).toContain("more; use the memory tool");
	});
});
