import { programOf } from "./always-ask.ts";
import { wordsOf } from "./command.ts";
import type { CompiledRule } from "./rules.ts";

/** Programs that only read, whatever their arguments (spec 0043). `find` and `git` are checked apart. */
const READ_ONLY = new Set([
	"ls",
	"cat",
	"head",
	"tail",
	"wc",
	"pwd",
	"echo",
	"printf",
	"which",
	"file",
	"stat",
	"du",
	"df",
	"tree",
	"grep",
	"egrep",
	"fgrep",
	"rg",
	"ag",
	"sort",
	"uniq",
	"cut",
	"diff",
	"date",
	"whoami",
	"uname",
	"true",
	"false",
	"basename",
	"dirname",
	"realpath",
	"readlink",
]);

/** `find` actions that run, delete or write. */
const FIND_WRITES = new Set([
	"-exec",
	"-execdir",
	"-ok",
	"-okdir",
	"-delete",
	"-fprint",
	"-fprint0",
	"-fprintf",
	"-fls",
]);

/** `git` subcommands that only read. `branch`, `remote` and `config` are checked apart. */
const GIT_READ_ONLY = new Set([
	"status",
	"log",
	"diff",
	"show",
	"rev-parse",
	"ls-files",
	"blame",
	"describe",
	"shortlog",
	"reflog",
]);

/**
 * True when one command part writes its output to a file: `>` or `>>` to anything but `/dev/null`,
 * or `tee` (spec 0043). `2>&1` and `&>/dev/null` are not writes. Pure.
 */
function redirectsToFile(part: string): boolean {
	for (const match of part.matchAll(/>>?(&?)\s*([^\s|;&<>]*)/g)) {
		const dup = match[1] === "&";
		const to = match[2] ?? "";
		// `2>&1`, `>&2`, `>&-`: a descriptor copy or close, not a file.
		if (dup && /^(\d+|-)$/.test(to)) continue;
		if (to === "/dev/null") continue;
		return true;
	}
	return false;
}

function gitReadOnly(args: readonly string[]): boolean {
	const sub = args.find((a) => !a.startsWith("-"));
	if (sub === undefined) return false;
	const rest = args.slice(args.indexOf(sub) + 1);
	if (GIT_READ_ONLY.has(sub)) {
		// `git diff --output=f` and `git log --output=f` write a file.
		return !rest.some((a) => a.startsWith("--output"));
	}
	switch (sub) {
		case "branch":
			// Listing only: no name to create, no delete, move or copy flags.
			return rest.every(
				(a) =>
					a === "-a" ||
					a === "-r" ||
					a === "-v" ||
					a === "-vv" ||
					a === "--all" ||
					a === "--remotes" ||
					a === "--list" ||
					a === "--show-current" ||
					a.startsWith("--format") ||
					a.startsWith("--sort") ||
					a === "--no-color" ||
					a === "--color",
			);
		case "remote":
			return rest.length === 0 || (rest.length === 1 && rest[0] === "-v");
		case "config":
			return (
				rest.length > 0 &&
				(rest[0] === "--get" ||
					rest[0] === "--get-all" ||
					rest[0] === "--list" ||
					rest[0] === "-l")
			);
		default:
			return false;
	}
}

/** True when a listed read-only program is given a flag or argument that writes or runs something. */
function writesWithFlags(name: string, args: readonly string[]): boolean {
	switch (name) {
		case "sort":
			return args.some(
				(a) => a === "-o" || a.startsWith("--output") || /^-[a-zA-Z]*o/.test(a),
			);
		case "tree":
			return args.some((a) => a === "-o" || a.startsWith("-o"));
		case "uniq":
			// `uniq in out` writes `out`.
			return args.filter((a) => !a.startsWith("-")).length > 1;
		case "rg":
			return args.some((a) => a === "--pre" || a.startsWith("--pre="));
		case "date":
			return args.some((a) => a === "-s" || a.startsWith("--set"));
		default:
			return false;
	}
}

/**
 * True when one command part only reads (spec 0043): a read-only program, `find` without actions that
 * run or delete, `git` read subcommands, `printenv`, and no redirect to a file.
 * Pure.
 */
function readOnlyPart(part: string): boolean {
	if (redirectsToFile(part)) return false;
	// An assignment in front (`FOO=1 ls`) could change what a program does; keep it simple and ask.
	const words = wordsOf(part);
	const first = words[0];
	if (first === undefined) return false;
	if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return false;
	const { name, args } = programOf(part);
	// `programOf` skips wrappers; only a bare program counts, so `xargs rm` or `env rm` never pass.
	if (name !== (first.split("/").at(-1) ?? first)) return false;
	if (READ_ONLY.has(name)) return !writesWithFlags(name, args);
	switch (name) {
		case "find":
			return !args.some((a) => FIND_WRITES.has(a));
		case "git":
			return gitReadOnly(args);
		case "printenv":
			return args.every((a) => /^[A-Za-z_]\w*$/.test(a));
		default:
			return false;
	}
}

