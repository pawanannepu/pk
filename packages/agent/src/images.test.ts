import { describe, expect, test } from "bun:test";
import type { ModelInfo } from "@pk/provider";
import {
	attachmentLabel,
	IMAGE_MAX_BYTES,
	IMAGE_MAX_COUNT,
	imageAttachment,
	sniffImageType,
} from "./images.ts";
import { startSession, textStep } from "./test-support.ts";

const PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2,
]);
const bytes = (text: string) => new TextEncoder().encode(text);

describe("image attachments (spec 0038 AC-1)", () => {
	test("sniffs the four formats", () => {
		expect(sniffImageType(PNG)).toBe("image/png");
		expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
			"image/jpeg",
		);
		expect(sniffImageType(bytes("GIF89a..."))).toBe("image/gif");
		expect(sniffImageType(bytes("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
		expect(sniffImageType(bytes("%PDF-1.7"))).toBeUndefined();
	});
	test("builds a base64 block, refuses empty, big and unknown files", () => {
		const a = imageAttachment("shot.png", PNG);
		expect(a).toEqual({
			name: "shot.png",
			bytes: 10,
			image: {
				type: "image",
				mediaType: "image/png",
				data: Buffer.from(PNG).toString("base64"),
			},
		});
		if (!("error" in a)) expect(attachmentLabel(a)).toBe("shot.png (1 KB)");
		expect(imageAttachment("e.png", new Uint8Array())).toHaveProperty("error");
		expect(imageAttachment("x.pdf", bytes("%PDF"))).toHaveProperty("error");
		const big = new Uint8Array(IMAGE_MAX_BYTES + 1);
		big.set(PNG);
		expect(imageAttachment("big.png", big)).toHaveProperty("error");
	});
});

const info = (images: boolean): ModelInfo => ({
	contextWindow: 100_000,
	maxOutput: 1000,
	tools: true,
	images,
	known: true,
});

const attachment = () => {
	const a = imageAttachment("shot.png", PNG);
	if ("error" in a) throw new Error(a.error);
	return a;
};

describe("attachments in the session (AC-2, AC-3)", () => {
	test("pending images go with the next prompt, then clear", async () => {
		const h = startSession([textStep("I see it"), textStep("ok")], {
			modelInfo: info(true),
		});
		expect(h.session.attach(attachment())).toEqual({ ok: true });
		expect(h.session.attachments).toHaveLength(1);
		h.session.submit("what is this?");
		await h.turns();
		const sent = h.fake.requests()[0]?.messages[0]?.content ?? [];
		expect(sent.map((b) => b.type)).toEqual(["text", "image"]);
		expect(h.session.attachments).toEqual([]);
		h.session.submit("again");
		await h.turns();
		const second = h.fake.requests()[1]?.messages.at(-1)?.content ?? [];
		expect(second.map((b) => b.type)).toEqual(["text"]);
	});

	test("a model without images: warned at attach, text sent alone, images kept", async () => {
		const h = startSession([textStep("ok")], { modelInfo: info(false) });
		const result = h.session.attach(attachment());
		expect(result.ok && result.warning).toContain("does not take images");
		h.session.submit("hi");
		await h.turns();
		expect(
			h.fake.requests()[0]?.messages[0]?.content.map((b) => b.type),
		).toEqual(["text"]);
		expect(h.session.attachments).toHaveLength(1);
		expect(
			h.events.some(
				(e) => e.type === "notice" && e.code === "images.unsupported",
			),
		).toBe(true);
	});

	test("count limit and clear", () => {
		const h = startSession([]);
		for (let i = 0; i < IMAGE_MAX_COUNT; i++) h.session.attach(attachment());
		expect(h.session.attach(attachment()).ok).toBe(false);
		expect(h.session.clearAttachments()).toBe(IMAGE_MAX_COUNT);
		expect(h.session.attachments).toEqual([]);
	});
});
