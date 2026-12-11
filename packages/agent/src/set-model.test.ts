import { describe, expect, test } from "bun:test";
import { createFakeProvider, ProviderError } from "@pk/provider";
import { startSession, textStep } from "./test-support.ts";

const second = { provider: "other", model: "m2" };

describe("setModel (spec 0020)", () => {
	test("switching keeps the history and the next request goes to the new provider (AC-1, AC-2)", async () => {
		const other = createFakeProvider({
			script: { v: 1, steps: [textStep("from m2")] },
			sleep: async () => {},
		});
		const h = startSession([textStep("from fake")], {
			resolveModel: () => ({
				provider: other,
				info: {
					contextWindow: 64_000,
					maxOutput: 2_000,
					tools: true,
					images: false,
					known: true,
				},
			}),
		});
		h.session.submit("one");
		await h.turns(1);
		expect(h.session.setModel("main", second)).toBe(true);
		const change = await h.until("model_change");
		expect(change).toMatchObject({
			role: "main",
			model: second,
			contextWindow: 64_000,
		});
		h.session.submit("two");
		await h.turns(1);
		const sent = other.requests()[0];
		expect(sent?.model).toEqual(second);
		expect(sent?.maxOutputTokens).toBe(2_000);
		expect(sent?.messages.length).toBe(3);
		expect(h.session.models.main).toEqual(second);
		expect(h.session.contextReport().model).toEqual(second);
		const last = h.session.conversation.at(-1);
		expect(last?.role === "assistant" ? last.model : undefined).toEqual(second);
	});

	test("a stand in window is never announced as the model's", async () => {
		const other = createFakeProvider({
			script: { v: 1, steps: [] },
			sleep: async () => {},
		});
		const h = startSession([], {
			resolveModel: () => ({
				provider: other,
				info: {
					contextWindow: 128_000,
					maxOutput: 8_192,
					tools: true,
					images: false,
					known: false,
				},
			}),
		});
		expect(h.session.setModel("main", second)).toBe(true);
		const change = await h.until("model_change");
		expect(change).not.toHaveProperty("contextWindow");
		expect(h.session.contextReport()).not.toHaveProperty("contextWindow");
	});

	test("a real window that arrives after start is used and announced before the next call", async () => {
		const unknown = {
			contextWindow: 128_000,
			maxOutput: 8_192,
			tools: true,
			images: false,
			known: false,
		};
		let fresh = unknown;
		const h = startSession([textStep("a"), textStep("b")], {
			modelInfo: unknown,
			priceInfo: () => fresh,
		});
		h.session.submit("one");
		await h.turns(1);
		expect(h.types()).not.toContain("model_change");
		fresh = { ...unknown, contextWindow: 400_000, known: true };
		h.session.submit("two");
		await h.turns(1);
		const change = h.events.find((e) => e.type === "model_change");
		expect(change).toMatchObject({
			role: "main",
			model: { provider: "fake", model: "fake" },
			contextWindow: 400_000,
		});
		expect(h.session.contextReport().contextWindow).toBe(400_000);
		expect(h.events.filter((e) => e.type === "model_change").length).toBe(1);
	});

	test("a model without tool calling is sent no tools (AC-3)", async () => {
		const other = createFakeProvider({
			script: { v: 1, steps: [textStep("ok")] },
			sleep: async () => {},
		});
		const h = startSession([], {
			resolveModel: () => ({
				provider: other,
				info: {
					contextWindow: 8_000,
					maxOutput: 1_000,
					tools: false,
					images: false,
					known: true,
				},
			}),
		});
		expect(h.session.setModel("main", second)).toBe(true);
		h.session.submit("hi");
		await h.turns(1);
		expect(other.requests()[0]?.tools).toEqual([]);
	});

	test("refused while running, without a resolver, and after close; resolver errors throw", async () => {
		const plain = startSession([textStep("x")]);
		expect(plain.session.setModel("main", second)).toBe(false);
		plain.session.submit("hi");
		expect(plain.session.setModel("summarize", second)).toBe(false);
		await plain.turns(1);
		expect(plain.session.setModel("summarize", second)).toBe(true);
		expect(plain.session.models).toEqual({
			main: { provider: "fake", model: "fake" },
			summarize: second,
		});

		const failing = startSession([], {
			resolveModel: () => {
				throw new ProviderError({
					code: "provider.unknown_provider",
					message: "No provider",
					providerId: "other",
				});
			},
		});
		expect(() => failing.session.setModel("main", second)).toThrow(
			"No provider",
		);
		expect(failing.session.models.main).toEqual({
			provider: "fake",
			model: "fake",
		});
		await failing.session.close();
		expect(failing.session.setModel("summarize", second)).toBe(false);
	});
});
