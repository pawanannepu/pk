import { describe, expect, test } from "bun:test";
import { PK_BADGE, PK_BADGE_COLS } from "./logo.ts";

describe("pk badge", () => {
	test("a rounded ring the width of ` pk ` plus its sides", () => {
		expect([...PK_BADGE.top]).toHaveLength(PK_BADGE_COLS);
		expect([...PK_BADGE.bottom]).toHaveLength(PK_BADGE_COLS);
		expect([...`${PK_BADGE.side} pk ${PK_BADGE.side}`]).toHaveLength(
			PK_BADGE_COLS,
		);
		expect(PK_BADGE.top.startsWith("╭")).toBe(true);
		expect(PK_BADGE.bottom.endsWith("╯")).toBe(true);
	});
});
