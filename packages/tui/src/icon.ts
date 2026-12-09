/**
 * The hero's icon: pk's mascot, a little red terminal with a knob on top and a dark screen showing a
 * white `>` prompt and a blinking `_` cursor. It is pixel art, 14 by 16 square pixels, drawn two
 * pixels a terminal cell: a cell is one pixel wide and holds an upper half block (`▀`) whose text
 * color is the top pixel and whose background is the bottom one, so the picture is 14 columns by 8
 * rows. Pure.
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
