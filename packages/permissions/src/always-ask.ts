import { wordsOf } from "./command.ts";

/** Wrappers that run the next word as the real program. */
const WRAPPERS = new Set(["command", "exec", "nohup", "time", "env", "xargs"]);

/** Programs that always ask, whatever their arguments. */
const ALWAYS = new Set([
	"sudo",
	"doas",
	"su",
	"dd",
	"shred",
	"mkfs",
	"fdisk",
	"diskutil",
]);

const shortFlags = (args: readonly string[]): string =>
	args
		.filter((a) => a.startsWith("-") && !a.startsWith("--"))
		.map((a) => a.slice(1))
		.join("");

/** The program and its arguments, after env assignments and wrappers. Pure. */
export function programOf(part: string): {
	name: string;
	args: readonly string[];
} {
	let words = wordsOf(part);
	for (;;) {
		const first = words[0];
		if (first === undefined) return { name: "", args: [] };
		if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first) || WRAPPERS.has(first)) {
			words = words.slice(1);
			continue;
		}
		return { name: first.split("/").at(-1) ?? first, args: words.slice(1) };
	}
}

function gitDestructive(args: readonly string[]): boolean {
	const sub = args.find((a) => !a.startsWith("-"));
	const rest = args.slice(args.indexOf(sub ?? "") + 1);
	switch (sub) {
		case "push":
			return rest.some(
				(a) =>
					a === "--force" ||
					a === "-f" ||
					a.startsWith("--force-with-lease") ||
					a === "--delete" ||
					a.startsWith("+") ||
					(a.startsWith("-") && !a.startsWith("--") && a.includes("f")),
			);
		case "reset":
			return rest.includes("--hard");
		case "clean":
			return shortFlags(rest).includes("f") || rest.includes("--force");
		case "checkout":
			return rest.includes(".") || (rest.includes("--") && rest.length > 1);
		case "restore":
			return rest.includes(".");
		case "branch":
			return (
				rest.includes("-D") ||
				(rest.includes("--delete") && rest.includes("--force"))
			);
		case "stash":
			return rest[0] === "drop" || rest[0] === "clear";
		default:
			return false;
	}
}

/**
 * True when one command part is destructive and must always ask (spec 0009 AC-5): recursive or
 * forced deletes, force pushes, hard resets, privilege changes, raw disk writes and the like. Pure.
 */
export function isDestructive(part: string): boolean {
	if (/>\s*\/dev\/(sd|disk|nvme|hd)/.test(part)) return true;
	const { name, args } = programOf(part);
	if (ALWAYS.has(name) || name.startsWith("mkfs")) return true;
	switch (name) {
		case "rm": {
			const flags = shortFlags(args);
			return (
				/[rRf]/.test(flags) ||
				args.includes("--recursive") ||
				args.includes("--force")
			);
		}
		case "git":
			return gitDestructive(args);
		case "chmod":
		case "chown":
		case "chgrp":
			return shortFlags(args).includes("R") || args.includes("--recursive");
		case "find":
			return (
				args.includes("-delete") ||
				(args.includes("-exec") && args.includes("rm"))
			);
		case "truncate":
			return true;
		default:
			return false;
	}
}
