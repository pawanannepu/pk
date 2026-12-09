import { describe, expect, test } from "bun:test";
import { layoutFor } from "./layout.ts";
import { fitActivity, fitStacked } from "./rail-fit.ts";

describe("layoutFor (spec 0003 AC-6)", () => {
	const at = (width: number, height = 40, railsHidden = false) =>
		layoutFor({ width, height, railsHidden });
	test("width boundaries", () => {
		expect(at(59)).toMatchObject({
			tooSmall: true,
			left: false,
			right: false,
			centerWidth: 59,
		});
		expect(at(60)).toMatchObject({
			tooSmall: false,
			left: false,
			right: false,
			centerWidth: 60,
		});
		expect(at(99)).toMatchObject({
			left: false,
			right: false,
			centerWidth: 99,
		});
		expect(at(100)).toMatchObject({
			left: false,
			right: true,
			centerWidth: 69,
		});
		expect(at(139)).toMatchObject({
			left: false,
			right: true,
			centerWidth: 108,
		});
		expect(at(140)).toMatchObject({ left: true, right: true, centerWidth: 78 });
	});
	test("height boundaries", () => {
		expect(at(140, 15).tooSmall).toBe(true);
		expect(at(140, 16).tooSmall).toBe(false);
	});
	test("railsHidden removes both rails at any width", () => {
		expect(at(200, 40, true)).toMatchObject({
			left: false,
			right: false,
			centerWidth: 200,
		});
	});
});

describe("rail fitting (spec 0003 AC-10)", () => {
	const left = [
		{ name: "SESSION", rows: 3 },
		{ name: "CONTEXT", rows: 2 },
		{ name: "PLAN", rows: 8 },
		{ name: "FILES", rows: 8 },
	];
	test("everything fits when there is room", () => {
		expect(fitStacked(left, 37).map((p) => p.rows)).toEqual([3, 2, 8, 8]);
	});
	test("panels drop from the bottom up: FILES, then PLAN", () => {
		expect(fitStacked(left, 20).map((p) => p.name)).toEqual([
			"SESSION",
			"CONTEXT",
			"PLAN",
		]);
		expect(fitStacked(left, 11).map((p) => p.name)).toEqual([
			"SESSION",
			"CONTEXT",
		]);
	});
	test("a panel needs its title row and one content row", () => {
		expect(fitStacked(left, 12).map((p) => `${p.name}:${p.rows}`)).toEqual([
			"SESSION:3",
			"CONTEXT:2",
			"PLAN:1",
		]);
		expect(fitStacked(left, 4).map((p) => `${p.name}:${p.rows}`)).toEqual([
			"SESSION:2",
		]);
	});
	test("the right rail drops COST, then TOKENS, and ACTIVITY takes the rest", () => {
		expect(fitActivity(37, 1, 2)).toEqual({
			activity: 28,
			tokens: true,
			cost: true,
		});
		expect(fitActivity(9, 1, 2)).toEqual({
			activity: 4,
			tokens: true,
			cost: false,
		});
		expect(fitActivity(5, 1, 2)).toEqual({
			activity: 3,
			tokens: false,
			cost: false,
		});
	});
});

describe("rail fitting at tiny heights (spec 0003 AC-10)", () => {
	const left = [
		{ name: "SESSION", rows: 3 },
		{ name: "CONTEXT", rows: 2 },
	];
	test("no panel draws when only its frame fits, and an empty list stays empty", () => {
		expect(fitStacked(left, 0)).toEqual([]);
		expect(fitStacked(left, 2)).toEqual([]);
		expect(fitStacked(left, 3)).toEqual([{ name: "SESSION", rows: 1 }]);
		expect(fitStacked([], 40)).toEqual([]);
	});
	test("the right rail keeps COST down to one ACTIVITY row, then TOKENS, then ACTIVITY never goes negative", () => {
		expect(fitActivity(10, 1, 2)).toEqual({
			activity: 1,
			tokens: true,
			cost: true,
		});
		expect(fitActivity(6, 1, 2)).toEqual({
			activity: 1,
			tokens: true,
			cost: false,
		});
		expect(fitActivity(1, 1, 2)).toEqual({
			activity: 0,
			tokens: false,
			cost: false,
		});
	});
});
