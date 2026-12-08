import { describe, expect, test } from "bun:test";
import { editFileTool } from "./edit-file.ts";
import { createMemoryFileSystem, type MemoryFileSystem } from "./memory-fs.ts";
import { readFileTool } from "./read-file.ts";
import type { FileStamp, Tool, ToolContext, ToolOutcome } from "./tool.ts";
import { writeFileTool } from "./write-file.ts";

const ROOT = "/p";

/** Runs tools against one memory file system, folding stamps into a ledger like the loop does. */
function harness(files: Record<string, string | Uint8Array>) {
	const fs: MemoryFileSystem = createMemoryFileSystem(ROOT, files);
	let ledger = new Map<string, FileStamp>();
	const run = async (tool: Tool, input: Record<string, unknown>) => {
		const ctx: ToolContext = {
			signal: new AbortController().signal,
			projectRoot: ROOT,
			fs,
			ledger,
		};
		const v = tool.validate(input as never);
		if (!v.ok) return v.outcome;
		let out: ToolOutcome;
		try {
			out = await tool.execute(v.input, ctx);
		} catch (error) {
			return {
				content: [{ type: "text" as const, text: (error as Error).message }],
				isError: true,
				code: (error as { code?: string }).code,
			};
		}
		if (!out.isError) {
			ledger = new Map([
				...ledger,
				...(out.stamps ?? []).map((s) => [s.path, s] as const),
			]);
		}
		return out;
	};
	return { fs, run };
}

const textOf = (o: { content: readonly { type: string; text?: string }[] }) =>
	o.content.map((c) => c.text ?? "").join("");

