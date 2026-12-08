import { redact } from "@pk/env";
import type { ModelRef, PermissionMode } from "@pk/schema";
import { formatTokens } from "./format.ts";
import { CONTEXT_WARN_RATIO } from "./hud-constants.ts";
import { cellWidth, sanitizeForScreen, truncateEnd } from "./text.ts";

/** What the status line shows (spec 0022 AC-1). */
export interface StatusInput {
	readonly mode: PermissionMode;
	readonly model: ModelRef;
	readonly totalTokens: number;
	/** Already formatted, like `$0.02` or `—`. */
	readonly costText: string;
	/** The last call's input tokens; 0 before any call. */
	readonly contextTokens: number;
	readonly contextWindow?: number;
	readonly ellipsis: string;
}

/** One value of the status line, and whether it is the context value in its warning range. */
export interface StatusValue {
	readonly kind: "mode" | "model" | "context" | "tokens" | "cost";
	readonly text: string;
	readonly warn: boolean;
}

const MODEL_CELLS = 16;

const clean = (text: string): string => sanitizeForScreen(redact(text));

/** The cells a list of values takes in the footer: each value plus 5, plus 1. */
export function statusWidth(values: readonly StatusValue[]): number {
	return values.reduce((sum, v) => sum + cellWidth(v.text) + 5, 1);
}

/**
 * The status line values for `width` cells (spec 0022 AC-1, AC-2): the full form, else the first of
 * the shrinking forms that fits, ending with the mode alone. Pure.
 */
export function statusValues(
	input: StatusInput,
	width: number,
): readonly StatusValue[] {
	const value = (kind: StatusValue["kind"], text: string, warn = false) => ({
		kind,
		text: clean(text),
		warn,
	});
	const mode = value("mode", input.mode);
	const full = value("model", `${input.model.provider}/${input.model.model}`);
	const short = value("model", input.model.model);
	const cut = {
		...short,
		text: truncateEnd(short.text, MODEL_CELLS, input.ellipsis),
	};
	const window = input.contextWindow;
	const ratio =
		window === undefined || input.contextTokens === 0
			? undefined
			: input.contextTokens / window;
	const context =
		ratio === undefined
			? []
			: [
					value(
						"context",
						`ctx ${Math.min(999, Math.round(ratio * 100))}%`,
						ratio >= CONTEXT_WARN_RATIO,
					),
				];
	const tokens = value("tokens", `${formatTokens(input.totalTokens)} tok`);
	const cost = value("cost", input.costText);
	const forms: readonly (readonly StatusValue[])[] = [
		[mode, full, ...context, tokens, cost],
		[mode, full, ...context, cost],
		[mode, short, ...context, cost],
		[mode, short, cost],
		[mode, cut, cost],
		[mode, cost],
	];
	return forms.find((form) => statusWidth(form) <= width) ?? [mode];
}
