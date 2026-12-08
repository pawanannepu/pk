import { globToRegExp } from "./glob-match.ts";

/** One line of an ignore file, compiled (spec 0010 AC-1). */
export interface IgnoreRule {
	/** The folder of the ignore file, relative to the walk base (`""` for the base itself). */
	readonly base: string;
	readonly negate: boolean;
	readonly dirOnly: boolean;
	/** Matched against the path relative to `base` when anchored, else against the name. */
	readonly anchored: boolean;
	readonly regex: RegExp;
}

/** Parses an ignore file in the gitignore format, for the folder `base`. Pure. */
export function parseIgnore(text: string, base: string): readonly IgnoreRule[] {
	return text.split(/\r?\n/).flatMap((raw): IgnoreRule[] => {
		let line = raw.replace(/(?<!\\)\s+$/, "");
		if (line === "" || line.startsWith("#")) return [];
		let negate = false;
		if (line.startsWith("!")) {
			negate = true;
			line = line.slice(1);
		} else if (line.startsWith("\\!") || line.startsWith("\\#")) {
			line = line.slice(1);
		}
		const dirOnly = line.endsWith("/");
		if (dirOnly) line = line.slice(0, -1);
		const anchored = line.includes("/");
		if (line.startsWith("/")) line = line.slice(1);
		if (line === "") return [];
		return [{ base, negate, dirOnly, anchored, regex: globToRegExp(line) }];
	});
}

/**
 * Whether `relPath` (relative to the walk base, `/` separated) is ignored by `rules`, in order: the
 * last matching rule wins, and a `!` rule un ignores. Pure.
 */
export function isIgnored(
	rules: readonly IgnoreRule[],
	relPath: string,
	isDir: boolean,
): boolean {
	let ignored = false;
	for (const rule of rules) {
		if (rule.dirOnly && !isDir) continue;
		let candidate: string;
		if (rule.base === "") candidate = relPath;
		else if (relPath.startsWith(`${rule.base}/`))
			candidate = relPath.slice(rule.base.length + 1);
		else continue;
		const subject = rule.anchored
			? candidate
			: candidate.slice(candidate.lastIndexOf("/") + 1);
		if (rule.regex.test(subject)) ignored = !rule.negate;
	}
	return ignored;
}
