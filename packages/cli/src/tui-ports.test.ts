import { describe, expect, test } from "bun:test";
import { insideRoot, looksBinary, workspaceEntries } from "./tui-ports.ts";

const entry = (name: string, dir: boolean) => ({
	name,
	isDirectory: () => dir,
});

describe("workspace port", () => {
	test("folders first, then names; .git and OS litter hidden", () => {
		expect(
			workspaceEntries([
				entry("b.ts", false),
				entry(".git", true),
				entry("src", true),
				entry("A.md", false),
				entry(".DS_Store", false),
			]),
		).toEqual([
			{ name: "src", kind: "dir" },
			{ name: "A.md", kind: "file" },
			{ name: "b.ts", kind: "file" },
		]);
	});

	test("paths never leave the project root", () => {
		expect(insideRoot("/p", "")).toBe("/p");
		expect(insideRoot("/p", "src/a.ts")).toBe("/p/src/a.ts");
		expect(insideRoot("/p", "../etc/passwd")).toBeUndefined();
		expect(insideRoot("/p", "src/../../x")).toBeUndefined();
		expect(insideRoot("/p", "/etc/passwd")).toBeUndefined();
	});

	test("binary files are recognized", () => {
		expect(looksBinary(new Uint8Array([104, 105, 0, 1]))).toBe(true);
		expect(looksBinary(new TextEncoder().encode("plain text"))).toBe(false);
	});
});
