import type {
	MicroUsd,
	ModelOverride,
	ModelPrices,
	ModelRef,
	ProviderId,
	ProviderSettings,
	Usage,
} from "@pk/schema";

/** One provider pk knows without settings (spec 0018 AC-1). */
export interface ProviderPreset {
	readonly settings: ProviderSettings;
	/** A server on this machine: no key, and free to call. */
	readonly local: boolean;
}

const openaiCompatible = (baseURL: string, env: string): ProviderPreset => ({
	settings: { api: "openai_chat", baseURL, apiKey: { env } },
	local: false,
});

const localServer = (baseURL: string): ProviderPreset => ({
	settings: { api: "openai_chat", baseURL },
	local: true,
});

/** The providers pk knows by name. A user `providers.<id>` entry replaces one whole. */
export const PROVIDER_PRESETS: Readonly<Record<ProviderId, ProviderPreset>> = {
	anthropic: {
		settings: {
			api: "anthropic_messages",
			apiKey: { env: "ANTHROPIC_API_KEY" },
		},
		local: false,
	},
	openai: openaiCompatible("https://api.openai.com/v1", "OPENAI_API_KEY"),
	// spec 0030 AC-1: the native Gemini API.
	gemini: {
		settings: { api: "gemini", apiKey: { env: "GEMINI_API_KEY" } },
		local: false,
	},
	xai: openaiCompatible("https://api.x.ai/v1", "XAI_API_KEY"),
	mistral: openaiCompatible("https://api.mistral.ai/v1", "MISTRAL_API_KEY"),
	deepseek: openaiCompatible("https://api.deepseek.com/v1", "DEEPSEEK_API_KEY"),
	openrouter: openaiCompatible(
		"https://openrouter.ai/api/v1",
		"OPENROUTER_API_KEY",
	),
	groq: openaiCompatible("https://api.groq.com/openai/v1", "GROQ_API_KEY"),
	together: openaiCompatible("https://api.together.xyz/v1", "TOGETHER_API_KEY"),
	ollama: localServer("http://localhost:11434/v1"),
	lmstudio: localServer("http://localhost:1234/v1"),
};

/** What pk knows about one model, after settings, the catalog and defaults (spec 0018 AC-3). */
export interface ModelInfo {
	readonly contextWindow: number;
	readonly maxOutput: number;
	readonly tools: boolean;
	readonly images: boolean;
	/** US dollars per million tokens. Absent means the price is unknown. */
	readonly prices?: ModelPrices;
	/** Whether the facts came from the catalog or settings rather than defaults. */
	readonly known: boolean;
}

/** One catalog entry: the facts plus an optional long prompt price tier. */
export interface CatalogEntry {
	readonly contextWindow: number;
	readonly maxOutput: number;
	readonly prices: ModelPrices;
	/** Prices used when a call's input tokens pass `above`. */
	readonly longPrompt?: {
		readonly above: number;
		readonly prices: ModelPrices;
	};
}

/** The day the catalog's facts were read from the vendor's model table. */
export const CATALOG_DATE = "2026-11-03";

const MILLION = 1_000_000;

const claude = (
	input: number,
	output: number,
	cacheRead?: number,
	contextWindow = MILLION,
	maxOutput = 128_000,
): CatalogEntry => ({
	contextWindow,
	maxOutput,
	prices: {
		input,
		output,
		...(cacheRead === undefined ? {} : { cacheRead }),
		cacheWrite: input * 1.25,
	},
});

/** Claude models by id, from Anthropic's model table on `CATALOG_DATE`. Tools and images are always on. */
export const MODEL_CATALOG: Readonly<
	Record<ProviderId, Readonly<Record<string, CatalogEntry>>>
