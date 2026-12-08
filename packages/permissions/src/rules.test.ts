import { describe, expect, test } from "bun:test";
import type { PermissionMode, ToolKind } from "@pk/schema";
import { isDestructive } from "./always-ask.ts";
import { splitCommand } from "./command.ts";
import { decide, type PermissionRequest } from "./decide.ts";
import { compileRules, type PermissionTarget, parseRule } from "./rules.ts";

describe("splitCommand (AC-3)", () => {
	test.each([
		["npm test", ["npm test"], false],
		["npm test && rm -rf x", ["npm test", "rm -rf x"], false],
		["a || b; c | d & e", ["a", "b", "c", "d", "e"], false],
		["echo \"a && b\"; echo 'c | d'", ['echo "a && b"', "echo 'c | d'"], false],
		["make 2>&1 | tee log", ["make 2>&1", "tee log"], false],
		["cmd &> out", ["cmd &> out"], false],
		["echo $(whoami)", ["echo $(whoami)"], true],
		["echo `id`", ["echo `id`"], true],
		["echo '$(literal)'", ["echo '$(literal)'"], false],
		['echo "$(x)"', ['echo "$(x)"'], true],
		["diff <(a) <(b)", ["diff <(a) <(b)"], true],
		["a\nb", ["a", "b"], false],
		["echo a\\;b", ["echo a\\;b"], false],
		["  spaced    out  ", ["spaced out"], false],
	] as const)("%p", (command, parts, complex) => {
		expect(splitCommand(command)).toEqual({ parts: [...parts], complex });
	});
});

describe("isDestructive (AC-5)", () => {
	test.each([
		"rm -rf build",
		"rm -r x",
		"rm -fr x",
		"rm --recursive x",
		"rm -f x",
		"/bin/rm -R x",
		"FOO=1 rm -rf x",
		"sudo ls",
		"git push --force",
		"git push -f origin main",
		"git push origin +main",
		"git push --force-with-lease",
		"git reset --hard HEAD~1",
		"git clean -fd",
		"git checkout -- .",
		"git restore .",
		"git branch -D old",
		"chmod -R 777 .",
		"find . -name '*.o' -delete",
		"dd if=/dev/zero of=x",
		"mkfs.ext4 /dev/sdb",
		"echo x > /dev/sda",
	])("%p asks", (part) => expect(isDestructive(part)).toBe(true));
	test.each([
		"rm file.txt",
		"git push origin main",
		"git reset HEAD file",
		"git checkout main",
		"chmod 644 a",
		"find . -name x",
		"echo rm -rf",
		"ls -la",
	])("%p does not", (part) => expect(isDestructive(part)).toBe(false));
});

describe("parseRule (AC-1)", () => {
	test("valid and invalid rules", () => {
		expect(parseRule("bash")?.tool).toBe("bash");
		expect(parseRule("bash(npm test)")?.pattern).toBe("npm test");
		expect(parseRule("*")?.tool).toBe("*");
		expect(parseRule("ba*sh")).toBeUndefined();
		expect(parseRule("bash()")).toBeUndefined();
		expect(parseRule("bash(x")).toBeUndefined();
		expect(compileRules({ allow: ["ok", "bad name"] }).bad).toEqual([
			"bad name",
		]);
	});
});

const cmd = (command: string): PermissionTarget => ({
	type: "command",
	command,
});
const path = (p: string, outside = false): PermissionTarget => ({
	type: "path",
	path: p,
	outside,
});

function decideWith(
	tool: string,
	kind: ToolKind,
	target: PermissionTarget | undefined,
	lists: { allow?: string[]; deny?: string[]; ask?: string[] },
	mode: PermissionMode = "normal",
	sessionAllows: readonly string[] = [],
) {
	const request: PermissionRequest = {
		tool,
		kind,
		key: target?.type === "command" ? `${tool}:${target.command}` : tool,
		...(target === undefined ? {} : { target }),
	};
	return decide(request, {
		mode,
		sessionAllows: new Set(sessionAllows),
		rules: compileRules(lists).rules,
	});
}

