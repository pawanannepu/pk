import { z } from "zod";
import { fileFilter } from "./glob-match.ts";
import {
	INCLUDE_IGNORED_TEXT,
	SEARCH_PATH_TEXT,
	searchStart,
} from "./search-common.ts";
import { defineTool, textOutcome } from "./tool.ts";
import { walk } from "./walk.ts";

const NAME = "glob";

/** The most paths `glob` returns. */
export const GLOB_MAX_RESULTS = 200;
/** The most matches `glob` collects (and stats) before it stops looking. */
export const GLOB_MAX_SCAN = 5000;

/** The `glob` input (spec 0010 AC-2). */
export const GlobInput = z.object({
	pattern: z
		.string()
		.min(1)
		.describe(
			'A glob like "*.ts" (file names at any depth) or "src/**/*.test.ts" (paths). Supports *, **, ?, [abc] and {a,b}.',
		),
	path: z.string().min(1).optional().describe(SEARCH_PATH_TEXT),
	include_ignored: z.boolean().optional().describe(INCLUDE_IGNORED_TEXT),
});
/** The `glob` input. */
export type GlobInput = z.infer<typeof GlobInput>;

/** `glob`: files whose name or path matches a pattern, newest change first (spec 0010). */
export const globTool = defineTool<GlobInput>({
	name: NAME,
	kind: "read",
	description:
		"Find files by name pattern. Respects .gitignore. Returns project relative paths, most recently changed first, at most 200.",
	input: GlobInput,
	target: (input) => ({ type: "path", path: input.path ?? "." }),
	async run(input, ctx) {
		const start = await searchStart(input.path, ctx, NAME);
		const matches = fileFilter(input.pattern);
		const found: { path: string; mtimeMs: number }[] = [];
		let scanCut = false;
		if (start.kind === "file") {
			const name = start.show(start.real);
			if (matches(name.slice(name.lastIndexOf("/") + 1))) {
				found.push({ path: name, mtimeMs: 0 });
			}
		} else {
			for await (const entry of walk({
				fs: ctx.fs,
				root: start.realRoot,
				start: start.real,
				includeIgnored: input.include_ignored === true,
				signal: ctx.signal,
			})) {
				if (!matches(entry.rel)) continue;
				const stat = await ctx.fs.stat(entry.abs).catch(() => undefined);
				found.push({
					path: start.show(entry.abs),
					mtimeMs: stat?.mtimeMs ?? 0,
				});
				if (found.length >= GLOB_MAX_SCAN) {
					scanCut = true;
					break;
				}
			}
		}
		if (found.length === 0) return textOutcome("No files matched.", false);
		const sorted = found.toSorted(
			(a, b) => b.mtimeMs - a.mtimeMs || (a.path < b.path ? -1 : 1),
		);
		const shown = sorted.slice(0, GLOB_MAX_RESULTS).map((f) => f.path);
		const lines = [...shown];
		if (sorted.length > GLOB_MAX_RESULTS || scanCut) {
			lines.push(
				`[showing ${shown.length} of ${scanCut ? "more than " : ""}${sorted.length} files; narrow the pattern]`,
			);
		}
		return textOutcome(lines.join("\n"), false);
	},
});