/**
 * True when every part of a split command line only reads (spec 0043). The caller passes the parts
 * of `splitCommand`, and must not pass a `complex` command. Pure.
 */
export function isReadOnlyCommand(parts: readonly string[]): boolean {
	return parts.length > 0 && parts.every(readOnlyPart);
}

/** Programs accept edits mode runs on project paths without asking (spec 0043). */
const FILE_PROGRAMS = new Set(["mkdir", "touch", "mv", "cp", "rm", "rmdir"]);

/**
 * True when a path argument stays inside the project: relative, no `~`, no variables or globs, and
 * no `..` that climbs above the start. Pure.
 */
export function isProjectRelativePath(path: string): boolean {
	if (path === "" || path.startsWith("/") || path.startsWith("~")) return false;
	if (/[$`*?[\]{}]/.test(path)) return false;
	let depth = 0;
	for (const segment of path.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			depth -= 1;
			if (depth < 0) return false;
		} else {
			depth += 1;
		}
	}
	return true;
}

/**
 * True when one command part is a plain file command on project paths (spec 0043): `mkdir`,
 * `touch`, `mv`, `cp`, `rm` or `rmdir`, with every path inside the project and none protected, no
 * redirect, and `touch` without options. Destructive forms (`rm -r`, `rm -f`) are caught earlier by
 * the always ask list. Pure.
 */
function projectFilePart(part: string): boolean {
	if (redirectsToFile(part)) return false;
	const words = wordsOf(part);
	const name = words[0];
	if (name === undefined || !FILE_PROGRAMS.has(name)) return false;
	const args = words.slice(1);
	const options = args.filter((a) => a.startsWith("-"));
	const paths = args.filter((a) => !a.startsWith("-"));
	if (name === "touch" && options.length > 0) return false;
	if (paths.length === 0) return false;
	return paths.every((p) => isProjectRelativePath(p) && !isProtectedPath(p));
}

/** True when every part of a split command line is a plain file command on project paths. Pure. */
export function isProjectFileCommand(parts: readonly string[]): boolean {
	return parts.length > 0 && parts.every(projectFilePart);
}

/** Folders whose files always ask, at any depth (spec 0043). */
const PROTECTED_DIRS = new Set([
	".git",
	".pk",
	".vscode",
	".idea",
	".husky",
	".devcontainer",
]);

/** File names that always ask, wherever they are (spec 0043). */
const PROTECTED_FILES = new Set([
	".gitconfig",
	".gitmodules",
	".bashrc",
	".bash_profile",
	".bash_login",
	".profile",
	".zshrc",
	".zshenv",
	".zprofile",
	".zlogin",
	".npmrc",
	".mcp.json",
]);

/**
 * True when a path is protected (spec 0043): inside `.git/`, `.pk/`, `.vscode/`, `.idea/`, `.husky/`
 * or `.devcontainer/`, or a shell rc file, `.gitconfig`, `.gitmodules`, `.npmrc` or `.mcp.json`. Pure.
 */
export function isProtectedPath(path: string): boolean {
	const segments = path.split(/[\\/]/).filter((s) => s !== "" && s !== ".");
	const last = segments.at(-1);
	if (last !== undefined && PROTECTED_FILES.has(last)) return true;
	return segments.some((s) => PROTECTED_DIRS.has(s));
}

/** Interpreters and runners a wildcard allow rule would turn into "run any code" (spec 0043). */
const RUNNERS = [
	"python",
	"python3",
	"node",
	"bun",
	"deno",
	"ruby",
	"perl",
	"php",
	"sh",
	"bash",
	"zsh",
	"npx",
	"bunx",
	"pnpx",
	"eval",
	"exec",
	"timeout",
	"env",
	"xargs",
	"sudo",
];

/** Package manager run commands, which run any script the project defines. */
const RUN_PREFIXES = [
	"npm run",
	"npm exec",
	"pnpm run",
	"pnpm exec",
	"pnpm dlx",
	"yarn run",
	"yarn dlx",
	"bun run",
	"bun x",
	"make",
];

/**
 * True when an allow rule is too broad for auto mode (spec 0043), so auto ignores it: a rule for
 * every tool, a `bash` rule without a pattern or with `*`, or a wildcard on an interpreter, a
 * wrapper or a package manager's run command. Narrow rules like `bash(npm test)` stay. Pure.
 */
export function isBroadAllowRule(rule: CompiledRule): boolean {
	if (rule.tool === "*") return true;
	if (rule.tool !== "bash") return false;
	const pattern = rule.pattern?.trim();
	if (pattern === undefined || pattern === "*" || pattern === "") return true;
	if (!pattern.includes("*")) return false;
	const head = pattern.replace(/\*.*$/, "").trim();
	if (head === "") return true;
	const program = head.split(/\s+/)[0] ?? "";
	if (RUNNERS.some((r) => program === r || program.startsWith(r))) return true;
	return RUN_PREFIXES.some((prefix) => head.startsWith(prefix));
}
