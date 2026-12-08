import { z } from "zod";

/** One part of a streamed reply. Unknown part kinds parse with every field absent and are skipped. */
export const ChunkPart = z.object({
	text: z.string().optional(),
	thought: z.boolean().optional(),
	thoughtSignature: z.string().optional(),
	functionCall: z
		.object({
			name: z.string(),
			args: z.record(z.string(), z.unknown()).optional(),
		})
		.optional(),
});
/** One part of a streamed reply. */
export type ChunkPart = z.infer<typeof ChunkPart>;

/** A token count the API may leave out. */
const count = z.number().int().min(0).optional();

/** One `GenerateContentResponse` chunk of the stream (spec 0030 AC-3). */
export const Chunk = z.object({
	candidates: z
		.array(
			z.object({
				content: z.object({ parts: z.array(ChunkPart).optional() }).optional(),
				finishReason: z.string().optional(),
			}),
		)
		.optional(),
	promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
	usageMetadata: z
		.object({
			promptTokenCount: count,
			candidatesTokenCount: count,
			cachedContentTokenCount: count,
			thoughtsTokenCount: count,
		})
		.optional(),
});
/** One stream chunk. */
export type Chunk = z.infer<typeof Chunk>;

/** The API's JSON error body. */
export const ErrorBody = z.object({
	error: z.object({
		code: z.number().optional(),
		message: z.string().optional(),
		status: z.string().optional(),
	}),
});
