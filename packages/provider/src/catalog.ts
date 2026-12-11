import type {
	EffortLevel,
	EffortSupport,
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
	/**
	 * Whether `contextWindow` is the model's real window (from the catalog, settings or the provider's
	 * model list) rather than the stand in default. Screens show the window only when this is true.
	 */
	readonly known: boolean;
	/** The effort levels the model takes (spec 0045 AC-2). Absent means effort is not supported. */
	readonly effort?: ModelEffort;
}

/** A model's effort support and where pk learned it. `levels` is never empty here. */
export interface ModelEffort extends EffortSupport {
	readonly source: "settings" | "catalog" | "live";
}

/** A catalog entry's effort facts; `mode` says which request shape the adapter uses (spec 0045). */
export interface CatalogEffort {
	readonly levels: readonly EffortLevel[];
	readonly default?: EffortLevel;
	readonly mode: "effort" | "budget";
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
	/** The effort levels this model takes; absent means none. */
	readonly effort?: CatalogEffort;
}

/** The day the catalog's facts were read from the vendor's model and effort tables. */
export const CATALOG_DATE = "2026-12-09";

const ALL_LEVELS: readonly EffortLevel[] = [
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];
const NO_XHIGH: readonly EffortLevel[] = ["low", "medium", "high", "max"];

const effortOf = (
	levels: readonly EffortLevel[],
	byDefault: EffortLevel | undefined,
	mode: CatalogEffort["mode"] = "effort",
): CatalogEffort => ({
	levels,
	...(byDefault === undefined ? {} : { default: byDefault }),
	mode,
});

/** Spec 0045 catalog effort table. */
const EFFORT_ALL_HIGH = effortOf(ALL_LEVELS, "high");
const EFFORT_ALL_MEDIUM = effortOf(ALL_LEVELS, "medium");
const EFFORT_NO_XHIGH = effortOf(NO_XHIGH, "high");
const EFFORT_BUDGET = effortOf(ALL_LEVELS, undefined, "budget");

const withEffort = (
	entry: CatalogEntry,
	effort: CatalogEffort,
): CatalogEntry => ({ ...entry, effort });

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
		"claude-fable-5-2": withEffort(claude(8, 40, 0.2), EFFORT_ALL_HIGH),
		"claude-fable-5-1": withEffort(claude(10, 50), EFFORT_ALL_HIGH),
		"claude-fable-5": withEffort(claude(10, 50), EFFORT_ALL_HIGH),
		"claude-opus-5-5": withEffort(claude(4, 20, 0.2), EFFORT_ALL_MEDIUM),
		"claude-opus-5": withEffort(claude(5, 25), EFFORT_ALL_HIGH),
		"claude-opus-4-8": withEffort(claude(5, 25), EFFORT_ALL_HIGH),
		"claude-opus-4-7": withEffort(claude(5, 25), EFFORT_ALL_HIGH),
		"claude-opus-4-6": withEffort(claude(5, 25), EFFORT_NO_XHIGH),
		"claude-sonnet-5-5": withEffort(claude(2, 10, 0.1), EFFORT_ALL_HIGH),
		"claude-sonnet-5": withEffort(claude(2, 10), EFFORT_ALL_HIGH),
		"claude-sonnet-4-6": withEffort(claude(3, 15), EFFORT_NO_XHIGH),
		"claude-haiku-5-5": {
			...claude(0.1, 0.5),
			longPrompt: {
				above: 100_000,
				prices: { input: 0.5, output: 2.5, cacheWrite: 0.625 },
			},
			effort: EFFORT_ALL_MEDIUM,
		},
		"claude-haiku-4-5": withEffort(
			claude(1, 5, undefined, 200_000, 64_000),
			EFFORT_BUDGET,
		),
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

/** Support with a source, or `undefined` when it lists no levels. */
function withSource(
	support: EffortSupport | CatalogEffort | undefined,
	source: ModelEffort["source"],
): ModelEffort | undefined {
	if (support === undefined || support.levels.length === 0) return undefined;
	return {
		levels: support.levels,
		...(support.default === undefined ? {} : { default: support.default }),
		source,
	};
}

/**
 * A model's effort support (spec 0045 AC-2): the settings override, then the catalog entry, then
 * the live list, else `undefined` (not supported). An override with empty `levels` turns it off. Pure.
 */
export function effortSupport(
	ref: ModelRef,
	overrides?: Readonly<Record<string, ModelOverride>>,
	live?: EffortSupport,
): ModelEffort | undefined {
	const setting = overrides?.[`${ref.provider}/${ref.model}`]?.effort;
	if (setting !== undefined) return withSource(setting, "settings");
	const entry = catalogEntry(ref)?.effort;
	if (entry !== undefined) return withSource(entry, "catalog");
	return withSource(live, "live");
}

/**
 * What pk knows about `ref`: the settings override (merged field by field), then the catalog, then
 * defaults. A local preset (ollama, lmstudio) is priced at zero. `liveEffort` is the effort support
 * the provider's model list reported, used only when settings and the catalog say nothing.
 */
export function modelInfo(
	ref: ModelRef,
	overrides?: Readonly<Record<string, ModelOverride>>,
	liveEffort?: EffortSupport,
): ModelInfo {
	const effort = effortSupport(ref, overrides, liveEffort);
	const withEffortFact = (info: ModelInfo): ModelInfo =>
		effort === undefined ? info : { ...info, effort };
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
	if (override === undefined) return withEffortFact(base);
	return withEffortFact({
		contextWindow: override.contextWindow ?? base.contextWindow,
		maxOutput: override.maxOutput ?? base.maxOutput,
		tools: override.tools ?? base.tools,
		images: override.images ?? base.images,
		...(override.prices !== undefined
			? { prices: override.prices }
			: base.prices !== undefined
				? { prices: base.prices }
				: {}),
		known: override.contextWindow !== undefined || base.known,
	});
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
