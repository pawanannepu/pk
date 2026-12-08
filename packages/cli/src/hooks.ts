import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { HookAfter, HookBefore, HookPort } from "@pk/agent";
import type { Logger } from "@pk/env";
import type { StartNotice } from "@pk/permissions";
import type { HookCommand, Hooks, JsonObject } from "@pk/schema";
import type { SlashCommand } from "@pk/tui";

/** The default hook timeout, in seconds (spec 0034 AC-1). */
export const HOOK_DEFAULT_TIMEOUT_S = 30;
/** Output kept from a hook, per stream (AC-5). */
export const HOOK_OUTPUT_LIMIT = 64 * 1024;

const escapeRegex = (text: string): string =>
	text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/** True when `matcher` (names joined by `|`, `*` for any run) covers `tool`; no matcher covers all. Pure. */
export function matchesTool(
	matcher: string | undefined,
	tool: string,
): boolean {
	if (matcher === undefined) return true;
	return matcher
		.split("|")
		.map((part) => part.trim())
		.filter((part) => part !== "")
		.some((part) =>
			new RegExp(`^${part.split("*").map(escapeRegex).join(".*")}$`).test(tool),
		);
}

/** The trust key for a project's hooks: SHA 256 over the root and the hooks (AC-3). Pure. */
export function hookTrustKey(projectRoot: string, hooks: Hooks): string {
	return createHash("sha256")
		.update(JSON.stringify({ projectRoot, hooks }))
		.digest("hex");
}

/** What one hook run came to. */
export interface HookRun {
	readonly exitCode: number | undefined;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
	/** The shell could not start. */
	readonly failedToStart?: string;
}

/** Runs one hook command. */
export type RunHook = (input: {
	readonly command: string;
	readonly cwd: string;
	readonly stdin: string;
	readonly env: Readonly<Record<string, string>>;
	readonly timeoutMs: number;
	readonly signal: AbortSignal;
}) => Promise<HookRun>;

/** A `beforeTool` decision from one run: block with a reason, or go on (AC-4). Pure. */
export function beforeDecision(run: HookRun): string | undefined {
	if (run.exitCode === 2) return run.stderr.trim() || "no reason given";
	if (run.exitCode !== 0) return undefined;
	try {
		const parsed: unknown = JSON.parse(run.stdout);
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			"decision" in parsed &&
			parsed.decision === "block"
		) {
			return "reason" in parsed && typeof parsed.reason === "string"
				? parsed.reason
				: "no reason given";
		}
	} catch {
		// Plain output: no decision.
	}
	return undefined;
}

/** The warning for a hook that failed, or undefined when it ran fine (AC-4). Pure. */
export function hookWarning(
	event: string,
	hook: HookCommand,
	run: HookRun,
): string | undefined {
	const name = `The ${event} hook "${hook.command.slice(0, 60)}"`;
	if (run.failedToStart !== undefined)
		return `${name} could not start: ${run.failedToStart}.`;
	if (run.timedOut)
		return `${name} timed out after ${hook.timeout ?? HOOK_DEFAULT_TIMEOUT_S}s.`;
	if (run.exitCode !== 0 && run.exitCode !== 2) {
		const why = run.stderr.trim().split("\n")[0] ?? "";
		return `${name} failed (exit ${run.exitCode ?? "signal"})${why === "" ? "" : `: ${why.slice(0, 200)}`}.`;
	}
	return undefined;
}

const cap = (text: string): string =>
	text.length > HOOK_OUTPUT_LIMIT ? text.slice(0, HOOK_OUTPUT_LIMIT) : text;

/** The real `RunHook`: `/bin/sh -c` in its own process group, killed on timeout or abort (AC-5). */
export const nodeRunHook: RunHook = (input) =>
	new Promise((resolve) => {
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		let done = false;
		const child = spawn("/bin/sh", ["-c", input.command], {
			cwd: input.cwd,
			env: input.env,
			stdio: ["pipe", "pipe", "pipe"],
			detached: true,
		});
		const kill = () => {
			if (child.pid === undefined) return;
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				// already gone
			}
		};
		const timer = setTimeout(() => {
			timedOut = true;
			kill();
		}, input.timeoutMs);
		const onAbort = () => kill();
		input.signal.addEventListener("abort", onAbort, { once: true });
		const end = (run: HookRun) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			input.signal.removeEventListener("abort", onAbort);
			resolve(run);
		};
		child.stdout.on("data", (chunk: Buffer) => {
			stdout = cap(stdout + chunk.toString("utf8"));
		});
		child.stderr.on("data", (chunk: Buffer) => {
			stderr = cap(stderr + chunk.toString("utf8"));
		});
		child.stdin.on("error", () => {
			// The hook did not read its input: fine.
		});
		child.stdin.end(input.stdin);
		child.on("error", (error) =>
			end({
				exitCode: undefined,
				stdout,
				stderr,
				timedOut,
				failedToStart: error.message,
			}),
		);
		child.on("close", (code) =>
			end({ exitCode: code ?? undefined, stdout, stderr, timedOut }),
		);
	});

