import { describe, expect, test } from "bun:test";
import type { ProviderSettings, Settings } from "@pk/schema";
import {
	createModelDirectory,
	listRequest,
	MAX_LIVE_OUTPUT,
	MODEL_CACHE_MS,
	normalizeModelId,
	OPENROUTER_MODELS_URL,
	priceIndex,
	publicPrice,
	publicWindow,
} from "./model-directory.ts";

const OPENROUTER_BODY = {
	data: [
		{
			id: "anthropic/claude-fable-5.2",
			name: "Anthropic: Claude Fable 5.2",
			context_length: 1_000_000,
			pricing: {
				prompt: "0.000008",
				completion: "0.00004",
				input_cache_read: "0.0000002",
			},
			top_provider: { max_completion_tokens: 128_000 },
			supported_parameters: ["tools", "temperature"],
			architecture: { input_modalities: ["text", "image"] },
		},
		{
			id: "openai/gpt-5.1",
			context_length: 400_000,
			pricing: { prompt: "0.00000125", completion: "0.00001" },
			supported_parameters: ["tools"],
		},
		{
			id: "meta-llama/llama-4-scout",
			pricing: { prompt: "0", completion: "0" },
		},
	],
};

const PROVIDERS: Readonly<Record<string, ProviderSettings>> = {
	openrouter: {
		api: "openai_chat",
		baseURL: "https://openrouter.ai/api/v1",
		apiKey: { env: "OPENROUTER_API_KEY" },
	},
	openai: {
		api: "openai_chat",
		baseURL: "https://api.openai.com/v1",
		apiKey: { env: "OPENAI_API_KEY" },
	},
	anthropic: {
		api: "anthropic_messages",
		apiKey: { env: "ANTHROPIC_API_KEY" },
	},
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

const directory = (opts: {
	fetch: (url: string) => Response | Promise<Response>;
	files?: Map<string, string>;
	now?: () => number;
	settings?: Settings;
}) => {
	const files = opts.files ?? new Map<string, string>();
	const urls: string[] = [];
	const dir = createModelDirectory({
		settings: opts.settings ?? {},
		providers: PROVIDERS,
		keyFor: (p) =>
			p === "openrouter" || p === "openai" ? "sk-test" : undefined,
		fetch: async (url) => {
			urls.push(url);
			return opts.fetch(url);
		},
		cacheDir: "/cache/models",
		read: async (path) => files.get(path),
		write: async (path, text) => {
			files.set(path, text);
		},
		now: opts.now ?? (() => 1_000_000),
	});
	return { dir, urls, files };
};

describe("model ids and prices", () => {
	test("ids normalize across vendors", () => {
		expect(normalizeModelId("claude-opus-4-5-20251101")).toBe(
			"claude-opus-4-5",
		);
		expect(normalizeModelId("Claude-Opus-4.5")).toBe("claude-opus-4-5");
		expect(normalizeModelId("gpt-4o-2024-08-06")).toBe("gpt-4o");
		expect(normalizeModelId("llama3:8b")).toBe("llama3");
	});

	test("the public price list prices a direct vendor model", async () => {
		const { parseOpenRouterModels } = await import("@pk/provider-openai");
		const index = priceIndex(
			parseOpenRouterModels(OPENROUTER_BODY, "openrouter"),
		);
		expect(
			publicPrice({ provider: "openai", model: "gpt-5.1-2025-11-13" }, index),
		).toEqual({
			input: 1.25,
			output: 10,
		});
		expect(
			publicPrice(
				{ provider: "openrouter", model: "anthropic/claude-fable-5.2" },
				index,
			)?.output,
		).toBe(40);
		expect(
			publicPrice({ provider: "openai", model: "nope" }, index),
		).toBeUndefined();
	});

	test("the public list gives a vendor model's real window, never another vendor's", async () => {
		const { parseOpenRouterModels } = await import("@pk/provider-openai");
		const index = priceIndex(
			parseOpenRouterModels(
				{
					data: [
						...OPENROUTER_BODY.data,
						{ id: "openai/gpt-5.1:extended", context_length: 2_000_000 },
						{ id: "x-ai/grok-9", context_length: 256_000 },
						{ id: "deepseek/deepseek-chat", context_length: 163_840 },
					],
				},
				"openrouter",
			),
		);
		expect(
			publicWindow({ provider: "openai", model: "gpt-5.1-2025-11-13" }, index),
		).toBe(400_000);
		expect(publicWindow({ provider: "xai", model: "grok-9" }, index)).toBe(
			256_000,
		);
		// DeepSeek on OpenRouter runs on other hosts: its window there is not DeepSeek's.
		expect(
			publicWindow({ provider: "deepseek", model: "deepseek-chat" }, index),
		).toBeUndefined();
		// Same bare id under a vendor pk cannot match: no window is guessed.
		expect(
			publicWindow({ provider: "groq", model: "gpt-5.1" }, index),
		).toBeUndefined();
		expect(
			publicWindow({ provider: "openai", model: "nope" }, index),
		).toBeUndefined();
	});

	test("list requests carry each vendor's auth header", () => {
		expect(
			listRequest("anthropic", PROVIDERS.anthropic as ProviderSettings, "k")
				?.headers,
		).toEqual({
			"x-api-key": "k",
			"anthropic-version": "2023-06-01",
		});
		expect(
			listRequest(
				"anthropic",
				PROVIDERS.anthropic as ProviderSettings,
				undefined,
			),
		).toBeUndefined();
		expect(
			listRequest("openai", PROVIDERS.openai as ProviderSettings, "k")?.url,
		).toBe("https://api.openai.com/v1/models");
		expect(listRequest("gemini", { api: "gemini" }, "g")?.headers).toEqual({
			"x-goog-api-key": "g",
		});
	});
});

describe("the live directory", () => {
	test("lists OpenRouter's real models with real prices, then serves them from the cache", async () => {
		const t = directory({
			fetch: (url) =>
				url.includes("openrouter.ai") ? json(OPENROUTER_BODY) : json({}, 404),
		});
		const first = await t.dir.list("openrouter");
		expect(first.models.map((m) => m.ref.model)).toEqual([
			"anthropic/claude-fable-5.2",
			"meta-llama/llama-4-scout",
			"openai/gpt-5.1",
		]);
		const info = t.dir.infoFor({
			provider: "openrouter",
			model: "openai/gpt-5.1",
		});
		expect(info.prices).toEqual({ input: 1.25, output: 10 });
		expect(info.contextWindow).toBe(400_000);
		expect(info.known).toBe(true);
		expect(t.files.has("/cache/models/openrouter.json")).toBe(true);
		const calls = t.urls.length;
		await t.dir.list("openrouter");
		expect(t.urls.filter((u) => u.endsWith("/models")).length).toBe(
			t.urls.slice(0, calls).filter((u) => u.endsWith("/models")).length,
		);
	});

	test("a provider without prices gets them from the public list", async () => {
		const t = directory({
			fetch: (url) =>
				url === OPENROUTER_MODELS_URL
					? json(OPENROUTER_BODY)
					: json({
							data: [
								{ id: "gpt-5.1" },
								{ id: "text-embedding-3-large" },
								{ id: "whisper-1" },
							],
						}),
		});
		await t.dir.warm([]);
		const list = await t.dir.list("openai");
		expect(list.models.map((m) => m.ref.model)).toEqual(["gpt-5.1"]);
		const info = t.dir.infoFor({ provider: "openai", model: "gpt-5.1" });
		expect(info.prices?.output).toBe(10);
		// OpenAI's own list has no window: the public list's real one is used and counts as known.
		expect(info.contextWindow).toBe(400_000);
		expect(info.known).toBe(true);
		// A model neither list knows keeps the stand in window, marked unknown.
		expect(
			t.dir.infoFor({ provider: "openai", model: "o-unlisted" }).known,
		).toBe(false);
	});

	test("a refused key reports why and keeps the cached list", async () => {
		const files = new Map([
			[
				"/cache/models/openai.json",
				JSON.stringify({
					fetchedAt: 0,
					models: [{ ref: { provider: "openai", model: "cached-model" } }],
				}),
			],
		]);
		const t = directory({
			fetch: () => json({}, 401),
			files,
			now: () => MODEL_CACHE_MS * 2,
		});
		const list = await t.dir.list("openai");
		expect(list.error).toBe("the API key was refused");
		expect(list.models.map((m) => m.ref.model)).toEqual(["cached-model"]);
	});

	test("a huge listed output limit is capped, and settings can raise it", async () => {
		const body = {
			data: [
				{
					id: "~google/gemini-neon-latest",
					context_length: 1_048_576,
					top_provider: { max_completion_tokens: 943_718 },
				},
				{ id: "small/model", top_provider: { max_completion_tokens: 4_096 } },
			],
		};
		const ref = { provider: "openrouter", model: "~google/gemini-neon-latest" };
		const t = directory({ fetch: () => json(body) });
		await t.dir.list("openrouter");
		expect(t.dir.infoFor(ref).maxOutput).toBe(MAX_LIVE_OUTPUT);
		expect(t.dir.infoFor(ref).contextWindow).toBe(1_048_576);
		expect(
			t.dir.infoFor({ provider: "openrouter", model: "small/model" }).maxOutput,
		).toBe(4_096);

		const raised = directory({
			fetch: () => json(body),
			settings: {
				models: {
					"openrouter/~google/gemini-neon-latest": { maxOutput: 200_000 },
				},
			},
		});
		await raised.dir.list("openrouter");
		expect(raised.dir.infoFor(ref).maxOutput).toBe(200_000);
	});

	test("the built in catalog and settings still win", () => {
		const t = directory({ fetch: () => json({}) });
		expect(
			t.dir.infoFor({ provider: "anthropic", model: "claude-opus-5-5" }).prices
				?.input,
		).toBe(4);
		expect(
			t.dir.infoFor({ provider: "openai", model: "unknown" }).prices,
		).toBeUndefined();
	});
});
