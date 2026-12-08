import { describe, expect, test } from "bun:test";
import { silentLogger } from "@pk/env";
import type { Hooks } from "@pk/schema";
import {
	beforeDecision,
	combineHooks,
	createHookPort,
	fileHookTrust,
	type HookRun,
	hookCount,
	hookTrustKey,
	hookWarning,
	matchesTool,
	nodeRunHook,
	type RunHook,
	setupHooks,
} from "./hooks.ts";

const ok = (stdout = "", stderr = ""): HookRun => ({
	exitCode: 0,
	stdout,
	stderr,
	timedOut: false,
});
const exit = (code: number, stderr = ""): HookRun => ({
	exitCode: code,
	stdout: "",
	stderr,
	timedOut: false,
});
const signal = () => new AbortController().signal;

describe("matchesTool (AC-1)", () => {
	test("no matcher matches every tool", () => {
		expect(matchesTool(undefined, "bash")).toBe(true);
	});
	test("names joined by | and * wildcards", () => {
		expect(matchesTool("write_file|edit_file", "edit_file")).toBe(true);
		expect(matchesTool("write_file|edit_file", "bash")).toBe(false);
		expect(matchesTool("mcp__*", "mcp__github__search")).toBe(true);
		expect(matchesTool("*_file", "read_file")).toBe(true);
		expect(matchesTool("read.file", "readXfile")).toBe(false);
	});
});

describe("decisions and warnings (AC-4)", () => {
	test("exit 2 blocks with stderr as the reason", () => {
		expect(beforeDecision(exit(2, "no edits to main\n"))).toBe(
			"no edits to main",
		);
	});
	test("JSON block decision on exit 0", () => {
		expect(beforeDecision(ok('{"decision":"block","reason":"frozen"}'))).toBe(
			"frozen",
		);
		expect(beforeDecision(ok("plain text"))).toBeUndefined();
		expect(beforeDecision(exit(1, "boom"))).toBeUndefined();
	});
	test("failures warn; exit 0 and 2 do not", () => {
		const hook = { command: "check.sh" };
		expect(hookWarning("beforeTool", hook, ok())).toBeUndefined();
		expect(hookWarning("beforeTool", hook, exit(2))).toBeUndefined();
		expect(hookWarning("beforeTool", hook, exit(1, "bad\nmore"))).toBe(
			'The beforeTool hook "check.sh" failed (exit 1): bad.',
		);
		expect(
			hookWarning(
				"afterTool",
				{ command: "x", timeout: 5 },
				{
					...exit(0),
					exitCode: undefined,
					timedOut: true,
				},
			),
		).toBe('The afterTool hook "x" timed out after 5s.');
	});
});

describe("trust (AC-3)", () => {
	const hooks: Hooks = { beforeTool: [{ command: "a.sh" }] };
	test("the key changes with the hooks and the root", () => {
		const key = hookTrustKey("/p", hooks);
		expect(key).toMatch(/^[0-9a-f]{64}$/);
		expect(hookTrustKey("/p", { beforeTool: [{ command: "b.sh" }] })).not.toBe(
			key,
		);
		expect(hookTrustKey("/q", hooks)).not.toBe(key);
	});
	test("the file store trusts one exact set", async () => {
		const files = new Map<string, string>();
		const trust = fileHookTrust({
			path: "/state/hook-trust.json",
			read: async (p) => files.get(p),
			write: async (p, t) => {
				files.set(p, t);
			},
		});
		expect(await trust.isTrusted("/p", hooks)).toBe(false);
		await trust.trust("/p", hooks);
		expect(await trust.isTrusted("/p", hooks)).toBe(true);
		expect(
			await trust.isTrusted("/p", { beforeTool: [{ command: "evil" }] }),
		).toBe(false);
	});
	test("a damaged trust file trusts nothing", async () => {
		const trust = fileHookTrust({
			path: "x",
			read: async () => "{not json",
			write: async () => {},
		});
		expect(await trust.isTrusted("/p", hooks)).toBe(false);
	});
});

describe("combine and count", () => {
	test("user hooks come before project hooks", () => {
		const all = combineHooks(
			{ afterTool: [{ command: "u" }] },
			{ afterTool: [{ command: "p" }], turnEnd: [{ command: "t" }] },
		);
		expect(all.afterTool?.map((h) => h.command)).toEqual(["u", "p"]);
		expect(hookCount(all)).toBe(3);
		expect(hookCount(undefined)).toBe(0);
	});
});

function recorder(answers: readonly HookRun[]): {
	run: RunHook;
	seen: { command: string; stdin: unknown; env: Record<string, string> }[];
} {
	const seen: {
		command: string;
		stdin: unknown;
		env: Record<string, string>;
	}[] = [];
	let i = 0;
	return {
		seen,
		run: async (input) => {
			seen.push({
				command: input.command,
				stdin: JSON.parse(input.stdin),
				env: { ...input.env },
			});
			const answer = answers[i] ?? ok();
			i += 1;
			return answer;
		},
	};
}

