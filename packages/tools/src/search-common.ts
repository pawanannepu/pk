import { isAbsolute, relative } from "node:path";
import { ToolError } from "./errors.ts";
import { resolveInProject } from "./path-scope.ts";
import type { ToolContext } from "./tool.ts";

/** A search start: where to walk and how to show paths. */
export interface SearchStart {
	readonly real: string;
	readonly kind: "file" | "directory";
	/** Shows an absolute path relative to the project root when inside it. */
	readonly show: (abs: string) => string;
	readonly realRoot: string;
}

/** Resolves a search `path` (default the project root) and checks it exists (spec 0010 AC-6). */
export async function searchStart(
	path: string | undefined,
	ctx: ToolContext,
	tool: string,
): Promise<SearchStart> {
	const scoped = await resolveInProject(
		path ?? ".",
		ctx.projectRoot,
		ctx.fs,
		tool,
		{
			allowOutside: true,
		},
	);
	if (!scoped.exists) {
		throw new ToolError("tool.not_found", `${scoped.display} does not exist.`);
	}
	const stat = await ctx.fs.stat(scoped.real);
	const realRoot = await ctx.fs.realpath(ctx.projectRoot);
	const show = (abs: string) => {
		const rel = relative(realRoot, abs);
		return rel === ""
			? "."
			: rel.startsWith("..") || isAbsolute(rel)
				? abs
				: rel;
	};
	return {
		real: scoped.real,
		kind: stat.kind === "directory" ? "directory" : "file",
		show,
		realRoot,
	};
}

/** The schema text shared by the `include_ignored` inputs. */
export const INCLUDE_IGNORED_TEXT =
	"Also include files that .gitignore or .ignore exclude. Default false. .git is always skipped.";

/** The schema text shared by the `path` inputs. */
export const SEARCH_PATH_TEXT =
	"The folder to search, relative to the project root. Default the project root.";
