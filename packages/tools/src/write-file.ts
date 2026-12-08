import { z } from "zod";
import { unifiedPatch } from "./diff.ts";
import { commitChange, linesOf, openForChange, toLf } from "./file-guard.ts";
import { defineTool } from "./tool.ts";

const NAME = "write_file";

/** The `write_file` input (spec 0007 AC-1). */
export const WriteFileInput = z.object({
	path: z
		.string()
		.min(1)
		.describe(
			"The file to create or replace. Relative paths start at the project root. Paths outside the project ask the user first.",
		),
	content: z.string().describe("The whole new content of the file."),
});
/** The `write_file` input. */
export type WriteFileInput = z.infer<typeof WriteFileInput>;

/**
 * `write_file`: creates a file (and missing folders) or replaces a whole file this session has read
 * and that has not changed since (spec 0007). Returns a unified diff for the screen and a new stamp.
 */
export const writeFileTool = defineTool<WriteFileInput>({
	name: NAME,
	kind: "write",
	description:
		"Create a new file, or replace the whole content of an existing file. An existing file must be read with read_file first. Prefer edit_file for changes to part of a file.",
	input: WriteFileInput,
	target: (input) => ({ type: "path", path: input.path }),
	async run(input, ctx) {
		const target = await openForChange(input.path, ctx, NAME);
		const next = target.crlf ? toLf(input.content) : input.content;
		const before = linesOf(target.text);
		const after = linesOf(next);
		const patch = unifiedPatch(target.display, before, after, {
			created: !target.exists,
		});
		const stamp = await commitChange(target, next, ctx);
		const text = target.exists
			? `Wrote ${target.display} (${after.length} lines, +${patch.added} -${patch.removed}).`
			: `Created ${target.display} (${after.length} lines).`;
		return {
			content: [{ type: "text", text }],
			isError: false,
			details: {
				files: [
					{
						path: target.display,
						action: "write",
						added: patch.added,
						removed: patch.removed,
					},
				],
				...(patch.text === "" ? {} : { diff: patch.text }),
			},
			stamps: [stamp],
		};
	},
});
