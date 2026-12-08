import { describe, expect, test } from "bun:test";
import {
	type EnvironmentInfo,
	environmentSection,
	INSTRUCTIONS_ORDER_LINE,
	instructionsSection,
} from "./prompt-context.ts";
import { startSession, textStep } from "./test-support.ts";

const env: EnvironmentInfo = {
	platform: "darwin",
	release: "25.0.0",
	shell: "zsh",
	projectRoot: "/p",
	cwd: "/p/pkg",
	today: "2026-12-08",
};

describe("instructions section (spec 0015 AC-2, AC-6)", () => {
	test("files in order, with labels, cut lines and the order rule; secrets redacted", () => {
		const text = instructionsSection([
			{ label: "user", path: "/home/u/.pk/PK.md", text: "Be terse.\n", cut: 0 },
			{
				label: "project",
				path: "PK.md",
				text: "Run bun test. key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
				cut: 12,
			},
		]);
		expect(text.startsWith("# Instructions")).toBe(true);
		expect(text).toContain(INSTRUCTIONS_ORDER_LINE);
		expect(text.indexOf("## user (/home/u/.pk/PK.md)")).toBeLessThan(
			text.indexOf("## project (PK.md)"),
		);
		expect(text).toContain("[cut: 12 more characters]");
		expect(text).not.toContain("abcdefghijklmnopqrstuvwxyz");
		expect(instructionsSection([])).toBe("");
	});
});

describe("environment section (spec 0015 AC-3)", () => {
	test("without git it says so; with git it lists branch, status and commits", () => {
		expect(environmentSection(env)).toContain("- Git: not a git repository");
		const withGit = environmentSection({
			...env,
			git: {
				branch: "main",
				status: [" M a.ts", "?? b.ts"],
				statusMore: 3,
				commits: ["abc1234 first"],
			},
		});
		expect(withGit).toContain("- Git branch: main");
		expect(withGit).toContain("     M a.ts");
		expect(withGit).toContain("... 3 more");
		expect(withGit).toContain("abc1234 first");
		expect(
			environmentSection({
				...env,
				git: { branch: "x", status: [], statusMore: 0, commits: [] },
			}),
		).toContain("- Git status: clean");
	});
});

describe("the session uses the context (spec 0015 AC-2 to AC-4)", () => {
	test("the system prompt holds both sections and /context lists each file", async () => {
		const h = startSession([textStep("ok")], {
			context: {
				files: [{ label: "project", path: "PK.md", text: "Use tabs.", cut: 0 }],
				environment: env,
			},
		});
		h.session.submit("hi");
		await h.turns(1);
		const system = h.fake.requests()[0]?.system ?? "";
		expect(system).toContain("# Environment");
		expect(system).toContain("Use tabs.");
		const labels = h.session.contextReport().rows.map((r) => r.label);
		expect(labels).toContain("environment");
		expect(labels).toContain("PK.md (project)");
	});
});
