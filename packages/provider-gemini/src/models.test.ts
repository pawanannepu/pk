import { describe, expect, test } from "bun:test";
import { parseGeminiModels } from "./models.ts";

describe("Gemini models.list", () => {
	test("keeps content models with their limits; drops embeddings", () => {
		const models = parseGeminiModels(
			{
				models: [
					{
						name: "models/gemini-3-pro",
						displayName: "Gemini 3 Pro",
						inputTokenLimit: 1_048_576,
						outputTokenLimit: 65_536,
						supportedGenerationMethods: ["generateContent", "countTokens"],
					},
					{
						name: "models/text-embedding-004",
						supportedGenerationMethods: ["embedContent"],
					},
					{ bad: true },
				],
			},
			"gemini",
		);
		expect(models).toEqual([
			{
				ref: { provider: "gemini", model: "gemini-3-pro" },
				name: "Gemini 3 Pro",
				contextWindow: 1_048_576,
				maxOutput: 65_536,
				tools: true,
				images: true,
			},
		]);
	});
});

describe("Gemini effort support (spec 0045 AC-3)", () => {
	test("a thinking model gets low and high; others nothing", () => {
		const models = parseGeminiModels(
			{
				models: [
					{
						name: "models/gemini-3-pro",
						supportedGenerationMethods: ["generateContent"],
						thinking: true,
					},
					{
						name: "models/gemini-lite",
						supportedGenerationMethods: ["generateContent"],
					},
				],
			},
			"gemini",
		);
		expect(models[0]?.effort).toEqual({ levels: ["low", "high"] });
		expect(models[1]).not.toHaveProperty("effort");
	});
});
