import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HeadlessResult } from "@pk/schema";
import { type BenchConfig, runEnv, runSettings } from "./config.ts";
import {
	type BenchReport,
	compareReports,
	type RunRecord,
	summarize,
	summaryTable,
} from "./report.ts";
import {
	parseHeadless,
	pkArgs,
	type RunDeps,
	type RunPk,
	runAll,
	runOne,
	runPlan,
	type Workspace,
} from "./run.ts";
import { loadTasks, type Task } from "./task.ts";

const task = (over: Partial<Task["spec"]> = {}): Task => ({
	spec: {
		id: "fix-sum",
		title: "Fix sum",
		kind: "bugfix",
		language: "typescript",
		prompt: "fix the sum function",
		check: ["bun", "run", "check.ts"],
		...over,
	},
	dir: "/tasks/fix-sum",
	repoDir: "/tasks/fix-sum/repo",
	hiddenDir: "/tasks/fix-sum/hidden",
});

const config: BenchConfig = {
	name: "a",
	model: "anthropic/claude-sonnet-5-5",
	env: ["ANTHROPIC_API_KEY"],
	promptVersion: 2,
};

const result = (over: Partial<HeadlessResult> = {}): HeadlessResult => ({
	v: 1,
	status: "done",
	result: "done",
	model: { provider: "anthropic", model: "claude-sonnet-5-5" },
	turns: 3,
	usage: {
		inputTokens: 10,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		outputTokens: 5,
	},
	cost: { knownMicroUsd: 1500, unknownCalls: 0 },
	durationMs: 900,
	filesChanged: [],
	permissionDenials: 0,
	...over,
});

const record = (over: Partial<RunRecord> = {}): RunRecord => ({
	config: "a",
	task: "t1",
	repeat: 1,
	status: "done",
	passed: true,
	turns: 2,
	cost: { knownMicroUsd: 1000, unknownCalls: 0 },
	usage: {
		inputTokens: 1,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		outputTokens: 1,
	},
	durationMs: 1000,
	checkOutput: "",
	...over,
});

/** An in memory workspace: folders are maps of file name to text. */
function memoryWorkspace() {
	const folders = new Map<string, Map<string, string>>();
	const sources = new Map<string, Map<string, string>>([
		["/tasks/fix-sum/repo", new Map([["sum.ts", "bug"]])],
		["/tasks/fix-sum/hidden", new Map([["check.ts", "hidden"]])],
	]);
	const removed: string[] = [];
	let n = 0;
	const workspace: Workspace = {
		copyRepo: async (repoDir) => {
			n += 1;
			const dir = `/tmp/work-${n}`;
			folders.set(dir, new Map(sources.get(repoDir)));
			return dir;
		},
		makeHome: async (settings) => {
			n += 1;
			const dir = `/tmp/home-${n}`;
			folders.set(dir, new Map([["settings.json", JSON.stringify(settings)]]));
			return dir;
		},
		copyHidden: async (hiddenDir, workDir) => {
			const target = folders.get(workDir);
			for (const [name, text] of sources.get(hiddenDir) ?? []) {
				target?.set(name, text);
			}
		},
		remove: async (paths) => {
			removed.push(...paths);
		},
	};
	return { workspace, folders, removed };
}

function deps(
	runPk: RunPk,
	checkExit: (files: Map<string, string> | undefined) => number,
	over: Partial<RunDeps> = {},
) {
	const mem = memoryWorkspace();
	let clock = 0;
	const d: RunDeps = {
		runPk,
		runCheck: async ({ cwd }) => ({
			exitCode: checkExit(mem.folders.get(cwd)),
			stdout: "check ran",
			stderr: "",
		}),
		workspace: mem.workspace,
		env: { PATH: "/bin", SECRET: "x", ANTHROPIC_API_KEY: "k" },
		now: () => {
			clock += 100;
			return clock;
		},
		keep: false,
		runEnv,
		runSettings,
		...over,
	};
	return { d, mem };
}

