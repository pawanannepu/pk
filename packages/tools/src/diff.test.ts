import { describe, expect, test } from "bun:test";
import { lineDiff, unifiedPatch } from "./diff.ts";

const apply = (ops: ReturnType<typeof lineDiff>) => ({
	a: ops.filter((o) => o.kind !== "add").map((o) => o.line),
	b: ops.filter((o) => o.kind !== "remove").map((o) => o.line),
});

describe("lineDiff", () => {
	test("rebuilds both sides and finds a minimal script", () => {
		const a = ["a", "b", "c", "a", "b", "b", "a"];
		const b = ["c", "b", "a", "b", "a", "c"];
		const ops = lineDiff(a, b);
		expect(apply(ops)).toEqual({ a, b });
		expect(ops.filter((o) => o.kind !== "keep").length).toBe(5);
	});

	test("identical, empty and one sided inputs", () => {
		expect(lineDiff(["x"], ["x"])).toEqual([{ kind: "keep", line: "x" }]);
		expect(lineDiff([], [])).toEqual([]);
		expect(lineDiff([], ["n"])).toEqual([{ kind: "add", line: "n" }]);
		expect(lineDiff(["o"], [])).toEqual([{ kind: "remove", line: "o" }]);
	});

	test("past the edit cap it replaces the middle", () => {
		const a = Array.from({ length: 50 }, (_, i) => `a${i}`);
		const b = Array.from({ length: 50 }, (_, i) => `b${i}`);
		const ops = lineDiff(["h", ...a, "t"], ["h", ...b, "t"], 10);
		expect(apply(ops)).toEqual({ a: ["h", ...a, "t"], b: ["h", ...b, "t"] });
	});

	test("random inputs always rebuild", () => {
		let seed = 7;
		const rand = () => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return seed / 2147483648;
		};
		for (let i = 0; i < 200; i++) {
			const pick = () =>
				Array.from({ length: Math.floor(rand() * 12) }, () =>
					"abc".charAt(Math.floor(rand() * 3)),
				);
			const a = pick();
			const b = pick();
			expect(apply(lineDiff(a, b))).toEqual({ a, b });
		}
	});
});

describe("unifiedPatch", () => {
	test("one change with three lines of context", () => {
		const before = ["1", "2", "3", "4", "5", "6", "7", "8"];
		const after = ["1", "2", "3", "4", "FIVE", "6", "7", "8"];
		const patch = unifiedPatch("src/a.ts", before, after);
		expect(patch).toEqual({
			text: [
				"--- a/src/a.ts",
				"+++ b/src/a.ts",
				"@@ -2,7 +2,7 @@",
				" 2",
				" 3",
				" 4",
				"-5",
				"+FIVE",
				" 6",
				" 7",
				" 8",
				"",
			].join("\n"),
			added: 1,
			removed: 1,
		});
	});

	test("far apart changes make two hunks", () => {
		const before = Array.from({ length: 20 }, (_, i) => String(i));
		const after = before.map((l) => (l === "1" || l === "18" ? `${l}!` : l));
		const text = unifiedPatch("f", before, after).text;
		expect(text.match(/^@@/gm)?.length).toBe(2);
	});

	test("a new file uses /dev/null and a zero old range", () => {
		const patch = unifiedPatch("n.txt", [], ["x", "y"], { created: true });
		expect(patch.text).toBe(
			"--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+x\n+y\n",
		);
	});

	test("no change gives an empty text", () => {
		expect(unifiedPatch("f", ["a"], ["a"]).text).toBe("");
	});
});
