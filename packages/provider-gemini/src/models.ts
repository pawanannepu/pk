import {
	type EffortSupport,
	type LiveModel,
	listBodyItems,
	liveModel,
	NOT_CHAT_MODEL,
	NumericValue,
	type ProviderId,
	positiveCount,
} from "@pk/schema";
import { z } from "zod";

const GeminiModel = z.object({
	name: z.string().min(1),
	displayName: z.string().nullish(),
	inputTokenLimit: NumericValue.nullish(),
	outputTokenLimit: NumericValue.nullish(),
	supportedGenerationMethods: z.array(z.string()).nullish(),
	/** True for models that think (spec 0045 AC-3). */
	thinking: z.boolean().nullish(),
});

/** The effort a thinking Gemini model is offered with (spec 0045 AC-3). */
const THINKING_LEVELS: EffortSupport = { levels: ["low", "high"] };

/** Gemini's `models.list` body as live models: only models that generate content. Pure. */
export function parseGeminiModels(
	body: unknown,
	provider: ProviderId,
): readonly LiveModel[] {
	return listBodyItems(body).flatMap((item) => {
		const parsed = GeminiModel.safeParse(item);
		if (!parsed.success) return [];
		const m = parsed.data;
		if (
			!(m.supportedGenerationMethods ?? []).includes("generateContent") ||
			NOT_CHAT_MODEL.test(m.name)
		) {
			return [];
		}
		return [
			liveModel({
				ref: { provider, model: m.name.replace(/^models\//, "") },
				name: m.displayName ?? undefined,
				contextWindow: positiveCount(m.inputTokenLimit),
				maxOutput: positiveCount(m.outputTokenLimit),
				tools: true,
				images: true,
				effort: m.thinking === true ? THINKING_LEVELS : undefined,
			}),
		];
	});
}
