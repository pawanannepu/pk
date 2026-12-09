import {
	type LiveModel,
	listBodyItems,
	liveModel,
	NumericValue,
	type ProviderId,
	positiveCount,
} from "@pk/schema";
import { z } from "zod";

const AnthropicModel = z.object({
	id: z.string().min(1),
	display_name: z.string().nullish(),
	max_input_tokens: NumericValue.nullish(),
	max_tokens: NumericValue.nullish(),
});

/** Anthropic's `/v1/models` body as live models: every Claude model takes tools and images. Pure. */
export function parseAnthropicModels(
	body: unknown,
	provider: ProviderId,
): readonly LiveModel[] {
	return listBodyItems(body).flatMap((item) => {
		const m = AnthropicModel.safeParse(item);
		if (!m.success) return [];
		return [
			liveModel({
				ref: { provider, model: m.data.id },
				name: m.data.display_name ?? undefined,
				contextWindow: positiveCount(m.data.max_input_tokens),
				maxOutput: positiveCount(m.data.max_tokens),
				tools: true,
				images: true,
			}),
		];
	});
}
