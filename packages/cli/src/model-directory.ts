import { join } from "node:path";
import { catalogEntry, type ModelInfo, modelInfo } from "@pk/provider";
import { parseAnthropicModels } from "@pk/provider-anthropic";
import { parseGeminiModels } from "@pk/provider-gemini";
import { parseCompatModels, parseOpenRouterModels } from "@pk/provider-openai";
import {
	type LiveModel,
	liveModelsOf,
	ModelListCache,
	type ModelOverride,
	type ModelPrices,
	type ModelRef,
	type ProviderId,
	type ProviderSettings,
	type Settings,
} from "@pk/schema";

export type { LiveModel } from "@pk/schema";

/**
 * The live model directory: every model a provider's API lists for your key, with the context
 * window, tool support and real prices where the provider (or OpenRouter's public model list) gives
 * them. Nothing here is hard coded: the lists come from each provider's `/models` endpoint and are
 * cached on disk for `MODEL_CACHE_MS` so `/model` opens at once.
 */

/** How long a fetched list stays fresh on disk. */
export const MODEL_CACHE_MS = 6 * 60 * 60 * 1000;
/** How long one `/models` request may take. */
export const MODEL_FETCH_TIMEOUT_MS = 8_000;
/**
 * The most output pk asks for on the word of a provider's live list. Some lists give nearly the whole
 * context window as the output limit (943,718 tokens), and OpenRouter refuses a request whose
 * `max_tokens` the account could not pay for in full. `maxOutput` in settings can go higher.
 */
export const MAX_LIVE_OUTPUT = 64_000;
/** OpenRouter's public model list: no key needed, and it prices models of every major vendor. */
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
/** The pseudo provider the public price list is cached under. */
const PRICE_INDEX = "_prices";

/** OpenRouter's vendor prefix for a provider id, for matching prices. */
const VENDOR_PREFIX: Readonly<Record<string, string>> = {
	openai: "openai",
	anthropic: "anthropic",
	gemini: "google",
	xai: "x-ai",
	mistral: "mistralai",
	deepseek: "deepseek",
};

/**
 * The vendors whose models OpenRouter serves from the vendor's own API, so its context length is
 * the vendor's. DeepSeek is left out: OpenRouter serves it through other hosts with other windows.
 */
const WINDOW_VENDORS: ReadonlySet<string> = new Set([
	"openai",
	"anthropic",
	"gemini",
	"xai",
	"mistral",
]);

/**
 * A model id reduced for matching across vendors: lowercase, a trailing date dropped, dots and
 * underscores as dashes, and `-latest` dropped. Pure.
 */
export function normalizeModelId(id: string): string {
	return id
		.toLowerCase()
		.replace(/:.*$/, "")
		.replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, "")
		.replace(/-latest$/, "")
		.replace(/[._]/g, "-");
}

/**
 * Prices by normalized `vendor/model` and by the bare model id when that is unique, plus context
 * windows by normalized `vendor/model` only: a window is never guessed from another vendor's model.
 */
export interface PriceIndex {
	readonly byVendor: ReadonlyMap<string, ModelPrices>;
	readonly byModel: ReadonlyMap<string, ModelPrices>;
	readonly windows: ReadonlyMap<string, number>;
}

/** An index with nothing in it, before the public list is read. */
const EMPTY_INDEX: PriceIndex = {
	byVendor: new Map(),
	byModel: new Map(),
	windows: new Map(),
};

/** Builds the price index from OpenRouter's public list. Pure. */
export function priceIndex(models: readonly LiveModel[]): PriceIndex {
	const byVendor = new Map<string, ModelPrices>();
	const bare = new Map<string, ModelPrices | null>();
	const windows = new Map<string, number>();
	for (const m of models) {
		const slash = m.ref.model.indexOf("/");
		if (slash < 0) continue;
		const vendor = m.ref.model.slice(0, slash);
		const model = normalizeModelId(m.ref.model.slice(slash + 1));
		// A `:free` or `:extended` variant can have another window than the vendor's own model.
		if (m.contextWindow !== undefined && !m.ref.model.includes(":")) {
			windows.set(`${vendor}/${model}`, m.contextWindow);
		}
		if (m.prices === undefined) continue;
		byVendor.set(`${vendor}/${model}`, m.prices);
		// A bare id two vendors share is ambiguous: it matches neither.
		bare.set(model, bare.has(model) ? null : m.prices);
	}
	const byModel = new Map<string, ModelPrices>();
	for (const [k, v] of bare) if (v !== null) byModel.set(k, v);
	return { byVendor, byModel, windows };
}