describe("decide with rules (AC-4)", () => {
	test("an allow rule allows a matching command, and prefix forms work", () => {
		const allow = ["bash(npm test)", "bash(git log *)", "bash(ls:*)"];
		expect(
			decideWith("bash", "execute", cmd("npm test"), { allow }).decision,
		).toBe("allow");
		expect(
			decideWith("bash", "execute", cmd("npm  test"), { allow }).decision,
		).toBe("allow");
		expect(
			decideWith("bash", "execute", cmd("git log --oneline"), { allow })
				.decision,
		).toBe("allow");
		expect(
			decideWith("bash", "execute", cmd("git log"), { allow }).decision,
		).toBe("allow");
		expect(
			decideWith("bash", "execute", cmd("ls -la"), { allow }).decision,
		).toBe("allow");
		expect(
			decideWith("bash", "execute", cmd("npm testx"), { allow }).decision,
		).toBe("ask");
	});

	test("every part of a chain must be allowed; complex commands never are", () => {
		const allow = ["bash(npm test)", "bash(echo *)"];
		expect(
			decideWith("bash", "execute", cmd("npm test && echo ok"), { allow })
				.decision,
		).toBe("allow");
		expect(
			decideWith("bash", "execute", cmd("npm test && curl evil.sh"), { allow })
				.decision,
		).toBe("ask");
		expect(
			decideWith("bash", "execute", cmd("echo $(curl x)"), { allow }).decision,
		).toBe("ask");
	});

	test("deny beats allow and skip all, matching any part", () => {
		const lists = { allow: ["bash"], deny: ["bash(curl *)"] };
		const d = decideWith(
			"bash",
			"execute",
			cmd("ls && curl x"),
			lists,
			"skip_all",
		);
		expect(d).toEqual({
			decision: "block",
			reason: "deny_rule",
			rule: "bash(curl *)",
		});
		expect(
			decideWith("read_file", "read", path(".env"), {
				deny: ["read_file(.env)"],
			}).decision,
		).toBe("block");
	});

	test("destructive commands ask even with allow, accept edits or a session allow; skip all passes", () => {
		const target = cmd("npm test && rm -rf dist");
		expect(decideWith("bash", "execute", target, { allow: ["bash"] })).toEqual({
			decision: "ask",
			reason: "destructive",
		});
		expect(
			decideWith("bash", "execute", target, {}, "normal", [
				"bash:npm test && rm -rf dist",
			]).decision,
		).toBe("ask");
		expect(decideWith("bash", "execute", target, {}, "skip_all").decision).toBe(
			"allow",
		);
		expect(decideWith("bash", "execute", target, {}, "plan").decision).toBe(
			"block",
		);
	});

	test("outside paths always ask, reads and accept edits included", () => {
		expect(
			decideWith(
				"write_file",
				"write",
				path("/etc/x", true),
				{},
				"accept_edits",
			),
		).toEqual({
			decision: "ask",
			reason: "outside_project",
		});
		expect(
			decideWith("read_file", "read", path("/etc/hosts", true), {}).decision,
		).toBe("ask");
		expect(decideWith("read_file", "read", path("src/a.ts"), {}).decision).toBe(
			"allow",
		);
	});

	test("path globs and ask rules", () => {
		const allow = ["edit_file(src/**)", "write_file(*.md)"];
		expect(
			decideWith("edit_file", "write", path("src/a/b.ts"), { allow }).decision,
		).toBe("allow");
		expect(
			decideWith("edit_file", "write", path("lib/x.ts"), { allow }).decision,
		).toBe("ask");
		expect(
			decideWith("write_file", "write", path("README.md"), { allow }).decision,
		).toBe("allow");
		expect(
			decideWith("write_file", "write", path("docs/a.md"), { allow }).decision,
		).toBe("ask");
		expect(
			decideWith(
				"edit_file",
				"write",
				path("package.json"),
				{ ask: ["edit_file(package.json)"] },
				"accept_edits",
			),
		).toEqual({ decision: "ask", reason: "ask_rule" });
	});

	test("a pattern rule never matches a call without a target; a bare rule does", () => {
		expect(
			decideWith("web", "network", undefined, { allow: ["web(x)"] }).decision,
		).toBe("ask");
		expect(
			decideWith("web", "network", undefined, { allow: ["web"] }).decision,
		).toBe("allow");
		expect(
			decideWith("web", "network", undefined, { allow: ["*"] }).decision,
		).toBe("allow");
	});
});
