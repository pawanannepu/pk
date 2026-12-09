import { z } from "zod";
import { EffortSupport, ModelRef } from "./primitives.ts";
import { ModelPrices } from "./settings.ts";

/**
 * One model a provider's API lists for your key (its `/models` endpoint), with the facts the
 * provider reported. Every field but `ref` is optional: providers report different things.
 */
export const LiveModel = z
	.object({
		ref: ModelRef,
		/** The provider's display name, when it differs from the id. */
		name: z.string().optional(),
		contextWindow: z.number().int().positive().optional(),
		maxOutput: z.number().int().positive().optional(),
		tools: z.boolean().optional(),
		images: z.boolean().optional(),
		/** US dollars per million tokens, when the provider publishes them. */
		prices: ModelPrices.optional(),
		/** The effort levels the list says this model takes (spec 0045 AC-3). */
		effort: EffortSupport.optional(),
	})
	.readonly();
/** One model a provider lists. */
export type LiveModel = z.infer<typeof LiveModel>;

/** A provider's model list as cached on disk, with when it was fetched (epoch ms). */
export const ModelListCache = z.object({
	fetchedAt: z.number(),
	models: z.array(z.unknown()),
});
/** A cached model list, before each model is checked. */
export type ModelListCache = z.infer<typeof ModelListCache>;

/** Keeps the entries of a cached list that parse as `LiveModel`, dropping the rest. Pure. */
export function liveModelsOf(list: readonly unknown[]): readonly LiveModel[] {
	return list.flatMap((item) => {
		const parsed = LiveModel.safeParse(item);
		return parsed.success ? [parsed.data] : [];
	});
}

/** A `LiveModel` from fields that may be `undefined`, leaving those out. Pure. */
export function liveModel(fields: {
	readonly ref: ModelRef;
	readonly name?: string | undefined;
	readonly contextWindow?: number | undefined;
	readonly maxOutput?: number | undefined;
	readonly tools?: boolean | undefined;
	readonly images?: boolean | undefined;
	readonly prices?: ModelPrices | undefined;
	readonly effort?: EffortSupport | undefined;
}): LiveModel {
	return {
		ref: fields.ref,
		...(fields.name === undefined ? {} : { name: fields.name }),
		...(fields.contextWindow === undefined
			? {}
			: { contextWindow: fields.contextWindow }),
		...(fields.maxOutput === undefined ? {} : { maxOutput: fields.maxOutput }),
		...(fields.tools === undefined ? {} : { tools: fields.tools }),
		...(fields.images === undefined ? {} : { images: fields.images }),
		...(fields.prices === undefined ? {} : { prices: fields.prices }),
		...(fields.effort === undefined ? {} : { effort: fields.effort }),
	};
}

/** A whole, positive count from a reported number, or `undefined`. Pure. */
export function positiveCount(
	n: number | null | undefined,
): number | undefined {
	return n !== null && n !== undefined && Number.isFinite(n) && n > 0
		? Math.round(n)
		: undefined;
}

/** A number, or a numeric string (some providers send prices as strings). */
export const NumericValue = z
	.union([z.number(), z.string()])
	.transform((v, ctx) => {
		const n = typeof v === "number" ? v : Number(v);
		if (!Number.isFinite(n)) {
			ctx.addIssue({ code: "custom", message: "not a number" });
			return z.NEVER;
		}
		return n;
	});

/** The array under `data` or `models` of a list body (or the body itself when it is one). Pure. */
export function listBodyItems(body: unknown): readonly unknown[] {
	if (Array.isArray(body)) return body;
	if (typeof body === "object" && body !== null) {
		const data = Reflect.get(body, "data");
		if (Array.isArray(data)) return data;
		const models = Reflect.get(body, "models");
		if (Array.isArray(models)) return models;
	}
	return [];
}

/** Model ids that are not chat models (embeddings, speech, images, moderation). */
export const NOT_CHAT_MODEL =
	/(embed|whisper|tts|transcribe|dall-e|davinci|babbage|moderation|text-search|audio|realtime|image|guard|rerank|-search-|computer-use|sora)/i;
