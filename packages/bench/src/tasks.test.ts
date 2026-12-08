import { describe, expect, test } from "bun:test";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadTasks, type Task } from "./task.ts";

const TASKS_DIR = resolve(import.meta.dir, "../tasks");
const loaded = await loadTasks(TASKS_DIR);

async function check(task: Task, withSolution: boolean): Promise<number> {
	const dir = await mkdtemp(join(tmpdir(), `bench-self-${task.spec.id}-`));
	try {
		await cp(task.repoDir, dir, { recursive: true });
		if (withSolution) {
			await cp(join(task.dir, "solution"), dir, {
				recursive: true,
				force: true,
			});
		}
		await cp(task.hiddenDir, dir, { recursive: true, force: true });
		const child = Bun.spawn([...task.spec.check], {
			cwd: dir,
			env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
			stdout: "pipe",
			stderr: "pipe",
			timeout: 60_000,
		});
		const [code, stderr] = await Promise.all([
			child.exited,
			new Response(child.stderr).text(),
		]);
		if (withSolution && code !== 0) {
			process.stderr.write(`${task.spec.id}: ${stderr}\n`);
		}
		return code;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

async function allFiles(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true, recursive: true });
	return entries.filter((e) => e.isFile()).map((e) => e.name);
}

describe("the task suite (spec 0027)", () => {
	test("ten tasks load, covering every kind and three languages (AC-1)", () => {
		expect(loaded.problems).toEqual([]);
		expect(loaded.tasks).toHaveLength(10);
		const kinds = new Set(loaded.tasks.map((t) => t.spec.kind));
		expect([...kinds].sort()).toEqual([
			"bugfix",
			"feature",
			"refactor",
			"tests",
		]);
		const languages = new Set(loaded.tasks.map((t) => t.spec.language));
		expect([...languages].sort()).toEqual(["bash", "python", "typescript"]);
	});

	test("no task file looks like a pk test file (AC-4)", async () => {
		const names = await allFiles(TASKS_DIR);
		expect(
			names.filter((name) => /[._](test|spec)\.[cm]?[jt]sx?$/.test(name)),
		).toEqual([]);
	});

	for (const task of loaded.tasks) {
		const runtime = task.spec.check[0] ?? "";
		const present = Bun.which(runtime) !== null;
		test.skipIf(!present)(
			`${task.spec.id}: the check fails as given and passes with the solution (AC-3)`,
			async () => {
				expect(await check(task, false)).not.toBe(0);
				expect(await check(task, true)).toBe(0);
			},
			130_000,
		);
	}
});
