import { describe, expect, test } from "bun:test";
import {
	parseCompatModels,
	parseOpenRouterModels,
	perMillionPrices,
} from "./models.ts";

describe("model lists", () => {
	test("OpenRouter prices per token become prices per million", () => {
		expect(
			perMillionPrices({
				prompt: 0.000003,
				completion: 0.000015,
				input_cache_read: 0.0000003,
			}),
		).toEqual({
			input: 3,
			output: 15,
			cacheRead: 0.3,
		});
		expect(perMillionPrices({ prompt: -1, completion: 0 })).toBeUndefined();
		const [model] = parseOpenRouterModels(
			{
				data: [
					{
						id: "x-ai/grok-5",
						name: "xAI: Grok 5",
						context_length: "256000",
						pricing: { prompt: "0.000002", completion: "0.00001" },
						supported_parameters: ["temperature"],
					},
				],
			},
			"openrouter",
		);
		expect(model).toEqual({
			ref: { provider: "openrouter", model: "x-ai/grok-5" },
			name: "xAI: Grok 5",
			contextWindow: 256_000,
			tools: false,
			prices: { input: 2, output: 10 },
		});
	});

	test("a model taking reasoning gets low, medium, high (spec 0045 AC-3)", () => {
		const [thinks, plain] = parseOpenRouterModels(
			{
				data: [
					{ id: "a/b", supported_parameters: ["tools", "reasoning"] },
					{ id: "c/d", supported_parameters: ["tools"] },
				],
			},
			"openrouter",
		);
		expect(thinks?.effort).toEqual({ levels: ["low", "medium", "high"] });
		expect(plain).not.toHaveProperty("effort");
	});

	test("compatible servers: chat models only, with the extras vendors add", () => {
		const models = parseCompatModels(
			[
				{
					id: "meta-llama/Llama-3.3-70B",
					type: "chat",
					context_length: 131072,
					pricing: { input: 0.88, output: 0.88 },
				},
				{ id: "BAAI/bge-large", type: "embedding" },
				{
					id: "mistral-large-latest",
					capabilities: {
						completion_chat: true,
						function_calling: true,
						vision: false,
					},
					max_context_length: 128000,
				},
				{ id: "whisper-large-v3", active: true },
				{ id: "old-model", active: false },
			],
			"together",
		);
		expect(models.map((m) => m.ref.model)).toEqual([
			"meta-llama/Llama-3.3-70B",
			"mistral-large-latest",
		]);
		expect(models[0]?.prices).toEqual({ input: 0.88, output: 0.88 });
		expect(models[1]?.tools).toBe(true);
	});
});
