import { describe, expect, test } from "bun:test";
import type { HookPort } from "./session.ts";
import {
	callEvents,
	resultTexts,
	startSession,
	textStep,
	toolStep,
} from "./test-support.ts";

const readHello = toolStep(callEvents(1, "read_file", { path: "hello.txt" }));

function port(overrides: Partial<HookPort> = {}): {
	port: HookPort;
	calls: string[];
} {
	const calls: string[] = [];
	return {
		calls,
		port: {
			beforeTool: async (call) => {
				calls.push(`before:${call.tool}`);
				return { warnings: [] };
			},
			afterTool: async (call, result) => {
				calls.push(`after:${call.tool}:${result.isError}`);
				return { warnings: [] };
			},
			turnEnd: (reason) => {
				calls.push(`end:${reason}`);
			},
			...overrides,
		},
	};
}

describe("hooks in the loop (spec 0034 AC-4)", () => {
	test("before, after and turnEnd run around a call", async () => {
		const hooks = port();
		const h = startSession([readHello, textStep("done")], {
			files: { "hello.txt": "hello\n" },
			hooks: hooks.port,
		});
		h.session.submit("read it");
		await h.turns();
		expect(hooks.calls).toEqual([
			"before:read_file",
			"after:read_file:false",
			"end:done",
		]);
		expect(resultTexts(h.events)[0]).toContain("hello");
	});

	test("a block becomes an error result and the tool never runs", async () => {
		const hooks = port({
			beforeTool: async () => ({ block: "not today", warnings: [] }),
		});
		const h = startSession([readHello, textStep("ok")], {
			files: { "hello.txt": "hello\n" },
			hooks: hooks.port,
		});
		h.session.submit("read it");
		await h.turns();
		expect(resultTexts(h.events)).toEqual(["Blocked by hook: not today"]);
		expect(h.types()).not.toContain("tool_run_start");
	});

	test("an afterTool note is added to the result, warnings become notices", async () => {
		const hooks = port({
			afterTool: async () => ({
				note: "lint is clean",
				warnings: ["The afterTool hook failed."],
			}),
		});
		const h = startSession([readHello, textStep("ok")], {
			files: { "hello.txt": "hello\n" },
			hooks: hooks.port,
		});
		h.session.submit("read it");
		await h.turns();
		expect(resultTexts(h.events)).toContain("[hook: lint is clean]");
		const notices = h.events.filter(
			(e) => e.type === "notice" && e.code === "hooks.failed",
		);
		expect(notices).toHaveLength(1);
	});
});