/** What the hook port needs. */
export interface HookPortDeps {
	/** The hooks in force right now: user hooks plus trusted project hooks. Read on every event. */
	readonly hooks: () => Hooks;
	readonly projectRoot: string;
	readonly env: Readonly<Record<string, string>>;
	readonly run: RunHook;
	readonly logger: Logger;
	/** Where `turnEnd` warnings go, since no call is waiting for them. */
	readonly warn: (text: string) => void;
}

/** The agent's `HookPort` over shell commands (AC-4, AC-5). Never throws. */
export function createHookPort(deps: HookPortDeps): HookPort {
	const runAll = async (
		event: "beforeTool" | "afterTool" | "turnEnd" | "sessionStart",
		payload: JsonObject,
		tool: string | undefined,
		signal: AbortSignal,
		stopAt?: (run: HookRun) => boolean,
	): Promise<{ runs: HookRun[]; warnings: string[] }> => {
		const list = (deps.hooks()[event] ?? []).filter(
			(h) => tool === undefined || matchesTool(h.matcher, tool),
		);
		const runs: HookRun[] = [];
		const warnings: string[] = [];
		for (const hook of list) {
			if (signal.aborted) break;
			const run = await deps
				.run({
					command: hook.command,
					cwd: deps.projectRoot,
					stdin: JSON.stringify({
						event,
						projectRoot: deps.projectRoot,
						...payload,
					}),
					env: {
						...deps.env,
						PK_HOOK_EVENT: event,
						PK_PROJECT_ROOT: deps.projectRoot,
					},
					timeoutMs: (hook.timeout ?? HOOK_DEFAULT_TIMEOUT_S) * 1000,
					signal,
				})
				.catch(
					(error: unknown): HookRun => ({
						exitCode: undefined,
						stdout: "",
						stderr: "",
						timedOut: false,
						failedToStart:
							error instanceof Error ? error.message : String(error),
					}),
				);
			const warning = hookWarning(event, hook, run);
			if (warning !== undefined) {
				warnings.push(warning);
				deps.logger.warn("hook failed", { event, timedOut: run.timedOut });
			}
			runs.push(run);
			if (stopAt?.(run) === true) break;
		}
		return { runs, warnings };
	};

	return {
		async beforeTool(call, signal): Promise<HookBefore> {
			const { runs, warnings } = await runAll(
				"beforeTool",
				{ tool: call.tool, input: call.input },
				call.tool,
				signal,
				(run) => beforeDecision(run) !== undefined,
			);
			const block = runs
				.map((run) => beforeDecision(run))
				.find((reason) => reason !== undefined);
			return block === undefined ? { warnings } : { block, warnings };
		},
		async afterTool(call, result, signal): Promise<HookAfter> {
			const { runs, warnings } = await runAll(
				"afterTool",
				{ tool: call.tool, input: call.input, result },
				call.tool,
				signal,
			);
			const notes = runs
				.filter((run) => run.exitCode === 2)
				.map((run) => run.stderr.trim())
				.filter((text) => text !== "");
			return notes.length === 0
				? { warnings }
				: { note: notes.join("\n"), warnings };
		},
		turnEnd(reason) {
			void runAll(
				"turnEnd",
				{ reason },
				undefined,
				new AbortController().signal,
			).then(
				({ warnings }) => {
					for (const w of warnings) deps.warn(w);
				},
				() => undefined,
			);
		},
	};
}

/** Runs the sessionStart hooks; resolves with their warnings (AC-4). */
export async function runSessionStartHooks(
	deps: Omit<HookPortDeps, "warn">,
): Promise<readonly string[]> {
	const warnings: string[] = [];
	for (const hook of deps.hooks().sessionStart ?? []) {
		const run = await deps.run({
			command: hook.command,
			cwd: deps.projectRoot,
			stdin: JSON.stringify({
				event: "sessionStart",
				projectRoot: deps.projectRoot,
			}),
			env: {
				...deps.env,
				PK_HOOK_EVENT: "sessionStart",
				PK_PROJECT_ROOT: deps.projectRoot,
			},
			timeoutMs: (hook.timeout ?? HOOK_DEFAULT_TIMEOUT_S) * 1000,
			signal: new AbortController().signal,
		});
		const warning = hookWarning("sessionStart", hook, run);
		if (warning !== undefined) warnings.push(warning);
	}
	return warnings;
}

/** User hooks followed by project hooks, event by event. Pure. */
export function combineHooks(
	user: Hooks | undefined,
	project: Hooks | undefined,
): Hooks {
	const events = [
		"beforeTool",
		"afterTool",
		"sessionStart",
		"turnEnd",
	] as const;
	return Object.fromEntries(
		events.flatMap((event) => {
			const all = [...(user?.[event] ?? []), ...(project?.[event] ?? [])];
			return all.length === 0 ? [] : [[event, all]];
		}),
	);
}

/** How many hooks a set holds. Pure. */
export const hookCount = (hooks: Hooks | undefined): number =>
	hooks === undefined
		? 0
		: Object.values(hooks).reduce((n, list) => n + (list?.length ?? 0), 0);