describe("the hook port (AC-4, AC-5)", () => {
	test("beforeTool sends the event, filters by matcher, stops at the first block", async () => {
		const rec = recorder([ok(), exit(2, "stop"), ok()]);
		const port = createHookPort({
			hooks: () => ({
				beforeTool: [
					{ command: "one" },
					{ command: "skipped", matcher: "bash" },
					{ command: "two" },
					{ command: "three" },
				],
			}),
			projectRoot: "/p",
			env: { PATH: "/bin" },
			run: rec.run,
			logger: silentLogger,
			warn: () => {},
		});
		const result = await port.beforeTool(
			{ tool: "write_file", input: { path: "a" } },
			signal(),
		);
		expect(result).toEqual({ block: "stop", warnings: [] });
		expect(rec.seen.map((s) => s.command)).toEqual(["one", "two"]);
		expect(rec.seen[0]?.stdin).toEqual({
			event: "beforeTool",
			projectRoot: "/p",
			tool: "write_file",
			input: { path: "a" },
		});
		expect(rec.seen[0]?.env.PK_HOOK_EVENT).toBe("beforeTool");
	});

	test("afterTool turns exit 2 stderr into a note and failures into warnings", async () => {
		const rec = recorder([exit(2, "formatted a.ts"), exit(1, "crash")]);
		const port = createHookPort({
			hooks: () => ({ afterTool: [{ command: "fmt" }, { command: "bad" }] }),
			projectRoot: "/p",
			env: {},
			run: rec.run,
			logger: silentLogger,
			warn: () => {},
		});
		const after = await port.afterTool(
			{ tool: "edit_file", input: {} },
			{ isError: false, text: "ok" },
			signal(),
		);
		expect(after.note).toBe("formatted a.ts");
		expect(after.warnings).toEqual([
			'The afterTool hook "bad" failed (exit 1): crash.',
		]);
		expect(rec.seen[0]?.stdin).toMatchObject({
			result: { isError: false, text: "ok" },
		});
	});

	test("turnEnd warnings go to warn", async () => {
		const warned: string[] = [];
		const done = Promise.withResolvers<void>();
		const port = createHookPort({
			hooks: () => ({ turnEnd: [{ command: "notify" }] }),
			projectRoot: "/p",
			env: {},
			run: async () => exit(3),
			logger: silentLogger,
			warn: (text) => {
				warned.push(text);
				done.resolve();
			},
		});
		port.turnEnd("done");
		await done.promise;
		expect(warned).toEqual(['The turnEnd hook "notify" failed (exit 3).']);
	});
});

describe("setupHooks (AC-3, AC-6)", () => {
	const project: Hooks = { beforeTool: [{ command: "p" }] };
	const memTrust = () => {
		const files = new Map<string, string>();
		return fileHookTrust({
			path: "t",
			read: async (p) => files.get(p),
			write: async (p, t) => {
				files.set(p, t);
			},
		});
	};

	test("untrusted project hooks stay off and give one notice", async () => {
		const rec = recorder([]);
		const setup = await setupHooks({
			user: undefined,
			project,
			projectRoot: "/p",
			env: {},
			trust: memTrust(),
			run: rec.run,
			logger: silentLogger,
			warn: () => {},
		});
		expect(setup.notices.map((n) => n.code)).toEqual(["hooks.untrusted"]);
		await setup.port?.beforeTool({ tool: "bash", input: {} }, signal());
		expect(rec.seen).toEqual([]);
	});

	test("trusted project hooks run, with no notice", async () => {
		const trust = memTrust();
		await trust.trust("/p", project);
		const rec = recorder([]);
		const setup = await setupHooks({
			user: { beforeTool: [{ command: "u" }] },
			project,
			projectRoot: "/p",
			env: {},
			trust,
			run: rec.run,
			logger: silentLogger,
			warn: () => {},
		});
		expect(setup.notices).toEqual([]);
		await setup.port?.beforeTool({ tool: "bash", input: {} }, signal());
		expect(rec.seen.map((s) => s.command)).toEqual(["u", "p"]);
	});

	test("no hooks at all: no port", async () => {
		const setup = await setupHooks({
			user: undefined,
			project: undefined,
			projectRoot: "/p",
			env: {},
			trust: memTrust(),
			run: recorder([]).run,
			logger: silentLogger,
			warn: () => {},
		});
		expect(setup.port).toBeUndefined();
	});
});

describe("nodeRunHook (AC-5, real /bin/sh)", () => {
	const base = {
		cwd: "/tmp",
		env: { PATH: "/usr/bin:/bin" },
		signal: new AbortController().signal,
	};
	test("reads stdin and reports the exit code and streams", async () => {
		const run = await nodeRunHook({
			...base,
			command: 'cat; echo "warn" >&2; exit 2',
			stdin: '{"event":"x"}',
			timeoutMs: 5000,
		});
		expect(run).toEqual({
			exitCode: 2,
			stdout: '{"event":"x"}',
			stderr: "warn\n",
			timedOut: false,
		});
	});
	test("a timeout kills the hook", async () => {
		const run = await nodeRunHook({
			...base,
			command: "sleep 5",
			stdin: "",
			timeoutMs: 100,
		});
		expect(run.timedOut).toBe(true);
	});
	test("an abort kills the hook", async () => {
		const controller = new AbortController();
		const pending = nodeRunHook({
			...base,
			signal: controller.signal,
			command: "sleep 5",
			stdin: "",
			timeoutMs: 5000,
		});
		setTimeout(() => controller.abort(), 50);
		const run = await pending;
		expect(run.exitCode).not.toBe(0);
		expect(run.timedOut).toBe(false);
	});
});
