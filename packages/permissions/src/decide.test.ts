import { describe, expect, test } from "bun:test";
import type { PermissionMode, ToolKind } from "@pk/schema";
import { decide } from "./decide.ts";
import { compileRules } from "./rules.ts";

const MODES: readonly PermissionMode[] = [
	"normal",
	"accept_edits",
	"plan",
	"skip_all",
];
const KINDS: readonly ToolKind[] = ["read", "write", "execute", "network"];

type Expected = "allow" | "ask" | "block";

/** The spec 0006 AC-1 table, without a session allow. */
const TABLE: Record<ToolKind, Record<PermissionMode, Expected>> = {
	read: {
		normal: "allow",
		accept_edits: "allow",
		plan: "allow",
		skip_all: "allow",
	},
	write: {
		normal: "ask",
		accept_edits: "allow",
		plan: "block",
		skip_all: "allow",
	},
	execute: {
		normal: "ask",
		accept_edits: "ask",
		plan: "block",
		skip_all: "allow",
	},
	network: {
		normal: "ask",
		accept_edits: "ask",
		plan: "ask",
		skip_all: "allow",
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
			const withAllow = expected === "ask" ? "allow" : expected;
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
