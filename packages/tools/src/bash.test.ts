import { describe, expect, test } from "bun:test";
import { createBashTool } from "./bash.ts";
import {
	appendOutput,
	type CommandRequest,
	type CommandResult,
	EMPTY_OUTPUT,
	nodeCommandRunner,
	outputText,
} from "./command-runner.ts";
import { createMemoryFileSystem } from "./memory-fs.ts";
import type { ToolContext, ToolOutcome } from "./tool.ts";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("the output collector (AC-4)", () => {
	test("keeps everything under the cap", () => {
		const b = appendOutput(
			appendOutput(EMPTY_OUTPUT, bytes("ab"), 4, 4),
			bytes("cd"),
			4,
			4,
		);
		expect(outputText(b)).toEqual({ text: "abcd", cutBytes: 0 });
	});

	test("keeps head and tail and counts the cut, with bounded memory", () => {
		let b = EMPTY_OUTPUT;
		for (let i = 0; i < 1000; i++)
			b = appendOutput(b, bytes("0123456789"), 5, 7);
		expect(b.headBytes + b.tailBytes).toBe(12);
		expect(outputText(b)).toEqual({
			text: "01234\n[... 9988 bytes of output cut ...]\n3456789",
			cutBytes: 9988,
		});
	});
});

const runReal = (command: string, extra: Partial<CommandRequest> = {}) =>
	nodeCommandRunner()({
		shell: "/bin/sh",
		command,
		cwd: "/",
		env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
		timeoutMs: 10_000,
		signal: new AbortController().signal,
		maxHeadBytes: 1000,
		maxTailBytes: 1000,
		...extra,
	});

describe("nodeCommandRunner", () => {
	test("merges output and reports the exit code (AC-2, AC-5)", async () => {
		const r = await runReal("echo out; echo err 1>&2; exit 3");
		expect(r.output).toBe("out\nerr\n");
		expect(r.exitCode).toBe(3);
		expect(r.timedOut).toBe(false);
	});

	test("stdin is closed and env is only what was passed", async () => {
		const r = await runReal('cat; echo "[$HOME]"');
		expect(r.output).toBe("[]\n");
	});

	test("a timeout kills the group (AC-3)", async () => {
		const started = Date.now();
		const r = await runReal("sleep 30 & sleep 30; echo never", {
			timeoutMs: 300,
		});
		expect(r.timedOut).toBe(true);
		expect(r.output).toBe("");
		expect(Date.now() - started).toBeLessThan(5000);
	});

	test("an abort kills the group (AC-6)", async () => {
		const controller = new AbortController();
		setTimeout(() => controller.abort(), 200);
		const r = await runReal("sleep 30", { signal: controller.signal });
		expect(r.aborted).toBe(true);
		expect(r.exitCode).toBeUndefined();
	});

	test("a missing shell rejects with ENOENT (AC-9)", async () => {
		await expect(
			runReal("true", { shell: "/no/such/shell" }),
		).rejects.toMatchObject({
			code: "ENOENT",
		});
	});
});

const ctx: ToolContext = {
	signal: new AbortController().signal,
	projectRoot: "/p",
	fs: createMemoryFileSystem("/p"),
	ledger: new Map(),
};

function fakeTool(result: Partial<CommandResult>, seen: CommandRequest[] = []) {
	return createBashTool({
		shell: "/bin/bash",
		env: { PATH: "/bin" },
		secrets: () => ["super-secret-value"],
		run: async (request) => {
			seen.push(request);
			return {
				output: "",
				cutBytes: 0,
				timedOut: false,
				aborted: false,
				...result,
			};
		},
	});
}

const runTool = async (
	tool: ReturnType<typeof createBashTool>,
	input: Record<string, unknown>,
) => {
	const v = tool.validate(input as never);
	if (!v.ok) return v.outcome;
	return tool.execute(v.input, ctx);
};
const textOf = (o: ToolOutcome) =>
	o.content.map((c) => (c.type === "text" ? c.text : "")).join("");

describe("the bash tool", () => {
	test("passes root, env extras and default timeout; keys by exact command (AC-1, AC-2)", async () => {
		const seen: CommandRequest[] = [];
		const tool = fakeTool({ output: "ok\n", exitCode: 0 }, seen);
		const out = await runTool(tool, { command: "ls -la" });
		expect(textOf(out)).toBe("ok\n[exit code 0]");
		expect(out.isError).toBe(false);
		expect(seen[0]).toMatchObject({
			shell: "/bin/bash",
			cwd: "/p",
			timeoutMs: 120_000,
			env: { PATH: "/bin", PAGER: "cat", GIT_TERMINAL_PROMPT: "0", PK: "1" },
		});
		expect(tool.definition.kind).toBe("execute");
		const v = tool.validate({ command: "ls -la" });
		expect(v.ok && tool.permissionKey(v.input)).toBe("bash:ls -la");
	});

	test("non zero exit, timeout and signal texts (AC-3, AC-5)", async () => {
		expect(
			textOf(await runTool(fakeTool({ exitCode: 2 }), { command: "x" })),
		).toBe("(no output)\n[exit code 2]");
		const timed = await runTool(fakeTool({ output: "part", timedOut: true }), {
			command: "x",
			timeout_ms: 5000,
		});
		expect(timed.isError).toBe(true);
		expect(textOf(timed)).toStartWith("part\n[timed out after 5s");
		expect(
			textOf(await runTool(fakeTool({ signal: "SIGKILL" }), { command: "x" })),
		).toBe("(no output)\n[killed by signal SIGKILL]");
	});

	test("output is redacted and details carry the command (AC-7, AC-8)", async () => {
		const out = await runTool(
			fakeTool({
				output: "key=super-secret-value sk-abcdefghijklmnopqrstu",
				exitCode: 0,
				cutBytes: 5,
			}),
			{ command: "env" },
		);
		expect(textOf(out)).toBe("key=[REDACTED] [REDACTED]\n[exit code 0]");
		expect(out.details).toEqual({
			command: "env",
			exitCode: 0,
			timedOut: false,
			cutBytes: 5,
			sandboxed: false,
		});
	});

	test("a timeout outside the allowed range is invalid input", async () => {
		const out = await runTool(fakeTool({}), { command: "x", timeout_ms: 10 });
		expect(textOf(out)).toContain("Invalid input for bash");
	});
});
