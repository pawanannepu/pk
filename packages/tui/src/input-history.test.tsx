import { describe, expect, test } from "bun:test";
import { demoId } from "./demo/script.ts";
import { at, mountTui, pushSession } from "./test-support.tsx";

const turn = demoId("turn", 1);

describe("prompt history (spec 0014 AC-2, AC-4)", () => {
	test("Up recalls newest first, Down returns to the draft; sent prompts are appended", async () => {
		const t = await mountTui({ history: ["old one", "old two"] });
		try {
			await t.setup.mockInput.typeText("draft");
			t.setup.mockInput.pressArrow("up");
			await t.advance(20);
			expect(t.frame()).toContain("old two");
			t.setup.mockInput.pressArrow("up");
			await t.advance(20);
			expect(t.frame()).toContain("old one");
			t.setup.mockInput.pressArrow("down");
			t.setup.mockInput.pressArrow("down");
			await t.advance(20);
			expect(t.frame()).toContain("draft");
			expect(t.frame()).not.toContain("old two");
			for (let i = 0; i < 5; i++) t.setup.mockInput.pressBackspace();
			await t.submit("/help");
			expect(t.historyAppends).toEqual(["/help"]);
			t.setup.mockInput.pressArrow("up");
			await t.advance(20);
			// A recalled command never opens the suggestion list.
			expect(t.frame()).toContain("/help");
			expect(t.frame()).not.toMatch(/› \/help +list every command/);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("multiline input (spec 0014 AC-1)", () => {
	test("a trailing backslash adds a newline instead of sending", async () => {
		const t = await mountTui();
		try {
			await t.submit("first line\\");
			expect(t.recorded.submits).toEqual([]);
			await t.submit("second line");
			expect(t.recorded.submits).toEqual(["first line\nsecond line"]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("a large bracketed paste lands whole and does not send", async () => {
		const t = await mountTui();
		try {
			const big = [...Array(2000).keys()].map((i) => `row ${i}`).join("\n");
			await t.setup.mockInput.pasteBracketedText(big);
			await t.advance(20);
			expect(t.recorded.submits).toEqual([]);
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(t.recorded.submits).toEqual([big]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("Esc interrupts (spec 0014 AC-5)", () => {
	test("Esc during a running turn interrupts; idle Esc does not", async () => {
		const session = pushSession();
		const t = await mountTui({ session, kittyKeyboard: true });
		try {
			t.setup.mockInput.pressEscape();
			await t.advance(20);
			expect(t.recorded.interrupts).toEqual([]);
			session.push(at({ type: "turn_start", turnId: turn }));
			await t.advance(20);
			expect(t.frame()).toContain("esc stop");
			t.setup.mockInput.pressEscape();
			await t.advance(20);
			expect(t.recorded.interrupts).toEqual(["interrupt"]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("Esc with a permission prompt open interrupts instead of answering", async () => {
		const session = pushSession();
		const t = await mountTui({ session, kittyKeyboard: true });
		try {
			session.push(at({ type: "turn_start", turnId: turn }));
			session.push(
				at({
					type: "permission_request",
					requestId: demoId("req", 1),
					kind: "write",
					call: {
						type: "tool_call",
						id: demoId("call", 1),
						name: "write_file",
						input: { path: "a" },
					},
				}),
			);
			await t.advance(400);
			t.setup.mockInput.pressEscape();
			await t.advance(20);
			expect(t.recorded.interrupts).toEqual(["interrupt"]);
			expect(t.recorded.responses).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});
