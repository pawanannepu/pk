import type { SlashCommand } from "@pk/tui";

/** A parsed command file (spec 0033 AC-1). */
export interface CommandFile {
	readonly description?: string;
	readonly args?: string;
	readonly body: string;
}

/** The longest command file read (AC-4). */
export const MAX_COMMAND_FILE_BYTES = 64 * 1024;
const NAME = /^[a-z][a-z0-9_-]*(:[a-z][a-z0-9_-]*)*$/;

const unquote = (value: string): string => {
	const v = value.trim();
	return (v.startsWith('"') && v.endsWith('"')) ||
		(v.startsWith("'") && v.endsWith("'"))
		? v.slice(1, -1)
		: v;
};

/** Front matter and body, or undefined when the body is empty (AC-1). Pure. */
export function parseCommandFile(text: string): CommandFile | undefined {
	const normalized = text.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
	let body = normalized;
	const meta: Record<string, string> = {};
	if (normalized.startsWith("---\n")) {
		const end = normalized.indexOf("\n---", 4);
		if (end >= 0) {
			for (const line of normalized.slice(4, end).split("\n")) {
				const colon = line.indexOf(":");
				if (colon <= 0) continue;
				meta[line.slice(0, colon).trim().toLowerCase()] = unquote(
					line.slice(colon + 1),
				);
			}
			body = normalized.slice(end + 4).replace(/^[^\n]*\n?/, "");
		}
	}
	body = body.trim();
	if (body === "") return undefined;
	const description = meta.description;
	const args = meta.args;
	return {
		...(description === undefined || description === "" ? {} : { description }),
		...(args === undefined || args === "" ? {} : { args }),
		body,
	};
}

/** `git/review.md` → `git:review`, or undefined when the name breaks the rules (AC-2). Pure. */
export function commandName(relativePath: string): string | undefined {
	if (!relativePath.toLowerCase().endsWith(".md")) return undefined;
	const name = relativePath.slice(0, -3).split("/").join(":").toLowerCase();
	return NAME.test(name) ? name : undefined;
}

/** Splits arguments like a shell: spaces separate, quotes group, backslash escapes. Pure. */
export function splitArgs(text: string): readonly string[] {
	const out: string[] = [];
	let current = "";
	let quote: '"' | "'" | undefined;
	let started = false;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i] ?? "";
		if (quote !== undefined) {
			if (ch === quote) quote = undefined;
			else if (ch === "\\" && quote === '"' && i + 1 < text.length) {
				i += 1;
				current += text[i] ?? "";
			} else current += ch;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			started = true;
		} else if (ch === "\\" && i + 1 < text.length) {
			i += 1;
			current += text[i] ?? "";
			started = true;
		} else if (/\s/.test(ch)) {
			if (started) out.push(current);
			current = "";
			started = false;
		} else {
			current += ch;
			started = true;
		}
	}
	if (started) out.push(current);
	return out;
}

/** The prompt with its placeholders filled (AC-3). Pure. */
export function fillPrompt(body: string, args: string): string {
	const words = splitArgs(args);
	let used = false;
	const filled = body.replace(
		/\$(\$|ARGUMENTS|[1-9])/g,
		(_all, key: string) => {
			if (key === "$") return "$";
			used = true;
			if (key === "ARGUMENTS") return args;
			return words[Number(key) - 1] ?? "";
		},
	);
	return used || args === "" ? filled : `${filled}\n\n${args}`;
}

/** A command from a parsed file (AC-5). Pure. */
export function customCommand(
	name: string,
	file: CommandFile,
	source: "user" | "project",
): SlashCommand {
	const firstLine = file.body.split("\n")[0] ?? "";
	return {
		name,
		description:
			file.description ??
			(firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine),
		...(file.args === undefined ? {} : { args: file.args }),
		source,
		run(args, ctx) {
			ctx.submit(fillPrompt(file.body, args));
		},
	};
}

/** What loading reads: the command files under a folder, as paths relative to it, with their text. */
export type ReadCommandDir = (
	dir: string,
) => Promise<readonly { readonly path: string; readonly text: string }[]>;

/** User then project commands, and warnings for files that could not load (AC-4). */
export async function loadCustomCommands(input: {
	readonly userDir: string;
	readonly projectDir: string;
	readonly read: ReadCommandDir;
}): Promise<{
	readonly commands: readonly SlashCommand[];
	readonly warnings: readonly string[];
}> {
	const commands: SlashCommand[] = [];
	const warnings: string[] = [];
	for (const [dir, source] of [
		[input.userDir, "user"],
		[input.projectDir, "project"],
	] as const) {
		const files = await input.read(dir).catch(() => []);
		for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
			const name = commandName(file.path);
			if (name === undefined) {
				warnings.push(
					`The ${source} command file ${file.path} was skipped: name it with lowercase letters, digits, - and _ (like review.md).`,
				);
				continue;
			}
			if (new TextEncoder().encode(file.text).length > MAX_COMMAND_FILE_BYTES) {
				warnings.push(
					`The ${source} command /${name} was skipped: the file is over 64 KB.`,
				);
				continue;
			}
			const parsed = parseCommandFile(file.text);
			if (parsed === undefined) {
				warnings.push(
					`The ${source} command /${name} was skipped: the file has no prompt.`,
				);
				continue;
			}
			commands.push(customCommand(name, parsed, source));
		}
	}
	return { commands, warnings };
}

/** The real `ReadCommandDir`: `*.md` files up to 3 folders deep; symlinks and big files are left out. */
export function nodeReadCommandDir(
	readdir: (
		path: string,
	) => Promise<
		readonly { name: string; isFile(): boolean; isDirectory(): boolean }[]
	>,
	readText: (path: string) => Promise<string>,
	size: (path: string) => Promise<number>,
): ReadCommandDir {
	const walk = async (
		root: string,
		rel: string,
		depth: number,
	): Promise<{ path: string; text: string }[]> => {
		const entries = await readdir(rel === "" ? root : `${root}/${rel}`).catch(
			() => [],
		);
		const out: { path: string; text: string }[] = [];
		for (const entry of entries) {
			const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
			if (entry.isDirectory() && depth < 3) {
				out.push(...(await walk(root, path, depth + 1)));
			} else if (entry.isFile() && entry.name.endsWith(".md")) {
				const full = `${root}/${path}`;
				// A big file is passed on as too big without reading it all.
				const bytes = await size(full).catch(() => 0);
				const text =
					bytes > MAX_COMMAND_FILE_BYTES
						? "x".repeat(MAX_COMMAND_FILE_BYTES + 1)
						: await readText(full).catch(() => "");
				out.push({ path, text });
			}
		}
		return out;
	};
	return (dir) => walk(dir, "", 1);
}
