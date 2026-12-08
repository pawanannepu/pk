import { fsErrorCode, ToolError } from "./errors.ts";
import { resolveInProject } from "./path-scope.ts";
import { READ_MAX_FILE_BYTES, READ_SNIFF_BYTES } from "./read-file.ts";
import type { FileStamp, ToolContext } from "./tool.ts";

const BOM = "﻿";

/** A file opened for a change: where it is and, when it exists, its text and line ending style. */
export interface ChangeTarget {
	readonly real: string;
	readonly display: string;
	readonly exists: boolean;
	/** The text with `\r\n` turned into `\n` when the file is CRLF, without the BOM. Empty when new. */
	readonly text: string;
	/** Every line break in the file is `\r\n` (spec 0007 AC-5). */
	readonly crlf: boolean;
	readonly bom: boolean;
}

function megabytes(size: number): string {
	return (size / 1_048_576).toFixed(1);
}

/** Maps a thrown file system error to a tool error naming the path, or rethrows it. */
function fsFailure(error: unknown, display: string): never {
	const code = fsErrorCode(error);
	if (code === "ENOENT" || code === "ENOTDIR") {
		throw new ToolError("tool.not_found", `${display} does not exist.`);
	}
	if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
		throw new ToolError(
			"tool.access_denied",
			`pk is not allowed to write ${display}.`,
		);
	}
	throw error;
}

/** Runs a file system call, mapping its failure to a tool error. */
export async function guarded<T>(
	run: () => Promise<T>,
	display: string,
): Promise<T> {
	try {
		return await run();
	} catch (error) {
		return fsFailure(error, display);
	}
}

/** The AC-1 text. */
export function notReadText(display: string): string {
	return `${display} has not been read in this session. Call read_file on it first, then try again.`;
}

/** The AC-3 text. */
export function staleText(display: string): string {
	return `${display} changed on disk since it was last read. Call read_file on it again before changing it.`;
}

/**
 * Resolves `path` in the project and, when the file exists, checks it is a regular text file under
 * the size cap, that this session read it, and that it has not changed since (spec 0007 AC-1 to AC-3,
 * AC-9). Returns its text normalized for matching.
 */
export async function openForChange(
	path: string,
	ctx: ToolContext,
	tool: string,
): Promise<ChangeTarget> {
	const scoped = await resolveInProject(path, ctx.projectRoot, ctx.fs, tool, {
		allowOutside: true,
	});
	const { real, display } = scoped;
	if (!scoped.exists) {
		return { real, display, exists: false, text: "", crlf: false, bom: false };
	}
	const stat = await guarded(() => ctx.fs.stat(real), display);
	switch (stat.kind) {
		case "directory":
			throw new ToolError(
				"tool.is_directory",
				`${display} is a directory, not a file.`,
			);
		case "other":
			throw new ToolError(
				"tool.not_regular_file",
				`${display} is not a regular file.`,
			);
		case "file":
			break;
		default: {
			const _exhaustive: never = stat.kind;
			return _exhaustive;
		}
	}
	const stamp = ctx.ledger.get(real);
	if (stamp === undefined) {
		throw new ToolError("tool.not_read", notReadText(display));
	}
	if (stamp.mtimeMs !== stat.mtimeMs || stamp.size !== stat.size) {
		throw new ToolError("tool.stale", staleText(display));
	}
	if (stat.size > READ_MAX_FILE_BYTES) {
		throw new ToolError(
			"tool.too_large",
			`${display} is ${megabytes(stat.size)} MB, larger than the 10 MB ${tool} can change.`,
		);
	}
	const bytes = await guarded(() => ctx.fs.readFile(real), display);
	if (bytes.subarray(0, READ_SNIFF_BYTES).includes(0)) {
		throw new ToolError(
			"tool.binary_file",
			`${display} looks like a binary file. ${tool} changes text files only.`,
		);
	}
	const decoded = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
	const bom = decoded.startsWith(BOM);
	const raw = bom ? decoded.slice(1) : decoded;
	const crlfCount = raw.split("\r\n").length - 1;
	const lfCount = raw.split("\n").length - 1;
	const crlf = crlfCount > 0 && crlfCount === lfCount;
	return {
		real,
		display,
		exists: true,
		text: crlf ? raw.replaceAll("\r\n", "\n") : raw,
		crlf,
		bom,
	};
}

/** `\r\n` turned into `\n`, for strings the model sends against a CRLF file. */
export function toLf(text: string): string {
	return text.replaceAll("\r\n", "\n");
}

/** Splits normalized text into lines for the diff: a final newline adds no empty line. */
export function linesOf(text: string): readonly string[] {
	if (text === "") return [];
	const parts = text.split("\n");
	return text.endsWith("\n") ? parts.slice(0, -1) : parts;
}

/**
 * Writes `text` (normalized, `\n` breaks) back in the target's style (CRLF and BOM kept) and returns
 * the stamp of the new file for the ledger (spec 0007 AC-6).
 */
export async function commitChange(
	target: ChangeTarget,
	text: string,
	ctx: ToolContext,
): Promise<FileStamp> {
	const styled = `${target.bom ? BOM : ""}${target.crlf ? text.replaceAll("\n", "\r\n") : text}`;
	const data = new TextEncoder().encode(styled);
	await guarded(() => ctx.fs.writeFile(target.real, data), target.display);
	const after = await guarded(() => ctx.fs.stat(target.real), target.display);
	const total = linesOf(text).length;
	return {
		path: target.real,
		mtimeMs: after.mtimeMs,
		size: after.size,
		lines: { from: total === 0 ? 0 : 1, to: total, total },
	};
}
