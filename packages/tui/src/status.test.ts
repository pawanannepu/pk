import { describe, expect, test } from "bun:test";
import { type StatusInput, statusValues, statusWidth } from "./status.ts";

const input: StatusInput = {
	mode: "accept_edits",
	model: { provider: "anthropic", model: "claude-sonnet-5-5-long-name" },
	totalTokens: 31_900,
	costText: "$0.03",
	contextTokens: 850_000,
	contextWindow: 1_000_000,
	ellipsis: "…",
};
const texts = (width: number, from: StatusInput = input) =>
	statusValues(from, width).map((v) => v.text);

describe("statusValues (spec 0022)", () => {
	test("the full form, with context in the warning range (AC-1, AC-3)", () => {
		const values = statusValues(input, 200);
		expect(values.map((v) => v.text)).toEqual([
			"accept_edits",
			"anthropic/claude-sonnet-5-5-long-name",
			"ctx 85%",
			"31.9k tok",
			"$0.03",
		]);
		expect(values.find((v) => v.kind === "context")?.warn).toBe(true);
	});

	test("no context value before a call or without a window", () => {
		expect(texts(200, { ...input, contextTokens: 0 })).not.toContain("ctx 85%");
		const { contextWindow: _w, ...noWindow } = input;
		expect(texts(200, noWindow).some((t) => t.startsWith("ctx"))).toBe(false);
	});

	test("each shrinking form in order (AC-2)", () => {
		const widthOf = (list: readonly string[]) =>
			statusWidth(list.map((text) => ({ kind: "mode", text, warn: false })));
		const forms = [
			[
				"accept_edits",
				"anthropic/claude-sonnet-5-5-long-name",
				"ctx 85%",
				"$0.03",
			],
			["accept_edits", "claude-sonnet-5-5-long-name", "ctx 85%", "$0.03"],
			["accept_edits", "claude-sonnet-5-5-long-name", "$0.03"],
			["accept_edits", "claude-sonnet-5…", "$0.03"],
			["accept_edits", "$0.03"],
		];
		for (const form of forms) {
			expect(texts(widthOf(form))).toEqual(form);
		}
		expect(texts(5)).toEqual(["accept_edits"]);
	});

	test("secrets and control characters never show (AC-4)", () => {
		const leaky = {
			...input,
			model: {
				provider: "x",
				model: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
			},
		};
		const shown = texts(400, leaky).join(" ");
		expect(shown).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
	});
});
