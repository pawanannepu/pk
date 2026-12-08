import { describe, expect, test } from "bun:test";
import { modelInfo } from "@pk/provider";
import { modelNotices } from "./session-setup.ts";

describe("model start notices (spec 0018 AC-7)", () => {
	test("a known model with tools has no notices", () => {
		const ref = { provider: "anthropic", model: "claude-opus-5-5" };
		expect(modelNotices(ref, modelInfo(ref))).toEqual([]);
	});

	test("an unknown model gets the defaults notice", () => {
		const ref = { provider: "openai", model: "gpt-x" };
		expect(modelNotices(ref, modelInfo(ref))).toEqual([
			{
				level: "info",
				code: "model.unknown",
				text: "pk has no facts for openai/gpt-x; using defaults (128k context). Add them under models in your settings.",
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
		]);
	});
});
