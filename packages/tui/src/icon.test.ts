import { describe, expect, test } from "bun:test";
import {
	cursorOn,
	ICON_BLINK_MS,
	ICON_COLS,
	ICON_PX_H,
	ICON_PX_W,
	ICON_ROWS,
	ICON_SOLID_COLS,
	ICON_SOLID_ROWS,
	type IconLayer,
	iconCells,
	iconDrawing,
	iconDrawingCells,
	iconFrame,
	iconSize,
} from "./icon.ts";

const count = (frame: readonly (readonly IconLayer[])[], layer: IconLayer) =>
	frame.flat().filter((l) => l === layer).length;

describe("icon", () => {
	test("14 by 16 pixels, every color there", () => {
		const frame = iconFrame(true);
		expect(frame).toHaveLength(ICON_PX_H);
		expect(ICON_PX_H).toBe(16);
		expect(ICON_ROWS).toBe(8);
		expect(ICON_COLS).toBe(14);
		for (const row of frame) expect(row).toHaveLength(ICON_PX_W);
		for (const layer of [
			"knob",
			"light",
			"body",
			"shade",
			"base",
			"tip",
			"screen",
			"prompt",
		] as const)
			expect(count(frame, layer)).toBeGreaterThan(0);
	});

	test("the cursor blinks: three prompt pixels more while on", () => {
		expect(count(iconFrame(true), "prompt")).toBe(
			count(iconFrame(false), "prompt") + 3,
		);
		expect(cursorOn(0)).toBe(true);
		expect(cursorOn(ICON_BLINK_MS)).toBe(false);
		expect(cursorOn(ICON_BLINK_MS * 2)).toBe(true);
	});

	test("two pixels a cell: 8 rows of 14 cells, top and bottom kept in order", () => {
		const frame = iconFrame(true);
		const cells = iconCells(frame);
		expect(cells).toHaveLength(8);
		for (const [y, row] of cells.entries()) {
			expect(row).toHaveLength(14);
			for (const [x, cell] of row.entries()) {
				expect(cell.top).toBe(frame[y * 2]?.[x] ?? "none");
				expect(cell.bottom).toBe(frame[y * 2 + 1]?.[x] ?? "none");
			}
		}
	});

	test("solid: a pixel is two cells with the same color top and bottom, 28 by 16", () => {
		const frame = iconFrame(true);
		const cells = iconDrawingCells(frame, "solid");
		expect(cells).toHaveLength(ICON_SOLID_ROWS);
		expect(ICON_SOLID_ROWS).toBe(16);
		expect(ICON_SOLID_COLS).toBe(28);
		for (const [y, row] of cells.entries()) {
			expect(row).toHaveLength(ICON_SOLID_COLS);
			for (const [x, cell] of row.entries()) {
				const pixel = frame[y]?.[Math.floor(x / 2)];
				expect(cell.top).toBe(pixel ?? "none");
				expect(cell.bottom).toBe(pixel ?? "none");
			}
		}
		expect(iconDrawingCells(frame, "half")).toEqual(iconCells(frame));
	});

	test("macOS Terminal draws solid; every other terminal draws half blocks", () => {
		expect(iconDrawing("Apple_Terminal")).toBe("solid");
		for (const program of [undefined, "", "iTerm.app", "ghostty", "vscode"])
			expect(iconDrawing(program)).toBe("half");
		expect(iconSize("half")).toEqual({ cols: ICON_COLS, rows: ICON_ROWS });
		expect(iconSize("solid")).toEqual({
			cols: ICON_SOLID_COLS,
			rows: ICON_SOLID_ROWS,
		});
	});
});
