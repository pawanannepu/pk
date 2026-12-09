import { describe, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import {
	agoText,
	EMPTY_TREE,
	parentOf,
	scrollStart,
	toggleDir,
	treeRows,
	withChildren,
} from "./file-tree.ts";
import { expandPasteTokens, pasteToken } from "./paste.ts";
import type { ChatSummary, TuiChats, TuiWorkspace } from "./session.ts";
import { mountTui, pushSession } from "./test-support.tsx";
import { PALETTE } from "./theme.ts";
import { filterPick } from "./ui/command-ui.tsx";
import { collapseLines, cometLine } from "./ui/transcript.tsx";

describe("slash suggestions run on Enter", () => {
	test("Enter on the highlighted suggestion runs it, like Claude Code", async () => {
		const t = await mountTui();
		try {
			await t.setup.mockInput.typeText("/he");
			await t.advance(20);
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(t.frame()).toContain("COMMANDS");
			expect(t.recorded.submits).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("a bare / and Enter runs the first command instead of sending /", async () => {
		const t = await mountTui();
		try {
			await t.setup.mockInput.typeText("/");
			await t.advance(20);
			t.setup.mockInput.pressArrow("down");
			await t.advance(10);
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(t.recorded.submits).toEqual([]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("/clear brings the home screen back", () => {
	test("the transcript empties and the black hole shows again", async () => {
		const session = pushSession();
		const t = await mountTui({ session, width: 100, height: 40 });
		try {
			await t.submit("hello there");
			await t.advance(20);
			expect(t.store.state().hasMessage).toBe(true);
			await t.submit("/clear");
			await t.advance(50);
			const state = t.store.state();
			expect(state.hasMessage).toBe(false);
			expect(state.transcript).toEqual([]);
			expect(t.frame()).not.toContain("hello there");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

const FILES: Readonly<
	Record<string, readonly { name: string; kind: "dir" | "file" }[]>
> = {
	"": [
		{ name: "src", kind: "dir" },
		{ name: "README.md", kind: "file" },
	],
	src: [{ name: "main.ts", kind: "file" }],
};

const workspace: TuiWorkspace = {
	list: async (dir) => FILES[dir] ?? [],
	read: async (path) =>
		path === "src/main.ts" ? "export const answer = 42;\n" : undefined,
};

describe("file explorer (Ctrl+E)", () => {
	test("opens folders, previews a file, and mentions it in the prompt", async () => {
		const t = await mountTui({ width: 160, height: 40, workspace });
		try {
			await t.advance(20);
			expect(t.frame()).toContain("src/");
			expect(t.frame()).toContain("README.md");
			t.setup.mockInput.pressKey("e", { ctrl: true });
			await t.advance(10);
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(t.frame()).toContain("main.ts");
			t.setup.mockInput.pressArrow("down");
			await t.advance(10);
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(t.frame()).toContain("export const answer = 42;");
			await t.setup.mockInput.typeText("@");
			await t.advance(20);
			expect(t.frame()).toContain("@src/main.ts");
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("in a one-rail window, files take the right rail's place and Esc gives it back", async () => {
		const t = await mountTui({
			width: 120,
			height: 40,
			workspace,
			kittyKeyboard: true,
		});
		try {
			await t.advance(20);
			expect(t.frame()).not.toContain("README.md");
			t.setup.mockInput.pressKey("e", { ctrl: true });
			await t.advance(20);
			expect(t.frame()).toContain("README.md");
			expect(t.frame()).not.toContain("Widen the window");
			t.setup.mockInput.pressEscape();
			await t.advance(20);
			expect(t.frame()).not.toContain("README.md");
			expect(t.frame()).toContain("CHATS");
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("chats rail (Ctrl+S)", () => {
	test("lists saved chats and opens one", async () => {
		const opened: string[] = [];
		const saved: readonly ChatSummary[] = [
			{
				id: "ses_new",
				title: "current work",
				lastAt: "2026-11-22T09:59:00.000Z",
				messages: 4,
			},
			{
				id: "ses_old",
				title: "fix the login bug",
				lastAt: "2026-11-21T10:00:00.000Z",
				messages: 12,
			},
		];
		const chats: TuiChats = {
			list: async () => saved,
			current: () => "ses_new",
			open: async (id) => {
				opened.push(id);
			},
		};
		const t = await mountTui({ width: 160, height: 40, chats });
		try {
			await t.advance(20);
			expect(t.frame()).toContain("fix the login bug");
			expect(t.frame()).toContain("this chat");
			expect(t.frame()).toContain("1d ago");
			// The test terminal reports 16 colors; report truecolor so the selection is a real color.
			Object.defineProperty(t.setup.renderer, "capabilities", {
				get: () => ({ rgb: true }),
			});
			t.setup.renderer.emit("capabilities");
			await t.advance(10);
			t.setup.mockInput.pressKey("s", { ctrl: true });
			await t.advance(10);
			t.setup.mockInput.pressArrow("down");
			t.setup.mockInput.pressArrow("down");
			await t.advance(10);
			// Only the row under the cursor is highlighted: rows it passed lose the highlight.
			const selection = RGBA.fromHex(PALETTE.selectionBg.hex);
			const highlighted = t.setup
				.captureSpans()
				.lines.flatMap((line) => line.spans)
				.filter((s) => s.bg.equals(selection))
				.map((s) => s.text)
				.join("");
			expect(highlighted).toContain("fix the login bug");
			expect(highlighted).not.toContain("new chat");
			expect(highlighted).not.toContain("current work");
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(opened).toEqual(["ses_old"]);
		} finally {
			t.setup.renderer.destroy();
		}
	});
});

describe("big pastes collapse", () => {
	test("a long paste shows a token and is sent in full", async () => {
		const t = await mountTui();
		try {
			const text = Array.from({ length: 56 }, (_, i) => `line ${i}`).join("\n");
			await t.setup.mockInput.pasteBracketedText(text);
			await t.advance(20);
			expect(t.frame()).toContain("[Pasted text #1 +56 lines]");
			t.setup.mockInput.pressEnter();
			await t.advance(20);
			expect(t.recorded.submits).toEqual([text]);
		} finally {
			t.setup.renderer.destroy();
		}
	});

	test("tokens expand; unknown ones stay", () => {
		const pastes = new Map([[1, "A\nB"]]);
		expect(expandPasteTokens(`x ${pasteToken(1, 2)} y`, pastes)).toBe(
			"x A\nB y",
		);
		expect(expandPasteTokens(pasteToken(9, 3), pastes)).toBe(pasteToken(9, 3));
	});
});

describe("pure helpers", () => {
	test("the tree unfolds open folders depth first", () => {
		let tree = withChildren(EMPTY_TREE, "", FILES[""] ?? []);
		expect(treeRows(tree).map((r) => r.path)).toEqual(["src", "README.md"]);
		tree = withChildren(toggleDir(tree, "src"), "src", FILES.src ?? []);
		expect(treeRows(tree).map((r) => [r.path, r.depth])).toEqual([
			["src", 0],
			["src/main.ts", 1],
			["README.md", 0],
		]);
		expect(parentOf("src/main.ts")).toBe("src");
		expect(scrollStart(50, 100, 10)).toBe(45);
		expect(scrollStart(3, 5, 10)).toBe(0);
	});

	test("ago text", () => {
		const now = Date.parse("2026-11-22T10:00:00.000Z");
		expect(agoText("2026-11-22T09:59:30.000Z", now)).toBe("just now");
		expect(agoText("2026-11-22T07:00:00.000Z", now)).toBe("3h ago");
		expect(agoText("2026-10-01T07:00:00.000Z", now)).toBe("2026-10-01");
	});

	test("pick filtering matches every word, label prefix first", () => {
		const options = [
			{ label: "openrouter/openai/gpt-5", value: 1 },
			{ label: "openrouter/anthropic/claude-opus-5", value: 2 },
			{ label: "openrouter/anthropic/claude-sonnet-5", detail: "1M", value: 3 },
		];
		expect(filterPick(options, "claude").map((o) => o.value)).toEqual([2, 3]);
		expect(filterPick(options, "anthropic sonnet").map((o) => o.value)).toEqual(
			[3],
		);
		expect(filterPick(options, "")).toBe(options);
	});

	test("long prompts collapse; the comet stays inside its lane", () => {
		const long = Array.from({ length: 40 }, (_, i) => `l${i}`).join("\n");
		expect(collapseLines(long)).toEqual({
			text: Array.from({ length: 12 }, (_, i) => `l${i}`).join("\n"),
			hidden: 28,
		});
		expect(collapseLines("a\nb").hidden).toBe(0);
		for (let frame = 0; frame < 80; frame++) {
			const c = cometLine(30, frame);
			expect(
				[...c.before].length +
					[...c.tail].length +
					[...c.head].length +
					[...c.after].length,
			).toBe(30);
		}
	});
});
