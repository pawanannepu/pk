import {
	EFFORT_LEVELS,
	type EffortLevel,
	type EffortSupport,
} from "@pk/schema";

/** The outcome of fitting a wanted level to a model's support (spec 0045 AC-5). */
export interface ResolvedEffort {
	/** The level to send, or `undefined` to send none. */
	readonly level?: EffortLevel;
	/** True when the wanted level was not supported and a neighbour was used instead. */
	readonly moved: boolean;
}

const rank = (level: EffortLevel): number => EFFORT_LEVELS.indexOf(level);

/**
 * Fits `wanted` to `support`: the wanted level when supported, else the nearest supported level
 * below it, else the nearest above. No wanted level, or no support, gives no effort. Pure.
 */
export function resolveEffort(
	wanted: EffortLevel | undefined,
	support: Pick<EffortSupport, "levels"> | undefined,
): ResolvedEffort {
	if (wanted === undefined || support === undefined) return { moved: false };
	const levels = support.levels;
	if (levels.length === 0) return { moved: false };
	if (levels.includes(wanted)) return { level: wanted, moved: false };
	const below = levels.filter((l) => rank(l) < rank(wanted)).at(-1);
	const above = levels.find((l) => rank(l) > rank(wanted));
	const level = below ?? above;
	return level === undefined ? { moved: false } : { level, moved: true };
}

/** The share of the output limit each level may spend on thinking (spec 0045, budget rule). */
export const EFFORT_BUDGET_SHARE: Readonly<Record<EffortLevel, number>> = {
	low: 0.2,
	medium: 0.5,
	high: 0.8,
	xhigh: 0.9,
	max: 0.95,
};

/** The smallest thinking budget an API takes. */
export const MIN_THINKING_BUDGET = 1024;

/**
 * The thinking token budget for a level: `floor(maxOutputTokens × share)`, at least 1,024 and below
 * `maxOutputTokens`. `undefined` when the limit is unknown or under 2,048, so no thinking is sent. Pure.
 */
export function effortBudget(
	level: EffortLevel,
	maxOutputTokens: number | undefined,
): number | undefined {
	if (
		maxOutputTokens === undefined ||
		maxOutputTokens < 2 * MIN_THINKING_BUDGET
	)
		return undefined;
	const raw = Math.floor(maxOutputTokens * EFFORT_BUDGET_SHARE[level]);
	return Math.min(Math.max(raw, MIN_THINKING_BUDGET), maxOutputTokens - 1);
}
