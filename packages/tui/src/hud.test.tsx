import { describe, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { demoId } from "./demo/script.ts";
import { ICON_BLINK_MS } from "./icon.ts";
import { PK_BADGE } from "./logo.ts";
import { at, mountTui, pushSession, TEST_ENV } from "./test-support.tsx";
import { PALETTE } from "./theme.ts";

const usage = (
	outputTokens: number,
	cost: { source: "catalog"; microUsd: number } | { source: "unknown" },
) =>
	at({
		type: "usage",
		model: { provider: "demo", model: "scripted" },
		usage: {
			inputTokens: 1_000,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			outputTokens,
		},
		cost,
	});

describe("header (spec 0003 AC-8)", () => {
	test("the folder shows home as ~, and the lamp reads ready, working, waiting", async () => {
		const session = pushSession();
		const t = await mountTui({ session, width: 140 });
		try {
			const header = () => t.frame().split("\n")[0] ?? "";
			expect(header()).toContain("~/code/demo");
			expect(header()).toContain("terminal coding agent");
			expect(header()).toContain("◉ ready");
			session.push(at({ type: "turn_start", turnId: demoId("turn", 1) }));
			await t.advance(50);
			expect(header()).toContain("◉ working");
			session.push(
				at({
					type: "permission_request",
					requestId: demoId("req", 1),
					kind: "read",
					call: {
						type: "tool_call",
						id: demoId("call", 1),
						name: "read_file",
						input: { path: "a" },
					},
				}),
			);
			await t.advance(50);
			expect(header()).toContain("◉ waiting");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("warning count is a session total; error count resets at turn_start; denials do not count", async () => {
		const session = pushSession();
		const t = await mountTui({ session, width: 140 });
		try {
			const header = () => t.frame().split("\n")[0] ?? "";
			session.push(
				at({ type: "notice", level: "warning", code: "x", text: "careful" }),
			);
			session.push(
				at({
					type: "tool_result",
					durationMs: 1,
					result: {
						type: "tool_result",
						callId: demoId("call", 1),
						isError: true,
						content: [{ type: "text", text: "denied by user" }],
					},
				}),
			);
			await t.advance(50);
			expect(header()).toContain("▲ 1");
			expect(header()).not.toContain("err");
			session.push(
				at({
					type: "tool_result",
					durationMs: 1,
					result: {
						type: "tool_result",
						callId: demoId("call", 2),
						isError: true,
						content: [{ type: "text", text: "boom" }],
					},
				}),
			);
			await t.advance(50);
			expect(header()).toContain("◉ 1 err");
			session.push(at({ type: "turn_start", turnId: demoId("turn", 2) }));
			await t.advance(50);
			expect(header()).not.toContain("err");
			expect(header()).toContain("▲ 1");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("footer (spec 0003 AC-9)", () => {
	test("mode, model, tokens and cost; unpriced calls never show as $0", async () => {
		const session = pushSession();
		const t = await mountTui({ session, width: 140, hints: ["esc stop"] });
		try {
			const footer = () => t.frame().split("\n").at(-2) ?? "";
			expect(footer()).toContain("■ manual");
			expect(footer()).toContain("■ demo/scripted");
			expect(footer()).toContain(
				"ctrl+e files · ctrl+s chats · ctrl+b/f2 rails · ctrl+c quit",
			);
			session.push(usage(100, { source: "unknown" }));
			session.push(usage(100, { source: "unknown" }));
			await t.advance(50);
			expect(footer()).toContain("■ ─ +2 unpriced");
			session.push(usage(100, { source: "catalog", microUsd: 40_000 }));
			await t.advance(50);
			expect(footer()).toContain("■ $0.04 +2 unpriced");
			expect(footer()).toContain("■ 3.3k tok");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("narrow windows shrink the status line instead of wrapping (spec 0022 AC-2, AC-5)", async () => {
		for (const [width, expected] of [
			[120, "■ demo/scripted   ■ ctx 1%   ■ 15.0k tok"],
			[80, "■ demo/scripted   ■ ctx 1%   ■ 15.0k tok"],
			[60, "■ manual   ■ demo/scripted   ■ ctx 1%   ■ ─ +1 unpriced"],
		] as const) {
			const session = pushSession();
			const t = await mountTui({ session, width, contextWindow: 200_000 });
			try {
				session.push(usage(14_000, { source: "unknown" }));
				await t.advance(50);
				const footer = t.frame().split("\n").at(-2) ?? "";
				expect(footer).toContain(expected);
				expect(footer.trimEnd().length).toBeLessThanOrEqual(width);
			} finally {
				t.setup.renderer.destroy();
			}
		}
	});

	test("the mode marker is amber for accept_edits and red for skip_all", async () => {
		const { modeTone } = await import("./ui/footer.tsx");
		expect([
			modeTone("normal"),
			modeTone("plan"),
			modeTone("accept_edits"),
			modeTone("skip_all"),
		]).toEqual(["bracket", "bracket", "amber", "red"]);
	});
});

describe("rails (spec 0003 AC-10) and the toggle (AC-7)", () => {
	test("empty states, then the demo fills every panel", async () => {
		const t = await mountTui({
			width: 140,
			height: 40,
			contextWindow: 200_000,
		});
		try {
			for (const empty of ["no folder", "no saved chats yet", "no calls yet"])
				expect(t.frame()).toContain(empty);
			await t.playDemo("y");
			const frame = t.frame();
			expect(frame).toContain("$0.0031 this session");
			expect(frame).toContain("1 unpriced call");
			expect(frame).toMatch(/▓░+ +7%/);
			expect(frame).toMatch(/in \d/);
			expect(frame).toContain("cache ");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("without a context window the gauge reads window unknown", async () => {
		const session = pushSession();
		const t = await mountTui({ session, width: 140 });
		try {
			session.push(usage(10, { source: "unknown" }));
			await t.advance(50);
			expect(t.frame()).toContain("of ? tokens");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("Ctrl+B and F2 toggle the rails, and the toggle survives a resize", async () => {
		const t = await mountTui({ width: 140, height: 40 });
		try {
			expect(t.frame()).toContain("CONTEXT");
			t.setup.mockInput.pressKey("b", { ctrl: true });
			await t.advance(10);
			expect(t.frame()).not.toContain("CONTEXT");
			expect(t.frame()).not.toContain("CHATS");
			t.setup.resize(150, 40);
			await t.advance(10);
			expect(t.frame()).not.toContain("CONTEXT");
			t.setup.mockInput.pressKey("F2");
			await t.advance(10);
			expect(t.frame()).toContain("CONTEXT");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("too_small (spec 0003 AC-6)", () => {
	test("the notice covers the screen, keys are ignored, and the draft survives growing back", async () => {
		const t = await mountTui({ width: 100, height: 30 });
		try {
			await t.setup.mockInput.typeText("keep me");
			t.setup.resize(59, 30);
			await t.advance(10);
			expect(t.frame()).toContain("window too small");
			expect(t.frame()).toContain("59x30, needs 60x16");
			await t.setup.mockInput.typeText("zz");
			t.setup.mockInput.pressEnter();
			await t.advance(10);
			expect(t.recorded.submits).toEqual([]);
			t.setup.mockInput.pressCtrlC();
			expect(t.quits).toEqual(["quit"]);
			t.setup.resize(100, 30);
			await t.advance(10);
			expect(t.frame()).not.toContain("window too small");
			expect(t.frame()).toContain("keep me");
			expect(t.frame()).not.toContain("keep mezz");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("hero (spec 0003 AC-16) and idle (AC-19)", () => {
	test("the icon's cursor blinks on one timer for as long as the hero shows", async () => {
		const t = await mountTui({ width: 100, height: 40 });
		try {
			// The test terminal reports 16 colors; report truecolor so the icon is in its real colors.
			Object.defineProperty(t.setup.renderer, "capabilities", {
				get: () => ({ rgb: true }),
			});
			t.setup.renderer.emit("capabilities");
			await t.advance(10);
			const prompt = RGBA.fromHex(PALETTE.iconPrompt.hex);
			const lit = () =>
				t.setup
					.captureSpans()
					.lines.flatMap((line) => line.spans)
					.filter((s) => s.bg.equals(prompt) || s.fg.equals(prompt))
					.reduce((n, s) => n + s.text.length, 0);
			const seen = new Set<number>();
			for (let i = 0; i < 4; i++) {
				seen.add(lit());
				await t.advance(ICON_BLINK_MS, ICON_BLINK_MS);
			}
			// The `>` alone (five half block cells), then with the `_` cursor: three cells more.
			expect([...seen].sort((a, b) => a - b)).toEqual([5, 8]);
			expect(t.clock.pendingTimerCount).toBe(1);
			await t.advance(120_000, 10_000);
			expect(t.clock.pendingTimerCount).toBe(1);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("the hero is gone with the first item; after the demo goes idle no timer is pending", async () => {
		const t = await mountTui({ width: 140, height: 40 });
		try {
			expect(t.frame()).toContain("type a prompt and press enter");
			await t.playDemo("n");
			expect(t.frame()).not.toContain("type a prompt and press enter");
			await t.advance(500);
			expect(t.store.state().turn.status).toBe("idle");
			expect(t.store.state().permissions).toEqual([]);
			expect(t.clock.pendingTimerCount).toBe(0);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("the hero shows the pk badge under the icon, and the header brand is pk (spec 0044)", async () => {
		const t = await mountTui({ width: 100, height: 40 });
		try {
			const frame = t.frame();
			expect(frame).toContain(PK_BADGE.top);
			expect(frame).toContain(`${PK_BADGE.side} pk ${PK_BADGE.side}`);
			expect(frame).toContain(PK_BADGE.bottom);
			expect(frame).not.toContain("◢◣");
			expect(frame.split("\n")[0]?.trimStart().startsWith("pk")).toBe(true);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("with 16 colors the hero shows only the badge; truecolor adds the icon", async () => {
		const t = await mountTui({ width: 100, height: 40 });
		try {
			// The test terminal reports 16 colors: the canvas stays the terminal's, so no icon.
			expect(t.frame()).toContain(`${PK_BADGE.side} pk ${PK_BADGE.side}`);
			expect(t.frame()).not.toContain("\u2580");
			Object.defineProperty(t.setup.renderer, "capabilities", {
				get: () => ({ rgb: true }),
			});
			t.setup.renderer.emit("capabilities");
			await t.advance(10);
			expect(t.frame()).toContain("\u2580");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("in macOS Terminal the icon is painted cells only, a pixel two cells wide", async () => {
		const t = await mountTui({
			width: 100,
			height: 40,
			env: { ...TEST_ENV, TERM_PROGRAM: "Apple_Terminal" },
		});
		try {
			Object.defineProperty(t.setup.renderer, "capabilities", {
				get: () => ({ rgb: true }),
			});
			t.setup.renderer.emit("capabilities");
			await t.advance(10);
			expect(t.frame()).not.toContain("\u2580");
			expect(t.frame()).not.toContain("\u2584");
			expect(t.frame()).toContain(`${PK_BADGE.side} pk ${PK_BADGE.side}`);
			const knob = RGBA.fromHex(PALETTE.iconKnob.hex);
			const knobRows = t.setup
				.captureSpans()
				.lines.map((line) =>
					line.spans
						.filter((s) => s.bg.equals(knob))
						.reduce((n, s) => n + s.width, 0),
				)
				.filter((n) => n > 0);
			// The knob: 4 pixels wide for two rows, then 2: twice that in cells.
			expect(knobRows).toEqual([8, 8, 4]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("a small region or ASCII mode shows only the badge, no icon", async () => {
		for (const options of [
			{ width: 80, height: 20 },
			{ width: 100, height: 40, ascii: true },
		]) {
			const t = await mountTui(options);
			try {
				expect(t.frame()).toContain("type a prompt and press enter");
				const body = RGBA.fromHex(PALETTE.iconBody.hex);
				const painted = t.setup
					.captureSpans()
					.lines.flatMap((line) => line.spans)
					.filter((s) => s.bg.equals(body));
				expect(painted).toEqual([]);
				expect(t.clock.pendingTimerCount).toBe(0);
			} finally {
				t.setup.renderer.destroy();
			}
		}
	});
});

describe("widths (spec 0003 AC-6)", () => {
	for (const [width, height] of [
		[140, 40],
		[120, 40],
		[80, 30],
	] as const) {
		test(`the played demo at ${width}x${height} matches its committed frame`, async () => {
			const t = await mountTui({ width, height, contextWindow: 200_000 });
			try {
				await t.playDemo("y");
				expect(t.frame()).toMatchSnapshot();
			} finally {
				t.setup.renderer.destroy();
			}
		});
	}
});
