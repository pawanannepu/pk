import { describe, expect, test } from "bun:test";
import { splitCommand } from "./command.ts";
import {
	isBroadAllowRule,
	isProjectFileCommand,
	isProjectRelativePath,
	isProtectedPath,
	isReadOnlyCommand,
} from "./command-kinds.ts";
import { parseRule } from "./rules.ts";

const parts = (command: string) => splitCommand(command).parts;

describe("isReadOnlyCommand (spec 0043)", () => {
	test("read-only programs and git read subcommands, in pipes and chains", () => {
		for (const c of [
			"ls -la",
			"cat a | grep x | wc -l",
			"git status",
			"git log --oneline -5",
			"git diff HEAD~1",
			"git branch",
			"git remote -v",
			"git config --get user.name",
			"find . -name '*.ts'",
			"ls 2>&1",
			"ls &>/dev/null",
			"printenv HOME",
		]) {
			expect([c, isReadOnlyCommand(parts(c))]).toEqual([c, true]);
		}
	});

	test("anything that writes, runs or changes state is not read-only", () => {
		for (const c of [
			"ls > out.txt",
			"echo hi >> f",
			"git push",
			"git branch new",
			"git branch -D x",
			"git remote add x y",
			"git config user.name x",
			"git diff --output=x",
			"find . -delete",
			"find . -exec rm {} ;",
			"sort -o f a",
			"uniq a b",
			"tree -o f",
			"rg --pre sh x",
			"date -s 2020",
			"env",
			"FOO=1 ls",
			"xargs rm",
			"sed -n 1p f",
			"npm test",
			"ls; npm test",
		]) {
			expect([c, isReadOnlyCommand(parts(c))]).toEqual([c, false]);
		}
	});
});

describe("isProjectFileCommand (spec 0043)", () => {
	test("plain file commands on project paths", () => {
		for (const c of [
			"mkdir -p src/a",
			"touch a.txt",
			"mv a b",
			"cp src/a src/b",
			"rm old.txt",
			"rmdir empty",
		]) {
			expect([c, isProjectFileCommand(parts(c))]).toEqual([c, true]);
		}
	});

	test("outside paths, globs, protected paths, redirects and touch options do not count", () => {
		for (const c of [
			"cp a ../b",
			"rm /etc/x",
			"rm ~/x",
			"rm *.ts",
			"cp a .git/hooks/x",
			"mv a b > log",
			"touch -d x a",
			"chmod +x a",
		]) {
			expect([c, isProjectFileCommand(parts(c))]).toEqual([c, false]);
		}
	});

	test("relative paths may not climb above the project", () => {
		expect(isProjectRelativePath("src/../a")).toBe(true);
		expect(isProjectRelativePath("src/../../a")).toBe(false);
		expect(isProjectRelativePath("$HOME/a")).toBe(false);
	});
});

describe("isProtectedPath (spec 0043)", () => {
	test("protected folders at any depth and protected file names", () => {
		for (const p of [
			".git/config",
			"sub/.git/HEAD",
			".pk/settings.json",
			".vscode/settings.json",
			".zshrc",
			"/Users/x/.bashrc",
			".npmrc",
			".mcp.json",
			".gitmodules",
		]) {
			expect([p, isProtectedPath(p)]).toEqual([p, true]);
		}
		for (const p of [
			"src/app.ts",
			".github/workflows/ci.yml",
			"git/notes.md",
		]) {
			expect([p, isProtectedPath(p)]).toEqual([p, false]);
		}
	});
});

describe("isBroadAllowRule (spec 0043)", () => {
	const broad = (source: string) => {
		const rule = parseRule(source);
		if (rule === undefined) throw new Error(`bad rule ${source}`);
		return isBroadAllowRule(rule);
	};
	test("rules that would allow running any code are broad", () => {
		for (const r of [
			"bash",
			"bash(*)",
			"*",
			"bash(python*)",
			"bash(node *)",
			"bash(npm run *)",
			"bash(bun run*)",
			"bash(timeout *)",
			"bash(npx *)",
		]) {
			expect([r, broad(r)]).toEqual([r, true]);
		}
	});
	test("narrow rules stay", () => {
		for (const r of [
			"bash(npm test)",
			"bash(git log *)",
			"bash(bun test)",
			"write_file",
			"web_fetch(docs.rs)",
		]) {
			expect([r, broad(r)]).toEqual([r, false]);
		}
	});
});
