import { describe, expect, test } from "bun:test";
import { TurnId } from "@pk/schema";
import { readFileTool, writeFileTool } from "@pk/tools";
import {
	type JournalEntry,
	planRewind,
	REWIND_NOTE_TEXT,
	trimJournal,
} from "./checkpoints.ts";
import {
	callEvents,
	memoryFs,
	ROOT,
	startSession,
	textStep,
	toolStep,
} from "./test-support.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | undefined) =>
	b === undefined ? undefined : new TextDecoder().decode(b);
const turn = (n: number) =>
	TurnId.parse(`turn_01JDX8Z3QK5V7W9Y0A2B4C6D${String(n).padStart(2, "0")}`);
const entry = (
	n: number,
	path: string,
	before: string | undefined,
	after: string,
): JournalEntry => ({
	turnId: turn(n),
	path,
	before: before === undefined ? undefined : bytes(before),
	after: bytes(after),
});

describe("the rewind plan (AC-2, AC-5)", () => {
	const journal = [
		entry(1, "/p/a", "a0", "a1"),
		entry(2, "/p/a", "a1", "a2"),
		entry(2, "/p/new", undefined, "n1"),
		entry(2, "/p/mine", "m0", "m1"),
	];
	test("earliest before is restored, created files removed, outside changes are conflicts", () => {
		const plan = planRewind(
			journal,
			[{ turnId: turn(2), path: "/p/big" }],
			new Set([turn(2)]),
			new Map([
				["/p/a", bytes("a2")],
				["/p/new", bytes("n1")],
				["/p/mine", bytes("edited by you")],
			]),
		);
		expect(plan.restore.map((r) => [r.path, text(r.data)])).toEqual([
			["/p/a", "a1"],
		]);
		expect(plan.remove).toEqual(["/p/new"]);
		expect(plan.conflicts).toEqual(["/p/mine"]);
		expect(plan.unrecorded).toEqual(["/p/big"]);
		const all = planRewind(
			journal,
			[],
			new Set([turn(1), turn(2)]),
			new Map([["/p/a", bytes("a2")]]),
		);
		expect(all.restore.map((r) => text(r.data))).toEqual(["a0"]);
	});

	test("trim drops whole oldest turns", () => {
		const { kept, dropped } = trimJournal(journal, 12);
		expect(kept.length).toBe(3);
		expect(kept.every((e) => e.turnId === turn(2))).toBe(true);
		expect(dropped).toEqual([{ turnId: turn(1), path: "/p/a" }]);
		const none = trimJournal(journal, 1_000);
		expect(none.dropped).toEqual([]);
	});
});

describe("rewinding a session (AC-1, AC-3, AC-4)", () => {
	const write = (n: number, path: string, content: string) =>
		callEvents(n, "write_file", { path, content });
	const setup = () => {
		const fs = memoryFs({ "keep.txt": "keep" });
		const h = startSession(
			[
				toolStep(write(1, "a.txt", "v1")),
				textStep("made a"),
				toolStep(callEvents(2, "read_file", { path: "a.txt" })),
				toolStep(write(3, "a.txt", "v2")),
				textStep("changed a"),
				textStep("ok"),
			],
			{ tools: [readFileTool, writeFileTool], fs, mode: "accept_edits" },
		);
		return { h, fs };
	};
	const read = async (fs: ReturnType<typeof memoryFs>, path: string) =>
		fs.readFile(`${ROOT}/${path}`).then(
			(b) => text(b),
			() => undefined,
		);

	test("undo to the second prompt restores v1; to the first removes the file; the note reaches the model", async () => {
		const { h, fs } = setup();
		h.session.submit("make a");
		await h.turns(1);
		h.session.submit("change a");
		await h.turns(1);
		expect(await read(fs, "a.txt")).toBe("v2");
		const points = h.session.checkpoints();
		expect(points.map((p) => [p.prompt, p.files])).toEqual([
			["change a", 1],
			["make a", 1],
		]);
		const [second, first] = points;
		if (second === undefined || first === undefined)
			throw new Error("no points");
		expect(await h.session.rewindFiles(second.turnId)).toEqual({
			restored: [`${ROOT}/a.txt`],
			removed: [],
			conflicts: [],
			unrecorded: [],
		});
		expect(await read(fs, "a.txt")).toBe("v1");
		expect(await h.session.rewindFiles(first.turnId)).toMatchObject({
			removed: [`${ROOT}/a.txt`],
		});
		expect(await read(fs, "a.txt")).toBeUndefined();
		expect(h.session.checkpoints()).toEqual([]);
		h.session.submit("next");
		await h.turns(1);
		const last = h.fake.requests().at(-1)?.messages.at(-1);
		expect(
			last?.role === "user" &&
				last.content.some(
					(b) => b.type === "text" && b.text === REWIND_NOTE_TEXT,
				),
		).toBe(true);
	});

	test("a file changed outside pk is left alone; unknown turns are refused", async () => {
		const { h, fs } = setup();
		h.session.submit("make a");
		await h.turns(1);
		await fs.writeFile(`${ROOT}/a.txt`, bytes("yours"));
		const [point] = h.session.checkpoints();
		if (point === undefined) throw new Error("no point");
		expect(await h.session.rewindFiles(point.turnId)).toMatchObject({
			conflicts: [`${ROOT}/a.txt`],
		});
		expect(await read(fs, "a.txt")).toBe("yours");
		expect(await h.session.rewindFiles(turn(99))).toBe(false);
	});
});
