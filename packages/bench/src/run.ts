import { HeadlessResult, type Usage } from "@pk/schema";
import type { BenchConfig } from "./config.ts";
import type { RunRecord } from "./report.ts";
import type { Task } from "./task.ts";

/** What running one command gave back. */
export interface CommandOutput {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
}

/** Runs `pk -p` in `cwd` with `args` and `env` (spec 0026 AC-3). */
export type RunPk = (input: {
	readonly cwd: string;
	readonly args: readonly string[];
	readonly env: Readonly<Record<string, string>>;
	readonly timeoutMs: number;
}) => Promise<CommandOutput>;

/** Runs a task's hidden check in `cwd`. */
export type RunCheck = (input: {
	readonly cwd: string;
	readonly argv: readonly string[];
	readonly timeoutMs: number;
}) => Promise<CommandOutput>;

/** The file work one run needs: a fresh copy, a fresh home, the hidden files, clean up. */
export interface Workspace {
	/** Copies `repoDir` into a new temp folder and returns it. */
	readonly copyRepo: (repoDir: string) => Promise<string>;
	/** Makes a new home folder holding `settings.json` and returns it. */
	readonly makeHome: (
		settings: Readonly<Record<string, unknown>>,
	) => Promise<string>;
	/** Copies `hiddenDir`'s files into `workDir`, over what is there. */
	readonly copyHidden: (hiddenDir: string, workDir: string) => Promise<void>;
	/** Removes the folders. */
	readonly remove: (paths: readonly string[]) => Promise<void>;
}

/** Everything one run reads. */
export interface RunDeps {
	readonly runPk: RunPk;
	readonly runCheck: RunCheck;
	readonly workspace: Workspace;
	/** The environment to pick passed through variables from. */
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly now: () => number;
	readonly keep: boolean;
	/** Builds pk's environment for a home (see `runEnv`). */
	readonly runEnv: (
		config: BenchConfig,
		from: Readonly<Record<string, string | undefined>>,
		home: string,
	) => Record<string, string>;
	readonly runSettings: (config: BenchConfig) => Record<string, unknown>;
}

/** The longest a hidden check may run (spec 0026 AC-3). */
export const CHECK_TIMEOUT_MS = 120_000;
/** How much check output a record keeps. */
export const CHECK_OUTPUT_LIMIT = 2_000;
const DEFAULT_TASK_SECONDS = 600;
const EMPTY_USAGE: Usage = {
	inputTokens: 0,
	cacheReadTokens: 0,
	cacheWriteTokens: 0,
	outputTokens: 0,
};

/** The `pk` arguments for a task. Pure. */
export function pkArgs(task: Task): readonly string[] {
	const seconds = task.spec.timeoutSeconds ?? DEFAULT_TASK_SECONDS;
	return [
		"-p",
		task.spec.prompt,
		"--output-format",
		"json",
		...(task.spec.maxTurns === undefined
			? []
			: ["--max-turns", String(task.spec.maxTurns)]),
		...(task.spec.allow ?? []).flatMap((rule) => ["--allow", rule]),
		"--timeout",
		String(seconds),
	];
}

/** Reads pk's stdout as a `HeadlessResult`, or undefined. Pure. */
export function parseHeadless(stdout: string): HeadlessResult | undefined {
	const line = stdout.trim().split("\n").at(-1) ?? "";
	try {
		const parsed = HeadlessResult.safeParse(JSON.parse(line));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

const cut = (text: string): string =>
	text.length <= CHECK_OUTPUT_LIMIT
		? text
		: `${text.slice(0, CHECK_OUTPUT_LIMIT - 1)}…`;

const message = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

/** One configuration, one task, one repeat (spec 0026 AC-3). */
export async function runOne(
	deps: RunDeps,
	config: BenchConfig,
	task: Task,
	repeat: number,
): Promise<RunRecord> {
	const started = deps.now();
	const made: string[] = [];
	const base = { config: config.name, task: task.spec.id, repeat };
	try {
		const work = await deps.workspace.copyRepo(task.repoDir);
		made.push(work);
		const home = await deps.workspace.makeHome(deps.runSettings(config));
		made.push(home);
		const seconds = task.spec.timeoutSeconds ?? DEFAULT_TASK_SECONDS;
		const out = await deps.runPk({
			cwd: work,
			args: pkArgs(task),
			env: deps.runEnv(config, deps.env, home),
			// A little longer than pk's own --timeout, so pk can print its result.
			timeoutMs: seconds * 1000 + 30_000,
		});
		const result = parseHeadless(out.stdout);
		await deps.workspace.copyHidden(task.hiddenDir, work);
		const check = await deps.runCheck({
			cwd: work,
			argv: task.spec.check,
			timeoutMs: CHECK_TIMEOUT_MS,
		});
		const checkOutput = cut(`${check.stdout}${check.stderr}`);
		if (result === undefined) {
			return {
				...base,
				status: "harness_error",
				passed: false,
				turns: 0,
				cost: { knownMicroUsd: 0, unknownCalls: 0 },
				usage: EMPTY_USAGE,
				durationMs: deps.now() - started,
				checkOutput,
				error: cut(
					`pk exited ${out.exitCode} without a JSON result: ${out.stderr || out.stdout}`,
				),
			};
		}
		return {
			...base,
			status: result.status,
			passed: check.exitCode === 0,
			turns: result.turns,
			cost: result.cost,
			usage: result.usage,
			durationMs: result.durationMs,
			checkOutput,
			...(result.error === undefined
				? {}
				: { error: `${result.error.code}: ${result.error.message}` }),
		};
	} catch (error) {
		return {
			...base,
			status: "harness_error",
			passed: false,
			turns: 0,
			cost: { knownMicroUsd: 0, unknownCalls: 0 },
			usage: EMPTY_USAGE,
			durationMs: deps.now() - started,
			checkOutput: "",
			error: message(error),
		};
	} finally {
		if (!deps.keep) await deps.workspace.remove(made).catch(() => undefined);
	}
}

/** One unit of work: a configuration, a task, a repeat. */
export interface RunPlanItem {
	readonly config: BenchConfig;
	readonly task: Task;
	readonly repeat: number;
}

/** Every configuration × task × repeat, repeats outermost so a cut short run stays balanced. Pure. */
export function runPlan(
	configs: readonly BenchConfig[],
	tasks: readonly Task[],
	runs: number,
): readonly RunPlanItem[] {
	return Array.from({ length: runs }, (_, i) => i + 1).flatMap((repeat) =>
		configs.flatMap((config) =>
			tasks.map((task) => ({ config, task, repeat })),
		),
	);
}

/** Runs the plan with at most `jobs` at once; records come back in plan order (spec 0026 AC-4). */
export async function runAll(
	deps: RunDeps,
	plan: readonly RunPlanItem[],
	jobs: number,
	onRecord?: (record: RunRecord, done: number, total: number) => void,
): Promise<readonly RunRecord[]> {
	const records: (RunRecord | undefined)[] = plan.map(() => undefined);
	let next = 0;
	let done = 0;
	const worker = async (): Promise<void> => {
		while (next < plan.length) {
			const index = next;
			next += 1;
			const item = plan[index];
			if (item === undefined) continue;
			const record = await runOne(deps, item.config, item.task, item.repeat);
			records[index] = record;
			done += 1;
			onRecord?.(record, done, plan.length);
		}
	};
	await Promise.all(
		Array.from({ length: Math.max(1, Math.min(jobs, plan.length)) }, worker),
	);
	return records.filter((r): r is RunRecord => r !== undefined);
}
