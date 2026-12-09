import { describe, expect, test } from "bun:test";
import type { EffortLevel } from "@pk/schema";
import { effortSupport, MODEL_CATALOG, modelInfo } from "./catalog.ts";
import { effortBudget, resolveEffort } from "./effort.ts";

const levels = (...l: EffortLevel[]) => ({ levels: l });

describe("resolveEffort (spec 0045 AC-5)", () => {
	test("no wanted level or no support gives no effort", () => {
		expect(resolveEffort(undefined, levels("low", "high"))).toEqual({
			moved: false,
		});
		expect(resolveEffort("high", undefined)).toEqual({ moved: false });
		expect(resolveEffort("high", levels())).toEqual({ moved: false });
	});
	test("a supported level is kept", () => {
		expect(resolveEffort("xhigh", levels("low", "xhigh"))).toEqual({
			level: "xhigh",
			moved: false,
		});
	});
	test("goes to the nearest level below first, else above", () => {
		expect(
			resolveEffort("xhigh", levels("low", "medium", "high", "max")),
		).toEqual({ level: "high", moved: true });
		expect(resolveEffort("low", levels("high", "max"))).toEqual({
			level: "high",
			moved: true,
		});
		expect(resolveEffort("medium", levels("low", "high"))).toEqual({
			level: "low",
			moved: true,
		});
	});
});

describe("effortBudget (spec 0045 budget rule)", () => {
	test("a share of the output limit", () => {
		expect(effortBudget("low", 64_000)).toBe(12_800);
		expect(effortBudget("max", 64_000)).toBe(60_800);
	});
	test("at least 1,024 and below the limit", () => {
		expect(effortBudget("low", 3_000)).toBe(1_024);
		expect(effortBudget("max", 2_048)).toBe(1_945);
		expect(effortBudget("max", 2_048)).toBeLessThan(2_048);
	});
	test("no budget when the limit is unknown or under 2,048", () => {
		expect(effortBudget("high", 1_500)).toBeUndefined();
		expect(effortBudget("high", undefined)).toBeUndefined();
	});
});

describe("effort support (spec 0045 AC-2, AC-3)", () => {
	const opus = { provider: "anthropic", model: "claude-opus-5-5" };
	test("every Claude catalog entry records effort", () => {
		for (const entry of Object.values(MODEL_CATALOG.anthropic ?? {})) {
			expect(entry.effort?.levels.length ?? 0).toBeGreaterThan(0);
		}
	});
	test("the catalog gives Opus 5.5 all five levels, default medium", () => {
		expect(modelInfo(opus).effort).toEqual({
			levels: ["low", "medium", "high", "xhigh", "max"],
			default: "medium",
			source: "catalog",
		});
	});
	test("Sonnet 4.6 has no xhigh; Haiku 4.5 has no default", () => {
		expect(
			modelInfo({ provider: "anthropic", model: "claude-sonnet-4-6" }).effort
				?.levels,
		).toEqual(["low", "medium", "high", "max"]);
		expect(
			modelInfo({ provider: "anthropic", model: "claude-haiku-4-5" }).effort
				?.default,
		).toBeUndefined();
	});
	test("a settings override beats the catalog; empty levels turns it off", () => {
		expect(
			effortSupport(opus, {
				"anthropic/claude-opus-5-5": { effort: { levels: ["low", "high"] } },
			}),
		).toEqual({ levels: ["low", "high"], source: "settings" });
		expect(
			modelInfo(opus, {
				"anthropic/claude-opus-5-5": { effort: { levels: [] } },
			}).effort,
		).toBeUndefined();
	});
	test("the live list is used only without settings or catalog facts", () => {
		const ref = { provider: "openrouter", model: "x/y" };
		expect(
			modelInfo(ref, undefined, { levels: ["low", "medium", "high"] }).effort,
		).toEqual({ levels: ["low", "medium", "high"], source: "live" });
		expect(modelInfo(opus, undefined, { levels: ["low"] }).effort?.source).toBe(
			"catalog",
		);
	});
	test("an unknown model has no support", () => {
		expect(
			modelInfo({ provider: "ollama", model: "qwen3" }).effort,
		).toBeUndefined();
	});
	test("openrouter anthropic/<id> finds the catalog effort", () => {
		expect(
			modelInfo({ provider: "openrouter", model: "anthropic/claude-opus-5-5" })
				.effort?.default,
		).toBe("medium");
	});
});
