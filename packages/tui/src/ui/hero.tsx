import { createMemo, For, Index, Show } from "solid-js";
import { ASCII_GLYPHS } from "../glyphs.ts";
import {
	type IconCell,
	type IconDrawing,
	type IconLayer,
	iconDrawingCells,
	iconFrame,
	iconSize,
} from "../icon.ts";
import { PK_BADGE, PK_BADGE_COLS } from "../logo.ts";
import type { ColorMode } from "../theme.ts";
import { useHud } from "./context.tsx";
import { Words } from "./primitives.tsx";

/**
 * Below this transcript region the hero drops the icon and shows only the badge: the icon, the badge
 * and the tips with a row between each, plus one spare row. Pure.
 */
export function heroMinRows(drawing: IconDrawing): number {
	return iconSize(drawing).rows + 9;
}
export const HERO_MIN_COLS = 48;

/**
 * The ASCII mode wordmark (AC-5, spec 0044): the badge draws with box drawing glyphs, so ASCII mode
 * uses this printable ASCII lowercase `pk` instead.
 */
export const ASCII_WORDMARK = [
	"       _    ",
	" _ __ | | __",
	"| '_ \\| |/ /",
	"| |_) |   < ",
	"| .__/|_|\\_\\",
	"|_|         ",
] as const;

/** The badge: a bold `pk` in a small rounded ring, in the muted red gray `brand`. */
function Badge() {
	const hud = useHud();
	return (
		<box flexDirection="column" width={PK_BADGE_COLS}>
			<text selectable={false} height={1} wrapMode="none">
				<Words tone="brand">{PK_BADGE.top}</Words>
			</text>
			<text selectable={false} height={1} wrapMode="none">
				<Words tone="brand">{`${PK_BADGE.side} `}</Words>
				<span style={{ ...hud.theme().brand, bold: true }}>pk</span>
				<Words tone="brand">{` ${PK_BADGE.side}`}</Words>
			</text>
			<text selectable={false} height={1} wrapMode="none">
				<Words tone="brand">{PK_BADGE.bottom}</Words>
			</text>
		</box>
	);
}

const TIPS = [
	"type a prompt and press enter",
	"ctrl+b hides the side rails",
	"hold shift (option on macOS) to select text natively",
] as const;

/** The palette token that paints each pixel of the icon. */
type IconTone =
	| "iconKnob"
	| "iconLight"
	| "iconBody"
	| "iconShade"
	| "iconBase"
	| "iconTip"
	| "iconScreen"
	| "iconPrompt";

/** Each pixel's color. `undefined` is the empty canvas. */
function layerTone(layer: IconLayer): IconTone | undefined {
	switch (layer) {
		case "knob":
			return "iconKnob";
		case "light":
			return "iconLight";
		case "body":
			return "iconBody";
		case "shade":
			return "iconShade";
		case "base":
			return "iconBase";
		case "tip":
			return "iconTip";
		case "screen":
			return "iconScreen";
		case "prompt":
			return "iconPrompt";
		case "none":
			return undefined;
		default: {
			const unreachable: never = layer;
			return unreachable;
		}
	}
}

/** Runs of cells with the same two pixels, so a row is a handful of spans, not one per cell. Pure. */
function runs(row: readonly IconCell[]): { cell: IconCell; width: number }[] {
	const out: { cell: IconCell; width: number }[] = [];
	for (const cell of row) {
		const last = out.at(-1);
		if (last && last.cell.top === cell.top && last.cell.bottom === cell.bottom)
			last.width += 1;
		else out.push({ cell, width: 1 });
	}
	return out;
}

/**
 * How a run of cells draws: the same color top and bottom is a blank cell painted in it; two colors
 * are an upper half block, the top pixel as its text color and the bottom one as its background; a
 * pixel over the empty canvas is a half block alone. Pure.
 */
