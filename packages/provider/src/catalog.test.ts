import { describe, expect, test } from "bun:test";
import { Usage } from "@pk/schema";
import {
	CATALOG_DATE,
	MODEL_CATALOG,
	modelInfo,
	PROVIDER_PRESETS,
	pricesFor,
	priceUsage,
} from "./catalog.ts";

const usage = (u: Partial<Usage>): Usage => Usage.parse(u);

describe("provider presets (spec 0018 AC-1)", () => {
	test("eleven presets with their endpoints and key variables", () => {
		expect(Object.keys(PROVIDER_PRESETS).sort()).toEqual(
			[
				"anthropic",
				"deepseek",
				"gemini",
				"groq",
				"lmstudio",
				"mistral",
				"ollama",
				"openai",
				"openrouter",
				"together",
				"xai",
			].sort(),
		);
		expect(PROVIDER_PRESETS.anthropic?.settings).toEqual({
			api: "anthropic_messages",
			apiKey: { env: "ANTHROPIC_API_KEY" },
		});
		expect(PROVIDER_PRESETS.groq?.settings).toEqual({
			api: "openai_chat",
			baseURL: "https://api.groq.com/openai/v1",
			apiKey: { env: "GROQ_API_KEY" },
		});
		expect(PROVIDER_PRESETS.ollama).toEqual({
			settings: { api: "openai_chat", baseURL: "http://localhost:11434/v1" },
			local: true,
		});
		expect(PROVIDER_PRESETS.lmstudio?.local).toBe(true);
		expect(PROVIDER_PRESETS.openai?.local).toBe(false);
	});
});

describe("model catalog (AC-2)", () => {
	test("Claude facts, cache write at 1.25 times input", () => {
		expect(CATALOG_DATE).toBe("2026-11-03");
		const opus = MODEL_CATALOG.anthropic?.["claude-opus-5-5"];
		expect(opus?.contextWindow).toBe(1_000_000);
		expect(opus?.maxOutput).toBe(128_000);
		expect(opus?.prices).toEqual({
			input: 4,
			output: 20,
			cacheRead: 0.2,
			cacheWrite: 5,
		});
		const haiku = MODEL_CATALOG.anthropic?.["claude-haiku-4-5"];
		expect(haiku?.contextWindow).toBe(200_000);
		expect(haiku?.maxOutput).toBe(64_000);
	});
});

describe("modelInfo (AC-3)", () => {
	test("a catalog model is known, with tools and images", () => {
		const info = modelInfo({
			provider: "anthropic",
			model: "claude-sonnet-5-5",
		});
		expect(info).toMatchObject({
			contextWindow: 1_000_000,
			maxOutput: 128_000,
			tools: true,
			images: true,
			known: true,
		});
		expect(info.prices?.input).toBe(2);
	});

	test("OpenRouter finds the vendor model", () => {
		const info = modelInfo({
			provider: "openrouter",
			model: "anthropic/claude-opus-5-5",
		});
		expect(info.known).toBe(true);
		expect(info.prices?.output).toBe(20);
	});

	test("unknown models get defaults and no prices", () => {
		expect(modelInfo({ provider: "openai", model: "gpt-x" })).toEqual({
			contextWindow: 128_000,
			maxOutput: 8_192,
			tools: true,
			images: false,
			known: false,
		});
	});

	test("local presets are free", () => {
		const info = modelInfo({ provider: "ollama", model: "qwen" });
		expect(info.known).toBe(false);
		expect(priceUsage(info.prices, usage({ inputTokens: 5000 }))).toBe(0);
	});

	test("settings merge field by field over the catalog", () => {
		const info = modelInfo(
			{ provider: "anthropic", model: "claude-opus-5-5" },
			{ "anthropic/claude-opus-5-5": { maxOutput: 32_000 } },
		);
		expect(info.maxOutput).toBe(32_000);
		expect(info.contextWindow).toBe(1_000_000);
		expect(info.prices?.input).toBe(4);
		const tiny = modelInfo(
			{ provider: "ollama", model: "tiny" },
			{ "ollama/tiny": { tools: false, contextWindow: 8_000 } },
		);
		expect(tiny).toMatchObject({
			tools: false,
			contextWindow: 8_000,
			known: true,
		});
	});
});

describe("priceUsage (AC-4)", () => {
	test("tokens times prices per million, in micro dollars", () => {
		expect(
			priceUsage(
				{ input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
				usage({
					inputTokens: 1000,
					outputTokens: 1000,
					cacheReadTokens: 1000,
					cacheWriteTokens: 1000,
				}),
			),
		).toBe(3000 + 15000 + 300 + 3750);
	});

	test("missing cache prices use the input price, and rounding is to whole micro dollars", () => {
		expect(
			priceUsage(
				{ input: 2, output: 10 },
				usage({ cacheReadTokens: 1000, cacheWriteTokens: 1000 }),
			),
		).toBe(4000);
		expect(
			priceUsage({ input: 0.1, output: 0.5 }, usage({ inputTokens: 3 })),
		).toBe(0);
	});

	test("no prices is undefined", () => {
		expect(priceUsage(undefined, usage({ inputTokens: 10 }))).toBeUndefined();
	});

	test("Haiku 5.5 long prompts use the higher tier", () => {
		const ref = { provider: "anthropic", model: "claude-haiku-5-5" };
		const info = modelInfo(ref);
		const short = usage({ inputTokens: 100_000 });
		const long = usage({ inputTokens: 100_001 });
		expect(pricesFor(ref, info, short)?.input).toBe(0.1);
		expect(pricesFor(ref, info, long)?.input).toBe(0.5);
		expect(priceUsage(pricesFor(ref, info, long), long)).toBe(50_001);
	});
});
