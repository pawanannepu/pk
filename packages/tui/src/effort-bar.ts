import { EFFORT_LEVELS, type EffortLevel } from "@pk/schema";

/** The levels a model takes and its own default, as the bar needs them (spec 0045). */
export interface EffortBarSupport {
	readonly levels: readonly EffortLevel[];
	readonly default?: EffortLevel;
}

/** What `/effort` opens the bar with (spec 0045 AC-9, AC-11). */
export interface EffortBarInput {
	/** The main model as `provider/model`, already safe to show. */
	readonly ref: string;
	/** Absent or empty: the model takes no effort levels. */
	readonly support?: EffortBarSupport;
	/** The level in effect now, if any. */
	readonly current?: EffortLevel;
}

/** What the bar gave back: the level and whether to save it. Esc gives `undefined`. */
export interface EffortBarResult {
	readonly level: EffortLevel;
	readonly scope: "saved" | "session";
}

/** The open bar: its input, where the marker is, and whether you moved it. */
export interface EffortBarState {
	readonly input: EffortBarInput;
	/** Absent when the model takes no levels. */
	readonly marker?: EffortLevel;
	readonly moved: boolean;
}

/** True when the model takes at least one level. Pure. */
export function effortSupported(input: EffortBarInput): boolean {
	return (input.support?.levels.length ?? 0) > 0;
}

/**
 * The bar's first state (spec 0045 value sourcing): the marker on the current level, else the
 * model's default, else the middle supported level. Pure.
 */
export function openEffortBar(input: EffortBarInput): EffortBarState {
	const levels = input.support?.levels ?? [];
	if (levels.length === 0) return { input, moved: false };
	const start =
		input.current !== undefined && levels.includes(input.current)
			? input.current
			: (input.support?.default ?? levels[Math.floor(levels.length / 2)]);
	return start === undefined
		? { input, moved: false }
		: { input, marker: start, moved: false };
}

/** Moves the marker to the next supported level left (-1) or right (+1); stops at the ends. Pure. */
export function moveEffortBar(
	state: EffortBarState,
	step: -1 | 1,
): EffortBarState {
	const levels = state.input.support?.levels ?? [];
	if (state.marker === undefined) return state;
	const at = levels.indexOf(state.marker);
	const next = levels[at + step];
	return next === undefined ? state : { ...state, marker: next, moved: true };
}

/** The caption under the levels (spec 0045 AC-9, AC-11). Pure. */
export function effortCaption(state: EffortBarState): string {
	const { input, marker } = state;
	if (marker === undefined) {
		return `${input.ref} doesn't support effort levels. Declare them under models."${input.ref}".effort in settings if it does.`;
	}
	if (marker === input.support?.default) {
		return "The default effort for this model";
	}
	if (
		!state.moved &&
		input.current === undefined &&
		input.support?.default === undefined
	) {
		return "Vendor default";
	}
	return `Using ${marker}`;
}

/** The key hint line (spec 0045 AC-9, AC-11), with the glyphs to draw it in. Pure. */
export function effortHint(
	state: EffortBarState,
	glyphs: {
		readonly arrowLeft: string;
		readonly arrowRight: string;
		readonly info: string;
	},
): string {
	const dot = ` ${glyphs.info} `;
	return state.marker === undefined
		? "Esc to close"
		: [
				`${glyphs.arrowLeft}/${glyphs.arrowRight} to adjust`,
				"s to use this session only",
				"Enter to save",
				"Esc to cancel",
			].join(dot);
}

/** How one level shows: the marker's level, a supported one, or one the model lacks. */
export type EffortSlotTone = "selected" | "supported" | "unsupported";

/** Each level's tone on the bar. Pure. */
export function effortSlots(
	state: EffortBarState,
): readonly { readonly level: EffortLevel; readonly tone: EffortSlotTone }[] {
	const levels = state.input.support?.levels ?? [];
	return EFFORT_LEVELS.map((level) => ({
		level,
		tone:
			level === state.marker
				? "selected"
				: levels.includes(level)
					? "supported"
					: "unsupported",
	}));
}

/**
 * Where each level's label starts across `width` columns, spread evenly from edge to edge, so the
 * marker on the rule sits over its label's middle. Pure.
 */
export function effortColumns(width: number): {
	readonly starts: readonly number[];
	readonly centers: readonly number[];
} {
	const room = Math.max(width, 30);
	const last = EFFORT_LEVELS.length - 1;
	const centers = EFFORT_LEVELS.map((level, i) => {
		const half = Math.floor(level.length / 2);
		const center = Math.round((i * (room - 1)) / last);
		return Math.min(Math.max(center, half), room - level.length + half);
	});
	const starts = EFFORT_LEVELS.map(
		(level, i) => (centers[i] ?? 0) - Math.floor(level.length / 2),
	);
	return { starts, centers };
}

/** What a key does in the bar: a new state, a close with a result (or none), or nothing. Pure. */
export function effortKey(
	state: EffortBarState,
	key: string,
):
	| { readonly kind: "move"; readonly state: EffortBarState }
	| { readonly kind: "close"; readonly result?: EffortBarResult }
	| { readonly kind: "none" } {
	const marker = state.marker;
	switch (key) {
		case "escape":
			return { kind: "close" };
		case "return":
		case "kpenter":
			return marker === undefined
				? { kind: "close" }
				: { kind: "close", result: { level: marker, scope: "saved" } };
		case "s":
			return marker === undefined
				? { kind: "none" }
				: { kind: "close", result: { level: marker, scope: "session" } };
		case "left":
			return { kind: "move", state: moveEffortBar(state, -1) };
		case "right":
			return { kind: "move", state: moveEffortBar(state, 1) };
		default:
			return { kind: "none" };
	}
}
