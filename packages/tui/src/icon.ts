/**
 * The hero's icon: pk's mascot, a little red terminal with a knob on top and a dark screen showing a
 * white `>` prompt and a blinking `_` cursor. It is pixel art, 14 by 16 square pixels, drawn one of
 * two ways (`IconDrawing`):
 *
 * - `half`: two pixels a terminal cell. A cell is one pixel wide and holds an upper half block (`▀`)
 *   whose text color is the top pixel and whose background is the bottom one, so the picture is 14
 *   columns by 8 rows.
 * - `solid`: a pixel is two blank cells side by side painted in its color, 28 columns by 16 rows.
 *   Only cell backgrounds, so it is exact in terminals that draw block glyphs from the font, where a
 *   half block lands as a band in the middle of its cell.
 *
 * Pure.
 */

/** Which color a pixel is. */
export type IconLayer =
	| "knob"
	| "light"
	| "body"
	| "shade"
	| "base"
	| "tip"
	| "screen"
	| "prompt"
	| "none";

/** The sprite, a character per pixel: `c` is the cursor, drawn only while it blinks on. */
const SPRITE = [
	".....kkkk.....",
	".....kkkk.....",
	"......kk......",
	"..llllllllll..",
	".lllbbbbbbbbb.",
	"llbbbbbbbbbbbs",
	"lb##########bs",
	"bb##pp######bs",
	"bb###pp#####bs",
	"bb##pp##ccc#bs",
	"bb##########bs",
	"bbbbbbbbbbbbss",
	".bsssssssssss.",
	"..ssssssssss..",
	".....gggg.....",
	"......tt......",
] as const;

const LAYERS: Readonly<Record<string, IconLayer>> = {
	k: "knob",
	l: "light",
	b: "body",
	s: "shade",
	g: "base",
	t: "tip",
	"#": "screen",
	p: "prompt",
};

/** The icon's size in pixels, and in terminal cells (a column a pixel, two pixels a row). */
export const ICON_PX_W = 14;
export const ICON_PX_H = SPRITE.length;
export const ICON_COLS = ICON_PX_W;
export const ICON_ROWS = Math.ceil(ICON_PX_H / 2);

/** How the icon draws: two pixels a cell with half blocks, or a pixel as two painted cells. */
export type IconDrawing = "half" | "solid";

/** The `solid` icon's size in terminal cells: two columns and one row a pixel. */
export const ICON_SOLID_COLS = ICON_PX_W * 2;
export const ICON_SOLID_ROWS = ICON_PX_H;

/**
 * How to draw the icon in this terminal, from `TERM_PROGRAM`. macOS Terminal draws block glyphs from
 * the font (and its default fonts lack them), so a half block lands as a band in the middle of the
 * cell and the picture breaks up: there the icon is `solid`. Every other terminal gets `half`. Pure.
 */
export function iconDrawing(termProgram: string | undefined): IconDrawing {
	return termProgram === "Apple_Terminal" ? "solid" : "half";
}

/** The icon's size in terminal cells for a drawing. Pure. */
export function iconSize(drawing: IconDrawing): {
	readonly cols: number;
	readonly rows: number;
} {
	switch (drawing) {
		case "half":
			return { cols: ICON_COLS, rows: ICON_ROWS };
		case "solid":
			return { cols: ICON_SOLID_COLS, rows: ICON_SOLID_ROWS };
		default: {
			const unreachable: never = drawing;
			return unreachable;
		}
	}
}

/** The cursor blinks on and off this often. */
export const ICON_BLINK_MS = 500;

/** True when the cursor shows at `now` (milliseconds). Pure. */
export function cursorOn(now: number): boolean {
	return Math.floor(now / ICON_BLINK_MS) % 2 === 0;
}

/** The icon's pixels, a row of layers per pixel row, with the cursor on or off. Pure. */
export function iconFrame(cursor: boolean): readonly (readonly IconLayer[])[] {
	return SPRITE.map((row) =>
		[...row].map((ch): IconLayer => {
			if (ch === "c") return cursor ? "prompt" : "screen";
			return LAYERS[ch] ?? "none";
		}),
	);
}

/** One terminal cell of the icon: the pixel in its top half and the one in its bottom half. */
export interface IconCell {
	readonly top: IconLayer;
	readonly bottom: IconLayer;
}

/** Pairs pixel rows into terminal rows, two pixels a cell (the last row pads with `none`). Pure. */
export function iconCells(
	frame: readonly (readonly IconLayer[])[],
): readonly (readonly IconCell[])[] {
	const out: IconCell[][] = [];
	for (let y = 0; y < frame.length; y += 2) {
		const top = frame[y] ?? [];
		const bottom = frame[y + 1] ?? [];
		out.push(
			top.map((layer, x) => ({ top: layer, bottom: bottom[x] ?? "none" })),
		);
	}
	return out;
}

/**
 * The `solid` drawing's cells: a pixel becomes two cells with that pixel in both halves, so every
 * cell draws as a blank painted in one color. Pure.
 */
export function iconSolidCells(
	frame: readonly (readonly IconLayer[])[],
): readonly (readonly IconCell[])[] {
	return frame.map((row) =>
		row.flatMap((layer) => {
			const cell: IconCell = { top: layer, bottom: layer };
			return [cell, cell];
		}),
	);
}

/** The icon's cells for a drawing. Pure. */
export function iconDrawingCells(
	frame: readonly (readonly IconLayer[])[],
	drawing: IconDrawing,
): readonly (readonly IconCell[])[] {
	return drawing === "solid" ? iconSolidCells(frame) : iconCells(frame);
}
