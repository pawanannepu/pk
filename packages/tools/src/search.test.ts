import { describe, expect, test } from "bun:test";
import { fileFilter, globToRegExp } from "./glob-match.ts";
import { globTool } from "./glob-tool.ts";
import { grepTool } from "./grep-tool.ts";
import { isIgnored, parseIgnore } from "./ignore.ts";
import { listDirTool } from "./list-dir.ts";
import { createMemoryFileSystem, type MemoryFileSystem } from "./memory-fs.ts";
import type { Tool, ToolContext, ToolOutcome } from "./tool.ts";
import { walk } from "./walk.ts";

describe("globToRegExp", () => {
	test.each([
		["*.ts", "a.ts", true],
		["*.ts", "src/a.ts", false],
		["src/**/*.ts", "src/a.ts", true],
		["src/**/*.ts", "src/x/y/a.ts", true],
		["**/b", "a/b", true],
		["**/b", "b", true],
		["a/**", "a/x/y", true],
		["a?c", "abc", true],
		["a?c", "a/c", false],
		["[ab].js", "b.js", true],
		["[!ab].js", "b.js", false],
		["*.{ts,tsx}", "x.tsx", true],
		["*.{ts,tsx}", "x.js", false],
		["a\\*b", "a*b", true],
		["a.b", "axb", false],
	] as const)("%p vs %p", (pattern, path, expected) => {
		expect(globToRegExp(pattern).test(path)).toBe(expected);
	});

	test("a pattern without a slash matches the name at any depth", () => {
		expect(fileFilter("*.ts")("deep/down/x.ts")).toBe(true);
		expect(fileFilter("src/*.ts")("deep/src/x.ts")).toBe(false);
		expect(fileFilter("./src/*.ts")("src/x.ts")).toBe(true);
	});
});

describe("gitignore rules (AC-1)", () => {
	const rules = parseIgnore(
		[
			"# comment",
			"",
			"node_modules",
			"*.log",
			"!keep.log",
			"/build",
			"docs/tmp/",
			"a/**/z",
		].join("\n"),
		"",
	);
	test.each([
		["node_modules", true, true],
		["x/node_modules", true, true],
		["err.log", false, true],
		["deep/err.log", false, true],
		["keep.log", false, false],
		["build", true, true],
		["x/build", true, false],
		["docs/tmp", true, true],
		["docs/tmp", false, false],
		["a/b/c/z", false, true],
		["src/a.ts", false, false],
	] as const)("%p (dir %p) ignored %p", (path, dir, expected) => {
		expect(isIgnored(rules, path, dir)).toBe(expected);
	});

	test("a nested file's rules apply below its folder only", () => {
		const nested = parseIgnore("*.gen.ts\n/local", "pkg");
		expect(isIgnored(nested, "pkg/a.gen.ts", false)).toBe(true);
		expect(isIgnored(nested, "pkg/sub/a.gen.ts", false)).toBe(true);
		expect(isIgnored(nested, "a.gen.ts", false)).toBe(false);
		expect(isIgnored(nested, "pkg/local", false)).toBe(true);
		expect(isIgnored(nested, "pkg/sub/local", false)).toBe(false);
	});
});

const ROOT = "/p";
const project = (): MemoryFileSystem =>
	createMemoryFileSystem(ROOT, {
		".gitignore": "node_modules\ndist/\n*.log\n",
		".git/HEAD": "ref",
		"src/a.ts": "export const alpha = 1;\nconst beta = 2;\n",
		"src/b.tsx": "// TODO later\n",
		"src/gen/.gitignore": "*.gen.ts\n!keep.gen.ts\n",
		"src/gen/x.gen.ts": "alpha",
		"src/gen/keep.gen.ts": "alpha",
		"node_modules/lib/index.js": "alpha",
		"dist/out.js": "alpha",
		"debug.log": "alpha",
		"bin.dat": new Uint8Array([97, 0, 108]),
		"README.md": "# Alpha\n",
	});

const ctxFor = (
	fs: MemoryFileSystem,
	signal = new AbortController().signal,
): ToolContext => ({
	signal,
	projectRoot: ROOT,
	fs,
	ledger: new Map(),
});

async function run(
	tool: Tool,
	input: Record<string, unknown>,
	fs = project(),
): Promise<string> {
	const v = tool.validate(input as never);
	if (!v.ok) return (v.outcome.content[0] as { text: string }).text;
	try {
		const out: ToolOutcome = await tool.execute(v.input, ctxFor(fs));
		return out.content.map((c) => (c.type === "text" ? c.text : "")).join("");
	} catch (error) {
		return `ERR ${(error as Error).message}`;
	}
}

