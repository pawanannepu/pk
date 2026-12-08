import type { ImageBlock, ImageMediaType } from "@pk/schema";

/** The largest image pk attaches, in bytes (spec 0038 AC-1). */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** The most images one prompt carries. */
export const IMAGE_MAX_COUNT = 10;
/** A rough token count per image, for the context report only. */
export const IMAGE_TOKEN_ESTIMATE = 1600;

/** An image waiting for your next prompt. */
export interface Attachment {
	readonly name: string;
	readonly bytes: number;
	readonly image: ImageBlock;
}

/** The media type from an image's first bytes, or `undefined` for anything else (AC-1). Pure. */
export function sniffImageType(bytes: Uint8Array): ImageMediaType | undefined {
	const at = (i: number) => bytes[i] ?? -1;
	const ascii = (from: number, text: string) =>
		[...text].every((ch, i) => at(from + i) === ch.charCodeAt(0));
	if (at(0) === 0x89 && ascii(1, "PNG")) return "image/png";
	if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
	if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
	if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
	return undefined;
}

/** An attachment from file bytes, or why it cannot be one (AC-1). Pure. */
export function imageAttachment(
	name: string,
	bytes: Uint8Array,
): Attachment | { readonly error: string } {
	if (bytes.byteLength === 0) return { error: `${name} is empty.` };
	if (bytes.byteLength > IMAGE_MAX_BYTES) {
		return {
			error: `${name} is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB; images can be at most ${IMAGE_MAX_BYTES / 1024 / 1024} MB.`,
		};
	}
	const mediaType = sniffImageType(bytes);
	if (mediaType === undefined) {
		return { error: `${name} is not a PNG, JPEG, GIF or WebP image.` };
	}
	return {
		name,
		bytes: bytes.byteLength,
		image: {
			type: "image",
			mediaType,
			data: Buffer.from(bytes).toString("base64"),
		},
	};
}

/** `name (120 KB)`. Pure. */
export const attachmentLabel = (a: Attachment): string =>
	`${a.name} (${Math.max(1, Math.round(a.bytes / 1024))} KB)`;
