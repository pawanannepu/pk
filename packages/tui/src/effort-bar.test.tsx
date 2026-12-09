import { describe, expect, test } from "bun:test";
import type { SlashCommand } from "./commands/registry.ts";
import {
	type EffortBarInput,
	type EffortBarResult,
	effortCaption,
	effortColumns,
	effortHint,
	effortKey,
	effortSlots,
	moveEffortBar,
	openEffortBar,
} from "./effort-bar.ts";
import { UNICODE_GLYPHS } from "./glyphs.ts";
import { mountTui } from "./test-support.tsx";

const ALL: EffortBarInput = {
	ref: "anthropic/claude-opus-5-5",
	support: {
		levels: ["low", "medium", "high", "xhigh", "max"],
		default: "medium",
	},
};
const SONNET: EffortBarInput = {
	ref: "anthropic/claude-sonnet-4-6",
	support: { levels: ["low", "medium", "high", "max"], default: "high" },
};
const NONE: EffortBarInput = { ref: "ollama/qwen3" };

describe("effort bar state (spec 0045 AC-9 to AC-11)", () => {
	test("the marker starts on the current level, else the default, else the middle", () => {
		expect(openEffortBar({ ...ALL, current: "max" }).marker).toBe("max");
		expect(openEffortBar(ALL).marker).toBe("medium");
		expect(
			openEffortBar({
				ref: "x/y",
				support: { levels: ["low", "medium", "high"] },
			}).marker,
		).toBe("medium");
		expect(openEffortBar(NONE).marker).toBeUndefined();
	});

	test("arrows skip levels the model lacks and stop at the ends (AC-10)", () => {
		const high = openEffortBar(SONNET);
		expect(moveEffortBar(high, 1).marker).toBe("max");
		expect(moveEffortBar(moveEffortBar(high, 1), 1).marker).toBe("max");
		const low = openEffortBar({ ...SONNET, current: "low" });
		expect(moveEffortBar(low, -1).marker).toBe("low");
	});

	test("captions: default, using, vendor default, unsupported", () => {
		expect(effortCaption(openEffortBar(ALL))).toBe(
			"The default effort for this model",
		);
		expect(effortCaption(moveEffortBar(openEffortBar(ALL), 1))).toBe(
			"Using high",
		);
		const noDefault = openEffortBar({
			ref: "x/y",
			support: { levels: ["low", "medium", "high"] },
		});
		expect(effortCaption(noDefault)).toBe("Vendor default");
		expect(effortCaption(moveEffortBar(noDefault, 1))).toBe("Using high");
		expect(effortCaption(openEffortBar(NONE))).toBe(
			'ollama/qwen3 doesn\'t support effort levels. Declare them under models."ollama/qwen3".effort in settings if it does.',
		);
	});

	test("hints and slot tones", () => {
		expect(effortHint(openEffortBar(ALL), UNICODE_GLYPHS)).toBe(
			"←/→ to adjust · s to use this session only · Enter to save · Esc to cancel",
		);
		expect(effortHint(openEffortBar(NONE), UNICODE_GLYPHS)).toBe(
			"Esc to close",
		);
		expect(effortSlots(openEffortBar(SONNET)).map((s) => s.tone)).toEqual([
			"supported",
			"supported",
			"selected",
			"unsupported",
			"supported",
		]);
	});

	test("keys: Enter saves, s is this session only, Esc cancels; unsupported closes on Enter or Esc only", () => {
		const bar = openEffortBar(ALL);
		expect(effortKey(bar, "return")).toEqual({
			kind: "close",
			result: { level: "medium", scope: "saved" },
		});
		expect(effortKey(bar, "s")).toEqual({
			kind: "close",
			result: { level: "medium", scope: "session" },
		});
		expect(effortKey(bar, "escape")).toEqual({ kind: "close" });
		const none = openEffortBar(NONE);
		expect(effortKey(none, "s")).toEqual({ kind: "none" });
		expect(effortKey(none, "right")).toEqual({ kind: "move", state: none });
		expect(effortKey(none, "return")).toEqual({ kind: "close" });
	});

	test("columns spread edge to edge without overlap", () => {
		const { starts } = effortColumns(60);
		expect(starts[0]).toBe(0);
		expect((starts[4] ?? 0) + "max".length).toBe(60);
		for (let i = 1; i < starts.length; i += 1) {
			expect(starts[i] ?? 0).toBeGreaterThan(starts[i - 1] ?? 0);
		}
	});
});

function effortCommand(
	input: EffortBarInput,
	got: Array<EffortBarResult | undefined>,
): SlashCommand {
	return {
		name: "effort",
		description: "effort bar",
		source: "pk",
		async run(_args, ctx) {
			got.push(await ctx.effort(input));
		},
	};
}

describe("the effort bar on screen (spec 0045 AC-9 to AC-11)", () => {
	test("shows the ends, the levels and the hint; → then Enter saves the next level", async () => {
		const got: Array<EffortBarResult | undefined> = [];
		const t = await mountTui({
			commands: [effortCommand(SONNET, got)],
			history: [],
			width: 100,
		});
		try {
			await t.submit("/effort");
			await t.advance(20);
			const frame = t.frame();
			expect(frame).toContain("Effort");
			expect(frame).toContain("Faster");
			expect(frame).toContain("Smarter");
			for (const level of ["low", "medium", "high", "xhigh", "max"]) {
				expect(frame).toContain(level);
			}
			expect(frame).toContain("The default effort for this model");
			expect(frame).toContain("s to use this session only");
			t.setup.mockInput.pressArrow("right");
			await t.advance(20);
			expect(t.frame()).toContain("Using max");
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(got).toEqual([{ level: "max", scope: "saved" }]);
			expect(t.frame()).not.toContain("Smarter");
			expect(t.recorded.submits).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("s uses the level for this session only", async () => {
		const got: Array<EffortBarResult | undefined> = [];
		const t = await mountTui({ commands: [effortCommand(ALL, got)] });
		try {
			await t.submit("/effort");
			await t.advance(20);
			await t.setup.mockInput.typeText("s");
			await t.advance(20);
			expect(got).toEqual([{ level: "medium", scope: "session" }]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("an unsupported model shows the declare hint and closes with Esc", async () => {
		const got: Array<EffortBarResult | undefined> = [];
		const t = await mountTui({
			commands: [effortCommand(NONE, got)],
			kittyKeyboard: true,
			width: 120,
		});
		try {
			await t.submit("/effort");
			await t.advance(20);
			expect(t.frame()).toContain("doesn't support effort levels");
			expect(t.frame()).toContain("Esc to close");
			await t.setup.mockInput.typeText("s");
			await t.advance(20);
			expect(got).toEqual([]);
			t.setup.mockInput.pressEscape();
			await t.advance(20);
			expect(got).toEqual([undefined]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});
