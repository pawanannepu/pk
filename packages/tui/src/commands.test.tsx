import { describe, expect, test } from "bun:test";
import { mountTui } from "./test-support.tsx";

describe("slash commands (spec 0012)", () => {
	test("typing a slash suggests commands; Tab completes the name", async () => {
		const t = await mountTui();
		try {
			await t.setup.mockInput.typeText("/he");
			await t.advance(20);
			expect(t.frame()).toContain("/help");
			t.setup.mockInput.pressTab();
			await t.advance(20);
			expect(t.frame()).toContain("/help ");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("/help prints the commands and never reaches the model", async () => {
		const t = await mountTui();
		try {
			await t.submit("/help");
			await t.advance(20);
			const frame = t.frame();
			expect(frame).toContain("COMMANDS");
			expect(frame).toContain("/clear");
			expect(frame).toContain("/mode");
			expect(t.recorded.submits).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("an unknown command says so", async () => {
		const t = await mountTui();
		try {
			await t.submit("/nope");
			await t.advance(20);
			expect(t.frame()).toContain(
				"Unknown command /nope. Type /help to see the commands.",
			);
			expect(t.recorded.submits).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("/mode plan sets the mode; /exit quits", async () => {
		const t = await mountTui();
		try {
			await t.submit("/mode plan");
			await t.advance(20);
			expect(t.recorded.modes).toEqual(["plan"]);
			await t.submit("/exit");
			await t.advance(20);
			expect(t.quits).toEqual(["quit"]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("a path is a prompt, not a command", async () => {
		const t = await mountTui();
		try {
			await t.submit("/usr/bin/env is missing");
			expect(t.recorded.submits).toEqual(["/usr/bin/env is missing"]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});