describe("tasks (AC-1)", () => {
	test("loads good folders and reports bad ones by folder name", async () => {
		const root = await mkdtemp(join(tmpdir(), "bench-tasks-"));
		try {
			const good = join(root, "good-task");
			await mkdir(join(good, "repo"), { recursive: true });
			await mkdir(join(good, "hidden"));
			await writeFile(
				join(good, "task.json"),
				JSON.stringify({ ...task().spec, id: "good-task" }),
			);
			const wrongId = join(root, "wrong-id");
			await mkdir(join(wrongId, "repo"), { recursive: true });
			await mkdir(join(wrongId, "hidden"));
			await writeFile(join(wrongId, "task.json"), JSON.stringify(task().spec));
			const noHidden = join(root, "no-hidden");
			await mkdir(join(noHidden, "repo"), { recursive: true });
			await writeFile(
				join(noHidden, "task.json"),
				JSON.stringify({ ...task().spec, id: "no-hidden" }),
			);
			const badKind = join(root, "bad-kind");
			await mkdir(badKind);
			await writeFile(
				join(badKind, "task.json"),
				JSON.stringify({ ...task().spec, id: "bad-kind", kind: "poem" }),
			);
			await mkdir(join(root, "empty"));
			const loaded = await loadTasks(root);
			expect(loaded.tasks.map((t) => t.spec.id)).toEqual(["good-task"]);
			expect(loaded.problems.map((p) => p.folder).sort()).toEqual([
				"bad-kind",
				"empty",
				"no-hidden",
				"wrong-id",
			]);
			expect(
				loaded.problems.find((p) => p.folder === "bad-kind")?.reason,
			).toContain("kind");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

describe("config (AC-2)", () => {
	test("passes only the basics and named variables, plus home and prompt version", () => {
		const env = runEnv(
			config,
			{ PATH: "/bin", SECRET: "x", ANTHROPIC_API_KEY: "k" },
			"/h",
		);
		expect(env).toEqual({
			PATH: "/bin",
			ANTHROPIC_API_KEY: "k",
			PK_HOME: "/h",
			PK_PROMPT_VERSION: "2",
		});
	});

	test("settings carry the model and providers", () => {
		expect(runSettings({ name: "x", model: "a/b" })).toEqual({
			model: { main: "a/b" },
		});
	});
});

describe("one run (AC-3)", () => {
	test("pk sees the copy without hidden files; the check sees them", async () => {
		let seenDuringRun: string[] = [];
		const runPk: RunPk = async ({ cwd, args, env }) => {
			seenDuringRun = [...(mem.folders.get(cwd)?.keys() ?? [])];
			mem.folders.get(cwd)?.set("sum.ts", "fixed");
			expect(args).toContain("--output-format");
			expect(env.PK_HOME).toMatch(/^\/tmp\/home-/);
			expect(env.SECRET).toBeUndefined();
			return { exitCode: 0, stdout: JSON.stringify(result()), stderr: "" };
		};
		const { d, mem } = deps(runPk, (files) =>
			files?.get("sum.ts") === "fixed" && files.has("check.ts") ? 0 : 1,
		);
		const r = await runOne(d, config, task(), 2);
		expect(seenDuringRun).toEqual(["sum.ts"]);
		expect(r).toMatchObject({
			config: "a",
			task: "fix-sum",
			repeat: 2,
			status: "done",
			passed: true,
			turns: 3,
			cost: { knownMicroUsd: 1500, unknownCalls: 0 },
			checkOutput: "check ran",
		});
		expect(mem.removed).toHaveLength(2);
		const home = [...mem.folders.entries()].find(([k]) =>
			k.startsWith("/tmp/home"),
		);
		expect(JSON.parse(home?.[1].get("settings.json") ?? "{}")).toEqual({
			model: { main: "anthropic/claude-sonnet-5-5" },
		});
	});

	test("unparsable output is a harness error, and --keep keeps the folders", async () => {
		const { d, mem } = deps(
			async () => ({ exitCode: 1, stdout: "not json", stderr: "boom" }),
			() => 0,
			{ keep: true },
		);
		const r = await runOne(d, config, task(), 1);
		expect(r.status).toBe("harness_error");
		expect(r.passed).toBe(false);
		expect(r.error).toContain("boom");
		expect(mem.removed).toEqual([]);
	});

	test("a failing check fails the run", async () => {
		const { d } = deps(
			async () => ({
				exitCode: 0,
				stdout: JSON.stringify(result()),
				stderr: "",
			}),
			() => 1,
		);
		expect((await runOne(d, config, task(), 1)).passed).toBe(false);
	});

	test("pk arguments carry turns, allow rules and the timeout", () => {
		expect(
			pkArgs(
				task({ maxTurns: 7, allow: ["bash(bun test)"], timeoutSeconds: 60 }),
			),
		).toEqual([
			"-p",
			"fix the sum function",
			"--output-format",
			"json",
			"--max-turns",
			"7",
			"--allow",
			"bash(bun test)",
			"--timeout",
			"60",
		]);
	});

	test("parseHeadless reads the last line", () => {
		expect(parseHeadless(`noise\n${JSON.stringify(result())}\n`)?.turns).toBe(
			3,
		);
		expect(parseHeadless("{}")).toBeUndefined();
	});
});

describe("runAll (AC-4)", () => {
	test("runs configs × tasks × repeats with a job limit, in plan order", async () => {
		let running = 0;
		let most = 0;
		const runPk: RunPk = async () => {
			running += 1;
			most = Math.max(most, running);
			await new Promise((r) => setTimeout(r, 5));
			running -= 1;
			return { exitCode: 0, stdout: JSON.stringify(result()), stderr: "" };
		};
		const { d } = deps(runPk, () => 0);
		const plan = runPlan([config, { ...config, name: "b" }], [task()], 3);
		expect(plan).toHaveLength(6);
		const records = await runAll(d, plan, 2);
		expect(records.map((r) => `${r.config}${r.repeat}`)).toEqual([
			"a1",
			"b1",
			"a2",
			"b2",
			"a3",
			"b3",
		]);
		expect(most).toBe(2);
	});
});

describe("summary (AC-5)", () => {
	test("pass rate, spread across repeats, priced cost and means", () => {
		const records = [
			record({ task: "t1", repeat: 1, passed: true }),
			record({ task: "t2", repeat: 1, passed: true }),
			record({ task: "t1", repeat: 2, passed: false, turns: 4 }),
			record({
				task: "t2",
				repeat: 2,
				passed: true,
				cost: { knownMicroUsd: 0, unknownCalls: 2 },
			}),
			record({ config: "b", status: "harness_error", passed: false, turns: 0 }),
		];
		const [a, b] = summarize(records);
		expect(a).toMatchObject({
			config: "a",
			runs: 4,
			passed: 3,
			passRate: 0.75,
			passRateStdDev: 0.25,
			meanCostMicroUsd: 1000,
			unpricedRuns: 1,
			meanTurns: 2.5,
			meanDurationMs: 1000,
		});
		expect(b).toMatchObject({ runs: 1, passRate: 0, unpricedRuns: 1 });
		expect(b?.meanCostMicroUsd).toBeUndefined();
		const table = summaryTable([...summarize(records)]);
		expect(table).toContain("75.0%");
		expect(table).toContain("unknown");
	});
});

describe("compare (AC-6)", () => {
	test("differences per name, with added and removed configurations", () => {
		const report = (records: RunRecord[]): BenchReport => ({
			v: 1,
			at: "2026-12-08T00:00:00.000Z",
			runs: records,
			summary: [...summarize(records)],
		});
		const before = report([
			record({ config: "a", passed: false }),
			record({ config: "gone" }),
		]);
		const after = report([
			record({ config: "a", cost: { knownMicroUsd: 3000, unknownCalls: 0 } }),
			record({ config: "new" }),
		]);
		const text = compareReports(before, after);
		expect(text).toContain("a: pass 0.0% -> 100.0% (+100.0%)");
		expect(text).toContain("cost $0.0010 -> $0.0030 (+$0.0020)");
		expect(text).toContain("gone: removed");
		expect(text).toContain("new: added");
	});
});

test("the report shape round trips through JSON", async () => {
	const dir = await mkdtemp(join(tmpdir(), "bench-report-"));
	try {
		const { BenchReport } = await import("./report.ts");
		const records = [record()];
		const file = join(dir, "r.json");
		await writeFile(
			file,
			JSON.stringify({
				v: 1,
				at: "x",
				runs: records,
				summary: summarize(records),
			}),
		);
		expect(
			BenchReport.safeParse(JSON.parse(await readFile(file, "utf8"))).success,
		).toBe(true);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
