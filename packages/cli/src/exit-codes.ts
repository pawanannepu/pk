/**
 * The one exit code table for the `pk` binary, extended by #26 Headless mode (spec 0025).
 *
 * Signal exits follow the shell convention of 128 plus the signal number, so a script running pk
 * can tell "you pressed Ctrl+C" from "pk failed".
 */
export const EXIT = {
	success: 0,
	failure: 1,
	usage: 2,
	/** `pk -p` stopped at the turn limit (spec 0025 AC-5). */
	turnLimit: 3,
	/** `pk -p` ended because a tool call was denied. */
	denied: 4,
	/** `pk -p` hit `--timeout`, like `timeout(1)`. */
	timeout: 124,
	sighup: 129,
	sigint: 130,
	sigterm: 143,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