function cellLook(cell: IconCell): {
	glyph: string;
	fg?: IconTone;
	bg?: IconTone;
} {
	const top = layerTone(cell.top);
	const bottom = layerTone(cell.bottom);
	if (top === bottom) return { glyph: " ", bg: top };
	if (top === undefined) return { glyph: "\u2584", fg: bottom };
	return { glyph: "\u2580", fg: top, bg: bottom };
}

/**
 * True when the icon may paint cell backgrounds: truecolor and 256 colors. With 16 colors the canvas
 * is the terminal's own background (spec 0003), so the hero shows only the badge. Pure.
 */
function paintsBackgrounds(mode: ColorMode): boolean {
	return mode === "truecolor" || mode === "256";
}

/**
 * The hero (AC-16): shown while the transcript is empty. pk's icon, a little red terminal whose `_`
 * cursor blinks (`cursor`), over the pk badge and three tips; only the badge when the region is small,
 * with 16 colors or with colors off (the ASCII art `pk` when the glyphs are ASCII). The icon draws as
 * `drawing` says (see `cellLook`): two pixels a cell with half blocks, 14 columns by 8 rows, or in
 * macOS Terminal a pixel as two painted cells, 28 columns by 16 rows.
 */
export function Hero(props: {
	width: number;
	height: number;
	cursor: boolean;
	art: boolean;
	drawing: IconDrawing;
}) {
	const hud = useHud();
	const cells = createMemo(() =>
		iconDrawingCells(iconFrame(props.cursor), props.drawing),
	);
	const size = () => iconSize(props.drawing);
	return (
		<box
			flexDirection="column"
			alignItems="center"
			justifyContent="center"
			width={props.width}
			height={props.height}
		>
			<Show
				when={props.art && paintsBackgrounds(hud.theme().mode)}
				fallback={
					<Show
						when={hud.glyphs !== ASCII_GLYPHS}
						fallback={
							<box flexDirection="column">
								<For each={ASCII_WORDMARK}>
									{(line) => (
										<text selectable={false} height={1} wrapMode="none">
											<Words tone="title">{line}</Words>
										</text>
									)}
								</For>
							</box>
						}
					>
						<Badge />
					</Show>
				}
			>
				<box flexDirection="column" width={size().cols} height={size().rows}>
					<Index each={cells()}>
						{(row) => (
							<text selectable={false} height={1} wrapMode="none">
								<For each={runs(row())}>
									{(run) => {
										const look = cellLook(run.cell);
										const text = look.glyph.repeat(run.width);
										return (
											<span
												style={{
													fg: look.fg ? hud.theme()[look.fg].fg : undefined,
													bg: look.bg ? hud.theme()[look.bg].fg : undefined,
												}}
											>
												{text}
											</span>
										);
									}}
								</For>
							</text>
						)}
					</Index>
				</box>
				<box marginTop={1}>
					<Badge />
				</box>
			</Show>
			<box flexDirection="column" alignItems="center" marginTop={1}>
				<For each={TIPS}>
					{(tip) => (
						<text selectable={false} height={1} wrapMode="none">
							<Words tone="textDim">{tip}</Words>
						</text>
					)}
				</For>
			</box>
		</box>
	);
}

/** The `too_small` notice (AC-6), drawn over the mounted screen. */
export function TooSmall(props: {
	width: number;
	height: number;
	minWidth: number;
	minHeight: number;
}) {
	const hud = useHud();
	return (
		<box
			position="absolute"
			left={0}
			top={0}
			width={props.width}
			height={props.height}
			zIndex={100}
			backgroundColor={hud.theme().canvasBg}
			flexDirection="column"
			alignItems="center"
			justifyContent="center"
		>
			<text selectable={false} wrapMode="word">
				<Words tone="amber">{`${hud.glyphs.warn} window too small`}</Words>
			</text>
			<text selectable={false} wrapMode="word">
				<Words tone="textDim">{`${props.width}x${props.height}, needs ${props.minWidth}x${props.minHeight}`}</Words>
			</text>
		</box>
	);
}
