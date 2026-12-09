import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@pk/agent";
import { isPkError, silentLogger } from "@pk/env";
import { type AgentEvent, Settings } from "@pk/schema";
import {
	closeWithin,
	effortFromSettings,
	prepareSession,
} from "./session-setup.ts";

const CALL = "call_01JDX8Z3QK5V7W9Y0A2B4C6D01";

/** A fake script step that calls read_file on `path`. */
const readStep = (path: string) => ({
	events: [
		{ type: "tool_call_start", callId: CALL, name: "read_file" },
		{ type: "tool_call_end", callId: CALL, input: { path } },
		{ type: "stop", reason: "tool_use" },
	],
});
const answerStep = {
	events: [
		{ type: "text_delta", text: "It says hello." },
		{ type: "stop", reason: "end_turn" },
	],
};

let base = "";
let root = "";

beforeAll(() => {
	base = mkdtempSync(join(tmpdir(), "pk-session-setup-"));
	root = realpathSync(base);
	writeFileSync(join(root, "hello.txt"), "hello\n");
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

function scriptFile(name: string, steps: readonly unknown[]): string {
	const path = join(root, name);
	writeFileSync(path, JSON.stringify({ v: 1, steps }));
	return path;
}

const input = (
	settings: Settings,
	env: Readonly<Record<string, string>> = {},
) => ({
	settings,
	projectRoot: root,
	getEnv: (name: string) => env[name],
	processEnv: env,
	userSettingsPath: "/home/you/.config/pk/settings.json",
	logger: silentLogger,
	startMode: { mode: "normal" as const, skipAllAvailable: false, notices: [] },
});

/** Reads events until the first `turn_end`. */
async function oneTurn(session: AgentSession): Promise<AgentEvent[]> {
	const events: AgentEvent[] = [];
	for await (const event of session.events) {
		events.push(event);
		if (event.type === "turn_end") break;
	}
	return events;
}

describe("prepareSession (spec 0005 AC-1, AC-16)", () => {
	test("a fake script drives a real read_file on the real disk, then the answer", async () => {
		const path = scriptFile("ok.json", [readStep("hello.txt"), answerStep]);
		const { session, model } = await prepareSession(
			input(Settings.parse({}), { PK_FAKE_SCRIPT: path }),
		);
		expect(model).toEqual({ provider: "fake", model: "fake" });
		session.submit("what is in hello.txt?");
		const events = await oneTurn(session);
		const result = events.find((e) => e.type === "tool_result");
		const [block] = result?.type === "tool_result" ? result.result.content : [];
		expect(block?.type === "text" && block.text).toBe("     1\thello");
		const end = events.at(-1);
		expect(end?.type === "turn_end" && end.reason).toBe("done");
		expect(session.ledger.has(join(root, "hello.txt"))).toBe(true);
		await closeWithin(session);
	});

	test("limits.maxTurns from settings stops the loop (value sourcing: maxTurns)", async () => {
		const path = scriptFile("loop.json", [
			readStep("hello.txt"),
			readStep("hello.txt"),
			answerStep,
		]);
		const { session } = await prepareSession(
			input(Settings.parse({ limits: { maxTurns: 1 } }), {
				PK_FAKE_SCRIPT: path,
			}),
		);
		session.submit("loop");
		const end = (await oneTurn(session)).at(-1);
		expect(end?.type === "turn_end" && end.reason).toBe("turn_limit");
		await closeWithin(session);
	});

	test("an unknown provider fails before any session exists, naming the settings file", async () => {
		const error = await prepareSession(
			input(Settings.parse({ model: { main: "nope/some-model" } })),
		).catch((e: unknown) => e);
		expect(isPkError(error) && error.code).toBe("provider.unknown_provider");
		expect(error instanceof Error && error.message).toContain(
			"/home/you/.config/pk/settings.json",
		);
	});

	test("no model and no fake script is provider.no_model", async () => {
		const error = await prepareSession(input(Settings.parse({}))).catch(
			(e: unknown) => e,
		);
		expect(isPkError(error) && error.code).toBe("provider.no_model");
	});

	test("with allowSetup, no model opens on the stand in model and owes model setup (spec 0042 AC-1)", async () => {
		const prepared = await prepareSession({
			...input(Settings.parse({})),
			allowSetup: true,
		});
		expect(prepared.model).toEqual({ provider: "pk", model: "setup" });
		expect(prepared.setup).toBe("model");
		expect(prepared.info).toBeUndefined();
		await closeWithin(prepared.session);
	});

	test("with allowSetup, a model whose provider has no key owes key setup (spec 0042 AC-2)", async () => {
		const settings = Settings.parse({ model: { main: "groq/llama" } });
		const missing = await prepareSession({
			...input(settings),
			allowSetup: true,
		});
		expect(missing.setup).toBe("key");
		// The saved model has no key, so the session shows no model and keeps it waiting.
		expect(missing.model).toEqual({ provider: "pk", model: "setup" });
		expect(missing.session.models.main).toEqual({
			provider: "pk",
			model: "setup",
		});
		expect(missing.waiting).toEqual({ provider: "groq", model: "llama" });
		expect(missing.info).toBeUndefined();
		await closeWithin(missing.session);
		const present = await prepareSession({
			...input(settings, { GROQ_API_KEY: "gsk-env-key" }),
			allowSetup: true,
		});
		expect(present.setup).toBeUndefined();
		expect(present.model).toEqual({ provider: "groq", model: "llama" });
		expect(present.waiting).toBeUndefined();
		await closeWithin(present.session);
	});

	test("an invalid fake script is refused before the model is looked at", async () => {
		const path = join(root, "bad.json");
		writeFileSync(path, "{not json");
		const error = await prepareSession(
			input(Settings.parse({ model: { main: "nope/x" } }), {
				PK_FAKE_SCRIPT: path,
			}),
		).catch((e: unknown) => e);
		expect(isPkError(error) && error.code).toBe("provider.fake_script_invalid");
	});
});

describe("closeWithin", () => {
	const stuck = (
		close: () => Promise<void>,
	): Pick<AgentSession, "close"> & Record<string, unknown> => ({
		events: {
			[Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
		},
		submit: () => {},
		respond: () => {},
		interrupt: () => {},
		setMode: () => {},
		mode: "normal",
		close,
		conversation: [],
		ledger: new Map(),
	});

	test("gives up on a close that never ends, after the bound", async () => {
		const started = performance.now();
		await closeWithin(
			stuck(() => new Promise(() => {})),
			20,
		);
		expect(performance.now() - started).toBeLessThan(500);
	});

	test("returns as soon as a quick close ends", async () => {
		let closed = false;
		await closeWithin(
			stuck(async () => {
				closed = true;
			}),
			10_000,
		);
		expect(closed).toBe(true);
	});
});

describe("prepareSession start mode wiring (spec 0006 AC-7, AC-8)", () => {
	test("the resolved mode and its notices reach the session, notices first", async () => {
		const path = scriptFile("mode.json", [answerStep]);
		const notice = {
			level: "warning" as const,
			code: "permissions.skip_all_setting_ignored",
			text: "ignored",
		};
		const { session } = await prepareSession({
			...input(Settings.parse({}), { PK_FAKE_SCRIPT: path }),
			startMode: { mode: "plan", skipAllAvailable: false, notices: [notice] },
		});
		expect(session.mode).toBe("plan");
		session.submit("hi");
		const events = await oneTurn(session);
		expect(events[0]).toMatchObject({ type: "notice", ...notice });
		await closeWithin(session);
	});

	test("skip_all starts only with skipAllAvailable, and setMode can return to it", async () => {
		const path = scriptFile("skip.json", [answerStep]);
		const { session } = await prepareSession({
			...input(Settings.parse({}), { PK_FAKE_SCRIPT: path }),
			startMode: { mode: "skip_all", skipAllAvailable: true, notices: [] },
		});
		expect(session.mode).toBe("skip_all");
		session.setMode("normal");
		session.setMode("skip_all");
		expect(session.mode).toBe("skip_all");
		await closeWithin(session);
	});
});

describe("effortFromSettings (spec 0045 AC-6)", () => {
	const ref = { provider: "anthropic", model: "claude-opus-5-5" };
	const settings = Settings.parse({
		effort: { "anthropic/claude-opus-5-5": "high" },
	});
	test("the flag beats the saved value and is scoped to the run", () => {
		expect(effortFromSettings(ref, settings, "low")).toEqual({
			level: "low",
			scope: "run",
		});
	});
	test("the saved value for that model, else nothing", () => {
		expect(effortFromSettings(ref, settings, undefined)).toEqual({
			level: "high",
			scope: "saved",
		});
		expect(
			effortFromSettings({ ...ref, model: "other" }, settings, undefined),
		).toBeUndefined();
	});
});
