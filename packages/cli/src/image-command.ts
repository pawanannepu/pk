import { spawnSync } from "node:child_process";
import { readFileSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
	type AgentSession,
	attachmentLabel,
	IMAGE_MAX_BYTES,
	imageAttachment,
} from "@pk/agent";
import type { SlashCommand } from "@pk/tui";

type AttachTarget = Pick<
	AgentSession,
	"attach" | "attachments" | "clearAttachments"
>;

/** `~`, quotes and relative paths resolved against `cwd`. Pure. */
export function imagePath(arg: string, cwd: string, home: string): string {
	const unquoted = arg
		.trim()
		.replace(/^(["'])(.*)\1$/, "$2")
		.replace(/\\ /g, " ");
	const expanded =
		unquoted === "~"
			? home
			: unquoted.startsWith("~/")
				? join(home, unquoted.slice(2))
				: unquoted;
	return isAbsolute(expanded) ? expanded : resolve(cwd, expanded);
}

/** Reads a file for `/image`, refusing a folder or a file past the image limit before reading it. */
export type ReadImageFile = (
	path: string,
) => Uint8Array | { readonly error: string };

/** The real `ReadImageFile`. */
export const nodeReadImageFile: ReadImageFile = (path) => {
	try {
		const stat = statSync(path);
		if (!stat.isFile()) return { error: `${path} is not a file.` };
		if (stat.size > IMAGE_MAX_BYTES) {
			return {
				error: `${path} is ${(stat.size / 1024 / 1024).toFixed(1)} MB; images can be at most ${IMAGE_MAX_BYTES / 1024 / 1024} MB.`,
			};
		}
		return new Uint8Array(readFileSync(path));
	} catch (error) {
		const code =
			typeof error === "object" && error !== null
				? Reflect.get(error, "code")
				: undefined;
		return {
			error:
				code === "ENOENT" ? `No file at ${path}.` : `Could not read ${path}.`,
		};
	}
};

/** `/image [path | clear]` (spec 0038 AC-2, AC-4). */
export function imageCommand(input: {
	readonly session: AttachTarget;
	readonly cwd: string;
	readonly home: string;
	readonly read: ReadImageFile;
}): SlashCommand {
	return {
		name: "image",
		description:
			"attach an image to your next prompt, list or clear attachments",
		args: "[path | clear]",
		source: "pk",
		run(args, ctx) {
			const arg = args.trim();
			if (arg === "") {
				const list = input.session.attachments;
				ctx.print(
					"Images",
					list.length === 0
						? [
								"No images attached. /image <path> attaches a file; /paste attaches the clipboard.",
							]
						: [
								...list.map(attachmentLabel),
								"They go with your next prompt. /image clear drops them.",
							],
				);
				return;
			}
			if (arg === "clear") {
				const n = input.session.clearAttachments();
				ctx.notice(
					"info",
					n === 0
						? "No images were attached."
						: `Dropped ${n} attached image${n === 1 ? "" : "s"}.`,
				);
				return;
			}
			const path = imagePath(arg, input.cwd, input.home);
			const bytes = input.read(path);
			if (!(bytes instanceof Uint8Array)) {
				ctx.notice("warning", bytes.error);
				return;
			}
			attachBytes(input.session, path.split("/").at(-1) ?? path, bytes, ctx);
		},
	};
}

function attachBytes(
	session: AttachTarget,
	name: string,
	bytes: Uint8Array,
	ctx: Parameters<SlashCommand["run"]>[1],
): void {
	const attachment = imageAttachment(name, bytes);
	if ("error" in attachment) {
		ctx.notice("warning", attachment.error);
		return;
	}
	const result = session.attach(attachment);
	if (!result.ok) {
		ctx.notice("warning", result.error);
		return;
	}
	ctx.notice(
		"info",
		`Attached ${attachmentLabel(attachment)}. It goes with your next prompt.`,
	);
	if (result.warning !== undefined) ctx.notice("warning", result.warning);
}

/** Reads an image from the clipboard, or says why it could not. */
export type ReadClipboardImage = () => Uint8Array | { readonly error: string };

/** The clipboard reader for this platform: `osascript` on macOS, `wl-paste` or `xclip` on Linux (AC-2). */
export function clipboardImageReader(
	platform: NodeJS.Platform,
	env: Readonly<Record<string, string | undefined>>,
): ReadClipboardImage {
	const run = (command: string, args: readonly string[]) =>
		spawnSync(command, [...args], {
			maxBuffer: IMAGE_MAX_BYTES + 1024,
			timeout: 5000,
		});
	if (platform === "darwin") {
		return () => {
			const file = join(
				tmpdir(),
				`pk-clipboard-${process.pid}-${Date.now()}.png`,
			);
			const script = [
				`set f to (open for access POSIX file "${file}" with write permission)`,
				"try",
				"write (the clipboard as «class PNGf») to f",
				"on error",
				"close access f",
				"error number -1",
				"end try",
				"close access f",
			];
			const result = run(
				"osascript",
				script.flatMap((line) => ["-e", line]),
			);
			try {
				if (result.status !== 0)
					return { error: "The clipboard holds no image." };
				return new Uint8Array(readFileSync(file));
			} catch {
				return { error: "The clipboard holds no image." };
			} finally {
				try {
					unlinkSync(file);
				} catch {
					// never written
				}
			}
		};
	}
	return () => {
		const wayland =
			env.WAYLAND_DISPLAY !== undefined && env.WAYLAND_DISPLAY !== "";
		const result = wayland
			? run("wl-paste", ["--no-newline", "--type", "image/png"])
			: run("xclip", ["-selection", "clipboard", "-t", "image/png", "-o"]);
		if (result.error !== undefined) {
			return {
				error: wayland
					? "Pasting images needs wl-paste (wl-clipboard)."
					: "Pasting images needs xclip.",
			};
		}
		if (result.status !== 0 || result.stdout.byteLength === 0) {
			return { error: "The clipboard holds no image." };
		}
		return new Uint8Array(result.stdout);
	};
}

/** `/paste`: attaches the clipboard image (AC-2). */
export function pasteCommand(input: {
	readonly session: AttachTarget;
	readonly read: ReadClipboardImage;
}): SlashCommand {
	let count = 0;
	return {
		name: "paste",
		description: "attach the image on the clipboard to your next prompt",
		source: "pk",
		run(_args, ctx) {
			const bytes = input.read();
			if (!(bytes instanceof Uint8Array)) {
				ctx.notice("warning", bytes.error);
				return;
			}
			count += 1;
			attachBytes(input.session, `clipboard-${count}.png`, bytes, ctx);
		},
	};
}