> = {
	anthropic: {
		"claude-fable-5-2": claude(8, 40, 0.2),
		"claude-fable-5-1": claude(10, 50),
		"claude-fable-5": claude(10, 50),
		"claude-opus-5-5": claude(4, 20, 0.2),
		"claude-opus-5": claude(5, 25),
		"claude-opus-4-8": claude(5, 25),
		"claude-opus-4-7": claude(5, 25),
		"claude-opus-4-6": claude(5, 25),
		"claude-sonnet-5-5": claude(2, 10, 0.1),
		"claude-sonnet-5": claude(2, 10),
		"claude-sonnet-4-6": claude(3, 15),
		"claude-haiku-5-5": {
			...claude(0.1, 0.5),
			longPrompt: {
				above: 100_000,
				prices: { input: 0.5, output: 2.5, cacheWrite: 0.625 },
			},
		},
		"claude-haiku-4-5": claude(1, 5, undefined, 200_000, 64_000),
	},
};

const DEFAULT_INFO: ModelInfo = {
	contextWindow: 128_000,
	maxOutput: 8_192,
	tools: true,
	images: false,
	known: false,
};

const ZERO_PRICES: ModelPrices = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
};

/** The catalog entry for a ref; for `openrouter`, `anthropic/<id>` finds the Claude entry `<id>`. */
export function catalogEntry(ref: ModelRef): CatalogEntry | undefined {
	const direct = MODEL_CATALOG[ref.provider]?.[ref.model];
	if (direct !== undefined) return direct;
	if (ref.provider !== "openrouter") return undefined;
	const slash = ref.model.indexOf("/");
	if (slash < 0) return undefined;
	return MODEL_CATALOG[ref.model.slice(0, slash)]?.[ref.model.slice(slash + 1)];
}

/**
 * What pk knows about `ref`: the settings override (merged field by field), then the catalog, then
 * defaults. A local preset (ollama, lmstudio) is priced at zero.
 */
export function modelInfo(
	ref: ModelRef,
	overrides?: Readonly<Record<string, ModelOverride>>,
): ModelInfo {
	const entry = catalogEntry(ref);
	const local = PROVIDER_PRESETS[ref.provider]?.local === true;
	const base: ModelInfo =
		entry === undefined
			? { ...DEFAULT_INFO, ...(local ? { prices: ZERO_PRICES } : {}) }
			: {
					contextWindow: entry.contextWindow,
					maxOutput: entry.maxOutput,
					tools: true,
					images: true,
					prices: entry.prices,
					known: true,
				};
	const override = overrides?.[`${ref.provider}/${ref.model}`];
	if (override === undefined) return base;
	return {
		contextWindow: override.contextWindow ?? base.contextWindow,
		maxOutput: override.maxOutput ?? base.maxOutput,
		tools: override.tools ?? base.tools,
		images: override.images ?? base.images,
		...(override.prices !== undefined
			? { prices: override.prices }
			: base.prices !== undefined
				? { prices: base.prices }
				: {}),
		known: true,
	};
}

/** The prices for one call, switching to the long prompt tier when the catalog entry has one. */
export function pricesFor(
	ref: ModelRef,
	info: ModelInfo,
	usage: Usage,
): ModelPrices | undefined {
	const entry = catalogEntry(ref);
	const tier = entry?.longPrompt;
	if (
		tier !== undefined &&
		info.prices === entry?.prices &&
		usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens >
			tier.above
	) {
		return tier.prices;
	}
	return info.prices;
}

/**
 * The cost of one call in whole micro dollars, rounded: each token count times its price per million.
 * A missing cache price uses the input price, so the figure never under counts. No prices gives
 * `undefined`.
 */
export function priceUsage(
	prices: ModelPrices | undefined,
	usage: Usage,
): MicroUsd | undefined {
	if (prices === undefined) return undefined;
	const usd =
		usage.inputTokens * prices.input +
		usage.outputTokens * prices.output +
		usage.cacheReadTokens * (prices.cacheRead ?? prices.input) +
		usage.cacheWriteTokens * (prices.cacheWrite ?? prices.input);
	// Prices are per million tokens and micro dollars are millionths, so the two scales cancel.
	return Math.round(usd);
}
