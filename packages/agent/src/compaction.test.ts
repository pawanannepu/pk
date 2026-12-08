import { describe, expect, test } from "bun:test";
import { createIdFactory } from "@pk/env";
import type { ModelInfo } from "@pk/provider";
import type { FakeStep, Message } from "@pk/schema";
import {
	planCompaction,
	SUMMARY_HEADING,
	SUMMARY_PROMPT,
	summaryRequestMessage,
} from "./compaction.ts";
import { startSession, textStep } from "./test-support.ts";

const newId = createIdFactory({
	now: () => 1_765_000_000_000,
	randomBytes: (n) => new Uint8Array(n).fill(7),
});
const AT = "2026-12-08T10:00:00.000Z";
const prompt = (text: string): Message => ({
	id: newId("msg"),
	role: "user",
	at: AT,
	content: [{ type: "text", text }],
});
const reply = (text: string): Message => ({
	id: newId("msg"),
	role: "assistant",
	at: AT,
	model: { provider: "fake", model: "fake" },
	stopReason: "end_turn",
	content: [{ type: "text", text }],
});

const INFO: ModelInfo = {
	contextWindow: 100,
	maxOutput: 50,
	tools: true,
	images: false,
	known: true,
};

/** A reply step whose usage reports `input` tokens, so the next call sees a nearly full window. */
const bigStep = (text: string, input: number): FakeStep => ({
	events: [
		{ type: "text_delta", text },
		{
			type: "usage",
			usage: {
				inputTokens: input,
				cacheReadTokens: 0,
				cacheWriteTokens: 0,
				outputTokens: 1,
			},
		},
		{ type: "stop", reason: "end_turn" },
	],
});

describe("planCompaction (spec 0024 AC-1)", () => {
	test("keeps the latest prompt onward", () => {
		const old = [prompt("first ".repeat(50)), reply("answer ".repeat(50))];
		const latest = prompt("now");
		const plan = planCompaction([...old, latest]);
		expect(plan?.replaced).toEqual(old);
		expect(plan?.tail).toEqual([latest]);
	});

	test("nothing before the latest prompt is nothing to compact; an empty one too", () => {
		expect(planCompaction([prompt("only")])).toBeUndefined();
		expect(planCompaction([])).toBeUndefined();
	});

	test("a tail over half the characters is replaced too", () => {
		const conversation = [prompt("a"), reply("b"), prompt("x".repeat(500))];
		expect(planCompaction(conversation)).toEqual({
			replaced: conversation,
			tail: [],
		});
	});

	test("the request carries the focus note", () => {
		const text = (m: Message) =>
			m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
		expect(text(summaryRequestMessage(newId("msg"), AT))).toBe(SUMMARY_PROMPT);
		expect(text(summaryRequestMessage(newId("msg"), AT, " auth flow "))).toBe(
			`${SUMMARY_PROMPT}\n\nFocus: auth flow`,
		);
	});
});

describe("session compaction (spec 0024 AC-2 to AC-5)", () => {
	test("/compact runs as a turn and swaps old messages for the summary", async () => {
		const h = startSession([
			textStep("one ".repeat(40)),
			textStep("two"),
			textStep("SUMMARY TEXT"),
			textStep("after"),
		]);
		h.session.submit("first question ".repeat(20));
		await h.turns(1);
		h.session.submit("second");
		await h.turns(1);
		expect(h.session.compact("keep the plan")).toBe(true);
		expect(h.session.compact()).toBe(false);
		const event = await h.until("compaction");
		await h.turns(1);
		expect(event).toMatchObject({ replaced: 2, trigger: "manual" });
		const summaryRequest = h.fake.requests()[2];
		expect(summaryRequest?.tools).toEqual([]);
		const asked = summaryRequest?.messages.at(-1);
		expect(JSON.stringify(asked)).toContain("Focus: keep the plan");
		const [summary, ...rest] = h.session.conversation;
		expect(JSON.stringify(summary)).toContain(SUMMARY_HEADING);
		expect(JSON.stringify(summary)).toContain("SUMMARY TEXT");
		expect(rest.length).toBe(2);
		h.session.submit("third");
		await h.turns(1);
		expect(h.fake.requests()[3]?.messages[0]?.id).toBe(summary?.id);
	});

	test("a failed summary leaves the conversation alone with a warning", async () => {
		const h = startSession([
			textStep("one"),
			textStep("two"),
			{ error: { code: "provider.server", retryable: false } },
		]);
		h.session.submit("a");
		await h.turns(1);
		h.session.submit("b");
		await h.turns(1);
		const before = h.session.conversation;
		h.session.compact();
		await h.turns(1);
		expect(h.session.conversation).toEqual(before);
		const warning = h.events.find(
			(e) => e.type === "notice" && e.code === "agent.compaction_failed",
		);
		expect(warning).toBeDefined();
	});

	test("compacts automatically once the last call used 85% of the window", async () => {
		const h = startSession(
			[bigStep("one ".repeat(30), 90), textStep("SUMMARY"), textStep("fine")],
			{ modelInfo: INFO },
		);
		h.session.submit("first ".repeat(30));
		await h.turns(1);
		h.session.submit("next");
		await h.turns(1);
		const compaction = h.events.find((e) => e.type === "compaction");
		expect(compaction).toMatchObject({ trigger: "auto" });
		expect(h.fake.requests()[2]?.messages.length).toBe(2);
	});

	test("a context length error compacts everything and retries once", async () => {
		const h = startSession([
			textStep("one"),
			{ error: { code: "provider.context_length", retryable: false } },
			textStep("SUMMARY"),
			textStep("recovered"),
		]);
		h.session.submit("a");
		await h.turns(1);
		h.session.submit("b");
		await h.turns(1);
		const end = h.events.findLast((e) => e.type === "turn_end");
		expect(end).toMatchObject({ reason: "done" });
		expect(h.fake.requests()[3]?.messages.length).toBe(1);
	});
});
