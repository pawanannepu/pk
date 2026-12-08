import { redact } from "@pk/env";
import { z } from "zod";
import type { CommandResult, CommandRunner } from "./command-runner.ts";
import { fsErrorCode, ToolError } from "./errors.ts";
import { looksBlocked, SANDBOX_NOTE } from "./sandbox.ts";
import { defineTool, type Tool } from "./tool.ts";

const NAME = "bash";

/** The default command timeout: 2 minutes. */
export const BASH_DEFAULT_TIMEOUT_MS = 120_000;
/** The longest timeout a call may ask for: 10 minutes. */
export const BASH_MAX_TIMEOUT_MS = 600_000;
/** Output kept from the start. */
export const BASH_HEAD_BYTES = 10_240;
/** Output kept from the end. */
export const BASH_TAIL_BYTES = 20_480;

/** The `bash` input (spec 0008 AC-1). */
export const BashInput = z.object({
	command: z.string().min(1).describe("The shell command to run."),
	timeout_ms: z
		.number()
		.int()
		.min(1000)
		.max(BASH_MAX_TIMEOUT_MS)
		.optional()
		.describe(
			`Stop the command after this many milliseconds. Default ${BASH_DEFAULT_TIMEOUT_MS}, at most ${BASH_MAX_TIMEOUT_MS}.`,
		),
	description: z
		.string()
		.optional()
		.describe("A few words on what the command does, shown to the user."),
	unsandboxed: z
		.boolean()
		.optional()
		.describe(
			"Run outside pk's sandbox (which blocks writes outside the project and network access). Only when a command failed because of the sandbox; the user is always asked.",
		),
});
/** The `bash` input. */
export type BashInput = z.infer<typeof BashInput>;

/** What `createBashTool` needs, wired by `cli`. */
export interface BashToolDeps {
	readonly run: CommandRunner;
	/** `/bin/bash`, or `/bin/sh` where bash is missing. */
	readonly shell: string;
	/** The scrubbed environment every command gets (spec 0008 AC-7). */
	readonly env: Readonly<Record<string, string>>;
	/** Known secret values, removed from output by `redact()`. Read when a command finishes. */
	readonly secrets?: () => Iterable<string>;
	/** The OS sandbox wrapper, when one is active (spec 0031 AC-4). */
	readonly sandbox?: { readonly prefix: readonly string[] };
}

/** The variables every command gets on top of the scrubbed env (spec 0008 AC-2). */
export const BASH_EXTRA_ENV: Readonly<Record<string, string>> = {
	PAGER: "cat",
	GIT_PAGER: "cat",
	GIT_TERMINAL_PROMPT: "0",
	PK: "1",
};

/** The result text for a finished command (spec 0008 AC-3, AC-5). Pure. */
export function bashResultText(
	result: CommandResult,
	timeoutMs: number,
): string {
	const body = result.output.replace(/\n+$/, "") || "(no output)";
	if (result.timedOut) {
		return `${body}\n[timed out after ${Math.round(timeoutMs / 1000)}s: the command was stopped. Run long tasks with a larger timeout_ms, or in the background with output to a file.]`;
	}
	if (result.exitCode !== undefined)
		return `${body}\n[exit code ${result.exitCode}]`;
	return `${body}\n[killed by signal ${result.signal ?? "unknown"}]`;
}

/** Builds the `bash` tool (spec 0008): a fresh shell per call in the project root. */
export function createBashTool(deps: BashToolDeps): Tool {
	return defineTool<BashInput>({
		name: NAME,
		kind: "execute",
		description:
			"Run a shell command in the project root and get its output and exit code. Each call starts a fresh shell, so cd and exported variables do not carry over; chain with && instead. stdin is closed, so interactive commands fail. Output over 30 KB is cut in the middle.",
		input: BashInput,
		sessionKey: (input) =>
			input.unsandboxed === true && deps.sandbox !== undefined
				? `unsandboxed:${input.command}`
				: input.command,
		target: (input) =>
			input.unsandboxed === true && deps.sandbox !== undefined
				? { type: "command", command: input.command, unsandboxed: true }
				: { type: "command", command: input.command },
		async run(input, ctx) {
			const timeoutMs = input.timeout_ms ?? BASH_DEFAULT_TIMEOUT_MS;
			const sandboxed =
				deps.sandbox !== undefined && input.unsandboxed !== true;
			let result: CommandResult;
			try {
				result = await deps.run({
					shell: deps.shell,
					command: input.command,
					cwd: ctx.projectRoot,
					env: { ...deps.env, ...BASH_EXTRA_ENV },
					timeoutMs,
					signal: ctx.signal,
					maxHeadBytes: BASH_HEAD_BYTES,
					maxTailBytes: BASH_TAIL_BYTES,
					...(sandboxed && deps.sandbox !== undefined
						? { prefix: deps.sandbox.prefix }
						: {}),
				});
			} catch (error) {
				if (fsErrorCode(error) === "ENOENT") {
					throw new ToolError(
						"tool.not_found",
						`The shell ${deps.shell} was not found, so the command could not run.`,
					);
				}
				throw error;
			}
			const failed = result.timedOut || result.exitCode !== 0;
			const base = bashResultText(result, timeoutMs);
			const text = redact(
				sandboxed && failed && looksBlocked(result.output)
					? `${base}\n${SANDBOX_NOTE}`
					: base,
				{ secrets: deps.secrets?.() ?? [] },
			);
			return {
				content: [{ type: "text", text }],
				isError: failed,
				details: {
					command: input.command,
					...(result.exitCode === undefined
						? {}
						: { exitCode: result.exitCode }),
					timedOut: result.timedOut,
					cutBytes: result.cutBytes,
					sandboxed,
				},
			};
		},
	});
}
