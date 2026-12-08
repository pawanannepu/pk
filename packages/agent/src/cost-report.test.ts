import { describe, expect, test } from "bun:test";
import type { CostCall } from "@pk/schema";
import { startSession, textStep } from "./test-support.ts";

describe("session cost report (spec 0021 AC-2)", () => {
	test("every call is tallied by model, kept across clear, and handed to onUsage", async () => {
		const seen: CostCall[] = [];
		const h = startSession([textStep("a"), textStep("b")], {
			onUsage: (call) => {
				seen.push(call);
				throw new Error("ledger down");
			},
		});
		h.session.submit("one");
		await h.turns(1);
		expect(h.session.clear()).toBe(true);
		h.session.submit("two");
		await h.turns(1);
		const report = h.session.costReport();
		expect(report.rows.map((r) => [r.label, r.calls])).toEqual([
			["fake/fake", 2],
		]);
		expect(report.total.usage.inputTokens).toBe(20);
		expect(report.total.cost).toEqual({ knownMicroUsd: 0, unknownCalls: 2 });
		expect(seen.length).toBe(2);
		expect(seen[0]?.model).toEqual({ provider: "fake", model: "fake" });
	});
});