/** The public price for a ref, when OpenRouter lists the same model. Pure. */
export function publicPrice(
	ref: ModelRef,
	index: PriceIndex,
): ModelPrices | undefined {
	const slash = ref.model.lastIndexOf("/");
	const bare = normalizeModelId(
		slash < 0 ? ref.model : ref.model.slice(slash + 1),
	);
	const vendor = VENDOR_PREFIX[ref.provider];
	if (vendor !== undefined) {
		const hit = index.byVendor.get(`${vendor}/${bare}`);
		if (hit !== undefined) return hit;
	}
	if (slash >= 0) {
		const hit = index.byVendor.get(normalizeModelId(ref.model));
		if (hit !== undefined) return hit;
	}
	return index.byModel.get(bare);
}

/**
 * The context window the public list gives for a model of a vendor in `WINDOW_VENDORS` (OpenAI and
 * xAI, whose own `/models` lists leave it out), or `undefined`. Pure.
 */
export function publicWindow(
	ref: ModelRef,
	index: PriceIndex,
): number | undefined {
	const vendor = VENDOR_PREFIX[ref.provider];
	if (vendor === undefined || !WINDOW_VENDORS.has(ref.provider)) {
		return undefined;
	}
	return index.windows.get(`${vendor}/${normalizeModelId(ref.model)}`);
}

/**
 * A live model as a settings style override, for `modelInfo`; `window` fills a missing window and
 * the output limit is held to `MAX_LIVE_OUTPUT`. Pure.
 */
export function overrideOf(
	model: LiveModel,
	prices: ModelPrices | undefined,
	window?: number,
): ModelOverride {
	const price = model.prices ?? prices;
	const contextWindow = model.contextWindow ?? window;
	return {
		...(contextWindow === undefined ? {} : { contextWindow }),
		...(model.maxOutput === undefined
			? {}
			: { maxOutput: Math.min(model.maxOutput, MAX_LIVE_OUTPUT) }),
		...(model.tools === undefined ? {} : { tools: model.tools }),
		...(model.images === undefined ? {} : { images: model.images }),
		...(price === undefined ? {} : { prices: price }),
		...(model.effort === undefined ? {} : { effort: model.effort }),
	};
}

/** The `fetch` the directory uses. */
export type DirectoryFetch = (
	url: string,
	init: RequestInit,
) => Promise<Response>;

/** What the directory needs from the composition root. */
export interface ModelDirectoryDeps {
	readonly settings: Settings;
	/** Every provider pk knows: built ins plus settings entries. */
	readonly providers: Readonly<Record<ProviderId, ProviderSettings>>;
	/** The provider's API key, or `undefined` when none is set. Keyless providers get `undefined`. */
	readonly keyFor: (provider: ProviderId) => string | undefined;
	readonly fetch: DirectoryFetch;
	/** The cache folder, like `<cache>/models`. */
	readonly cacheDir: string;
	readonly read: (path: string) => Promise<string | undefined>;
	readonly write: (path: string, text: string) => Promise<void>;
	readonly now: () => number;
}

/** A provider's list, as `list` returns it. */
export interface ProviderModels {
	readonly models: readonly LiveModel[];
	/** Set when the list could not be fetched: why, in a few words. */
	readonly error?: string;
	/** True when the list came from the disk cache only (the fetch failed or is still running). */
	readonly stale?: boolean;
}

/** The live model directory. */
export interface ModelDirectory {
	/** A provider's models: fresh from disk, else fetched, else the last cached list with `error`. */
	list(provider: ProviderId): Promise<ProviderModels>;
	/** Loads every cached list and the price index from disk, then refreshes stale ones behind. */
	warm(providers: readonly ProviderId[]): Promise<void>;
	/** What pk knows about `ref` now, with live facts and prices folded in. Synchronous. */
	infoFor(ref: ModelRef): ModelInfo;
}

