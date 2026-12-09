import { type ModelEffort, resolveEffort } from "@pk/provider";
import { type EffortLevel, formatModelRef, type ModelRef } from "@pk/schema";

/** Where an effort choice came from (spec 0045 AC-7). */
export type EffortScope = "saved" | "session" | "run" | "default";

/** A wanted effort level and where it came from. `level` absent means the vendor default. */
export interface EffortChoice {
	readonly level?: EffortLevel;
	readonly scope: EffortScope;
}

/** The session's effort right now: the level sent, and the main model's support (spec 0045 AC-7). */
export interface SessionEffort {
	readonly level?: EffortLevel;
	readonly support?: ModelEffort;
}

/**
 * The wanted level for the main model (spec 0045 AC-6): a pick made in this run, then the flag or
 * saved value `cli` gives, then none. Pure.
 */
export function wantedEffort(
	pick: EffortChoice | undefined,
	fromDeps: EffortChoice | undefined,
): EffortChoice {
	return pick ?? fromDeps ?? { scope: "default" };
}

/** The effort to send, plus the notice to show once when it is not what was asked (spec 0045 AC-8). Pure. */
export function effectiveEffort(
	ref: ModelRef,
	wanted: EffortChoice,
	support: ModelEffort | undefined,
): {
	readonly level?: EffortLevel;
	readonly notice?: { readonly key: string; readonly text: string };
} {
	if (wanted.level === undefined) return {};
	const name = formatModelRef(ref);
	const resolved = resolveEffort(wanted.level, support);
	if (resolved.level === undefined) {
		return {
			notice: {
				key: `${name}|${wanted.level}|unsupported`,
				text: `${name} doesn't support effort levels; using its default.`,
			},
		};
	}
	if (!resolved.moved) return { level: resolved.level };
	return {
		level: resolved.level,
		notice: {
			key: `${name}|${wanted.level}`,
			text: `${name} doesn't support ${wanted.level}; using ${resolved.level}.`,
		},
	};
}
