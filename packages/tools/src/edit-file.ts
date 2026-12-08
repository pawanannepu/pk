import { z } from "zod";
import { unifiedPatch } from "./diff.ts";
import { ToolError } from "./errors.ts";
import { commitChange, linesOf, openForChange, toLf } from "./file-guard.ts";
import { defineTool } from "./tool.ts";

const NAME = "edit_file";

/** The `edit_file` input (spec 0007 AC-2, AC-4). */
export const EditFileInput = z.object({
	path: z
		.string()
		.min(1)
		.describe(
			"The file to edit. Relative paths start at the project root. It must have been read with read_file.",
		),
	old_string: z
		.string()
		.min(1)
		.describe(
			"The exact text to replace, copied from the file including whitespace and indentation, without line number prefixes. It must match exactly once unless replace_all is true.",
		),
	new_string: z.string().describe("The text to put in its place."),
	replace_all: z
		.boolean()
		.optional()
		.describe("Replace every occurrence of old_string. Default false."),
});
/** The `edit_file` input. */
export type EditFileInput = z.infer<typeof EditFileInput>;

/** How many times `needle` occurs in `haystack`, without overlaps. Pure. */
export function countOccurrences(haystack: string, needle: string): number {
	if (needle === "") return 0;
	let count = 0;
	for (
		let at = haystack.indexOf(needle);
		at >= 0;
		at = haystack.indexOf(needle, at + needle.length)
	)
		count++;
	return count;
}

/**
 * `edit_file`: replaces an exact piece of text in a file this session has read and that has not
 * changed since (spec 0007). Zero or several matches are refused with a reason the model can act on.
 */
export const editFileTool = defineTool<EditFileInput>({
	name: NAME,
	kind: "write",
	description:
		"Replace exact text in a file that was read with read_file. old_string must match the file exactly once (add surrounding lines to make it unique), or set replace_all to change every occurrence.",
	input: EditFileInput,
	target: (input) => ({ type: "path", path: input.path }),
	async run(input, ctx) {
		const target = await openForChange(input.path, ctx, NAME);
		const { display } = target;
		if (!target.exists) {
			throw new ToolError(
				"tool.not_found",
				`${display} does not exist. Use write_file to create a new file.`,
			);
		}
		const oldString = target.crlf ? toLf(input.old_string) : input.old_string;
		const newString = target.crlf ? toLf(input.new_string) : input.new_string;
		if (oldString === newString) {
			throw new ToolError(
				"tool.no_change",
				"old_string and new_string are the same, so there is nothing to change.",
			);
		}
		const count = countOccurrences(target.text, oldString);
		if (count === 0) {
			throw new ToolError(
				"tool.no_match",
				`old_string was not found in ${display}. Read the file again and copy the text exactly, including whitespace.`,
			);
		}
		if (count > 1 && input.replace_all !== true) {
			throw new ToolError(
				"tool.multiple_matches",
				`old_string appears ${count} times in ${display}. Add more surrounding lines so it matches once, or set replace_all to true.`,
			);
		}
		const next =
			input.replace_all === true
				? target.text.replaceAll(oldString, () => newString)
				: target.text.replace(oldString, () => newString);
		const patch = unifiedPatch(display, linesOf(target.text), linesOf(next));
		const stamp = await commitChange(target, next, ctx);
		return {
			content: [
				{
					type: "text",
					text: `Edited ${display}: replaced ${count} occurrence${count === 1 ? "" : "s"}, +${patch.added} -${patch.removed}.`,
				},
			],
			isError: false,
			details: {
				files: [
					{
						path: display,
						action: "edit",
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
