import { COMPILED_PREFIX, type ExecveFn } from "./native-home.ts";

/** What `restartPk` needs from the process. */
export interface RestartDeps {
	readonly env: Readonly<Record<string, string | undefined>>;
	/** `Bun.main`. A compiled binary's starts with `/$bunfs/`. */
	readonly main: string;
	readonly execPath: string;
	/** Bun's own flags from source, like `--preload`. */
	readonly execArgv: readonly string[];
	readonly execve: ExecveFn | undefined;
}

/** The real process, for `restartPk`. */
export function realRestartDeps(): RestartDeps {
	return {
		env: process.env,
		main: Bun.main,
		execPath: process.execPath,
		execArgv: process.execArgv,
		execve:
			typeof process.execve === "function"
				? (file, args, env) => process.execve?.(file, args, env)
				: undefined,
	};
}

/** The command line that opens bare `pk` again: none of this run's own flags are kept. Pure. */
export function restartArgs(
	deps: Pick<RestartDeps, "main" | "execPath" | "execArgv">,
): readonly string[] {
	return deps.main.startsWith(COMPILED_PREFIX)
		? [deps.execPath]
		: [deps.execPath, ...deps.execArgv, deps.main];
}

/**
 * Replaces this process with a fresh bare `pk` (same PID and terminal). Call it only once the screen
 * has closed. The real call does not return; `false` means pk could not restart itself.
 */
export function restartPk(deps: RestartDeps): boolean {
	if (deps.execve === undefined) return false;
	const env = Object.fromEntries(
		Object.entries(deps.env).flatMap(([key, value]) =>
			value === undefined ? [] : [[key, value]],
		),
	);
	try {
		deps.execve(deps.execPath, restartArgs(deps), env);
		return true;
	} catch {
		return false;
	}
}
