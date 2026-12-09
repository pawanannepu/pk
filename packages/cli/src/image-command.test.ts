import { describe, expect, test } from "bun:test";
import type { Attachment } from "@pk/agent";
import type { CommandContext } from "@pk/tui";
import { imageCommand, imagePath, pasteCommand } from "./image-command.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fakeSession(warning?: string) {
	let list: Attachment[] = [];
	return {
		get attachments() {
			return list;
		},
		attach(a: Attachment) {
			list = [...list, a];
			return warning === undefined
				? { ok: true as const }
				: { ok: true as const, warning };
		},
		clearAttachments() {
			const n = list.length;
			list = [];
			return n;
		},
	};
}

function ctx() {
	const notices: string[] = [];
	const printed: string[] = [];
	const c: CommandContext = {
		print: (_t, lines) => printed.push(...lines),
		notice: (level, text) => notices.push(`${level}: ${text}`),
		submit: () => {},
		quit: () => {},
		pick: async () => undefined,
		secret: async () => undefined,
		ask: async () => undefined,
		effort: async () => undefined,
		running: () => false,
		session: {
			events: (async function* () {})(),
			submit: () => {},
			respond: () => {},
			interrupt: () => {},
			setMode: () => {},
			mode: "normal",
		},
		info: {
			version: "0",
			projectRoot: "/p",
			home: "/h",
			model: { provider: "p", model: "m" },
			mode: "normal",
			skipAllAvailable: false,
		},
	};
	return { c, notices, printed };
}

describe("imagePath", () => {
	test("home, quotes, escaped spaces, relative", () => {
		expect(imagePath("~/a.png", "/w", "/h")).toBe("/h/a.png");
		expect(imagePath('"/x/my shot.png"', "/w", "/h")).toBe("/x/my shot.png");
		expect(imagePath("my\\ shot.png", "/w", "/h")).toBe("/w/my shot.png");
		expect(imagePath("img/a.png", "/w", "/h")).toBe("/w/img/a.png");
	});
});

describe("/image and /paste (spec 0038 AC-2, AC-4)", () => {
	test("attach, list, clear", async () => {
		const session = fakeSession();
		const cmd = imageCommand({
			session,
			cwd: "/w",
			home: "/h",
			read: () => PNG,
		});
		const { c, notices, printed } = ctx();
		await cmd.run("shot.png", c);
		expect(notices).toEqual([
			"info: Attached shot.png (1 KB). It goes with your next prompt.",
		]);
		await cmd.run("", c);
		expect(printed[0]).toBe("shot.png (1 KB)");
		await cmd.run("clear", c);
		expect(notices.at(-1)).toBe("info: Dropped 1 attached image.");
	});

	test("read errors, non images and model warnings become notices", async () => {
		const { c, notices } = ctx();
		await imageCommand({
			session: fakeSession(),
			cwd: "/w",
			home: "/h",
			read: () => ({ error: "No file at /w/x." }),
		}).run("x", c);
		await imageCommand({
			session: fakeSession(),
			cwd: "/w",
			home: "/h",
			read: () => new Uint8Array([1, 2, 3]),
		}).run("x.bin", c);
		await imageCommand({
			session: fakeSession("no images here"),
			cwd: "/w",
			home: "/h",
			read: () => PNG,
		}).run("a.png", c);
		expect(notices).toEqual([
			"warning: No file at /w/x.",
			"warning: x.bin is not a PNG, JPEG, GIF or WebP image.",
			"info: Attached a.png (1 KB). It goes with your next prompt.",
			"warning: no images here",
		]);
	});

	test("/paste names clipboard images in order", async () => {
		const session = fakeSession();
		const cmd = pasteCommand({ session, read: () => PNG });
		const { c } = ctx();
		await cmd.run("", c);
		await cmd.run("", c);
		expect(session.attachments.map((a) => a.name)).toEqual([
			"clipboard-1.png",
			"clipboard-2.png",
		]);
		const empty = ctx();
		await pasteCommand({
			session,
			read: () => ({ error: "The clipboard holds no image." }),
		}).run("", empty.c);
		expect(empty.notices).toEqual(["warning: The clipboard holds no image."]);
	});
});
