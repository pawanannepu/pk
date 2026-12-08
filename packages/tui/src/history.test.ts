import { describe, expect, test } from "bun:test";
import {
	continuedLine,
	HISTORY_START,
	historyDown,
	historyUp,
} from "./history.ts";

const entries = ["one", "two", "three"];

describe("history cursor (spec 0014 AC-4)", () => {
	test("Up recalls newest first and saves the draft; Down restores it", () => {
		const a = historyUp(entries, HISTORY_START, "my draft");
		expect(a?.text).toBe("three");
		const b = a && historyUp(entries, a.cursor, a.text);
		expect(b?.text).toBe("two");
		const c = b && historyUp(entries, b.cursor, b.text);
		expect(c?.text).toBe("one");
		expect(c && historyUp(entries, c.cursor, c.text)).toBeUndefined();
		const d = c && historyDown(entries, c.cursor);
		expect(d?.text).toBe("two");
		const e = d && historyDown(entries, d.cursor);
		const f = e && historyDown(entries, e.cursor);
		expect(f).toEqual({ cursor: HISTORY_START, text: "my draft" });
	});
	test("nothing to do with no entries, or Down while not browsing", () => {
		expect(historyUp([], HISTORY_START, "x")).toBeUndefined();
		expect(historyDown(entries, HISTORY_START)).toBeUndefined();
	});
});

test("a trailing backslash becomes a newline (spec 0014 AC-1)", () => {
	expect(continuedLine("first \\")).toBe("first \n");
	expect(continuedLine("no")).toBeUndefined();
});
