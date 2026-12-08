import { describe, expect, test } from "bun:test";
import {
	type AgentEvent,
	CallId,
	HeadlessResult,
	MAIN_AGENT_ID,
	MessageId,
	type PermissionAnswer,
	RequestId,
	TurnId,
} from "@pk/schema";
import {
	HEADLESS_DENY_NOTE,
	HEADLESS_EXIT,
	type HeadlessSession,
	headlessJson,
	headlessText,
	runHeadless,
} from "./run.ts";

const MODEL = { provider: "fake", model: "fake" };
const AT = "2026-12-08T10:00:00.000Z";
const ULID = "01JF0000000000000000000001";
const call = CallId.parse(`call_${ULID}`);
const call2 = CallId.parse(`call_${ULID.slice(0, -1)}2`);
const turn = TurnId.parse(`turn_${ULID}`);
const request = RequestId.parse(`req_${ULID}`);
let seq = 0;
const ev = (body: Record<string, unknown>): AgentEvent =>
	({ seq: seq++, at: AT, agentId: MAIN_AGENT_ID, ...body }) as AgentEvent;

const usage = (input: number, output: number, microUsd?: number) =>
	ev({
		type: "usage",
		model: MODEL,
		usage: {
			inputTokens: input,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			outputTokens: output,
		},
		cost:
			microUsd === undefined
				? { source: "unknown" }
				: { source: "catalog", microUsd },
	});

const assistant = (content: unknown[]) =>
	ev({
		type: "message",
		message: {
			id: MessageId.parse(`msg_${ULID}`),
			role: "assistant",
			at: AT,
			model: MODEL,
			stopReason: "end_turn",
			content,
		},
	});

/** A session that plays `events` after the prompt and records answers. */
function scripted(events: readonly AgentEvent[]) {
	const answers: PermissionAnswer[] = [];
	const prompts: string[] = [];
	let interrupted = false;
	let release: () => void = () => {};
	const prompted = new Promise<void>((resolve) => {
		release = resolve;
	});
	const session: HeadlessSession = {
		events: (async function* () {
			await prompted;
			yield* events;
		})(),
		submit: (text) => {
			prompts.push(text);
			release();
		},
		respond: (_id, answer) => answers.push(answer),
		interrupt: () => {
			interrupted = true;
		},
	};
	return { session, answers, prompts, interrupted: () => interrupted };
}

const noTimer = () => () => {};

describe("runHeadless (spec 0025 AC-1, AC-2)", () => {
	test("folds the answer, turns, usage, cost, files changed and denials", async () => {
		const s = scripted([
			ev({ type: "turn_start", turnId: turn }),
			assistant([
				{
					type: "tool_call",
					id: call,
					name: "write_file",
					input: { path: "a.ts", content: "x" },
				},
				{
					type: "tool_call",
					id: call2,
					name: "edit_file",
					input: { path: "b.ts" },
				},
			]),
			usage(100, 10, 500),
			ev({
				type: "permission_request",
				requestId: request,
				call: {
					type: "tool_call",
					id: call2,
					name: "edit_file",
					input: { path: "b.ts" },
				},
				kind: "edit",
			}),
			ev({
				type: "tool_result",
				result: {
					type: "tool_result",
					callId: call,
					content: [{ type: "text", text: "ok" }],
				},
				durationMs: 1,
			}),
			ev({
				type: "tool_result",
				result: {
					type: "tool_result",
					callId: call2,
					isError: true,
					content: [{ type: "text", text: "denied" }],
				},
				durationMs: 0,
			}),
			assistant([{ type: "text", text: "All done." }]),
			usage(200, 20),
			ev({ type: "turn_end", turnId: turn, reason: "done" }),
		]);
		let clock = 1000;
		const result = await runHeadless({
			session: s.session,
			prompt: "fix it",
			model: MODEL,
			now: () => (clock += 250),
			setTimer: noTimer,
		});
		expect(s.prompts).toEqual(["fix it"]);
		expect(s.answers).toEqual([{ decision: "deny", note: HEADLESS_DENY_NOTE }]);
		expect(HeadlessResult.parse(result)).toEqual(result);
		expect(result).toMatchObject({
			v: 1,
			status: "done",
			result: "All done.",
			turns: 2,
			cost: { knownMicroUsd: 500, unknownCalls: 1 },
			filesChanged: ["a.ts"],
			permissionDenials: 1,
			durationMs: 250,
		});
		expect(result.usage.inputTokens).toBe(300);
		expect(HEADLESS_EXIT[result.status]).toBe(0);
	});

	test("errors and turn limits carry their status", async () => {
		const s = scripted([
			ev({
				type: "turn_end",
				turnId: turn,
				reason: "error",
				error: { code: "provider.auth", message: "bad key" },
			}),
		]);
		const result = await runHeadless({
			session: s.session,
			prompt: "x",
			model: MODEL,
			now: () => 0,
			setTimer: noTimer,
		});
		expect(result).toMatchObject({
			status: "error",
			error: { code: "provider.auth", message: "bad key" },
		});
		expect(HEADLESS_EXIT.turn_limit).toBe(3);
	});

	test("a timeout interrupts the session", async () => {
		const s = scripted([
			ev({ type: "turn_end", turnId: turn, reason: "interrupted" }),
		]);
		const result = await runHeadless({
			session: s.session,
			prompt: "x",
			model: MODEL,
			now: () => 0,
			timeoutMs: 5,
			setTimer: (_ms, fire) => {
				fire();
				return () => {};
			},
		});
		expect(s.interrupted()).toBe(true);
		expect(result.status).toBe("timeout");
		expect(HEADLESS_EXIT.timeout).toBe(124);
	});
});

describe("formats (spec 0025 AC-3)", () => {
	const base = {
		v: 1 as const,
		status: "done" as const,
		model: MODEL,
		turns: 1,
		usage: {
			inputTokens: 1,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			outputTokens: 1,
		},
		cost: { knownMicroUsd: 0, unknownCalls: 1 },
		durationMs: 5,
		filesChanged: [],
		permissionDenials: 0,
	};
	const SECRET = "sk-secret-0123456789abcdefghijkl";

	test("text is the answer with one newline, redacted; empty prints nothing", () => {
		expect(
			headlessText({ ...base, result: `key ${SECRET}\n\n` }, [SECRET]),
		).not.toContain(SECRET);
		expect(headlessText({ ...base, result: "hi\n\n" })).toBe("hi\n");
		expect(headlessText({ ...base, result: "" })).toBe("");
	});

	test("json is one parseable line", () => {
		const line = headlessJson({ ...base, result: "a\nb" });
		expect(line.endsWith("\n")).toBe(true);
		expect(line.trim().includes("\n")).toBe(false);
		expect(HeadlessResult.parse(JSON.parse(line)).result).toBe("a\nb");
	});
});