describe("write_file", () => {
	test("creates a new file in a new folder without a read (AC-1, AC-6)", async () => {
		const h = harness({});
		const out = await h.run(writeFileTool, {
			path: "src/new/a.ts",
			content: "x\ny\n",
		});
		expect(textOf(out)).toBe("Created src/new/a.ts (2 lines).");
		expect(h.fs.text("/p/src/new/a.ts")).toBe("x\ny\n");
		const details = (out as ToolOutcome).details;
		expect(details?.files).toEqual([
			{ path: "src/new/a.ts", action: "write", added: 2, removed: 0 },
		]);
		expect(
			details?.diff?.startsWith("--- /dev/null\n+++ b/src/new/a.ts\n"),
		).toBe(true);
	});

	test("overwriting an unread file is refused (AC-1)", async () => {
		const h = harness({ "a.txt": "old\n" });
		const out = await h.run(writeFileTool, { path: "a.txt", content: "new\n" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toBe(
			"a.txt has not been read in this session. Call read_file on it first, then try again.",
		);
		expect(h.fs.text("/p/a.txt")).toBe("old\n");
	});

	test("overwrite after a read reports counts and keeps CRLF (AC-5, AC-7)", async () => {
		const h = harness({ "a.txt": "one\r\ntwo\r\n" });
		await h.run(readFileTool, { path: "a.txt" });
		const out = await h.run(writeFileTool, {
			path: "a.txt",
			content: "one\nTWO\nthree\n",
		});
		expect(textOf(out)).toBe("Wrote a.txt (3 lines, +2 -1).");
		expect(h.fs.text("/p/a.txt")).toBe("one\r\nTWO\r\nthree\r\n");
	});

	test("outside the project works once allowed, and the target is the path as given (spec 0009)", async () => {
		const h = harness({});
		const out = await h.run(writeFileTool, { path: "../x.txt", content: "" });
		expect(textOf(out)).toBe("Created /x.txt (0 lines).");
		const v = writeFileTool.validate({ path: "../x.txt", content: "" });
		expect(v.ok && writeFileTool.permissionTarget(v.input)).toEqual({
			type: "path",
			path: "../x.txt",
		});
	});
});

describe("edit_file", () => {
	test("edits after a partial read, and again from the returned stamp (AC-2, AC-6)", async () => {
		const h = harness({ "a.ts": "const a = 1;\nconst b = 2;\nconst c = 3;\n" });
		await h.run(readFileTool, { path: "a.ts", limit: 1 });
		const first = await h.run(editFileTool, {
			path: "a.ts",
			old_string: "const b = 2;",
			new_string: "const b = 20;",
		});
		expect(textOf(first)).toBe("Edited a.ts: replaced 1 occurrence, +1 -1.");
		expect((first as ToolOutcome).details?.diff).toContain(
			"-const b = 2;\n+const b = 20;",
		);
		const second = await h.run(editFileTool, {
			path: "a.ts",
			old_string: "const c = 3;",
			new_string: "",
		});
		expect(second.isError).toBe(false);
		expect(h.fs.text("/p/a.ts")).toBe("const a = 1;\nconst b = 20;\n\n");
	});

	test("unread and missing files are refused (AC-2)", async () => {
		const h = harness({ "a.ts": "x" });
		const unread = await h.run(editFileTool, {
			path: "a.ts",
			old_string: "x",
			new_string: "y",
		});
		expect(textOf(unread)).toContain("has not been read");
		const missing = await h.run(editFileTool, {
			path: "b.ts",
			old_string: "x",
			new_string: "y",
		});
		expect(textOf(missing)).toBe(
			"b.ts does not exist. Use write_file to create a new file.",
		);
	});

	test("a file changed on disk since the read is refused (AC-3)", async () => {
		const h = harness({ "a.ts": "x\n" });
		await h.run(readFileTool, { path: "a.ts" });
		h.fs.touch("/p/a.ts", "x\nmine\n");
		const out = await h.run(editFileTool, {
			path: "a.ts",
			old_string: "x",
			new_string: "y",
		});
		expect(textOf(out)).toBe(
			"a.ts changed on disk since it was last read. Call read_file on it again before changing it.",
		);
		expect(h.fs.text("/p/a.ts")).toBe("x\nmine\n");
	});

	test("zero, several and replace_all matches (AC-4)", async () => {
		const h = harness({ "a.ts": "foo foo foo\n" });
		await h.run(readFileTool, { path: "a.ts" });
		expect(
			textOf(
				await h.run(editFileTool, {
					path: "a.ts",
					old_string: "bar",
					new_string: "x",
				}),
			),
		).toBe(
			"old_string was not found in a.ts. Read the file again and copy the text exactly, including whitespace.",
		);
		expect(
			textOf(
				await h.run(editFileTool, {
					path: "a.ts",
					old_string: "foo",
					new_string: "x",
				}),
			),
		).toBe(
			"old_string appears 3 times in a.ts. Add more surrounding lines so it matches once, or set replace_all to true.",
		);
		expect(
			textOf(
				await h.run(editFileTool, {
					path: "a.ts",
					old_string: "foo",
					new_string: "foo",
				}),
			),
		).toContain("nothing to change");
		const all = await h.run(editFileTool, {
			path: "a.ts",
			old_string: "foo",
			new_string: "$&",
			replace_all: true,
		});
		expect(textOf(all)).toBe("Edited a.ts: replaced 3 occurrences, +1 -1.");
		expect(h.fs.text("/p/a.ts")).toBe("$& $& $&\n");
		const empty = await h.run(editFileTool, {
			path: "a.ts",
			old_string: "",
			new_string: "x",
		});
		expect(textOf(empty)).toContain("Invalid input for edit_file");
	});

	test("CRLF and BOM survive a multi line edit (AC-5)", async () => {
		const h = harness({ "w.txt": "﻿a\r\nb\r\nc\r\n" });
		await h.run(readFileTool, { path: "w.txt" });
		const out = await h.run(editFileTool, {
			path: "w.txt",
			old_string: "a\nb",
			new_string: "A\nB\nB2",
		});
		expect(out.isError).toBe(false);
		expect(h.fs.text("/p/w.txt")).toBe("﻿A\r\nB\r\nB2\r\nc\r\n");
	});

	test("binary files and folders are refused (AC-9)", async () => {
		const h = harness({ "bin.dat": new Uint8Array([1, 0, 2]), "d/x": "" });
		await h.run(readFileTool, { path: "bin.dat" });
		const stampless = await h.run(editFileTool, {
			path: "bin.dat",
			old_string: "a",
			new_string: "b",
		});
		expect(stampless.isError).toBe(true);
		const dir = await h.run(editFileTool, {
			path: "d",
			old_string: "a",
			new_string: "b",
		});
		expect(textOf(dir)).toBe("d is a directory, not a file.");
	});
});
