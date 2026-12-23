import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBashTool } from "./bash.ts";
import { nodeCommandRunner } from "./command-runner.ts";
import { createMemoryFileSystem } from "./memory-fs.ts";
import {
	bwrapArgs,
	expandHome,
	looksBlocked,
	macProfile,
	profileString,
	SANDBOX_EXEC,
	SANDBOX_NOTE,
	sandboxPrefix,
	tempPaths,
} from "./sandbox.ts";

describe("policy to argv (AC-2, AC-3)", () => {
	test("the macOS profile limits writes and the network", () => {
		const profile = macProfile({
			platform: "darwin",
			writable: ["/p/my project"],
			network: false,
		});
		expect(profile).toContain("(deny file-write*)");
		expect(profile).toContain('(subpath "/p/my project")');
		expect(profile).toContain("(deny network*)");
		expect(
			macProfile({ platform: "darwin", writable: [], network: true }),
		).not.toContain("network");
		expect(profileString('a"b\\c')).toBe('"a\\"b\\\\c"');
	});

	test("bwrap binds the writable paths and drops the network", () => {
		expect(
			bwrapArgs({
				platform: "linux",
				writable: ["/p", "/tmp"],
				network: false,
			}),
		).toEqual([
			"--ro-bind",
			"/",
			"/",
			"--dev",
			"/dev",
			"--proc",
			"/proc",
			"--bind",
			"/p",
			"/p",
			"--bind",
			"/tmp",
			"/tmp",
			"--unshare-net",
			"--die-with-parent",
			"--",
		]);
		expect(
			sandboxPrefix({
				platform: "linux",
				writable: [],
				network: true,
				bwrap: "/usr/bin/bwrap",
			})[0],
		).toBe("/usr/bin/bwrap");
		expect(
			sandboxPrefix({ platform: "darwin", writable: [], network: true }).slice(
				0,
				2,
			),
		).toEqual([SANDBOX_EXEC, "-p"]);
	});

	test("temp paths and ~ expansion", () => {
		expect(tempPaths("linux", "/t")).toEqual(["/tmp", "/var/tmp", "/t"]);
		expect(tempPaths("darwin", undefined)).toContain("/private/var/folders");
		expect(expandHome("~/.npm", "/h")).toBe("/h/.npm");
		expect(expandHome("/abs", "/h")).toBe("/abs");
	});

	test("blocked output is recognized", () => {
		expect(looksBlocked("touch: x: Operation not permitted")).toBe(true);
		expect(looksBlocked("curl: (6) Could not resolve host: a.b")).toBe(true);
		for (const words of ["Couldn't", "Could not"]) {
			expect(
				looksBlocked(`curl: (7) Failed to connect: ${words} connect to server`),
			).toBe(true);
		}
		expect(looksBlocked("error TS2304: Cannot find name")).toBe(false);
	});
});

const onMac = process.platform === "darwin" && existsSync(SANDBOX_EXEC);

describe.skipIf(!onMac)("the macOS sandbox for real (AC-7)", () => {
	const project = realpathSync(mkdtempSync(join(tmpdir(), "pk-sandbox-")));
	const outside = join(
		realpathSync(process.env.HOME ?? "/"),
		`.pk-sandbox-probe-${process.pid}`,
	);
	const prefix = sandboxPrefix({
		platform: "darwin",
		writable: [project],
		network: false,
	});
	const run = (command: string) =>
		nodeCommandRunner()({
			shell: "/bin/bash",
			command,
			cwd: project,
			env: { PATH: "/usr/bin:/bin" },
			timeoutMs: 20_000,
			signal: new AbortController().signal,
			maxHeadBytes: 10_000,
			maxTailBytes: 10_000,
			prefix,
		});

	test("writes inside the project work", async () => {
		const r = await run("echo hi > inside.txt && cat inside.txt");
		expect(r.exitCode).toBe(0);
		expect(r.output).toContain("hi");
	});

	test("writes outside fail", async () => {
		const r = await run(`echo x > '${outside}'`);
		expect(r.exitCode).not.toBe(0);
		expect(existsSync(outside)).toBe(false);
		expect(looksBlocked(r.output)).toBe(true);
	});

	test("the network is blocked, and the bash tool adds the note", async () => {
		const tool = createBashTool({
			run: nodeCommandRunner(),
			shell: "/bin/bash",
			env: { PATH: "/usr/bin:/bin" },
			sandbox: { prefix },
		});
		const result = await tool.execute(
			{ command: "/usr/bin/curl -sS -m 5 http://1.1.1.1 -o /dev/null" },
			{
				projectRoot: project,
				signal: new AbortController().signal,
				fs: createMemoryFileSystem(project),
				ledger: new Map(),
			},
		);
		const text = result.content
			.map((c) => (c.type === "text" ? c.text : ""))
			.join("");
		expect(result.isError).toBe(true);
		expect(text).toContain(SANDBOX_NOTE);
		rmSync(project, { recursive: true, force: true });
	});
});

describe("the opt out (AC-5)", () => {
	const make = (sandbox: boolean) =>
		createBashTool({
			run: async (request) => ({
				output:
					request.prefix === undefined ? "plain" : "Operation not permitted",
				cutBytes: 0,
				exitCode: request.prefix === undefined ? 0 : 1,
				timedOut: false,
				aborted: false,
			}),
			shell: "/bin/bash",
			env: {},
			...(sandbox ? { sandbox: { prefix: ["sbx"] } } : {}),
		});
	const ctx = {
		projectRoot: "/p",
		signal: new AbortController().signal,
		fs: createMemoryFileSystem("/p"),
		ledger: new Map(),
	};

	test("unsandboxed calls carry the flag, their own key, and run without the prefix", async () => {
		const tool = make(true);
		expect(tool.permissionTarget({ command: "ls", unsandboxed: true })).toEqual(
			{
				type: "command",
				command: "ls",
				unsandboxed: true,
			},
		);
		expect(tool.permissionKey({ command: "ls", unsandboxed: true })).toBe(
			"bash:unsandboxed:ls",
		);
		expect(tool.permissionKey({ command: "ls" })).toBe("bash:ls");
		const out = await tool.execute({ command: "ls", unsandboxed: true }, ctx);
		expect(out.isError).toBe(false);
		const blocked = await tool.execute({ command: "ls" }, ctx);
		const text = blocked.content
			.map((c) => (c.type === "text" ? c.text : ""))
			.join("");
		expect(text).toContain(SANDBOX_NOTE);
	});

	test("with no sandbox the flag changes nothing", () => {
		const tool = make(false);
		expect(tool.permissionTarget({ command: "ls", unsandboxed: true })).toEqual(
			{
				type: "command",
				command: "ls",
			},
		);
	});
});
