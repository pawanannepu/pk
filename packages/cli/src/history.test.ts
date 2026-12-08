import { describe, expect, test } from "bun:test";
import { silentLogger as silent } from "@pk/env";
import { createHistory, parseHistory } from "./history.ts";

const line = (projectRoot: string, text: string) =>
	JSON.stringify({ v: 1, at: "2026-12-08T10:00:00.000Z", projectRoot, text });

describe("parseHistory (spec 0014 AC-3)", () => {
	test("keeps this project's entries, oldest first; skips bad lines and repeats", () => {
		const text = [
			line("/p", "one"),
			"not json",
			line("/other", "elsewhere"),
			JSON.stringify({ v: 2, text: "wrong shape" }),
			line("/p", "two"),
			line("/p", "two"),
			line("/p", "three"),
			"",
		].join("\n");
		expect(parseHistory(text, "/p")).toEqual(["one", "two", "three"]);
		expect(parseHistory(text, "/p", 2)).toEqual(["two", "three"]);
	});
});

describe("createHistory (spec 0014 AC-2)", () => {
	test("appends redacted entries in order, once per repeat, and survives a failed write", async () => {
		const written: unknown[] = [];
		const warnings: string[] = [];
		let calls = 0;
		const history = await createHistory({
			path: "/state/history.jsonl",
			projectRoot: "/p",
			read: async () => line("/p", "old"),
			append: async (_path, record) => {
				calls += 1;
				if (calls === 2) throw new Error("disk full");
				written.push(record);
			},
			now: () => new Date("2026-12-08T10:00:00.000Z"),
			logger: { ...silent, warn: (msg: string) => warnings.push(msg) },
		});
		expect(history.entries).toEqual(["old"]);
		history.append("old");
		history.append("  key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789  ");
		history.append("next");
		history.append("next");
		history.append("after");
		await new Promise((r) => setTimeout(r, 10));
		expect(written).toHaveLength(2);
		const first = JSON.stringify(written[0]);
		expect(first).not.toContain("abcdefghijklmnopqrstuvwxyz");
		expect(first).toContain('"projectRoot":"/p"');
		expect(JSON.stringify(written[1])).toContain('"text":"after"');
		expect(warnings).toEqual(["history could not be written"]);
	});

	test("a missing file is an empty history", async () => {
		const history = await createHistory({
			path: "/nope",
			projectRoot: "/p",
			read: async () => undefined,
			now: () => new Date(),
			logger: silent,
		});
		expect(history.entries).toEqual([]);
	});
});
