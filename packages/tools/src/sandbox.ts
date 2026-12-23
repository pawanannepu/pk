/** What a sandboxed command may do (spec 0031). */
export interface SandboxPolicy {
	readonly platform: "darwin" | "linux";
	/** Real, absolute paths the command may write under. */
	readonly writable: readonly string[];
	readonly network: boolean;
	/** The `bwrap` binary on Linux. */
	readonly bwrap?: string;
}

/** The path of `sandbox-exec` on macOS. */
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** A string as a sandbox profile literal. Pure. */
export function profileString(text: string): string {
	return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The macOS sandbox profile (spec 0031 AC-2). Pure. */
export function macProfile(policy: SandboxPolicy): string {
	const writes = [
		...policy.writable.map((p) => `(subpath ${profileString(p)})`),
		'(literal "/dev/null")',
		'(literal "/dev/tty")',
		'(literal "/dev/dtracehelper")',
		'(subpath "/dev/fd")',
	];
	return [
		"(version 1)",
		"(allow default)",
		"(deny file-write*)",
		`(allow file-write* ${writes.join(" ")})`,
		...(policy.network
			? []
			: ["(deny network*)", "(allow network* (remote unix-socket))"]),
	].join("\n");
}

/** The `bwrap` arguments up to and including `--` (spec 0031 AC-2). Pure. */
export function bwrapArgs(policy: SandboxPolicy): readonly string[] {
	return [
		"--ro-bind",
		"/",
		"/",
		"--dev",
		"/dev",
		"--proc",
		"/proc",
		...policy.writable.flatMap((p) => ["--bind", p, p]),
		...(policy.network ? [] : ["--unshare-net"]),
		"--die-with-parent",
		"--",
	];
}

/** The argv put before `<shell> -c <command>` (spec 0031 AC-2). Pure. */
export function sandboxPrefix(policy: SandboxPolicy): readonly string[] {
	switch (policy.platform) {
		case "darwin":
			return [SANDBOX_EXEC, "-p", macProfile(policy)];
		case "linux":
			return [policy.bwrap ?? "bwrap", ...bwrapArgs(policy)];
		default: {
			const never: never = policy.platform;
			return never;
		}
	}
}

/** The temp folders a sandboxed command may write, before real path resolution (spec 0031 AC-3). Pure. */
export function tempPaths(
	platform: "darwin" | "linux",
	tmpdir: string | undefined,
): readonly string[] {
	const base =
		platform === "darwin"
			? ["/tmp", "/private/tmp", "/private/var/folders"]
			: ["/tmp", "/var/tmp"];
	return tmpdir === undefined || tmpdir === "" ? base : [...base, tmpdir];
}

/** `~/x` against `home`; other paths unchanged. Pure. */
export function expandHome(path: string, home: string): string {
	if (path === "~") return home;
	return path.startsWith("~/") ? `${home}/${path.slice(2)}` : path;
}

const BLOCKED = [
	/operation not permitted/i,
	/read-only file system/i,
	/could not resolve host/i,
	// curl 8.14 and later say "Could not"; older ones say "Couldn't".
	/could(?:n't| not) connect to server/i,
	/network is unreachable/i,
	/temporary failure in name resolution/i,
	/getaddrinfo|ENOTFOUND|EAI_AGAIN|ENETUNREACH/,
	/sandbox/i,
];

/** True when a failed command's output looks like the sandbox stopped it (spec 0031 AC-4). Pure. */
export function looksBlocked(output: string): boolean {
	return BLOCKED.some((pattern) => pattern.test(output));
}

/** The note added to a sandboxed command that looks blocked. */
export const SANDBOX_NOTE =
	"[sandbox: this command ran in pk's sandbox, which blocks writes outside the project and temp folders, and network access. If it failed because of that, run it again with unsandboxed: true; the user will be asked.]";
