import { describe, expect, test } from "bun:test";
import { EXIT } from "./exit-codes.ts";
import { unsupportedPlatformMessage } from "./platform-check.ts";
import { main } from "./program.ts";
import { pkVersion } from "./version.ts";

function capture(
	isTTY = false,
	options: { stdinIsTTY?: boolean; env?: Record<string, string> } = {},
) {
	const out: string[] = [];
	const err: string[] = [];
	return {
		io: {
			stdin: { isTTY: options.stdinIsTTY ?? isTTY },
			stdout: { isTTY, write: (text: string) => out.push(text) },
			stderr: { write: (text: string) => err.push(text) },
			env: options.env ?? { TERM: "xterm-256color" },
		},
		out: () => out.join(""),
		err: () => err.join(""),
	};
}

const argv = (...args: string[]) => ["bun", "pk", ...args];

describe("pk cli", () => {
	test("--version prints the version and exits 0", async () => {
		const c = capture();
		expect(await main(argv("--version"), c.io)).toBe(EXIT.success);
		expect(c.out().trim()).toBe(pkVersion());
	});

	test("from source the version is the root version plus -dev", () => {
		expect(pkVersion()).toMatch(/^\d+\.\d+\.\d+.*-dev$/);
	});

	test("--help exits 0 and hides the smoke command", async () => {
		const c = capture();
		expect(await main(argv("--help"), c.io)).toBe(EXIT.success);
		expect(c.out()).toContain("Usage: pk");
		expect(c.out()).not.toContain("__tui-smoke");
	});

	test("--help lists --no-project-settings (spec 0002 AC-12)", async () => {
		const c = capture();
		expect(await main(argv("--help"), c.io)).toBe(EXIT.success);
		expect(c.out()).toContain("--no-project-settings");
	});

	test("an unknown flag is a usage error (exit 2)", async () => {
		const c = capture();
		expect(await main(argv("--nope"), c.io)).toBe(EXIT.usage);
		expect(c.err()).toContain("unknown option");
	});

	test("bare pk with a fake script that cannot be read exits 1 before the screen (spec 0005 AC-16)", async () => {
		const c = capture(true, {
			env: {
				TERM: "xterm-256color",
				PK_FAKE_SCRIPT: "/nonexistent/pk-fake-script.json",
			},
		});
		expect(await main(argv(), c.io)).toBe(EXIT.failure);
		expect(c.err()).toStartWith(
			"pk: Could not read the fake script /nonexistent/pk-fake-script.json",
		);
	});

	test("bare pk refuses without a terminal, with a pk -p hint (spec 0003 AC-20)", async () => {
		const cases = [
			capture(false),
			capture(true, { stdinIsTTY: false }),
			capture(true, { env: { TERM: "dumb" } }),
		];
		for (const c of cases) {
			expect(await main(argv(), c.io)).toBe(EXIT.usage);
			expect(c.err()).toBe(
				'pk: interactive mode needs a terminal.\nFor scripts and pipes use: pk -p "<prompt>"\n',
			);
			expect(c.out()).toBe("");
		}
	});

	test("__tui-demo refuses without a terminal before loading the UI (spec 0003 AC-20)", async () => {
		for (const c of [
			capture(false),
			capture(true, { env: { TERM: "dumb" } }),
		]) {
			expect(await main(argv("__tui-demo"), c.io)).toBe(EXIT.usage);
			expect(c.err()).toContain("interactive mode needs a terminal.");
			expect(c.err()).toContain('pk -p "<prompt>"');
		}
	});

	test("__tui-demo rejects a bad speed as a usage error", async () => {
		const c = capture(true);
		expect(await main(argv("__tui-demo", "--speed", "0"), c.io)).toBe(
			EXIT.usage,
		);
	});

	test("--help hides the demo command", async () => {
		const c = capture();
		await main(argv("--help"), c.io);
		expect(c.out()).not.toContain("__tui-demo");
	});

	test("__tui-smoke refuses to run without a terminal", async () => {
		const c = capture(false);
		expect(await main(argv("__tui-smoke"), c.io)).toBe(EXIT.failure);
		expect(c.err()).toContain("needs a terminal");
	});

	test("__tui-smoke rejects a bad duration as a usage error", async () => {
		const c = capture(true);
		expect(await main(argv("__tui-smoke", "--duration", "soon"), c.io)).toBe(
			EXIT.usage,
		);
	});
});