describe("walk", () => {
	test("skips .git, ignored files and folders, honours nested negation", async () => {
		const seen: string[] = [];
		for await (const e of walk({
			fs: project(),
			root: ROOT,
			start: ROOT,
			includeIgnored: false,
			signal: new AbortController().signal,
		}))
			seen.push(e.rel);
		expect(seen.toSorted()).toEqual([
			".gitignore",
			"README.md",
			"bin.dat",
			"src/a.ts",
			"src/b.tsx",
			"src/gen/.gitignore",
			"src/gen/keep.gen.ts",
		]);
	});

	test("root rules apply when the walk starts deeper; an abort stops it", async () => {
		const fs = createMemoryFileSystem(ROOT, {
			".gitignore": "*.tmp\n",
			"a/b/x.tmp": "",
			"a/b/y": "",
		});
		const seen: string[] = [];
		for await (const e of walk({
			fs,
			root: ROOT,
			start: `${ROOT}/a`,
			includeIgnored: false,
			signal: new AbortController().signal,
		}))
			seen.push(e.rel);
		expect(seen).toEqual(["b/y"]);
		const controller = new AbortController();
		controller.abort();
		const none: string[] = [];
		for await (const e of walk({
			fs,
			root: ROOT,
			start: ROOT,
			includeIgnored: false,
			signal: controller.signal,
		}))
			none.push(e.rel);
		expect(none).toEqual([]);
	});
});

describe("glob (AC-2)", () => {
	test("name patterns at any depth, newest first", async () => {
		const fs = project();
		fs.touch(`${ROOT}/src/b.tsx`, "// newer");
		expect(await run(globTool, { pattern: "*.{ts,tsx}" }, fs)).toBe(
			"src/b.tsx\nsrc/a.ts\nsrc/gen/keep.gen.ts",
		);
	});

	test("include_ignored, path patterns, no match", async () => {
		expect(
			await run(globTool, { pattern: "*.js", include_ignored: true }),
		).toContain("node_modules/lib/index.js");
		expect(await run(globTool, { pattern: "src/*.ts" })).toBe("src/a.ts");
		expect(await run(globTool, { pattern: "*.py" })).toBe("No files matched.");
	});

	test("results are cut at 200 with a note", async () => {
		const files = Object.fromEntries(
			Array.from({ length: 250 }, (_, i) => [
				`f/${String(i).padStart(3, "0")}.txt`,
				"",
			]),
		);
		const out = await run(
			globTool,
			{ pattern: "*.txt" },
			createMemoryFileSystem(ROOT, files),
		);
		expect(out.split("\n").length).toBe(201);
		expect(out.endsWith("[showing 200 of 250 files; narrow the pattern]")).toBe(
			true,
		);
	});
});

describe("grep (AC-3, AC-4)", () => {
	test("files mode skips ignored and binary files", async () => {
		expect(await run(grepTool, { pattern: "alpha", ignore_case: true })).toBe(
			["README.md", "src/a.ts", "src/gen/keep.gen.ts"].join("\n"),
		);
	});

	test("content with context and count", async () => {
		expect(
			await run(grepTool, { pattern: "beta", output: "content", context: 1 }),
		).toBe(
			"src/a.ts-1- export const alpha = 1;\nsrc/a.ts:2: const beta = 2;\nsrc/a.ts-3- ",
		);
		expect(
			await run(grepTool, { pattern: "a", output: "count", glob: "*.ts" }),
		).toBe("src/a.ts: 2\nsrc/gen/keep.gen.ts: 1");
	});

	test("a bad regex and one file path", async () => {
		expect(await run(grepTool, { pattern: "(" })).toStartWith(
			"ERR The pattern is not a valid regular expression",
		);
		expect(
			await run(grepTool, {
				pattern: "TODO",
				path: "src/b.tsx",
				output: "content",
			}),
		).toBe("src/b.tsx:1: // TODO later");
	});
});

describe("list_dir (AC-5)", () => {
	test("folders first, depth limited, ignore aware", async () => {
		expect(await run(listDirTool, { depth: 2 })).toBe(
			[
				"./",
				"  src/",
				"    gen/",
				"    a.ts",
				"    b.tsx",
				"  .gitignore",
				"  README.md",
				"  bin.dat",
			].join("\n"),
		);
		expect(await run(listDirTool, { path: "src/a.ts" })).toBe(
			"ERR src/a.ts is a file, not a folder. Use read_file to read it.",
		);
	});
});
