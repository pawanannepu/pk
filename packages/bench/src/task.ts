import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** A task's `task.json` (spec 0026 AC-1). */
export const TaskSpec = z.strictObject({
	id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
	title: z.string().min(1),
	kind: z.enum(["bugfix", "feature", "refactor", "tests"]),
	language: z.string().min(1),
	prompt: z.string().min(1),
	/** The hidden check, as an argv array run in the task folder after pk exits. */
	check: z.array(z.string().min(1)).min(1),
	/** Permission rules the run allows, like `bash(bun test)`. */
	allow: z.array(z.string()).optional(),
	maxTurns: z.number().int().positive().optional(),
	timeoutSeconds: z.number().int().positive().optional(),
});
/** A task's `task.json`. */
export type TaskSpec = z.infer<typeof TaskSpec>;

/** A task and where its folders are. */
export interface Task {
	readonly spec: TaskSpec;
	readonly dir: string;
	readonly repoDir: string;
	readonly hiddenDir: string;
}

/** Loaded tasks, and the folders that could not be loaded with why. */
export interface LoadedTasks {
	readonly tasks: readonly Task[];
	readonly problems: readonly {
		readonly folder: string;
		readonly reason: string;
	}[];
}

const isDir = async (path: string): Promise<boolean> =>
	stat(path).then(
		(info) => info.isDirectory(),
		() => false,
	);

/** Loads every task folder under `dir`, sorted by id; bad folders are reported, not thrown. */
export async function loadTasks(dir: string): Promise<LoadedTasks> {
	const names = (await readdir(dir)).sort();
	const tasks: Task[] = [];
	const problems: { folder: string; reason: string }[] = [];
	for (const folder of names) {
		const taskDir = join(dir, folder);
		if (!(await isDir(taskDir))) continue;
		const text = await readFile(join(taskDir, "task.json"), "utf8").catch(
			() => undefined,
		);
		if (text === undefined) {
			problems.push({ folder, reason: "no task.json" });
			continue;
		}
		let raw: unknown;
		try {
			raw = JSON.parse(text);
		} catch {
			problems.push({ folder, reason: "task.json is not JSON" });
			continue;
		}
		const parsed = TaskSpec.safeParse(raw);
		if (!parsed.success) {
			problems.push({
				folder,
				reason: parsed.error.issues
					.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
					.join("; "),
			});
			continue;
		}
		const repoDir = join(taskDir, "repo");
		const hiddenDir = join(taskDir, "hidden");
		if (!(await isDir(repoDir)) || !(await isDir(hiddenDir))) {
			problems.push({ folder, reason: "repo/ and hidden/ are both required" });
			continue;
		}
		if (parsed.data.id !== folder) {
			problems.push({
				folder,
				reason: `id "${parsed.data.id}" must equal the folder name`,
			});
			continue;
		}
		tasks.push({ spec: parsed.data, dir: taskDir, repoDir, hiddenDir });
	}
	return { tasks, problems };
}
