import { describe, expect, test } from "bun:test";
import type { SlashCommand } from "./commands/registry.ts";
import { mountTui } from "./test-support.tsx";

const SECRET = "sk-very-secret-key-123";

function secretCommand(got: Array<string | undefined>): SlashCommand {
	return {
		name: "key",
		description: "ask for a key",
		source: "pk",
		async run(_args, ctx) {
			got.push(await ctx.secret("API key for demo"));
		},
	};
}

describe("the secret field (spec 0017 AC-5)", () => {
	test("typing and pasting show dots only; Enter gives the text; nothing reaches transcript or history", async () => {
		const got: Array<string | undefined> = [];
		const t = await mountTui({ commands: [secretCommand(got)], history: [] });
		try {
			await t.submit("/key");
			await t.advance(20);
			expect(t.frame()).toContain("API key for demo");
			await t.setup.mockInput.typeText("sk-very-");
			await t.setup.mockInput.pasteBracketedText("secret-key-123");
			await t.advance(20);
			expect(t.frame()).not.toContain("sk-very");
			expect(t.frame()).toContain("•".repeat(SECRET.length));
			t.setup.mockInput.pressBackspace();
			await t.setup.mockInput.typeText("3");
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(got).toEqual([SECRET]);
			expect(t.frame()).not.toContain("API key for demo");
			expect(t.frame()).not.toContain(SECRET);
			expect(t.historyAppends).toEqual(["/key"]);
			expect(t.recorded.submits).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("Esc cancels with undefined", async () => {
		const got: Array<string | undefined> = [];
		const t = await mountTui({
			commands: [secretCommand(got)],
			kittyKeyboard: true,
		});
		try {
			await t.submit("/key");
			await t.advance(20);
			await t.setup.mockInput.typeText("abc");
			t.setup.mockInput.pressEscape();
			await t.advance(20);
			expect(got).toEqual([undefined]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("the plain ask field (spec 0042 AC-4)", () => {
	test("shows the text as typed and gives it on Enter", async () => {
		const got: Array<string | undefined> = [];
		const ask: SlashCommand = {
			name: "name",
			description: "ask for a model name",
			source: "pk",
			async run(_args, ctx) {
				got.push(await ctx.ask("Model name for demo"));
			},
		};
		const t = await mountTui({ commands: [ask], history: [] });
		try {
			await t.submit("/name");
			await t.advance(20);
			expect(t.frame()).toContain("Model name for demo");
			await t.setup.mockInput.typeText("gpt-x");
			await t.advance(20);
			expect(t.frame()).toContain("gpt-x");
			expect(t.frame()).toContain("enter ok");
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(got).toEqual(["gpt-x"]);
			expect(t.frame()).not.toContain("Model name for demo");
			expect(t.recorded.submits).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});
