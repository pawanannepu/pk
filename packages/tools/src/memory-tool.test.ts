import { describe, expect, test } from "bun:test";
import {
	type MemoryNote,
	type MemoryStore,
	memoryTool,
	noteText,
	parseNote,
} from "./memory-tool.ts";

const memoryStore = (): MemoryStore & { notes: Map<string, MemoryNote> } => {
	const notes = new Map<string, MemoryNote>();
	return {
		notes,
		list: async () => [...notes.values()].map(({ body: _b, ...h }) => h),
		read: async (name) => notes.get(name),
		save: async (note) => {
			notes.set(note.name, { ...note, updatedAt: "2026-12-09T10:00:00.000Z" });
		},
		forget: async (name) => notes.delete(name),
	};
};

const ctx = {
	signal: new AbortController().signal,
	projectRoot: "/p",
	fs: {} as never,
	ledger: new Map(),
};

const text = (outcome: {
	content: readonly { type: string; text?: string }[];
}) => outcome.content.map((b) => b.text ?? "").join("");

describe("memory tool", () => {
	test("save, list, read and forget a note", async () => {
		const store = memoryStore();
		const tool = memoryTool(store);
		const run = async (input: Record<string, unknown>) => {
			const v = tool.validate(input as never);
			if (!v.ok) throw new Error(text(v.outcome));
			return tool.execute(v.input, ctx);
		};
		expect(text(await run({ action: "list" }))).toBe("No notes saved yet.");
		await run({
			action: "save",
			name: "test-command",
			description: "how to run the tests",
			content: "bun run check",
		});
		expect(store.notes.get("test-command")?.scope).toBe("project");
		expect(text(await run({ action: "list" }))).toContain(
			"test-command (project",
		);
		expect(text(await run({ action: "read", name: "test-command" }))).toContain(
			"bun run check",
		);
		expect(text(await run({ action: "forget", name: "test-command" }))).toBe(
			"Forgot note test-command.",
		);
		await expect(run({ action: "read", name: "test-command" })).rejects.toThrow(
			"No note named",
		);
	});

	test("bad names never validate, and the tool runs in every mode", () => {
		const tool = memoryTool(memoryStore());
		expect(
			tool.validate({ action: "read", name: "Bad Name" } as never).ok,
		).toBe(false);
		expect(tool.definition.kind).toBe("read");
	});

	test("note files round trip; broken front matter is skipped", () => {
		const note: MemoryNote = {
			name: "prefers-bun",
			description: "the user wants bun, not npm",
			scope: "user",
			updatedAt: "2026-12-09T10:00:00.000Z",
			body: "Use bun for every script.",
		};
		expect(parseNote(noteText(note), "user")).toEqual(note);
		expect(parseNote("no front matter", "project")).toBeUndefined();
		expect(parseNote("---\nname: Bad Name\n---\nx", "project")).toBeUndefined();
	});
});
