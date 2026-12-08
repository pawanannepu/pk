import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, runEnv, runSettings } from "./config.ts";
import { BenchError } from "./errors.ts";
import {
	BenchReport,
	compareReports,
	summarize,
	summaryTable,
} from "./report.ts";
import {
	type CommandOutput,
	type RunDeps,
	runAll,
	runPlan,
	type Workspace,
} from "./run.ts";
import { loadTasks } from "./task.ts";

const USAGE = `usage:
  bun run bench run --pk <binary> --config <file>... [--tasks <dir>] [--task <id>...] [--runs <n>] [--jobs <n>] [--out <dir>] [--keep]
  bun run bench compare <a.json> <b.json>
`;

const DEFAULT_TASKS = resolve(import.meta.dir, "../tasks");
const DEFAULT_OUT = resolve(import.meta.dir, "../../../bench/results");

async function spawn(
	argv: readonly string[],
	cwd: string,
	env: Readonly<Record<string, string>> | undefined,
	timeoutMs: number,
): Promise<CommandOutput> {
	const child = Bun.spawn([...argv], {
		cwd,
		...(env === undefined ? {} : { env: { ...env } }),
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
		timeout: timeoutMs,
		killSignal: "SIGKILL",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { exitCode, stdout, stderr };
}

const workspace: Workspace = {
	copyRepo: async (repoDir) => {
		const dir = await mkdtemp(join(tmpdir(), "pk-bench-work-"));
		await cp(repoDir, dir, { recursive: true });
		return dir;
	},
	makeHome: async (settings) => {
		const dir = await mkdtemp(join(tmpdir(), "pk-bench-home-"));
		await mkdir(dir, { recursive: true });
		await writeFile(
			join(dir, "settings.json"),
			`${JSON.stringify(settings, null, 2)}\n`,
		);
		return dir;
	},
	copyHidden: async (hiddenDir, workDir) => {
		await cp(hiddenDir, workDir, { recursive: true, force: true });
	},
	remove: async (paths) => {
		await Promise.all(
			paths.map((path) => rm(path, { recursive: true, force: true })),
		);
	},
};

const positive = (
	value: string | undefined,
	name: string,
	fallback: number,
): number => {
	if (value === undefined) return fallback;
	const n = Number(value);
	if (!Number.isInteger(n) || n < 1)
		throw new BenchError(`--${name} must be a whole number of 1 or more`);
	return n;
};

async function runCommand(args: readonly string[]): Promise<number> {
	const { values } = parseArgs({
		args: [...args],
		options: {
			pk: { type: "string" },
			config: { type: "string", multiple: true },
			tasks: { type: "string" },
			task: { type: "string", multiple: true },
			runs: { type: "string" },
			jobs: { type: "string" },
			out: { type: "string" },
			keep: { type: "boolean" },
		},
		strict: true,
	});
	const pk = values.pk;
	const configFiles = values.config ?? [];
	if (pk === undefined || configFiles.length === 0) {
		process.stderr.write(USAGE);
		return 2;
	}
	const pkPath = resolve(pk);
	const configs = await Promise.all(configFiles.map((f) => loadConfig(f)));
	const loaded = await loadTasks(values.tasks ?? DEFAULT_TASKS);
	for (const problem of loaded.problems) {
		process.stderr.write(`skipped task ${problem.folder}: ${problem.reason}\n`);
	}
	const wanted = values.task ?? [];
	const tasks =
		wanted.length === 0
			? loaded.tasks
			: loaded.tasks.filter((t) => wanted.includes(t.spec.id));
	const missing = wanted.filter((id) => !tasks.some((t) => t.spec.id === id));
	if (missing.length > 0) {
		process.stderr.write(`unknown task: ${missing.join(", ")}\n`);
		return 2;
	}
	const runs = positive(values.runs, "runs", 3);
	const jobs = positive(values.jobs, "jobs", 1);
	const deps: RunDeps = {
		runPk: ({ cwd, args: pkArgs, env, timeoutMs }) =>
			spawn([pkPath, ...pkArgs], cwd, env, timeoutMs),
		runCheck: ({ cwd, argv, timeoutMs }) =>
			spawn(argv, cwd, undefined, timeoutMs),
		workspace,
		env: process.env,
		now: () => Date.now(),
		keep: values.keep === true,
		runEnv,
		runSettings,
	};
	const plan = runPlan(configs, tasks, runs);
	const records = await runAll(deps, plan, jobs, (record, done, total) => {
		process.stderr.write(
			`[${done}/${total}] ${record.config} ${record.task} #${record.repeat}: ${record.passed ? "pass" : "fail"} (${record.status})\n`,
		);
	});
	const summary = summarize(records);
	const at = new Date().toISOString();
	const report: BenchReport = {
		v: 1,
		at,
		runs: [...records],
		summary: [...summary],
	};
	const outDir = resolve(values.out ?? DEFAULT_OUT);
	await mkdir(outDir, { recursive: true });
	const file = join(outDir, `${at.replaceAll(":", "-")}.json`);
	await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
	process.stdout.write(summaryTable(summary));
	process.stdout.write(`report: ${file}\n`);
	return 0;
}

async function readReport(path: string): Promise<BenchReport> {
	const parsed = BenchReport.safeParse(
		JSON.parse(await readFile(path, "utf8")),
	);
	if (!parsed.success) throw new BenchError(`${path} is not a bench report`);
	return parsed.data;
}

async function main(argv: readonly string[]): Promise<number> {
	const [command, ...rest] = argv;
	switch (command) {
		case "run":
			return runCommand(rest);
		case "compare": {
			const [a, b] = rest;
			if (a === undefined || b === undefined || rest.length !== 2) {
				process.stderr.write(USAGE);
				return 2;
			}
			process.stdout.write(
				compareReports(await readReport(a), await readReport(b)),
			);
			return 0;
		}
		default:
			process.stderr.write(USAGE);
			return 2;
	}
}

if (import.meta.main) {
	main(Bun.argv.slice(2)).then(
		(code) => process.exit(code),
		(error: unknown) => {
			process.stderr.write(
				`bench: ${error instanceof Error ? error.message : String(error)}\n`,
			);
			process.exit(1);
		},
	);
}
