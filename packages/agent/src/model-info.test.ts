import { describe, expect, test } from "bun:test";
import { modelInfo } from "@pk/provider";
import { startSession, textStep } from "./test-support.ts";

// Spec 0018 AC-6: the model facts set the output limit, price usage and fill the context window.
describe("model facts in the session (spec 0018 AC-6)", () => {
	test("without facts, costs are unknown and no output limit is sent", async () => {
		const h = startSession([textStep("hi")]);
		h.session.submit("hello");
		const usage = await h.until("usage");
		await h.turns(1);
		expect(usage.cost).toEqual({ source: "unknown" });
		expect(h.fake.requests()[0]?.maxOutputTokens).toBeUndefined();
		expect(h.session.contextReport().contextWindow).toBeUndefined();
	});

	test("with prices, usage is priced from the catalog", async () => {
		const h = startSession([textStep("hi")], {
			modelInfo: {
				contextWindow: 200_000,
				maxOutput: 4_000,
				tools: true,
				images: false,
				prices: { input: 1_000, output: 2_000 },
				known: true,
			},
		});
		h.session.submit("hello");
		const usage = await h.until("usage");
		await h.turns(1);
		// 10 input tokens at $1000/M plus 5 output tokens at $2000/M is $0.02.
		expect(usage.cost).toEqual({ source: "catalog", microUsd: 20_000 });
		expect(h.fake.requests()[0]?.maxOutputTokens).toBe(4_000);
		expect(h.session.contextReport().contextWindow).toBe(200_000);
	});

	test("defaults have no prices, so cost stays unknown", async () => {
		const h = startSession([textStep("hi")], {
			modelInfo: modelInfo({ provider: "openai", model: "unknown" }),
		});
		h.session.submit("hello");
		const usage = await h.until("usage");
		await h.turns(1);
		expect(usage.cost).toEqual({ source: "unknown" });
		expect(h.fake.requests()[0]?.maxOutputTokens).toBe(8_192);
	});
});
