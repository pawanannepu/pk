import { describe, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { demoId } from "./demo/script.ts";
import { reduceHud } from "./hud/reduce.ts";
import { initialHudState, previewOf, TOOL_PREVIEW_LINES } from "./hud/state.ts";
import { highlightsCode, markdownStyles } from "./markdown-style.ts";
import { at, mountTui, pushSession } from "./test-support.tsx";
import { resolveTheme } from "./theme.ts";

const msg = demoId("msg", 1);
const call = demoId("call", 1);
const turn = demoId("turn", 1);

describe("markdown styles (spec 0013 AC-2, AC-4)", () => {
	test("truecolor headings are bold in the accent color; bullets accentAlt; code is amber", () => {
		const theme = resolveTheme("truecolor", "pk");
		const styles = markdownStyles(theme);
		expect(styles["markup.heading"]?.bold).toBe(true);
		expect(styles["markup.heading"]?.fg).toEqual(theme.accent.fg);
		expect(styles["markup.list"]?.fg).toEqual(theme.accentAlt.fg);
		expect(styles["markup.raw"]?.fg).toEqual(theme.amber.fg);
		expect(styles["markup.strikethrough"]).toEqual({ strikethrough: true });
	});
	test("no color mode carries attributes only, and never highlights", () => {
		const theme = resolveTheme("none", "pk");
		const styles = markdownStyles(theme);
		const terminal = RGBA.defaultForeground();
		expect(
			Object.values(styles).every(
				(s) =>
					s.fg === undefined || (s.fg instanceof RGBA && terminal.equals(s.fg)),
			),
		).toBe(true);
		expect(styles.keyword?.bold).toBe(true);
		expect(highlightsCode(theme, true)).toBe(false);
		expect(highlightsCode(resolveTheme("256", "pk"), true)).toBe(true);
		expect(highlightsCode(resolveTheme("256", "pk"), false)).toBe(false);
	});
});

describe("tool output preview (spec 0013 AC-6)", () => {
	test("keeps the first lines, cuts long ones, counts the rest", () => {
		const text = [...Array(12).keys()].map((i) => `line ${i}`).join("\n");
		const p = previewOf(`${text}\n\n`);
		expect(p.lines).toHaveLength(TOOL_PREVIEW_LINES);
		expect(p.more).toBe(4);
		expect(previewOf("x".repeat(500)).lines[0]).toHaveLength(200);
		expect(previewOf("  \n")).toEqual({ lines: [], more: 0 });
	});
	test("the reducer stores the preview and Ctrl+O's toggle flips the flag", () => {
		const start = initialHudState({ provider: "demo", model: "m" }, "normal");
		const done = reduceHud(
			start,
			at({
				type: "tool_result",
				durationMs: 5,
				result: {
					type: "tool_result",
					callId: call,
					isError: false,
					content: [{ type: "text", text: "a\nb" }],
				},
			}),
		);
		expect(done.tools[call]?.preview).toEqual(["a", "b"]);
		expect(done.tools[call]?.previewMore).toBe(0);
		const on = reduceHud(done, { type: "ui_tool_output_toggle" });
		expect(on.toolOutput).toBe(true);
		expect(reduceHud(on, { type: "ui_tool_output_toggle" }).toolOutput).toBe(
			false,
		);
	});
});

async function withSession() {
	const session = pushSession();
	const t = await mountTui({ session, width: 100, height: 40 });
	return { t, session };
}

describe("reply markdown on screen (spec 0013 AC-1, AC-4)", () => {
	test("a streamed reply renders headings, emphasis, lists and code without markers", async () => {
		const { t, session } = await withSession();
		try {
			session.push(at({ type: "turn_start", turnId: turn }));
			const chunks = [
				"# Plan\n\nThis is **bold** and `code`.\n\n",
				"- first\n- second\n\n```ts\nconst x = 1;\n",
				"```\n\nDone.",
			];
			for (const text of chunks) {
				session.push(at({ type: "text_delta", messageId: msg, text }));
				await t.advance(30);
			}
			session.push(at({ type: "turn_end", turnId: turn, reason: "done" }));
			await t.advance(50);
			const frame = t.frame();
			expect(frame).toContain("Plan");
			expect(frame).not.toContain("# Plan");
			expect(frame).toContain("This is bold and code.");
			expect(frame).not.toContain("**");
			expect(frame).toContain("const x = 1;");
			expect(frame).not.toContain("```");
			expect(frame).toMatch(/first/);
			expect(frame).toContain("Done.");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("Ctrl+O tool output (spec 0013 AC-5, AC-6)", () => {
	test("the tool stays one line until Ctrl+O shows its output", async () => {
		const { t, session } = await withSession();
		try {
			session.push(at({ type: "turn_start", turnId: turn }));
			session.push(
				at({
					type: "tool_call_start",
					messageId: msg,
					callId: call,
					name: "bash",
				}),
			);
			const lines = [...Array(10).keys()].map((i) => `out-${i}`).join("\n");
			session.push(
				at({
					type: "tool_result",
					durationMs: 100,
					result: {
						type: "tool_result",
						callId: call,
						isError: false,
						content: [{ type: "text", text: lines }],
					},
				}),
			);
			await t.advance(50);
			expect(t.frame()).not.toContain("out-0");
			t.setup.mockInput.pressKey("o", { ctrl: true });
			await t.advance(50);
			expect(t.frame()).toContain("out-0");
			expect(t.frame()).toContain("out-7");
			expect(t.frame()).not.toContain("out-8");
			expect(t.frame()).toContain("2 more lines");
			t.setup.mockInput.pressKey("o", { ctrl: true });
			await t.advance(50);
			expect(t.frame()).not.toContain("out-0");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});
