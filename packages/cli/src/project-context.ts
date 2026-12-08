import { join, relative, sep } from "node:path";
import type {
	EnvironmentInfo,
	GitInfo,
	InstructionFile,
	PromptContext,
} from "@pk/agent";
import type { Logger } from "@pk/env";
import type { StartNotice } from "@pk/permissions";

/** One file is cut to this many characters (spec 0015 AC-1). */
export const INSTRUCTION_FILE_MAX = 40_000;
/** Loading stops at this many characters in all. */
export const INSTRUCTIONS_TOTAL_MAX = 100_000;
/** Status lines kept; commits kept. */
export const GIT_STATUS_MAX = 20;
export const GIT_COMMITS_MAX = 5;

/** A place an instruction file may be: its label and the names to try, in order. */
export interface InstructionSlot {
	readonly label: InstructionFile["label"];
	/** The folder, absolute. */
	readonly dir: string;
	readonly names: readonly string[];
}

/**
 * The places to look, general to specific (AC-1): the user's config folder (`PK.md` only), the
 * project root, then each folder below it down to `cwd` (`PK.md`, else `AGENTS.md`). A `cwd`
 * outside the root adds no folders. Pure.
 */
export function instructionSlots(
	configDir: string,
	projectRoot: string,
	cwd: string,
): readonly InstructionSlot[] {
	const names = ["PK.md", "AGENTS.md"] as const;
	const rel = relative(projectRoot, cwd);
	const inside = rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
	const steps = inside ? rel.split(sep).filter((s) => s !== "") : [];
	const folders = steps.map((_, i) =>
		join(projectRoot, ...steps.slice(0, i + 1)),
	);
	return [
		{ label: "user", dir: configDir, names: ["PK.md"] },
		{ label: "project", dir: projectRoot, names },
		...folders.map((dir) => ({ label: "folder" as const, dir, names })),
	];
}

/** Reads a file: its text, or `undefined` when it does not exist. Throws when it cannot be read. */
export type ReadText = (path: string) => Promise<string | undefined>;

/**
 * Loads the instruction files (AC-1): the first name found in each slot, each cut to
 * `INSTRUCTION_FILE_MAX`, stopping at `INSTRUCTIONS_TOTAL_MAX` with a notice. Unreadable files log a
 * warning and are skipped.
 */
export async function loadInstructions(
	slots: readonly InstructionSlot[],
	projectRoot: string,
	read: ReadText,
	logger: Logger,
): Promise<{
	readonly files: readonly InstructionFile[];
	readonly notices: readonly StartNotice[];
}> {
	const files: InstructionFile[] = [];
	const notices: StartNotice[] = [];
	let total = 0;
	for (const slot of slots) {
		const found = await firstFound(slot, read, logger);
		if (found === undefined) continue;
		const text = found.text.slice(0, INSTRUCTION_FILE_MAX);
		if (total + text.length > INSTRUCTIONS_TOTAL_MAX) {
			notices.push({
				level: "warning",
				code: "context.instructions_limit",
				text: `Instruction files passed ${INSTRUCTIONS_TOTAL_MAX.toLocaleString("en-US")} characters; ${found.path} and later files were not loaded.`,
			});
			break;
		}
		total += text.length;
		files.push({
			label: slot.label,
			path:
				slot.label === "user" ? found.path : relative(projectRoot, found.path),
			text,
			cut: found.text.length - text.length,
		});
	}
	return { files, notices };
}

async function firstFound(
	slot: InstructionSlot,
	read: ReadText,
	logger: Logger,
): Promise<{ path: string; text: string } | undefined> {
	for (const name of slot.names) {
		const path = join(slot.dir, name);
		try {
			const text = await read(path);
			if (text !== undefined) return { path, text };
		} catch (error) {
			logger.warn("instruction file could not be read", {
				path,
				error: String(error),
			});
			return undefined;
		}
	}
	return undefined;
}

/** Runs git with arguments in the project; the stdout, or `undefined` on failure or timeout. */
export type RunGit = (args: readonly string[]) => string | undefined;

/** The git snapshot (AC-3), or `undefined` outside a repository or when git fails. */
export function gitSnapshot(run: RunGit): GitInfo | undefined {
	if (run(["rev-parse", "--is-inside-work-tree"])?.trim() !== "true")
		return undefined;
	const head = run(["symbolic-ref", "--short", "-q", "HEAD"])?.trim();
	const sha = run(["rev-parse", "--short", "HEAD"])?.trim();
	const branch =
		head !== undefined && head !== ""
			? head
			: sha !== undefined && sha !== ""
				? `detached at ${sha}`
				: "no commits yet";
	return {
		branch,
		...parseStatus(run(["status", "--short"]) ?? ""),
		commits: lines(
			run(["log", "--oneline", "--no-decorate", `-${GIT_COMMITS_MAX}`]) ?? "",
		),
	};
}

/** `git status --short` output to kept lines and the count left. Pure. */
export function parseStatus(text: string): {
	readonly status: readonly string[];
	readonly statusMore: number;
} {
	const all = lines(text);
	return {
		status: all.slice(0, GIT_STATUS_MAX),
		statusMore: Math.max(0, all.length - GIT_STATUS_MAX),
	};
}

const lines = (text: string): readonly string[] =>
	text.split("\n").filter((line) => line.trim() !== "");

/** What `gatherContext` needs. */
export interface GatherInput {
	readonly configDir: string;
	readonly projectRoot: string;
	readonly cwd: string;
	readonly today: string;
	readonly platform: string;
	readonly release: string;
	/** `$SHELL`, shown by its base name. */
	readonly shell: string | undefined;
	readonly read: ReadText;
	readonly git: RunGit;
	readonly logger: Logger;
}

/** Gathers the prompt context once at session start (spec 0015). */
export async function gatherContext(input: GatherInput): Promise<{
	readonly context: PromptContext;
	readonly notices: readonly StartNotice[];
}> {
	const { files, notices } = await loadInstructions(
		instructionSlots(input.configDir, input.projectRoot, input.cwd),
		input.projectRoot,
		input.read,
		input.logger,
	);
	const git = gitSnapshot(input.git);
	const environment: EnvironmentInfo = {
		platform: input.platform,
		release: input.release,
		shell: input.shell?.split("/").at(-1) || "unknown",
		projectRoot: input.projectRoot,
		cwd: input.cwd,
		today: input.today,
		...(git === undefined ? {} : { git }),
	};
	return { context: { files, environment }, notices };
}
