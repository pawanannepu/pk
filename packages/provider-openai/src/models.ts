import {
	type EffortSupport,
	type LiveModel,
	listBodyItems,
	liveModel,
	type ModelPrices,
	NOT_CHAT_MODEL,
	NumericValue,
	type ProviderId,
	positiveCount,
} from "@pk/schema";
import { z } from "zod";

const OpenRouterModel = z.object({
	id: z.string().min(1),
	name: z.string().optional(),
	context_length: NumericValue.nullish(),
	pricing: z
		.object({
			prompt: NumericValue.nullish(),
			completion: NumericValue.nullish(),
			input_cache_read: NumericValue.nullish(),
			input_cache_write: NumericValue.nullish(),
		})
		.nullish(),
	top_provider: z
		.object({ max_completion_tokens: NumericValue.nullish() })
		.nullish(),
	supported_parameters: z.array(z.string()).nullish(),
	architecture: z
		.object({ input_modalities: z.array(z.string()).nullish() })
		.nullish(),
});

/** A `/models` entry of an OpenAI compatible server, with the extras some vendors add. */
const CompatModel = z.object({
	id: z.string().min(1),
	type: z.string().nullish(),
	display_name: z.string().nullish(),
	context_length: NumericValue.nullish(),
	context_window: NumericValue.nullish(),
	max_context_length: NumericValue.nullish(),
	active: z.boolean().nullish(),
	capabilities: z
		.object({
			completion_chat: z.boolean().nullish(),
			function_calling: z.boolean().nullish(),
			vision: z.boolean().nullish(),
		})
		.nullish(),
	pricing: z
		.object({ input: NumericValue.nullish(), output: NumericValue.nullish() })
		.nullish(),
});

function each<T>(body: unknown, schema: z.ZodType<T>): readonly T[] {
	return listBodyItems(body).flatMap((item) => {
		const parsed = schema.safeParse(item);
		return parsed.success ? [parsed.data] : [];
	});
}

const present = (n: number | null | undefined): n is number =>
	n !== null && n !== undefined;

/** Per token prices (OpenRouter's form) as per million prices; `undefined` without both base prices. Pure. */
export function perMillionPrices(p: {
	readonly prompt?: number | null;
	readonly completion?: number | null;
	readonly input_cache_read?: number | null;
	readonly input_cache_write?: number | null;
}): ModelPrices | undefined {
	if (!present(p.prompt) || !present(p.completion)) return undefined;
	if (p.prompt < 0 || p.completion < 0) return undefined;
	const scale = (n: number) => Math.round(n * 1e12) / 1e6;
	return {
		input: scale(p.prompt),
		output: scale(p.completion),
		...(present(p.input_cache_read)
			? { cacheRead: scale(p.input_cache_read) }
			: {}),
		...(present(p.input_cache_write)
			? { cacheWrite: scale(p.input_cache_write) }
			: {}),
	};
}

/** The effort OpenRouter's `reasoning` parameter is offered with (spec 0045 AC-3). */
const REASONING_LEVELS: EffortSupport = { levels: ["low", "medium", "high"] };

/** OpenRouter's `/models` body as live models under `provider`, with prices. Pure. */
export function parseOpenRouterModels(
	body: unknown,
	provider: ProviderId,
): readonly LiveModel[] {
	return each(body, OpenRouterModel).map((m) => {
		const params = m.supported_parameters;
		const inputs = m.architecture?.input_modalities;
		return liveModel({
			ref: { provider, model: m.id },
			name: m.name !== undefined && m.name !== m.id ? m.name : undefined,
			contextWindow: positiveCount(m.context_length),
			maxOutput: positiveCount(m.top_provider?.max_completion_tokens),
			tools:
				params === null || params === undefined
					? undefined
					: params.includes("tools"),
			images:
				inputs === null || inputs === undefined
					? undefined
					: inputs.includes("image"),
			prices: m.pricing ? perMillionPrices(m.pricing) : undefined,
			// spec 0045 AC-3: a model that takes `reasoning` gets OpenRouter's three common levels.
			effort:
				params?.includes("reasoning") === true ? REASONING_LEVELS : undefined,
		});
	});
}

/** An OpenAI compatible `/models` body as live models; models that cannot chat are left out. Pure. */
export function parseCompatModels(
	body: unknown,
	provider: ProviderId,
): readonly LiveModel[] {
	return each(body, CompatModel)
		.filter(
			(m) =>
				m.active !== false &&
				(m.type === null ||
					m.type === undefined ||
					m.type === "chat" ||
					m.type === "model" ||
					m.type === "language") &&
				m.capabilities?.completion_chat !== false &&
				!NOT_CHAT_MODEL.test(m.id),
		)
		.map((m) => {
			const input = m.pricing?.input;
			const output = m.pricing?.output;
			return liveModel({
				ref: { provider, model: m.id },
				name:
					m.display_name && m.display_name !== m.id
						? m.display_name
						: undefined,
				contextWindow: positiveCount(
					m.context_length ?? m.context_window ?? m.max_context_length,
				),
				tools: m.capabilities?.function_calling ?? undefined,
				images: m.capabilities?.vision ?? undefined,
				prices:
					present(input) && present(output) && (input > 0 || output > 0)
						? { input, output }
						: undefined,
			});
		});
}