const fileName = (provider: ProviderId) =>
	`${provider.replace(/[^a-z0-9_-]/gi, "_")}.json`;

/** Builds the request for a provider's model list, or `undefined` when pk cannot list it. Pure. */
export function listRequest(
	provider: ProviderId,
	entry: ProviderSettings,
	key: string | undefined,
):
	| {
			readonly url: string;
			readonly headers: Record<string, string>;
			readonly parse: (body: unknown) => readonly LiveModel[];
	  }
	| undefined {
	switch (entry.api) {
		case "anthropic_messages": {
			if (key === undefined) return undefined;
			const base = (entry.baseURL ?? "https://api.anthropic.com").replace(
				/\/+$/,
				"",
			);
			return {
				url: `${base}/v1/models?limit=1000`,
				headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
				parse: (body) => parseAnthropicModels(body, provider),
			};
		}
		case "gemini": {
			if (key === undefined) return undefined;
			const base = (
				entry.baseURL ?? "https://generativelanguage.googleapis.com"
			).replace(/\/+$/, "");
			return {
				url: `${base}/v1beta/models?pageSize=1000`,
				headers: { "x-goog-api-key": key },
				parse: (body) => parseGeminiModels(body, provider),
			};
		}
		case "openai_chat": {
			const base = entry.baseURL?.replace(/\/+$/, "");
			if (base === undefined) return undefined;
			const openrouter = /openrouter\.ai/.test(base);
			return {
				url: `${base}/models`,
				headers: key === undefined ? {} : { authorization: `Bearer ${key}` },
				parse: (body) =>
					openrouter
						? parseOpenRouterModels(body, provider)
						: parseCompatModels(body, provider),
			};
		}
		default: {
			const unreachable: never = entry.api;
			return unreachable;
		}
	}
}

