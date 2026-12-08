import { describe, expect, test } from "bun:test";
import { costBreakdown } from "./cost.ts";
import { Usage } from "./provider.ts";

const usage = (input: number, output: number) =>
	Usage.parse({ inputTokens: input, outputTokens: output });
const a = { provider: "anthropic", model: "claude-opus-5-5" };
const b = { provider: "openrouter", model: "x/y" };

describe("costBreakdown (spec 0021 AC-1)", () => {
	test("groups by model in first seen order and keeps unknown separate", () => {
		const report = costBreakdown([
			{
				model: a,
				usage: usage(10, 1),
				cost: { source: "catalog", microUsd: 100 },
			},
			{
				model: b,
				usage: usage(5, 5),
				cost: { source: "provider", microUsd: 7 },
			},
			{ model: a, usage: usage(1, 1), cost: { source: "unknown" } },
		]);
		expect(report.rows.map((r) => r.label)).toEqual([
			"anthropic/claude-opus-5-5",
			"openrouter/x/y",
		]);
		expect(report.rows[0]).toMatchObject({
			calls: 2,
			cost: { knownMicroUsd: 100, unknownCalls: 1 },
		});
		expect(report.rows[0]?.usage.inputTokens).toBe(11);
		expect(report.total).toMatchObject({
			label: "total",
			calls: 3,
			cost: { knownMicroUsd: 107, unknownCalls: 1 },
		});
	});

	test("no calls gives no rows and a zero total", () => {
		const report = costBreakdown([]);
		expect(report.rows).toEqual([]);
		expect(report.total.calls).toBe(0);
	});
});
