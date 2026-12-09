import type { RewindResult } from "@pk/agent";
import {
	isNoModel,
	NO_MODEL_LABEL,
	type PermissionMode,
	type TodoItem,
} from "@pk/schema";
import { MODE_INFO, parseModeName } from "../modes.ts";
import { helpLine, type Registry, type SlashCommand } from "./registry.ts";

/** The to do lines `/todos` prints. Pure. */
export function todoLines(todos: readonly TodoItem[]): readonly string[] {
	if (todos.length === 0) return ["No to do list yet."];
	const mark = { done: "[x]", in_progress: "[>]", pending: "[ ]" } as const;
	return todos.map((t) => `${mark[t.status]} ${t.content}`);
}

const thousands = (n: number) => n.toLocaleString("en-US");

/** What an undo did, in one line (spec 0032 AC-6). Pure. */
export function rewindText(result: RewindResult): string {
	const parts = [
		result.restored.length > 0 ? `restored ${result.restored.join(", ")}` : "",
		result.removed.length > 0 ? `removed ${result.removed.join(", ")}` : "",
		result.conflicts.length > 0
			? `left alone (changed outside pk): ${result.conflicts.join(", ")}`
			: "",
		result.unrecorded.length > 0
			? `left alone (not recorded): ${result.unrecorded.join(", ")}`
			: "",
	].filter((p) => p !== "");
	return parts.length === 0
		? "Undo: no files changed."
		: `Undo: ${parts.join("; ")}.`;
}

/** The built in commands (spec 0012). `/help` reads the final registry through `registry()`. */
export function builtinCommands(
	registry: () => Registry,
): readonly SlashCommand[] {
	return [
		{
			name: "help",
			description: "list every command",
			source: "builtin",
			run(_args, ctx) {
				const commands = registry().commands;
				const width = Math.max(
					...commands.map(
						(c) =>
							c.name.length +
							1 +
							(c.args === undefined ? 0 : c.args.length + 1),
					),
				);
				ctx.print("COMMANDS", [
					...commands.map((c) => helpLine(c, width)),
					"",
					"Shift+Tab cycles the permission mode. Ctrl+O shows tool output. Esc stops a running turn.",
					"Ctrl+E opens the file explorer (Enter opens, @ mentions a file in your prompt). Ctrl+S opens your chats (Enter switches, n starts a new one).",
				]);
			},
		},
		{
			name: "clear",
			description: "start a fresh conversation",
			source: "builtin",
			run(_args, ctx) {
				if (
					ctx.running() ||
					ctx.session.clear === undefined ||
					!ctx.session.clear()
				) {
					ctx.notice(
						"warning",
						"Wait for the current turn to finish, or press Esc, before /clear.",
					);
				}
			},
		},
		{
			name: "compact",
			description: "summarize older messages to free context",
			args: "[focus]",
			source: "builtin",
			run(args, ctx) {
				if (ctx.session.compact === undefined) {
					ctx.notice("info", "This session cannot compact.");
					return;
				}
				if (
					ctx.running() ||
					!ctx.session.compact(args === "" ? undefined : args)
				) {
					ctx.notice(
						"warning",
						"Wait for the current turn to finish, or press Esc, before /compact.",
					);
				}
			},
		},
		{
			name: "undo",
			description: "restore the files pk changed to before an earlier prompt",
			source: "builtin",
			async run(_args, ctx) {
				const session = ctx.session;
				if (
					session.checkpoints === undefined ||
					session.rewindFiles === undefined
				) {
					ctx.notice("info", "This session cannot undo.");
					return;
				}
				if (ctx.running()) {
					ctx.notice(
						"warning",
						"Wait for the current turn to finish, or press Esc, before /undo.",
					);
					return;
				}
				const points = session.checkpoints();
				if (points.length === 0) {
					ctx.notice("info", "Nothing to undo: pk has not changed any files.");
					return;
				}
				const chosen = await ctx.pick(
					"Restore files to before which prompt?",
					points.map((p) => ({
						label: `${p.prompt || "(empty prompt)"}  (${p.files} file${p.files === 1 ? "" : "s"})`,
						value: p.turnId,
					})),
				);
				if (chosen === undefined) return;
				const point = points.find((p) => p.turnId === chosen);
				const sure = await ctx.pick(
					`Restore ${point?.files ?? 0} file${point?.files === 1 ? "" : "s"}? Files changed outside pk are left alone.`,
					[
						{ label: "Restore", value: "yes" },
						{ label: "Cancel", value: "no" },
					],
				);
				if (sure !== "yes") return;
				const result = await session.rewindFiles(chosen);
				if (result === false) {
					ctx.notice("warning", "Could not undo right now.");
					return;
				}
				ctx.notice("info", rewindText(result));
			},
		},
		{
			name: "exit",
			aliases: ["quit"],
			description: "quit pk",
			source: "builtin",
			run(_args, ctx) {
				ctx.quit();
			},
		},
		{
			name: "mode",
			args: "[mode]",
			description: "pick a permission mode: manual, accept edits, plan or auto",
			source: "builtin",
			async run(args, ctx) {
				const available = MODE_INFO.filter(
					(m) => m.mode !== "skip_all" || ctx.info.skipAllAvailable,
				);
				let wanted: PermissionMode | undefined;
				if (args.trim() === "") {
					// spec 0043 AC-6: the picker, each mode with its one line description.
					const current = ctx.session.mode;
					wanted = await ctx.pick(
						"Mode (shift+tab to switch)",
						available.map((m) => ({
							label: m.mode === current ? `${m.name} (current)` : m.name,
							detail: m.description,
							value: m.mode,
						})),
					);
					if (wanted === undefined) return;
				} else {
					wanted = parseModeName(args);
				}
				if (wanted === undefined) {
					ctx.notice(
						"warning",
						`No mode "${args.trim()}". Use manual, accept_edits, plan or auto.`,
					);
					return;
				}
				if (wanted === "skip_all" && !ctx.info.skipAllAvailable) {
					ctx.notice(
						"warning",
						"skip_all is only available when pk starts with --dangerously-skip-permissions.",
					);
					return;
				}
				ctx.session.setMode(wanted);
			},
		},
		{
			name: "todos",
			description: "show the to do list",
			source: "builtin",
			run(_args, ctx) {
				ctx.print("TODOS", todoLines(ctx.session.todos ?? []));
			},
		},
		{
			name: "context",
			description: "show what fills the context window",
			source: "builtin",
			run(_args, ctx) {
				const report = ctx.session.contextReport?.();
				if (report === undefined) {
					ctx.notice("info", "No context report for this session.");
					return;
				}
				const window = ctx.info.contextWindow;
				const used = report.lastInputTokens ?? report.estimatedTokens;
				const lines = [
					`model: ${isNoModel(report.model) ? NO_MODEL_LABEL : `${report.model.provider}/${report.model.model}`}`,
					...report.rows.map(
						(r) => `${r.label}: ~${thousands(Math.ceil(r.chars / 4))} tokens`,
					),
					`messages: ${report.messageCount}`,
					`estimated: ~${thousands(report.estimatedTokens)} tokens`,
					...(report.lastInputTokens === undefined
						? []
						: [
								`last request: ${thousands(report.lastInputTokens)} input tokens`,
							]),
					...(window === undefined
						? []
						: [
								`window: ${thousands(window)} tokens (${Math.min(100, Math.round((used / window) * 100))}% used)`,
							]),
				];
				ctx.print("CONTEXT", lines);
			},
		},
	];
}