/** Creates the live model directory. All I/O goes through `deps`. */
export function createModelDirectory(deps: ModelDirectoryDeps): ModelDirectory {
	let lists = new Map<
		ProviderId,
		{ at: number; models: readonly LiveModel[] }
	>();
	let prices: PriceIndex = EMPTY_INDEX;
	let overrides = new Map<string, ModelOverride>();
	const inflight = new Map<ProviderId, Promise<ProviderModels>>();

	const rebuild = () => {
		const next = new Map<string, ModelOverride>();
		for (const { models } of lists.values()) {
			for (const m of models) {
				next.set(
					`${m.ref.provider}/${m.ref.model}`,
					overrideOf(
						m,
						publicPrice(m.ref, prices),
						publicWindow(m.ref, prices),
					),
				);
			}
		}
		overrides = next;
	};

	const readCache = async (provider: ProviderId) => {
		const text = await deps.read(join(deps.cacheDir, fileName(provider)));
		if (text === undefined) return undefined;
		try {
			const file = ModelListCache.parse(JSON.parse(text));
			return { at: file.fetchedAt, models: liveModelsOf(file.models) };
		} catch {
			return undefined;
		}
	};

	const store = (provider: ProviderId, models: readonly LiveModel[]) => {
		const at = deps.now();
		const next = new Map(lists);
		next.set(provider, { at, models });
		lists = next;
		if (provider === PRICE_INDEX) prices = priceIndex(models);
		rebuild();
		void deps
			.write(
				join(deps.cacheDir, fileName(provider)),
				`${JSON.stringify({ fetchedAt: at, models })}\n`,
			)
			.catch(() => undefined);
	};

	const fetchJson = async (
		url: string,
		headers: Record<string, string>,
	): Promise<unknown> => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), MODEL_FETCH_TIMEOUT_MS);
		try {
			const response = await deps.fetch(url, {
				headers: { accept: "application/json", ...headers },
				signal: controller.signal,
			});
			if (!response.ok) {
				throw new Error(
					response.status === 401 || response.status === 403
						? "the API key was refused"
						: `HTTP ${response.status}`,
				);
			}
			return (await response.json()) as unknown;
		} finally {
			clearTimeout(timer);
		}
	};

	const fetchPrices = async (): Promise<void> => {
		const cached = lists.get(PRICE_INDEX) ?? (await readCache(PRICE_INDEX));
		if (cached !== undefined && lists.get(PRICE_INDEX) === undefined) {
			lists = new Map(lists).set(PRICE_INDEX, cached);
			prices = priceIndex(cached.models);
			rebuild();
		}
		if (cached !== undefined && deps.now() - cached.at < MODEL_CACHE_MS) return;
		try {
			const body = await fetchJson(OPENROUTER_MODELS_URL, {});
			store(PRICE_INDEX, parseOpenRouterModels(body, "openrouter"));
		} catch {
			// Prices stay unknown (or cached) until the next try.
		}
	};

	const fetchList = (provider: ProviderId): Promise<ProviderModels> => {
		const running = inflight.get(provider);
		if (running !== undefined) return running;
		const work = (async (): Promise<ProviderModels> => {
			const entry = deps.providers[provider];
			const cached = lists.get(provider);
			if (entry === undefined) {
				return { models: cached?.models ?? [], error: "unknown provider" };
			}
			const request = listRequest(provider, entry, deps.keyFor(provider));
			if (request === undefined) {
				return {
					models: cached?.models ?? [],
					error:
						entry.apiKey !== undefined && deps.keyFor(provider) === undefined
							? "no API key"
							: "this provider has no model list",
				};
			}
			try {
				const body = await fetchJson(request.url, request.headers);
				const models = [...request.parse(body)].sort((a, b) =>
					a.ref.model.localeCompare(b.ref.model),
				);
				store(provider, models);
				return { models };
			} catch (error) {
				const why =
					error instanceof Error
						? error.name === "AbortError"
							? "timed out"
							: error.message
						: "request failed";
				return { models: cached?.models ?? [], error: why, stale: true };
			}
		})().finally(() => inflight.delete(provider));
		inflight.set(provider, work);
		return work;
	};

	return {
		async list(provider) {
			void fetchPrices();
			if (!lists.has(provider)) {
				const cached = await readCache(provider);
				if (cached !== undefined) {
					lists = new Map(lists).set(provider, cached);
					rebuild();
				}
			}
			const known = lists.get(provider);
			if (known !== undefined && deps.now() - known.at < MODEL_CACHE_MS) {
				return { models: known.models };
			}
			return fetchList(provider);
		},
		async warm(providers) {
			await Promise.all(
				[PRICE_INDEX, ...providers].map(async (provider) => {
					const cached = await readCache(provider);
					if (cached === undefined) return;
					lists = new Map(lists).set(provider, cached);
					if (provider === PRICE_INDEX) prices = priceIndex(cached.models);
				}),
			);
			rebuild();
			// Stale or missing lists refresh behind, without holding up the screen.
			void fetchPrices();
			for (const provider of providers) {
				const known = lists.get(provider);
				if (known === undefined || deps.now() - known.at >= MODEL_CACHE_MS) {
					void fetchList(provider).catch(() => undefined);
				}
			}
		},
		infoFor(ref) {
			// The built in catalog (with cache prices) wins; then live facts; settings win over both.
			const live = overrides.get(`${ref.provider}/${ref.model}`);
			const indexPrice =
				live === undefined ? publicPrice(ref, prices) : undefined;
			const indexWindow =
				live === undefined ? publicWindow(ref, prices) : undefined;
			const fromIndex: ModelOverride | undefined =
				indexPrice === undefined && indexWindow === undefined
					? undefined
					: {
							...(indexPrice === undefined ? {} : { prices: indexPrice }),
							...(indexWindow === undefined
								? {}
								: { contextWindow: indexWindow }),
						};
			const settingsOverrides = deps.settings.models ?? {};
			if (catalogEntry(ref) !== undefined) {
				return modelInfo(ref, settingsOverrides);
			}
			const liveOverride: ModelOverride | undefined = live ?? fromIndex;
			const key = `${ref.provider}/${ref.model}`;
			const setting = settingsOverrides[key];
			if (liveOverride === undefined) return modelInfo(ref, settingsOverrides);
			// spec 0045 AC-2: live effort support ranks below settings and the catalog.
			const { effort: liveEffort, ...liveFacts } = liveOverride;
			return modelInfo(
				ref,
				{
					...settingsOverrides,
					[key]: { ...liveFacts, ...(setting ?? {}) },
				},
				liveEffort,
			);
		},
	};
}
