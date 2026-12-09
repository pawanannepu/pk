import { describe, expect, test } from "bun:test";
import { parseAnthropicModels } from "./models.ts";

describe("Anthropic /v1/models", () => {
	test("every listed model, with its display name", () => {
		expect(
			parseAnthropicModels(
				{
					data: [
						{
							id: "claude-opus-5-5",
							display_name: "Claude Opus 5.5",
							type: "model",
						},
						{ nope: 1 },
					],
					has_more: false,
				},
				"anthropic",
			),
		).toEqual([
			{
				ref: { provider: "anthropic", model: "claude-opus-5-5" },
				name: "Claude Opus 5.5",
				tools: true,
				images: true,
			},
		]);
	});
});
