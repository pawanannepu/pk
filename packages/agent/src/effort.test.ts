import { describe, expect, test } from "bun:test";
import type { ModelInfo } from "@pk/provider";
import { createFakeProvider } from "@pk/provider";
import {
	callEvents,
	startSession,
	textStep,
	toolStep,
} from "./test-support.ts";

const info = (levels?: ModelInfo["effort"]): ModelInfo => ({
	contextWindow: 100_000,
	maxOutput: 8_000,
	tools: true,
	images: false,
	known: true,
	...(levels === undefined ? {} : { effort: levels }),
});

const ALL = info({
	levels: ["low", "medium", "high", "xhigh", "max"],
	default: "medium",
	source: "catalog",
});
const NO_XHIGH = info({
	levels: ["low", "medium", "high", "max"],
	default: "high",
	source: "catalog",
});

describe("session effort (spec 0045)", () => {
	test("with no choice, requests carry no effort and no event is sent (AC-1, AC-6)", async () => {
		const h = startSession([textStep("hi")], { modelInfo: ALL });
		h.session.submit("go");
		await h.turns(1);
		expect(h.fake.requests()[0]).not.toHaveProperty("effort");
		expect(h.types()).not.toContain("effort_change");
		expect(h.session.effort.level).toBeUndefined();
	});

	test("a saved or flag level is sent on main requests (AC-6)", async () => {
		const h = startSession([textStep("hi")], {
			modelInfo: ALL,
			effortFor: () => ({ level: "high", scope: "saved" }),
		});
		const change = await h.until("effort_change");
		expect(change).toMatchObject({ effort: "high", scope: "saved" });
		h.session.submit("go");
		await h.turns(1);
		expect(h.fake.requests()[0]?.effort).toBe("high");
	});

	test("a pick in this run beats the flag; default clears it (AC-6, AC-7)", async () => {
		const h = startSession([textStep("a"), textStep("b")], {
			modelInfo: ALL,
			effortFor: () => ({ level: "low", scope: "run" }),
		});
		expect(h.session.setEffort("max", "session")).toBe(true);
		h.session.submit("one");
		await h.turns(1);
		expect(h.fake.requests()[0]?.effort).toBe("max");
		h.session.setEffort(undefined, "default");
		const last = h.events.filter((e) => e.type === "effort_change").at(-1);
		h.session.submit("two");
		await h.turns(1);
		expect(h.fake.requests()[1]).not.toHaveProperty("effort");
		expect(
			h.events.filter((e) => e.type === "effort_change").at(-1),
		).toMatchObject({ scope: "default" });
		expect(last).toBeDefined();
	});

	test("a clamp is announced once and the level moves down (AC-5, AC-8)", async () => {
		const h = startSession([textStep("a"), textStep("b")], {
			modelInfo: NO_XHIGH,
			effortFor: () => ({ level: "xhigh", scope: "saved" }),
		});
		h.session.submit("one");
		await h.turns(1);
		h.session.setEffort("xhigh", "session");
		h.session.submit("two");
		await h.turns(1);
		expect(h.fake.requests()[0]?.effort).toBe("high");
		const notices = h.events.filter(
			(e) => e.type === "notice" && e.code === "agent.effort_adjusted",
		);
		expect(notices.length).toBe(1);
		expect(notices[0]).toMatchObject({
			text: "fake/fake doesn't support xhigh; using high.",
		});
	});

	test("a model with no support sends nothing and says so (AC-8)", async () => {
		const h = startSession([textStep("a")], {
			modelInfo: info(),
			effortFor: () => ({ level: "high", scope: "run" }),
		});
		h.session.submit("go");
		await h.turns(1);
		expect(h.fake.requests()[0]).not.toHaveProperty("effort");
		expect(
			h.events.some(
				(e) =>
					e.type === "notice" &&
					e.text ===
						"fake/fake doesn't support effort levels; using its default.",
			),
		).toBe(true);
	});

	test("a change during a turn only affects the next request (AC-7)", async () => {
		const h = startSession(
			[
				toolStep(callEvents(1, "read_file", { path: "hello.txt" })),
				textStep("done"),
			],
			{ modelInfo: ALL, files: { "hello.txt": "hi" } },
		);
		h.session.submit("go");
		await h.until("tool_call_start");
		expect(h.session.setEffort("high", "saved")).toBe(true);
		await h.turns(1);
		expect(h.fake.requests()[0]).not.toHaveProperty("effort");
		expect(h.fake.requests()[1]?.effort).toBe("high");
	});

	test("switching the main model resolves again and announces it (AC-7)", async () => {
		const other = createFakeProvider({
			script: { v: 1, steps: [textStep("m2")] },
			sleep: async () => {},
		});
		const h = startSession([], {
			modelInfo: ALL,
			effortFor: () => ({ level: "xhigh", scope: "run" }),
			resolveModel: () => ({ provider: other, info: NO_XHIGH }),
		});
		await h.until("effort_change");
		h.session.setModel("main", { provider: "o", model: "m2" });
		const change = await h.until("effort_change");
		expect(change).toMatchObject({
			effort: "high",
			model: { provider: "o", model: "m2" },
		});
		h.session.submit("go");
		await h.turns(1);
		expect(other.requests()[0]?.effort).toBe("high");
		expect(h.session.effort.support?.levels).toEqual([
			"low",
			"medium",
			"high",
			"max",
		]);
	});

	test("support that arrives after start (a live list) counts without a restart (AC-2, AC-3)", async () => {
		let live: ModelInfo = info();
		const h = startSession([textStep("a"), textStep("b")], {
			modelInfo: info(),
			priceInfo: () => live,
			effortFor: () => ({ level: "high", scope: "saved" }),
		});
		expect(h.session.effort.support).toBeUndefined();
		h.session.submit("one");
		await h.turns(1);
		expect(h.fake.requests()[0]).not.toHaveProperty("effort");
		live = info({ levels: ["low", "medium", "high"], source: "live" });
		expect(h.session.effort.support?.levels).toEqual(["low", "medium", "high"]);
		expect(h.session.effort.level).toBe("high");
		h.session.submit("two");
		await h.turns(1);
		expect(h.fake.requests()[1]?.effort).toBe("high");
		expect(
			h.events.filter((e) => e.type === "effort_change").at(-1),
		).toMatchObject({ effort: "high", scope: "saved" });
	});
});
