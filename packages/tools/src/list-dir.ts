import { z } from "zod";
import { ToolError } from "./errors.ts";
import { INCLUDE_IGNORED_TEXT, searchStart } from "./search-common.ts";
import { defineTool, textOutcome } from "./tool.ts";
import { walk } from "./walk.ts";

const NAME = "list_dir";

/** The most entries `list_dir` shows. */
export const LIST_MAX_ENTRIES = 400;

/** The `list_dir` input (spec 0010 AC-5). */
export const ListDirInput = z.object({
	path: z
		.string()
		.min(1)
		.optional()
		.describe(
			"The folder to list, relative to the project root. Default the project root.",
		),
	depth: z
		.number()
		.int()
		.min(1)
		.max(5)
		.optional()
		.describe("How many levels to show, 1 to 5. Default 2."),
	include_ignored: z.boolean().optional().describe(INCLUDE_IGNORED_TEXT),
});
/** The `list_dir` input. */
export type ListDirInput = z.infer<typeof ListDirInput>;

interface Node {
	readonly name: string;
	readonly dir: boolean;
	readonly children: Node[];
}

/** Renders a tree: folders first, then files, by name; cut at `max` lines with `(n more)` lines. Pure. */
function render(root: Node, max: number): { lines: string[]; total: number } {
	const lines: string[] = [];
	let total = 0;
	const visit = (node: Node, indent: string) => {
		const sorted = node.children.toSorted(
			(a, b) => Number(b.dir) - Number(a.dir) || (a.name < b.name ? -1 : 1),
		);
		for (let i = 0; i < sorted.length; i++) {
			const child = sorted[i];
			if (child === undefined) continue;
			total++;
			if (lines.length >= max) {
				lines.push(`${indent}(${sorted.length - i} more)`);
				return;
			}
			lines.push(`${indent}${child.name}${child.dir ? "/" : ""}`);
			if (child.dir) visit(child, `${indent}  `);
		}
	};
	visit(root, "");
	return { lines, total };
}

/** `list_dir`: a folder as an indented tree, ignore aware (spec 0010). */
export const listDirTool = defineTool<ListDirInput>({
	name: NAME,
	kind: "read",
	description:
		"List a folder as an indented tree (folders end with /). Respects .gitignore. depth 1 to 5, default 2.",
	input: ListDirInput,
	target: (input) => ({ type: "path", path: input.path ?? "." }),
	async run(input, ctx) {
		const start = await searchStart(input.path, ctx, NAME);
		if (start.kind !== "directory") {
			throw new ToolError(
				"tool.not_regular_file",
				`${start.show(start.real)} is a file, not a folder. Use read_file to read it.`,
			);
		}
		const root: Node = { name: "", dir: true, children: [] };
		const byRel = new Map<string, Node>([["", root]]);
		let seen = 0;
		for await (const entry of walk({
			fs: ctx.fs,
			root: start.realRoot,
			start: start.real,
			includeIgnored: input.include_ignored === true,
			signal: ctx.signal,
			maxDepth: input.depth ?? 2,
			yieldDirs: true,
		})) {
			const slash = entry.rel.lastIndexOf("/");
			const parent = byRel.get(slash < 0 ? "" : entry.rel.slice(0, slash));
			if (parent === undefined) continue;
			const node: Node = {
				name: entry.rel.slice(slash + 1),
				dir: entry.kind === "directory",
				children: [],
			};
			parent.children.push(node);
			if (node.dir) byRel.set(entry.rel, node);
			if (++seen > LIST_MAX_ENTRIES * 10) break;
		}
		const { lines } = render(root, LIST_MAX_ENTRIES);
		const head = `${start.show(start.real)}/`;
		return textOutcome(
			lines.length === 0
				? `${head}\n(empty)`
				: [head, ...lines.map((l) => `  ${l}`)].join("\n"),
			false,
		);
	},
});
