import { describe, expect, test } from "bun:test";
import { modelInfo } from "@pk/provider";
import { modelNotices } from "./session-setup.ts";

describe("model start notices (spec 0018 AC-7)", () => {
	test("a known model with tools has no notices", () => {
		const ref = { provider: "anthropic", model: "claude-opus-5-5" };
		expect(modelNotices(ref, modelInfo(ref))).toEqual([]);
	});

	test("a model whose window pk does not know gets the window notice", () => {
		const ref = { provider: "openai", model: "gpt-x" };
		expect(modelNotices(ref, modelInfo(ref))).toEqual([
			{
				level: "info",
				code: "model.unknown",
				text: "pk does not know the context window of openai/gpt-x; it compacts as if it were 128k. Set contextWindow under models in your settings.",
			},
		]);
	});

	test("a model without tools warns first", () => {
		const ref = { provider: "ollama", model: "tiny" };
		const notices = modelNotices(
			ref,
			modelInfo(ref, { "ollama/tiny": { tools: false } }),
		);
		expect(notices).toEqual([
			{
				level: "warning",
				code: "model.no_tools",
				text: "ollama/tiny does not support tool calling; pk can only chat with it.",
			},
			{
				level: "info",
				code: "model.unknown",
				text: "pk does not know the context window of ollama/tiny; it compacts as if it were 128k. Set contextWindow under models in your settings.",
			},
		]);
	});

	test("a window from settings counts as known", () => {
		const ref = { provider: "ollama", model: "tiny" };
		expect(
			modelNotices(
				ref,
				modelInfo(ref, { "ollama/tiny": { contextWindow: 8_000 } }),
			),
		).toEqual([]);
	});
});
