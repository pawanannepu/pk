import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HeadlessResult } from "@pk/schema";
import { EXIT } from "./exit-codes.ts";
import { printPlan } from "./headless-run.ts";
import { main } from "./program.ts";

const usage = {
	type: "usage",
	usage: {
		inputTokens: 10,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		outputTokens: 3,
	},
};

/** Writes a fake provider script and returns its path. */
function script(steps: unknown[]): string {
	const dir = mkdtempSync(join(tmpdir(), "pk-headless-"));
	const path = join(dir, "script.json");
	writeFileSync(path, JSON.stringify({ v: 1, steps }));
	return path;
}

function run(args: string[], env: Record<string, string>, stdin?: string) {
	const out: string[] = [];
	const err: string[] = [];
	const io = {
		stdin: { isTTY: false },
		stdout: { isTTY: false, write: (text: string) => out.push(text) },
		stderr: { write: (text: string) => err.push(text) },
		env,
		...(stdin === undefined ? {} : { readStdin: async () => stdin }),
	};
	return {
		code: main(["bun", "pk", ...args], io),
		out: () => out.join(""),
		err: () => err.join(""),
	};
}

const answer = (text: string) => ({
	events: [
		{ type: "text_delta", text },
		usage,
		{ type: "stop", reason: "end_turn" },
	],
});

describe("pk -p (spec 0025 AC-4, AC-5)", () => {
	test("text output is the answer only, exit 0, no terminal needed", async () => {
		const r = run(["-p", "say hi"], {
			PK_FAKE_SCRIPT: script([answer("Hello there.")]),
		});
		expect(await r.code).toBe(EXIT.success);
		expect(r.out()).toBe("Hello there.\n");
	});

	test("json output follows the contract; the prompt can come from stdin", async () => {
		const r = run(
			["-p", "-", "--output-format", "json"],
			{ PK_FAKE_SCRIPT: script([answer("Done.")]) },
			"do the thing",
		);
		expect(await r.code).toBe(EXIT.success);
		const result = HeadlessResult.parse(JSON.parse(r.out()));
		expect(result).toMatchObject({
			v: 1,
			status: "done",
			result: "Done.",
			turns: 1,
		});
		expect(result.sessionId).toStartWith("ses_");
	});

	test("an error run exits 1 and says why on stderr", async () => {
		const r = run(["-p", "x"], {
			PK_FAKE_SCRIPT: script([
				{
					error: {
						code: "provider.auth",
						message: "bad key",
						retryable: false,
					},
				},
			]),
		});
		expect(await r.code).toBe(EXIT.failure);
		expect(r.out()).toBe("");
		expect(r.err()).toContain("bad key");
	});

	test("the turn limit exits 3", async () => {
		const call = {
			type: "tool_call_start",
			callId: "call_01JF0000000000000000000001",
			name: "list_dir",
		};
		const step = {
			events: [
				call,
				{
					type: "tool_call_end",
					callId: "call_01JF0000000000000000000001",
					input: { path: "." },
				},
				usage,
				{ type: "stop", reason: "tool_use" },
			],
		};
		const r = run(
			["-p", "loop", "--max-turns", "1", "--output-format", "json"],
			{
				PK_FAKE_SCRIPT: script([step]),
			},
		);
		expect(await r.code).toBe(EXIT.turnLimit);
		expect(JSON.parse(r.out()).status).toBe("turn_limit");
	});

	test("bad flags and an empty prompt are usage errors", async () => {
		const bad = run(["-p", "x", "--output-format", "xml"], {});
		expect(await bad.code).toBe(EXIT.usage);
		const empty = run(["-p"], {}, "   ");
		expect(await empty.code).toBe(EXIT.usage);
	});
});

describe("printPlan (spec 0025 AC-4)", () => {
	test("builds the settings layer from the flags", () => {
		expect(
			printPlan({
				print: "x",
				maxTurns: "5",
				allow: ["bash(npm test)"],
				model: "a/b",
				timeout: "2",
			}),
		).toEqual({
			format: "text",
			prompt: "x",
			timeoutMs: 2000,
			settingsFlags: {
				model: { main: "a/b" },
				limits: { maxTurns: 5 },
				permissions: { allow: ["bash(npm test)"] },
			},
		});
		expect(() => printPlan({ print: "x", maxTurns: "0" })).toThrow(
			"--max-turns",
		);
	});
});