describe("unsupportedPlatformMessage", () => {
	const probe = (
		platform: NodeJS.Platform,
		files: string[] = [],
		dirs: Record<string, string[]> = {},
	) => ({
		platform,
		fileExists: (path: string) => files.includes(path),
		listDir: (path: string) => dirs[path] ?? [],
	});

	test("macOS and glibc Linux are supported", () => {
		expect(unsupportedPlatformMessage(probe("darwin"))).toBeUndefined();
		expect(
			unsupportedPlatformMessage(
				probe("linux", [], { "/lib": ["ld-linux-x86-64.so.2"] }),
			),
		).toBeUndefined();
	});

	test("musl Linux and Windows get a clear message", () => {
		expect(
			unsupportedPlatformMessage(probe("linux", ["/etc/alpine-release"])),
		).toContain("musl");
		expect(
			unsupportedPlatformMessage(
				probe("linux", [], { "/lib": ["ld-musl-aarch64.so.1"] }),
			),
		).toContain("musl");
		expect(unsupportedPlatformMessage(probe("win32"))).toContain("Windows");
	});

	test("a musl loader in /usr/lib alone is enough to refuse", () => {
		expect(
			unsupportedPlatformMessage(
				probe("linux", [], {
					"/lib": ["ld-linux-x86-64.so.2"],
					"/usr/lib": ["ld-musl-x86_64.so.1"],
				}),
			),
		).toContain("musl");
	});

	test("Linux with unreadable or empty library folders is treated as glibc", () => {
		expect(unsupportedPlatformMessage(probe("linux"))).toBeUndefined();
	});

	test("macOS never looks for musl files", () => {
		const looked: string[] = [];
		const watching = {
			platform: "darwin" as const,
			fileExists: (path: string) => {
				looked.push(path);
				return true;
			},
			listDir: (path: string) => {
				looked.push(path);
				return ["ld-musl-x.so.1"];
			},
		};

		expect(unsupportedPlatformMessage(watching)).toBeUndefined();
		expect(looked).toEqual([]);
	});
});

describe("permission mode flags (spec 0006 AC-7)", () => {
	test("--help lists --mode and --dangerously-skip-permissions", async () => {
		const c = capture();
		expect(await main(argv("--help"), c.io)).toBe(EXIT.success);
		expect(c.out()).toContain("--mode <mode>");
		expect(c.out()).toContain("--dangerously-skip-permissions");
		// commander wraps the help column, so match across the line break.
		expect(c.out().replace(/\s+/g, " ")).toContain(
			"skip every permission prompt; only for sandboxes",
		);
	});

	test("--mode with any other value is a usage error", async () => {
		for (const bad of ["skip_all", "yolo"]) {
			const c = capture(true);
			expect(await main(argv("--mode", bad), c.io)).toBe(EXIT.usage);
			expect(c.err()).toContain(
				"Allowed choices are manual, normal, accept_edits, plan, auto",
			);
		}
	});

	test("--continue with --resume is a usage error (spec 0023 AC-7)", async () => {
		const c = capture(false);
		expect(await main(argv("--continue", "--resume", "ses_x"), c.io)).toBe(
			EXIT.usage,
		);
		expect(c.err()).toBe(
			"pk: --continue and --resume cannot be used together.\n",
		);
	});

	test("--model with a bad reference is a usage error (spec 0020 AC-8)", async () => {
		const c = capture(false);
		expect(await main(argv("--model", "nonsense"), c.io)).toBe(EXIT.usage);
		expect(c.err()).toStartWith("pk: --model: ");
	});

	test("--effort outside the levels is a usage error naming them (spec 0045 AC-13)", async () => {
		for (const extra of [[], ["-p", "hi"]]) {
			const c = capture(false);
			expect(await main(argv("--effort", "huge", ...extra), c.io)).toBe(
				EXIT.usage,
			);
			expect(c.err()).toBe(
				"pk: --effort must be one of low, medium, high, xhigh, max.\n",
			);
		}
	});

	test("--mode with the skip flag exits 2 first, with or without a terminal", async () => {
		for (const tty of [true, false]) {
			const c = capture(tty);
			expect(
				await main(
					argv("--mode", "plan", "--dangerously-skip-permissions"),
					c.io,
				),
			).toBe(EXIT.usage);
			expect(c.err()).toBe(
				"pk: --mode and --dangerously-skip-permissions cannot be used together.\n",
			);
		}
	});

	test("the hidden subcommands neither accept nor read the mode flags", async () => {
		for (const command of ["__tui-demo", "__tui-smoke"]) {
			for (const flag of [
				["--mode", "plan"],
				["--dangerously-skip-permissions"],
			]) {
				const c = capture(true);
				expect(await main(argv(command, ...flag), c.io)).toBe(EXIT.usage);
				expect(c.err()).toContain(`do not apply to ${command}`);
			}
		}
	});
});
