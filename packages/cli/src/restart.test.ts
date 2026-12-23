import { describe, expect, test } from "bun:test";
import { type RestartDeps, restartArgs, restartPk } from "./restart.ts";

const COMPILED: RestartDeps = {
	env: { TERM: "xterm", UNSET: undefined },
	main: "/$bunfs/root/pk",
	execPath: "/opt/bin/pk",
	execArgv: [],
	execve: undefined,
};

describe("restarting pk after /reset", () => {
	test("the binary runs with no arguments; from source Bun's flags and the script stay", () => {
		expect(restartArgs(COMPILED)).toEqual(["/opt/bin/pk"]);
		expect(
			restartArgs({
				main: "/repo/main.ts",
				execPath: "/bin/bun",
				execArgv: ["--preload", "x"],
			}),
		).toEqual(["/bin/bun", "--preload", "x", "/repo/main.ts"]);
	});

	test("replaces the process with the same environment", () => {
		const calls: unknown[] = [];
		const ok = restartPk({
			...COMPILED,
			execve: (...call) => calls.push(call),
		});
		expect(ok).toBe(true);
		expect(calls).toEqual([
			["/opt/bin/pk", ["/opt/bin/pk"], { TERM: "xterm" }],
		]);
	});

	test("reports false when it cannot restart", () => {
		expect(restartPk(COMPILED)).toBe(false);
		expect(
			restartPk({
				...COMPILED,
				execve: () => {
					throw new TypeError("ENOENT");
				},
			}),
		).toBe(false);
	});
});
