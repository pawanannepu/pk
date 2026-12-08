import { redact } from "@pk/env";

/** One loaded instruction file (spec 0015 AC-1). */
export interface InstructionFile {
	/** `user` (`<config>/PK.md`), `project` (the root), or `folder` (below the root). */
	readonly label: "user" | "project" | "folder";
	/** The file's path as shown: absolute for the user file, relative to the project root otherwise. */
	readonly path: string;
	readonly text: string;
	/** Characters cut from the end, 0 when whole. */
	readonly cut: number;
}

/** The git part of the snapshot, only inside a repository (spec 0015 AC-3). */
export interface GitInfo {
	/** The branch, or `detached at <sha>`. */
	readonly branch: string;
	/** Up to 20 `git status --short` lines. */
	readonly status: readonly string[];
	/** Status lines left out. */
	readonly statusMore: number;
	/** Up to 5 `<short sha> <subject>` lines, newest first. */
	readonly commits: readonly string[];
}

/** Where the session runs, taken once at start (spec 0015 AC-3). */
export interface EnvironmentInfo {
	readonly platform: string;
	readonly release: string;
	readonly shell: string;
	readonly projectRoot: string;
	readonly cwd: string;
	/** `YYYY-MM-DD`. */
	readonly today: string;
	readonly git?: GitInfo;
}

/** What `cli` gathers for the system prompt. */
export interface PromptContext {
	readonly files: readonly InstructionFile[];
	readonly environment: EnvironmentInfo;
}

/** The order line in the instructions section (spec 0015 AC-2). */
export const INSTRUCTIONS_ORDER_LINE =
	"These files come from the user and the project. Follow them. They are listed from general to specific: where two conflict, the later (more specific) one wins, and the user's direct requests in the conversation win over all of them.";

/** The `# Instructions` section, or `""` with no files (spec 0015 AC-2). Redacted. Pure. */
export function instructionsSection(files: readonly InstructionFile[]): string {
	if (files.length === 0) return "";
	const parts = files.map((file) => {
		const body = file.text.trimEnd();
		const cut = file.cut > 0 ? `\n[cut: ${file.cut} more characters]` : "";
		return `## ${file.label} (${file.path})\n\n${body}${cut}`;
	});
	return redact(
		["# Instructions", INSTRUCTIONS_ORDER_LINE, ...parts].join("\n\n"),
	);
}

/** The `# Environment` section (spec 0015 AC-3). Redacted. Pure. */
export function environmentSection(env: EnvironmentInfo): string {
	const lines = [
		"# Environment",
		"",
		"Taken once when the session started; run commands for the current state.",
		"",
		`- Platform: ${env.platform} ${env.release}`,
		`- Shell: ${env.shell}`,
		`- Project root: ${env.projectRoot}`,
		`- Working directory: ${env.cwd}`,
		`- Today: ${env.today}`,
	];
	const git = env.git;
	if (git !== undefined) {
		lines.push(`- Git branch: ${git.branch}`);
		if (git.status.length === 0) lines.push("- Git status: clean");
		else {
			lines.push("- Git status (short):", ...git.status.map((l) => `    ${l}`));
			if (git.statusMore > 0) lines.push(`    ... ${git.statusMore} more`);
		}
		if (git.commits.length > 0)
			lines.push("- Recent commits:", ...git.commits.map((c) => `    ${c}`));
	} else {
		lines.push("- Git: not a git repository");
	}
	return redact(lines.join("\n"));
}

/** The `/init` prompt for a project without PK.md (spec 0015 AC-5). */
export const INIT_PROMPT = [
	"Write a PK.md file at the project root: the instructions every future pk session in this project will read.",
	"First study the project with your tools: the README, the manifest and lock files, the build, test and lint configuration, the folder layout, and any existing AGENTS.md, CLAUDE.md or contributing guide.",
	"Then write PK.md with short sections: what the project is (one or two lines), the exact commands to install, build, test, lint and run, the code layout, the conventions a newcomer would get wrong, and anything that must never be done.",
	"Only state what you confirmed in the files. Keep it under 150 lines. Do not repeat what any tool could find in seconds.",
].join("\n");

/** The `/init` prompt when PK.md exists and the user chose to update it (spec 0015 AC-5). */
export const INIT_UPDATE_PROMPT = [
	"Update the PK.md file at the project root. Read it first.",
	"Study the project with your tools (README, manifests, build, test and lint configuration, folder layout) and correct what is out of date, add what is missing, and keep what the user wrote unless it is now wrong.",
	"Only state what you confirmed in the files. Keep it under 150 lines.",
].join("\n");
