import { describe, expect, test } from "bun:test";
import type { AgentEvent, Message } from "@pk/schema";
import { startSession, textStep } from "./test-support.ts";

describe("recording tap (spec 0023 AC-1)", () => {
	test("sees every event in seq order before the reader, and its errors are ignored", async () => {
		const tapped: AgentEvent[] = [];
		const h = startSession([textStep("hi")], {
			record: (event) => {
				tapped.push(event);
				throw new Error("disk full");
			},
		});
		h.session.submit("hello");
		await h.turns(1);
		expect(tapped.map((e) => e.seq)).toEqual(h.events.map((e) => e.seq));
		expect(tapped.map((e) => e.type)).toContain("turn_end");
	});
});

describe("restore (spec 0023 AC-2)", () => {
	test("replaces the conversation, emits messages and todos, and the next turn continues it", async () => {
		const h = startSession([textStep("again")]);
		const saved: Message[] = [
			{
				id: "msg_01JF0000000000000000000001" as Message["id"],
				role: "user",
				at: "2026-12-01T10:00:00.000Z",
				content: [{ type: "text", text: "earlier question" }],
			},
		];
		expect(
			h.session.restore({
				messages: saved,
				todos: [{ content: "keep going", status: "in_progress" }],
			}),
		).toBe(true);
		await h.until("todo_update");
		expect(h.types()).toEqual(["cleared", "message", "todo_update"]);
		expect(h.session.conversation).toEqual(saved);
		expect(h.session.todos.length).toBe(1);
		h.session.submit("next");
		await h.turns(1);
		expect(h.fake.requests()[0]?.messages[0]).toEqual(saved[0]);
	});

	test("refused while a turn runs", async () => {
		const h = startSession([textStep("x")]);
		h.session.submit("hi");
		expect(h.session.restore({ messages: [], todos: [] })).toBe(false);
		await h.turns(1);
	});
});
