import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRegistry, builtinCommands, type Registry } from "@pk/tui";
import {
	commandName,
	fillPrompt,
	loadCustomCommands,
	nodeReadCommandDir,
	parseCommandFile,
	splitArgs,
} from "./custom-commands.ts";

describe("command files (spec 0033 AC-1, AC-2)", () => {
	test("front matter and body", () => {
		expect(
			parseCommandFile(
				'---\ndescription: "Review a file"\nargs: <file>\n---\nReview $1 carefully.\n',
			),
		).toEqual({
			description: "Review a file",
			args: "<file>",
			body: "Review $1 carefully.",
		});
		expect(parseCommandFile("Just a prompt")).toEqual({
			body: "Just a prompt",
		});
		expect(parseCommandFile("---\ndescription: x\n---\n  \n")).toBeUndefined();
	});

	test("names and namespaces", () => {
		expect(commandName("review.md")).toBe("review");
		expect(commandName("git/Review-PR.md")).toBe("git:review-pr");
		expect(commandName("my file.md")).toBeUndefined();
		expect(commandName("1st.md")).toBeUndefined();
		expect(commandName("notes.txt")).toBeUndefined();
	});
});

describe("arguments (AC-3)", () => {
	test("split like a shell", () => {
		expect(splitArgs(`a "b c" 'd e' f\\ g`)).toEqual([
			"a",
			"b c",
			"d e",
			"f g",
		]);
		expect(splitArgs("  ")).toEqual([]);
		expect(splitArgs('""')).toEqual([""]);
	});

	test("placeholders fill, and plain prompts get the arguments appended", () => {
		expect(
			fillPrompt("Fix $1 in $2. All: $ARGUMENTS. Cost $$5", "a.ts 'b c'"),
		).toBe("Fix a.ts in b c. All: a.ts 'b c'. Cost $5");
		expect(fillPrompt("Missing $3.", "x")).toBe("Missing .");
		expect(fillPrompt("Explain this.", "src/a.ts")).toBe(
			"Explain this.\n\nsrc/a.ts",
		);
		expect(fillPrompt("Explain this.", "")).toBe("Explain this.");
	});
});

describe("loading (AC-4 to AC-6)", () => {
	test("user then project; bad files warn; built ins are never replaced", async () => {
		const files: Record<string, { path: string; text: string }[]> = {
			"/u": [
				{ path: "review.md", text: "Review $ARGUMENTS" },
				{ path: "Bad Name.md", text: "x" },
			],
			"/p": [
				{ path: "review.md", text: "Project review" },
				{ path: "clear.md", text: "not the built in" },
				{ path: "empty.md", text: "" },
				{
					path: "git/pr.md",
					text: "---\ndescription: Open a PR\n---\nOpen a PR",
				},
			],
		};
		const loaded = await loadCustomCommands({
			userDir: "/u",
			projectDir: "/p",
			read: async (dir) => files[dir] ?? [],
		});
		expect(loaded.warnings).toHaveLength(2);
		expect(loaded.commands.map((c) => [c.name, c.source])).toEqual([
			["review", "user"],
			["clear", "project"],
			["git:pr", "project"],
			["review", "project"],
		]);
		let registry: Registry = buildRegistry([]);
		registry = buildRegistry(
			builtinCommands(() => registry),
			loaded.commands,
		);
		expect(registry.byName.get("clear")?.source).toBe("builtin");
		expect(registry.byName.get("review")?.source).toBe("user");
		expect(registry.warnings).toHaveLength(2);
		const submitted: string[] = [];
		await registry.byName.get("review")?.run("src/a.ts", {
			submit: (text: string) => submitted.push(text),
		} as never);
		expect(submitted).toEqual(["Review src/a.ts"]);
	});

	test("a missing folder is no error, and the real reader finds nested files", async () => {
		const root = mkdtempSync(join(tmpdir(), "pk-commands-"));
		try {
			mkdirSync(join(root, "git"));
			writeFileSync(join(root, "a.md"), "A");
			writeFileSync(join(root, "git", "b.md"), "B");
			writeFileSync(join(root, "note.txt"), "no");
			const read = nodeReadCommandDir(
				(path) => readdir(path, { withFileTypes: true }),
				(path) => readFile(path, "utf8"),
				async (path) => (await stat(path)).size,
			);
			const loaded = await loadCustomCommands({
				userDir: root,
				projectDir: join(root, "missing"),
				read,
			});
			expect(loaded.commands.map((c) => c.name)).toEqual(["a", "git:b"]);
			expect(loaded.warnings).toEqual([]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
