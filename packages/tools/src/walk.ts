import { join, relative, sep } from "node:path";
import { type IgnoreRule, isIgnored, parseIgnore } from "./ignore.ts";
import type { DirEntry, FileSystem } from "./tool.ts";

/** The ignore files the walker reads in every folder (spec 0010 AC-1). */
export const IGNORE_FILES: readonly string[] = [".gitignore", ".ignore"];

/** Folders the walker never enters, even with `includeIgnored`. */
export const ALWAYS_SKIPPED: ReadonlySet<string> = new Set([".git"]);

/** One entry the walker found. */
export interface WalkEntry {
	/** The absolute path. */
	readonly abs: string;
	/** Relative to the walk start, `/` separated. */
	readonly rel: string;
	readonly kind: "file" | "directory";
	/** Depth below the start: 1 for its direct children. */
	readonly depth: number;
}

/** What `walk` needs. */
export interface WalkOptions {
	readonly fs: FileSystem;
	/** The real project root: ignore files between it and `start` apply too when `start` is inside it. */
	readonly root: string;
	/** The real folder to walk. */
	readonly start: string;
	readonly includeIgnored: boolean;
	readonly signal: AbortSignal;
	/** Folders deeper than this are not entered. */
	readonly maxDepth?: number;
	/** Also yield folders (before their content). */
	readonly yieldDirs?: boolean;
}

const posix = (path: string) =>
	sep === "/" ? path : path.split(sep).join("/");

async function readIgnoreRules(
	fs: FileSystem,
	dir: string,
	base: string,
): Promise<readonly IgnoreRule[]> {
	const rules: IgnoreRule[] = [];
	for (const name of IGNORE_FILES) {
		try {
			const bytes = await fs.readFile(join(dir, name));
			rules.push(...parseIgnore(new TextDecoder().decode(bytes), base));
		} catch {
			// no ignore file here
		}
	}
	return rules;
}

async function entriesOf(
	fs: FileSystem,
	dir: string,
): Promise<readonly DirEntry[]> {
	try {
		const entries = await fs.readdir(dir);
		return [...entries].sort((a, b) =>
			a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
		);
	} catch {
		return []; // unreadable folders are skipped (AC-7)
	}
}

/** A symlink's kind by following it; folders behind links are never entered. */
async function linkKind(fs: FileSystem, abs: string): Promise<"file" | "skip"> {
	try {
		return (await fs.stat(abs)).kind === "file" ? "file" : "skip";
	} catch {
		return "skip";
	}
}

/**
 * Walks `start` depth first in name order, yielding files (and folders with `yieldDirs`) that the
 * ignore files do not exclude (spec 0010 AC-1, AC-7). Checks the signal before each folder.
 */
export async function* walk(options: WalkOptions): AsyncGenerator<WalkEntry> {
	const { fs, start } = options;
	const inside = !posix(relative(options.root, start)).startsWith("..");
	const base = inside ? options.root : start;
	// Paths relative to `base`, so root level ignore files apply to a deeper start.
	const prefix = posix(relative(base, start));
	let rootRules: readonly IgnoreRule[] = [];
	if (!options.includeIgnored && prefix !== "") {
		const parts = prefix.split("/");
		for (let i = 0; i < parts.length; i++) {
			const dirRel = parts.slice(0, i).join("/");
			rootRules = [
				...rootRules,
				...(await readIgnoreRules(fs, join(base, dirRel), dirRel)),
			];
		}
	}
	const stack: {
		abs: string;
		baseRel: string;
		depth: number;
		rules: readonly IgnoreRule[];
	}[] = [{ abs: start, baseRel: prefix, depth: 0, rules: rootRules }];
	while (stack.length > 0) {
		if (options.signal.aborted) return;
		const dir = stack.pop();
		if (dir === undefined) return;
		const rules = options.includeIgnored
			? dir.rules
			: [...dir.rules, ...(await readIgnoreRules(fs, dir.abs, dir.baseRel))];
		const children: typeof stack = [];
		for (const entry of await entriesOf(fs, dir.abs)) {
			if (ALWAYS_SKIPPED.has(entry.name)) continue;
			const abs = join(dir.abs, entry.name);
			const baseRel =
				dir.baseRel === "" ? entry.name : `${dir.baseRel}/${entry.name}`;
			const rel = prefix === "" ? baseRel : baseRel.slice(prefix.length + 1);
			const kind =
				entry.kind === "symlink" ? await linkKind(fs, abs) : entry.kind;
			if (kind === "directory") {
				if (!options.includeIgnored && isIgnored(rules, baseRel, true))
					continue;
				if (options.yieldDirs === true) {
					yield { abs, rel, kind: "directory", depth: dir.depth + 1 };
				}
				if (
					options.maxDepth === undefined ||
					dir.depth + 1 < options.maxDepth
				) {
					children.push({ abs, baseRel, depth: dir.depth + 1, rules });
				}
			} else if (kind === "file") {
				if (!options.includeIgnored && isIgnored(rules, baseRel, false))
					continue;
				yield { abs, rel, kind: "file", depth: dir.depth + 1 };
			}
		}
		// Reverse so the first child folder is walked first.
		stack.push(...children.reverse());
	}
}