/** The trust store: project root to trust key, in `<state>/hook-trust.json` (AC-3). */
export interface HookTrust {
	isTrusted(projectRoot: string, hooks: Hooks): Promise<boolean>;
	trust(projectRoot: string, hooks: Hooks): Promise<void>;
}

/** The trust store over a JSON file. */
export function fileHookTrust(input: {
	readonly path: string;
	readonly read: (path: string) => Promise<string | undefined>;
	readonly write: (path: string, text: string) => Promise<void>;
}): HookTrust {
	const load = async (): Promise<Record<string, string>> => {
		const text = await input.read(input.path).catch(() => undefined);
		if (text === undefined) return {};
		try {
			const raw: unknown = JSON.parse(text);
			if (typeof raw !== "object" || raw === null) return {};
			return Object.fromEntries(
				Object.entries(raw).filter(
					(e): e is [string, string] => typeof e[1] === "string",
				),
			);
		} catch {
			return {};
		}
	};
	return {
		async isTrusted(projectRoot, hooks) {
			return (await load())[projectRoot] === hookTrustKey(projectRoot, hooks);
		},
		async trust(projectRoot, hooks) {
			const all = await load();
			await input.write(
				input.path,
				`${JSON.stringify({ ...all, [projectRoot]: hookTrustKey(projectRoot, hooks) }, null, 2)}\n`,
			);
		},
	};
}

const hookLines = (label: string, hooks: Hooks | undefined): string[] =>
	(["beforeTool", "afterTool", "sessionStart", "turnEnd"] as const).flatMap(
		(event) =>
			(hooks?.[event] ?? []).map(
				(h) =>
					`${label} ${event}${h.matcher === undefined ? "" : ` [${h.matcher}]`}: ${h.command}`,
			),
	);

/** `/hooks`: lists hooks and trusts pending project hooks (AC-6). */
export function hooksCommand(input: {
	readonly user: Hooks | undefined;
	readonly project: Hooks | undefined;
	/** True once the project hooks are on. */
	readonly projectActive: () => boolean;
	readonly trustNow: () => Promise<void>;
}): SlashCommand {
	return {
		name: "hooks",
		description: "list hooks, and trust this project's hooks",
		source: "pk",
		async run(_args, ctx) {
			const pending = !input.projectActive() && hookCount(input.project) > 0;
			const lines = [
				...hookLines("user", input.user),
				...hookLines(pending ? "project (off)" : "project", input.project),
			];
			ctx.print("Hooks", lines.length === 0 ? ["No hooks configured."] : lines);
			if (!pending) return;
			const answer = await ctx.pick(
				"This project's hooks run shell commands on your machine. Trust and turn them on?",
				[
					{ label: "Trust and turn on", value: "yes" },
					{ label: "Not now", value: "no" },
				],
			);
			if (answer !== "yes") return;
			await input.trustNow();
			ctx.notice(
				"info",
				"Project hooks are on. A change to them needs trust again.",
			);
		},
	};
}

/** Hooks wired for one session: the port, start notices, `/hooks`, and the sessionStart run. */
export interface HookSetup {
	readonly port: HookPort | undefined;
	readonly notices: readonly StartNotice[];
	readonly command: SlashCommand;
	/** Runs the sessionStart hooks once; resolves with their warnings. */
	readonly sessionStart: () => Promise<readonly string[]>;
}

/** Builds the hooks for a session (spec 0034 AC-3, AC-6). Project hooks run only when trusted. */
export async function setupHooks(input: {
	readonly user: Hooks | undefined;
	readonly project: Hooks | undefined;
	readonly projectRoot: string;
	readonly env: Readonly<Record<string, string>>;
	readonly trust: HookTrust;
	readonly run: RunHook;
	readonly logger: Logger;
	/** Where turnEnd warnings go; set late, once the screen is up. */
	readonly warn: (text: string) => void;
}): Promise<HookSetup> {
	const project = input.project;
	let projectActive =
		project !== undefined &&
		hookCount(project) > 0 &&
		(await input.trust.isTrusted(input.projectRoot, project));
	const active = (): Hooks =>
		combineHooks(input.user, projectActive ? project : undefined);
	const deps = {
		hooks: active,
		projectRoot: input.projectRoot,
		env: input.env,
		run: input.run,
		logger: input.logger,
	};
	const anyHooks = hookCount(input.user) + hookCount(project) > 0;
	const pending = !projectActive && hookCount(project) > 0;
	return {
		port: anyHooks ? createHookPort({ ...deps, warn: input.warn }) : undefined,
		notices: pending
			? [
					{
						level: "warning",
						code: "hooks.untrusted",
						text: "This project has hooks that are off until you trust them. Run /hooks to review.",
					},
				]
			: [],
		command: hooksCommand({
			user: input.user,
			project,
			projectActive: () => projectActive,
			trustNow: async () => {
				if (project === undefined) return;
				await input.trust.trust(input.projectRoot, project);
				projectActive = true;
			},
		}),
		sessionStart: () => runSessionStartHooks(deps),
	};
}
