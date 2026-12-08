import { z } from "zod";
import { ToolError } from "./errors.ts";
import { fileFilter } from "./glob-match.ts";
import { READ_SNIFF_BYTES } from "./read-file.ts";
import {
	INCLUDE_IGNORED_TEXT,
	SEARCH_PATH_TEXT,
	searchStart,
} from "./search-common.ts";
import { defineTool, textOutcome } from "./tool.ts";
import { walk } from "./walk.ts";

const NAME = "grep";

/** Files larger than this are skipped (2 MB). */
export const GREP_MAX_FILE_BYTES = 2_097_152;
/** The most files one call reads. */
export const GREP_MAX_FILES_READ = 5000;
/** The most files listed. */
export const GREP_MAX_FILES = 200;
/** The most content lines returned. */
export const GREP_MAX_LINES = 300;
/** A longer line is cut at this many characters. */
export const GREP_MAX_LINE_CHARS = 300;

/** The `grep` input (spec 0010 AC-3). */
export const GrepInput = z.object({
	pattern: z
		.string()
		.min(1)
		.describe("A JavaScript regular expression, matched against each line."),
	path: z
		.string()
		.min(1)
		.optional()
		.describe(`${SEARCH_PATH_TEXT} May also be one file.`),
	glob: z
		.string()
		.min(1)
		.optional()
		.describe(
			'Only search files matching this glob, like "*.ts" or "src/**/*.py".',
		),
	ignore_case: z.boolean().optional().describe("Match without regard to case."),
	output: z
		.enum(["files", "content", "count"])
		.optional()
		.describe(
			"files: matching file paths (default). content: matching lines as path:line: text. count: matches per file.",
		),
	context: z
		.number()
		.int()
		.min(0)
		.max(5)
		.optional()
		.describe(
			"Lines of context around each match, for content output. Default 0.",
		),
	include_ignored: z.boolean().optional().describe(INCLUDE_IGNORED_TEXT),
});
/** The `grep` input. */
export type GrepInput = z.infer<typeof GrepInput>;

const cut = (line: string) =>
	line.length > GREP_MAX_LINE_CHARS
		? `${line.slice(0, GREP_MAX_LINE_CHARS)}…`
		: line;

/** `grep`: searches file contents by regular expression (spec 0010). */
export const grepTool = defineTool<GrepInput>({
	name: NAME,
	kind: "read",
	description:
		"Search file contents with a regular expression. Respects .gitignore and skips binary files. Output files (default), content (path:line: text) or count.",
	input: GrepInput,
	target: (input) => ({ type: "path", path: input.path ?? "." }),
	async run(input, ctx) {
		let regex: RegExp;
		try {
			regex = new RegExp(input.pattern, input.ignore_case === true ? "i" : "");
		} catch (error) {
			throw new ToolError(
				"tool.bad_pattern",
				`The pattern is not a valid regular expression: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		const start = await searchStart(input.path, ctx, NAME);
		const filter =
			input.glob === undefined ? undefined : fileFilter(input.glob);
		const output = input.output ?? "files";
		const context = input.context ?? 0;

		const files: { path: string; mtimeMs: number; count: number }[] = [];
		const lines: string[] = [];
		let linesCut = false;
		let read = 0;
		let readCut = false;

		const candidates = async function* () {
			if (start.kind === "file") {
				yield { abs: start.real, rel: start.show(start.real) };
				return;
			}
			for await (const entry of walk({
				fs: ctx.fs,
				root: start.realRoot,
				start: start.real,
				includeIgnored: input.include_ignored === true,
				signal: ctx.signal,
			})) {
				yield entry;
			}
		};

		for await (const file of candidates()) {
			if (filter !== undefined && !filter(file.rel)) continue;
			if (read >= GREP_MAX_FILES_READ) {
				readCut = true;
				break;
			}
			const stat = await ctx.fs.stat(file.abs).catch(() => undefined);
			if (
				stat === undefined ||
				stat.kind !== "file" ||
				stat.size > GREP_MAX_FILE_BYTES
			)
				continue;
			const bytes = await ctx.fs.readFile(file.abs).catch(() => undefined);
			read++;
			if (
				bytes === undefined ||
				bytes.subarray(0, READ_SNIFF_BYTES).includes(0)
			)
				continue;
			const text = new TextDecoder().decode(bytes).split(/\r?\n/);
			const hits = text.flatMap((line, i) => (regex.test(line) ? [i] : []));
			if (hits.length === 0) continue;
			const path = start.show(file.abs);
			files.push({ path, mtimeMs: stat.mtimeMs, count: hits.length });
			if (output === "content" && !linesCut) {
				let last = -1;
				for (const hit of hits) {
					const from = Math.max(0, hit - context, last + 1);
					const to = Math.min(text.length - 1, hit + context);
					if (last >= 0 && from > last + 1 && context > 0) lines.push("--");
					for (let n = from; n <= to; n++) {
						if (lines.length >= GREP_MAX_LINES) {
							linesCut = true;
							break;
						}
						const sepChar = n === hit ? ":" : "-";
						lines.push(
							`${path}${sepChar}${n + 1}${sepChar} ${cut(text[n] ?? "")}`,
						);
					}
					last = to;
					if (linesCut) break;
				}
			}
		}

		if (files.length === 0) {
			return textOutcome(
				readCut
					? `No matches in the first ${GREP_MAX_FILES_READ} files read; narrow path or glob.`
					: "No matches found.",
				false,
			);
		}
		const notes: string[] = [];
		if (readCut)
			notes.push(
				`stopped after reading ${GREP_MAX_FILES_READ} files; narrow path or glob`,
			);
		let body: string[];
		switch (output) {
			case "content":
				body = lines;
				if (linesCut) notes.push(`showing the first ${GREP_MAX_LINES} lines`);
				break;
			case "count":
				body = files
					.slice(0, GREP_MAX_FILES)
					.map((f) => `${f.path}: ${f.count}`);
				if (files.length > GREP_MAX_FILES)
					notes.push(`showing ${GREP_MAX_FILES} of ${files.length} files`);
				break;
			case "files":
				body = files
					.toSorted(
						(a, b) => b.mtimeMs - a.mtimeMs || (a.path < b.path ? -1 : 1),
					)
					.slice(0, GREP_MAX_FILES)
					.map((f) => f.path);
				if (files.length > GREP_MAX_FILES)
					notes.push(`showing ${GREP_MAX_FILES} of ${files.length} files`);
				break;
			default: {
				const _exhaustive: never = output;
				return _exhaustive;
			}
		}
		const footer = notes.length === 0 ? [] : [`[${notes.join("; ")}]`];
		return textOutcome([...body, ...footer].join("\n"), false);
	},
});
