import { describe, expect, test } from "bun:test";
import { INIT_PROMPT, INIT_UPDATE_PROMPT } from "@pk/agent";
import { silentLogger } from "@pk/env";
import type { CommandContext, PickOption } from "@pk/tui";
import { initCommand } from "./commands.ts";
import {
	GIT_STATUS_MAX,
	gatherContext,
	gitSnapshot,
	INSTRUCTION_FILE_MAX,
	instructionSlots,
	loadInstructions,
	type RunGit,
} from "./project-context.ts";

const reader =
	(files: Record<string, string>, broken: readonly string[] = []) =>
	async (path: string) => {
		if (broken.includes(path)) throw new Error("EACCES");
		return files[path];
	};

describe("instruction files (spec 0015 AC-1)", () => {
	test("slots run user, root, then each folder down to cwd", () => {
		const slots = instructionSlots("/cfg", "/p", "/p/a/b");
		expect(slots.map((s) => [s.label, s.dir])).toEqual([
			["user", "/cfg"],
			["project", "/p"],
			["folder", "/p/a"],
			["folder", "/p/a/b"],
		]);
		expect(instructionSlots("/cfg", "/p", "/elsewhere")).toHaveLength(2);
	});

	test("PK.md wins over AGENTS.md; unreadable files are skipped; long files are cut", async () => {
		const slots = instructionSlots("/cfg", "/p", "/p/a");
		const { files } = await loadInstructions(
			slots,
			"/p",
			reader(
				{
					"/cfg/PK.md": "user rules",
					"/p/PK.md": "x".repeat(INSTRUCTION_FILE_MAX + 5),
					"/p/AGENTS.md": "ignored",
					"/p/a/AGENTS.md": "folder rules",
				},
				[],
			),
			silentLogger,
		);
		expect(files.map((f) => [f.label, f.path, f.cut])).toEqual([
			["user", "/cfg/PK.md", 0],
			["project", "PK.md", 5],
			["folder", "a/AGENTS.md", 0],
		]);
		const broken = await loadInstructions(
			slots,
			"/p",
			reader({ "/p/PK.md": "ok" }, ["/cfg/PK.md"]),
			silentLogger,
		);
		expect(broken.files.map((f) => f.path)).toEqual(["PK.md"]);
	});

	test("loading stops at the total limit with a notice", async () => {
		const slots = instructionSlots("/cfg", "/p", "/p/a/b/c");
		const big = "y".repeat(INSTRUCTION_FILE_MAX);
		const { files, notices } = await loadInstructions(
			slots,
			"/p",
			reader({
				"/cfg/PK.md": big,
				"/p/PK.md": big,
				"/p/a/PK.md": big,
				"/p/a/b/PK.md": "small",
			}),
			silentLogger,
		);
		expect(files).toHaveLength(2);
		expect(notices[0]?.code).toBe("context.instructions_limit");
	});
});

describe("git snapshot (spec 0015 AC-3)", () => {
	const fakeGit =
		(answers: Record<string, string | undefined>): RunGit =>
		(args) =>
			answers[args.join(" ")];

	test("outside a repository or when git fails, nothing", () => {
		expect(gitSnapshot(() => undefined)).toBeUndefined();
		expect(
			gitSnapshot(fakeGit({ "rev-parse --is-inside-work-tree": "false\n" })),
		).toBeUndefined();
	});

	test("branch, cut status and commits; detached head by sha", () => {
		const status = [...Array(GIT_STATUS_MAX + 3).keys()]
			.map((i) => ` M f${i}`)
			.join("\n");
		const git = gitSnapshot(
			fakeGit({
				"rev-parse --is-inside-work-tree": "true\n",
				"symbolic-ref --short -q HEAD": "main\n",
				"status --short": status,
				"log --oneline --no-decorate -5": "abc1 one\nabc0 zero\n",
			}),
		);
		expect(git?.branch).toBe("main");
		expect(git?.status).toHaveLength(GIT_STATUS_MAX);
		expect(git?.statusMore).toBe(3);
		expect(git?.commits).toEqual(["abc1 one", "abc0 zero"]);
		const detached = gitSnapshot(
			fakeGit({
				"rev-parse --is-inside-work-tree": "true",
				"symbolic-ref --short -q HEAD": undefined,
				"rev-parse --short HEAD": "abc1\n",
			}),
		);
		expect(detached?.branch).toBe("detached at abc1");
	});

	test("gatherContext fills the environment", async () => {
		const { context } = await gatherContext({
			configDir: "/cfg",
			projectRoot: "/p",
			cwd: "/p",
			today: "2026-12-08",
			platform: "linux",
			release: "6.1",
			shell: "/bin/bash",
			read: reader({}),
			git: () => undefined,
			logger: silentLogger,
		});
		expect(context.environment.shell).toBe("bash");
		expect(context.environment.git).toBeUndefined();
		expect(context.files).toEqual([]);
	});
});

describe("/init (spec 0015 AC-5)", () => {
	const ctxWith = (choice: unknown) => {
		const submitted: string[] = [];
		const picks: string[] = [];
		const ctx = {
			submit: (text: string) => submitted.push(text),
			pick: async <T>(title: string, _options: readonly PickOption<T>[]) => {
				picks.push(title);
				return choice as T | undefined;
			},
		} as unknown as CommandContext;
		return { ctx, submitted, picks };
	};

	test("no PK.md: sends the init prompt at once", async () => {
		const { ctx, submitted, picks } = ctxWith(undefined);
		await initCommand(() => false).run("", ctx);
		expect(submitted).toEqual([INIT_PROMPT]);
		expect(picks).toEqual([]);
	});

	test("PK.md present: asks; cancel sends nothing, update sends the update prompt", async () => {
		const cancel = ctxWith("cancel");
		await initCommand(() => true).run("", cancel.ctx);
		expect(cancel.picks).toEqual(["PK.md already exists"]);
		expect(cancel.submitted).toEqual([]);
		const update = ctxWith("update");
		await initCommand(() => true).run("", update.ctx);
		expect(update.submitted).toEqual([INIT_UPDATE_PROMPT]);
	});
});
