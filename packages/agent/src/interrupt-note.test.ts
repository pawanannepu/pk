import { describe, expect, test } from "bun:test";
import { INTERRUPT_NOTE_TEXT } from "./results.ts";
import { startSession, textStep } from "./test-support.ts";

const userTexts = (h: ReturnType<typeof startSession>) =>
	h.session.conversation.flatMap((m) =>
		m.role === "user"
			? [m.content.flatMap((b) => (b.type === "text" ? [b.text] : []))]
			: [],
	);

describe("the interrupt note (spec 0014 AC-6)", () => {
	test("the message after an interrupted turn starts with the note, once", async () => {
		const h = startSession([textStep("b"), textStep("c")]);
		h.session.submit("first");
		h.session.interrupt();
		await h.turns(1);
		h.session.submit("second");
		await h.turns(1);
		h.session.submit("third");
		await h.turns(1);
		expect(userTexts(h)).toEqual([
			["first"],
			[INTERRUPT_NOTE_TEXT, "second"],
			["third"],
		]);
	});

	test("clear() drops a pending note", async () => {
		const h = startSession([textStep("b")]);
		h.session.submit("first");
		h.session.interrupt();
		await h.turns(1);
		expect(h.session.clear()).toBe(true);
		h.session.submit("fresh");
		await h.turns(1);
		expect(userTexts(h)).toEqual([["fresh"]]);
	});
});
