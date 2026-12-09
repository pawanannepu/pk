import type { EffortBarInput, EffortBarResult } from "../effort-bar.ts";
import type { TuiInfo, TuiSession } from "../session.ts";

/** One choice in a pick list. */
export interface PickOption<T> {
	readonly label: string;
	/** A dim second column, like a date or a price. */
	readonly detail?: string;
	readonly value: T;
}

/** What a command can do (spec 0012). Every effect goes through here. */
export interface CommandContext {
	/** Prints a titled block of lines into the transcript. Never sent to the model. */
	print(title: string, lines: readonly string[]): void;
	/** Prints one notice line. */
	notice(level: "info" | "warning", text: string): void;
	/** Sends a prompt to the model, as if you typed it. */
	submit(text: string): void;
	/** Quits pk, like Ctrl+C. */
	quit(): void;
	/** Shows a pick list in place of the input; resolves with the chosen value, or `undefined` on Esc. */
	pick<T>(
		title: string,
		options: readonly PickOption<T>[],
	): Promise<T | undefined>;
	/**
	 * Shows a masked field in place of the input (`•` per character, paste works); resolves with the
	 * text on Enter or `undefined` on Esc. The text never reaches the transcript or history (spec 0017 AC-5).
	 */
	secret(title: string): Promise<string | undefined>;
	/** Like `secret`, but the text is shown as typed (spec 0042): for a model name or other plain text. */
	ask(title: string): Promise<string | undefined>;
	/**
	 * Shows the effort bar in place of the input (spec 0045 AC-9 to AC-11); resolves with the level
	 * and whether to save it, or `undefined` on Esc (and always for a model with no levels).
	 */
	effort(input: EffortBarInput): Promise<EffortBarResult | undefined>;
	/** True while a turn is running. */
	running(): boolean;
	readonly session: TuiSession;
	readonly info: TuiInfo;
}

/** A slash command: built in, or contributed by `cli` (spec 0012). */
export interface SlashCommand {
	/** Lowercase, without the `/`. */
	readonly name: string;
	readonly aliases?: readonly string[];
	/** One line for `/help` and the suggestion list. */
	readonly description: string;
	/** A short hint of the arguments, like `[mode]`. */
	readonly args?: string;
	/** Where it came from, for `/help`: built in, contributed, or a custom command file (#34). */
	readonly source?: "builtin" | "pk" | "user" | "project";
	run(args: string, ctx: CommandContext): void | Promise<void>;
}

/** A command line: the name and the rest. */
export interface CommandLine {
	readonly name: string;
	readonly args: string;
}

const COMMAND_LINE = /^\/([a-zA-Z][a-zA-Z0-9:_-]*)(?:\s+([\s\S]*))?$/;

/** Parses `/name args` (spec 0012 AC-1), or `undefined` for text that is a prompt. Pure. */
export function parseCommandLine(text: string): CommandLine | undefined {
	const match = COMMAND_LINE.exec(text.trim());
	if (match === null) return undefined;
	return {
		name: (match[1] ?? "").toLowerCase(),
		args: (match[2] ?? "").trim(),
	};
}

/** The commands by name and alias, and the warnings from dropped duplicates. */
export interface Registry {
	readonly commands: readonly SlashCommand[];
	readonly byName: ReadonlyMap<string, SlashCommand>;
	readonly warnings: readonly string[];
}

/**
 * Builds the registry (spec 0012 AC-3): built ins first, then contributed commands in order. A name
 * or alias already taken drops the later command with a warning; nothing is overridden silently. Pure.
 */
export function buildRegistry(
	builtins: readonly SlashCommand[],
	contributed: readonly SlashCommand[] = [],
): Registry {
	const byName = new Map<string, SlashCommand>();
	const commands: SlashCommand[] = [];
	const warnings: string[] = [];
	for (const command of [...builtins, ...contributed]) {
		const names = [command.name, ...(command.aliases ?? [])];
		const taken = names.find((n) => byName.has(n));
		if (taken !== undefined) {
			warnings.push(
				`The command /${command.name} was skipped: /${taken} is already ${byName.get(taken)?.source === "builtin" ? "a built in command" : "taken"}.`,
			);
			continue;
		}
		for (const n of names) byName.set(n, command);
		commands.push(command);
	}
	return {
		commands: commands.toSorted((a, b) => (a.name < b.name ? -1 : 1)),
		byName,
		warnings,
	};
}

/** The most suggestions shown. */
export const MAX_SUGGESTIONS = 8;

/**
 * The commands to suggest for the input (spec 0012 AC-4): only while it is `/` plus a partial name
 * with no space; name prefix matches first, then description matches. Pure.
 */
export function suggest(
	registry: Registry,
	text: string,
): readonly SlashCommand[] {
	const match = /^\/([a-zA-Z0-9:_-]*)$/.exec(text);
	if (match === null) return [];
	const typed = (match[1] ?? "").toLowerCase();
	const byPrefix = registry.commands.filter(
		(c) =>
			c.name.startsWith(typed) ||
			(c.aliases ?? []).some((a) => a.startsWith(typed)),
	);
	const byWords =
		typed === ""
			? []
			: registry.commands.filter(
					(c) =>
						!byPrefix.includes(c) &&
						c.description.toLowerCase().includes(typed),
				);
	return [...byPrefix, ...byWords].slice(0, MAX_SUGGESTIONS);
}

/** The `/help` line for one command. Pure. */
export function helpLine(command: SlashCommand, width: number): string {
	const head = `/${command.name}${command.args === undefined ? "" : ` ${command.args}`}`;
	const source =
		command.source === "user" || command.source === "project"
			? ` (${command.source})`
			: "";
	return `${head.padEnd(width)}  ${command.description}${source}`;
}
