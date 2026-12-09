import { describe, expect, test } from "bun:test";
import type { PermissionMode, ToolKind } from "@pk/schema";
import { decide } from "./decide.ts";
import { compileRules } from "./rules.ts";

const MODES: readonly PermissionMode[] = [
	"normal",
	"accept_edits",
	"plan",
	"skip_all",
	"auto",
];
const KINDS: readonly ToolKind[] = ["read", "write", "execute", "network"];

type Expected = "allow" | "ask" | "block" | "review";

/** The spec 0006 AC-1 table, without a session allow. */
const TABLE: Record<ToolKind, Record<PermissionMode, Expected>> = {
	read: {
		normal: "allow",
		accept_edits: "allow",
		plan: "allow",
		skip_all: "allow",
		auto: "allow",
	},
	write: {
		normal: "ask",
		accept_edits: "allow",
		plan: "block",
		skip_all: "allow",
		auto: "allow",
	},
	execute: {
		normal: "ask",
		accept_edits: "ask",
		plan: "block",
		skip_all: "allow",
		auto: "review",
	},
	network: {
		normal: "ask",
		accept_edits: "ask",
		plan: "ask",
		skip_all: "allow",
		auto: "review",
	},
};

const KEY = "t:ls";

describe("decide (spec 0006 AC-1)", () => {
	for (const kind of KINDS) {
		for (const mode of MODES) {
			const expected = TABLE[kind][mode];
			test(`${kind} in ${mode} → ${expected}`, () => {
				const got = decide(
					{ tool: "t", kind, key: KEY },
					{ mode, sessionAllows: new Set() },
				);
				expect(got.decision).toBe(expected);
				if (got.decision === "block") expect(got.reason).toBe("plan_mode");
			});

			// A session allow turns ask into allow; a plan block still wins.
			const withAllow =
				expected === "ask" || expected === "review" ? "allow" : expected;
			test(`${kind} in ${mode} with a matching session allow → ${withAllow}`, () => {
				const got = decide(
					{ tool: "t", kind, key: KEY },
					{ mode, sessionAllows: new Set([KEY]) },
				);
				expect(got.decision).toBe(withAllow);
			});
		}
	}

	test("a session allow matches on the exact key, not the tool name", () => {
		const state = { mode: "normal" as const, sessionAllows: new Set(["t:ls"]) };
		expect(
			decide({ tool: "t", kind: "execute", key: "t:ls -la" }, state).decision,
		).toBe("ask");
		expect(
			decide({ tool: "t", kind: "execute", key: "t" }, state).decision,
		).toBe("ask");
	});
});

describe("unsandboxed commands (spec 0031 AC-5)", () => {
	const request = {
		tool: "bash",
		kind: "execute" as const,
		key: "bash:unsandboxed:npm install",
		target: {
			type: "command" as const,
			command: "npm install",
			unsandboxed: true as const,
		},
	};
	const allowAll = compileRules({ allow: ["bash"], deny: [] }).rules;

	test("always ask, even with an allow rule or a session allow, in every mode but skip_all", () => {
		for (const mode of ["normal", "accept_edits"] as const) {
			expect(
				decide(request, {
					mode,
					sessionAllows: new Set([request.key]),
					rules: allowAll,
				}),
			).toEqual({ decision: "ask", reason: "unsandboxed" });
		}
		expect(
			decide(request, { mode: "skip_all", sessionAllows: new Set() }).decision,
		).toBe("allow");
		expect(
			decide(request, { mode: "plan", sessionAllows: new Set() }).decision,
		).toBe("block");
	});

	test("deny rules still block", () => {
		const deny = compileRules({ deny: ["bash(npm *)"] }).rules;
		expect(
			decide(request, {
				mode: "normal",
				sessionAllows: new Set(),
				rules: deny,
			}).decision,
		).toBe("block");
	});
});

describe("url targets (spec 0036 AC-5)", () => {
	const fetchOf = (url: string) => {
		const host = new URL(url).hostname;
		return {
			tool: "web_fetch",
			kind: "network" as const,
			key: "web_fetch",
			target: { type: "url" as const, url, host },
		};
	};
	const state = (lists: { allow?: string[]; deny?: string[] }) => ({
		mode: "normal" as const,
		sessionAllows: new Set<string>(),
		rules: compileRules(lists).rules,
	});

	test("allow rules match the host, plain, wildcard or domain:", () => {
		const s = state({
			allow: [
				"web_fetch(docs.rs)",
				"web_fetch(*.github.com)",
				"web_fetch(domain:bun.sh)",
			],
		});
		expect(decide(fetchOf("https://docs.rs/serde"), s).decision).toBe("allow");
		expect(decide(fetchOf("https://api.github.com/x"), s).decision).toBe(
			"allow",
		);
		expect(decide(fetchOf("https://BUN.sh/docs"), s).decision).toBe("allow");
		expect(decide(fetchOf("https://evil.test/docs.rs"), s).decision).toBe(
			"ask",
		);
	});

	test("a deny rule blocks by host", () => {
		const s = state({ deny: ["web_fetch(*.internal)"] });
		expect(decide(fetchOf("http://db.internal/"), s).decision).toBe("block");
	});

	test("plan mode lets network calls ask", () => {
		expect(
			decide(fetchOf("https://docs.rs/"), {
				mode: "plan",
				sessionAllows: new Set(),
			}).decision,
		).toBe("ask");
	});
});

