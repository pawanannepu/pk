import { z } from "zod";
import { jsonSchemaOf } from "./json-schema.ts";
import type { JsonObject } from "./primitives.ts";
import { ModelRef, SessionId } from "./primitives.ts";
import { CostTotals, Usage } from "./provider.ts";

/** The version of the `pk -p --output-format json` contract. */
export const HEADLESS_OUTPUT_VERSION = 1;

/** How a headless run ended (spec 0025 AC-1). */
export const HeadlessStatus = z.enum([
	"done",
	"error",
	"turn_limit",
	"denied",
	"interrupted",
	"timeout",
]);
/** How a headless run ended. */
export type HeadlessStatus = z.infer<typeof HeadlessStatus>;

/** The JSON object `pk -p --output-format json` prints (spec 0025 AC-1). */
export const HeadlessResult = z
	.object({
		v: z.literal(HEADLESS_OUTPUT_VERSION),
		status: HeadlessStatus,
		/** The final assistant text; empty when the run ended without one. */
		result: z.string(),
		sessionId: SessionId.optional(),
		model: ModelRef,
		/** Model calls made. */
		turns: z.number().int().min(0),
		usage: Usage,
		cost: CostTotals,
		durationMs: z.number().int().min(0),
		/** Paths written or edited by `write_file` and `edit_file`, first seen first. */
		filesChanged: z.array(z.string()).readonly(),
		permissionDenials: z.number().int().min(0),
		error: z.object({ code: z.string(), message: z.string() }).optional(),
	})
	.readonly()
	.meta({
		title: "pk headless result",
		description:
			"What `pk -p --output-format json` prints: one object per run (spec 0025).",
	});
/** The JSON object `pk -p --output-format json` prints. */
export type HeadlessResult = z.infer<typeof HeadlessResult>;

/** The published JSON Schema of `HeadlessResult`, written to `schemas/headless-result.schema.json`. */
export function headlessResultJsonSchema(): JsonObject {
	return jsonSchemaOf(HeadlessResult);
}
