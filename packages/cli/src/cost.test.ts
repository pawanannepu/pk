import { describe, expect, test } from "bun:test";
import { silentLogger } from "@pk/env";
import {
	type CostRecord,
	costBreakdown,
	MAIN_AGENT_ID,
	SessionId,
	Usage,
} from "@pk/schema";
import type { CommandContext, TuiSession } from "@pk/tui";
import {
	costCommand,
	costText,
	createUsageLedger,
	ledgerWindow,
	monthFiles,
	rowLine,
} from "./cost.ts";

const SES = SessionId.parse("ses_01JF0000000000000000000001");

const opus = { provider: "anthropic", model: "claude-opus-5-5" };
const usage = (u: Partial<Usage>) => Usage.parse(u);
const NOW = Date.parse("2026-12-08T12:00:00.000Z");

const entry = (at: string, project: string): CostRecord => ({
	v: 1,
	at,
	sessionId: SES,
	agentId: MAIN_AGENT_ID,
	project,
	model: opus,
	usage: usage({ inputTokens: 1000, outputTokens: 100 }),
	cost: { source: "catalog", microUsd: 6_000 },
});

describe("cost text (spec 0021 AC-5)", () => {
	test("dollars, unknown, and a mix", () => {
		expect(costText({ knownMicroUsd: 12_345, unknownCalls: 0 }, 2)).toBe(
			"$0.01",
		);
		expect(costText({ knownMicroUsd: 1_234, unknownCalls: 0 }, 1)).toBe(
			"$0.0012",
		);
		expect(costText({ knownMicroUsd: 0, unknownCalls: 2 }, 2)).toBe("unknown");
		expect(costText({ knownMicroUsd: 20_000, unknownCalls: 1 }, 3)).toBe(
			"$0.02 + 1 unpriced",
		);
	});

	test("a row shows cache parts only when present (AC-4)", () => {
		const [row] = costBreakdown([
			{
				model: opus,
				usage: usage({
					inputTokens: 1200,
					cacheReadTokens: 5000,
					outputTokens: 300,
				}),
				cost: { source: "catalog", microUsd: 9_000 },
			},
		]).rows;
		expect(row && rowLine(row)).toBe(
			"anthropic/claude-opus-5-5  1 call  in 1.2k (cache read 5.0k)  out 300  $0.0090",
		);
	});
});

describe("ledger window (AC-4)", () => {
	test("keeps 30 days, splits by project and counts bad lines", () => {
		const text = [
			JSON.stringify(entry("2026-12-07T00:00:00.000Z", "/p")),
			JSON.stringify(entry("2026-12-01T00:00:00.000Z", "/q")),
			JSON.stringify(entry("2026-10-01T00:00:00.000Z", "/p")),
			"{ broken",
		].join("\n");
		const window = ledgerWindow(text, "/p", NOW);
		expect(window.project.length).toBe(1);
		expect(window.all.length).toBe(2);
		expect(window.skipped).toBe(1);
	});
});

describe("usage ledger writer (AC-3)", () => {
	test("appends entries in order with mode 0600 and warns once on failure", async () => {
		const appended: unknown[] = [];
		const warnings: string[] = [];
		let fail = false;
		const paths: string[] = [];
		const write = createUsageLedger({
			dir: "/s/costs",
			project: "/p",
			sessionId: () => SES,
			now: () => new Date(NOW),
			logger: { ...silentLogger, warn: (message) => warnings.push(message) },
			append: async (path, record, options) => {
				paths.push(path);
				if (fail) throw new Error("disk full");
				expect(options?.mode).toBe(0o600);
				appended.push(record);
			},
		});
		const call = {
			model: opus,
			usage: usage({ inputTokens: 1 }),
			cost: { source: "unknown" as const },
		};
		write(call);
		await new Promise((resolve) => setTimeout(resolve, 0));
		fail = true;
		write(call);
		write(call);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(appended).toEqual([
			{
				v: 1,
				at: "2026-12-08T12:00:00.000Z",
				sessionId: SES,
				agentId: MAIN_AGENT_ID,
				...call,
				project: "/p",
			},
		]);
		expect(paths[0]).toBe("/s/costs/2026-12.jsonl");
		expect(warnings).toEqual(["usage ledger write failed"]);
	});
});

describe("/cost (AC-4)", () => {
	test("prints the three sections", async () => {
		const printed: { title: string; lines: readonly string[] }[] = [];
		const session: TuiSession = {
			events: (async function* () {})(),
			submit: () => {},
			respond: () => {},
			interrupt: () => {},
			setMode: () => {},
			mode: "normal",
			costReport: () => costBreakdown([]),
		};
		const ctx: CommandContext = {
			print: (title, lines) => printed.push({ title, lines }),
			notice: () => {},
			submit: () => {},
			quit: () => {},
			pick: async () => undefined,
			secret: async () => undefined,
			ask: async () => undefined,
			effort: async () => undefined,
			running: () => false,
			session,
			info: {
				version: "0",
				projectRoot: "/p",
				home: "/h",
				model: opus,
				mode: "normal",
				skipAllAvailable: false,
			},
		};
		await costCommand({
			dir: "/s/costs",
			project: "/p",
			read: async (path) =>
				path.endsWith("2026-12.jsonl")
					? JSON.stringify(entry("2026-12-07T00:00:00.000Z", "/p"))
					: undefined,
			now: () => NOW,
		}).run("", ctx);
		expect(printed[0]?.title).toBe("Cost");
		expect(printed[0]?.lines).toEqual([
			"This session",
			"  No model calls.",
			"This project, last 30 days",
			"  anthropic/claude-opus-5-5  1 call  in 1.0k  out 100  $0.0060",
			"  total  1 call  in 1.0k  out 100  $0.0060",
			"All projects, last 30 days",
			"  anthropic/claude-opus-5-5  1 call  in 1.0k  out 100  $0.0060",
			"  total  1 call  in 1.0k  out 100  $0.0060",
		]);
	});
});

describe("cost month files (spec 0023 AC-9)", () => {
	test("the months covering the last 30 days", () => {
		expect(monthFiles("/c", NOW)).toEqual([
			"/c/2026-11.jsonl",
			"/c/2026-12.jsonl",
		]);
		expect(monthFiles("/c", Date.parse("2026-01-10T00:00:00.000Z"))).toEqual([
			"/c/2025-12.jsonl",
			"/c/2026-01.jsonl",
		]);
	});
});