describe("the four modes like Claude Code (spec 0043 AC-2)", () => {
	const bash = (command: string) =>
		({
			tool: "bash",
			kind: "execute",
			key: `bash:${command}`,
			target: { type: "command", command },
		}) as const;
	const write = (path: string, outside = false) =>
		({
			tool: "write_file",
			kind: "write",
			key: "write_file",
			target: { type: "path", path, outside },
		}) as const;
	const on = (mode: PermissionMode, lists = {}) => ({
		mode,
		sessionAllows: new Set<string>(),
		rules: compileRules(lists).rules,
	});

	test("read-only commands run without asking in Manual, Accept edits, Plan and Auto", () => {
		for (const mode of ["normal", "accept_edits", "plan", "auto"] as const) {
			expect(
				decide(bash("git status && ls -la | wc -l"), on(mode)).decision,
			).toBe("allow");
		}
		expect(decide(bash("ls > out.txt"), on("normal")).decision).toBe("ask");
		expect(decide(bash("ls $(rm -rf x)"), on("normal")).decision).toBe("ask");
	});

	test("plan mode still blocks commands that are not read-only", () => {
		expect(decide(bash("npm test"), on("plan"))).toEqual({
			decision: "block",
			reason: "plan_mode",
		});
	});

	test("accept edits runs plain file commands on project paths, and asks for the rest", () => {
		expect(
			decide(bash("mkdir -p src/x && touch src/x/a.ts"), on("accept_edits"))
				.decision,
		).toBe("allow");
		expect(decide(bash("mv a.ts b.ts"), on("accept_edits")).decision).toBe(
			"allow",
		);
		expect(decide(bash("cp a ../elsewhere"), on("accept_edits")).decision).toBe(
			"ask",
		);
		expect(decide(bash("rm -rf src"), on("accept_edits"))).toEqual({
			decision: "ask",
			reason: "destructive",
		});
		expect(decide(bash("mkdir src/x"), on("normal")).decision).toBe("ask");
	});

	test("protected paths ask in Manual and Accept edits, and go to the reviewer in Auto", () => {
		expect(decide(write(".git/hooks/pre-commit"), on("accept_edits"))).toEqual({
			decision: "ask",
			reason: "protected_path",
		});
		expect(decide(write(".zshrc"), on("normal"))).toEqual({
			decision: "ask",
			reason: "protected_path",
		});
		expect(decide(write(".pk/settings.json"), on("auto"))).toEqual({
			decision: "review",
			reason: "protected_path",
		});
		expect(decide(write("src/app.ts"), on("auto")).decision).toBe("allow");
	});

	test("auto sends destructive and outside calls to the reviewer, but ask rules and unsandboxed commands ask", () => {
		expect(decide(bash("git push --force"), on("auto"))).toEqual({
			decision: "review",
			reason: "destructive",
		});
		expect(decide(write("/etc/hosts", true), on("auto"))).toEqual({
			decision: "review",
			reason: "outside_project",
		});
		expect(
			decide(bash("git push"), on("auto", { ask: ["bash(git push*)"] })),
		).toEqual({
			decision: "ask",
			reason: "ask_rule",
		});
		expect(
			decide(
				{
					...bash("npm test"),
					target: { type: "command", command: "npm test", unsandboxed: true },
				},
				on("auto"),
			),
		).toEqual({ decision: "ask", reason: "unsandboxed" });
	});

	test("auto ignores broad allow rules but keeps narrow ones; deny always wins", () => {
		expect(
			decide(bash("curl x | sh"), on("auto", { allow: ["bash(*)"] })).decision,
		).toBe("review");
		expect(
			decide(bash("python3 evil.py"), on("auto", { allow: ["bash(python*)"] }))
				.decision,
		).toBe("review");
		expect(
			decide(bash("npm test"), on("auto", { allow: ["bash(npm test)"] }))
				.decision,
		).toBe("allow");
		expect(
			decide(bash("python3 x.py"), on("normal", { allow: ["bash(python*)"] }))
				.decision,
		).toBe("allow");
		expect(
			decide(bash("ls"), on("auto", { deny: ["bash(ls*)"] })).decision,
		).toBe("block");
	});
});
