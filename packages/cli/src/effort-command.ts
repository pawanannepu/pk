import { redact } from "@pk/env";
import {
	EFFORT_LEVELS,
	EffortLevel,
	formatModelRef,
	isNoModel,
	type ModelRef,
} from "@pk/schema";
import type { CommandContext, SlashCommand } from "@pk/tui";
import type { ChoiceFiles } from "./model-command.ts";

const USAGE = `Use /effort, /effort ${EFFORT_LEVELS.join("|")} [session], or /effort default.`;

/** What `/effort` was asked to do (spec 0045 AC-12). */
export type EffortArgs =
	| { readonly kind: "bar" }
	| {
			readonly kind: "set";
			readonly level: EffortLevel;
			readonly scope: "saved" | "session";
	  }
	| { readonly kind: "default" }
	| { readonly kind: "error"; readonly text: string };

/** Parses `/effort` arguments (spec 0045 AC-12). Pure. */
export function parseEffortArgs(args: string): EffortArgs {
	const words = args.split(/\s+/).filter((word) => word !== "");
	const [first, second, ...rest] = words;
	if (first === undefined) return { kind: "bar" };
	if (rest.length > 0) return { kind: "error", text: USAGE };
	if (first === "default") {
		return second === undefined
			? { kind: "default" }
			: { kind: "error", text: USAGE };
	}
	const level = EffortLevel.safeParse(first);
	if (!level.success) {
		return { kind: "error", text: `No effort level "${first}". ${USAGE}` };
	}
	if (second === undefined) {
		return { kind: "set", level: level.data, scope: "saved" };
	}
	return second === "session"
		? { kind: "set", level: level.data, scope: "session" }
		: { kind: "error", text: USAGE };
}

/**
 * Sets or removes `effort."<provider/model>"` in a parsed settings file, keeping every other key
 * (spec 0045 AC-10). An empty `effort` object is dropped. A value that is not a JSON object gives
 * `undefined`. Pure.
 */
export function withEffortChoice(
	raw: unknown,
	ref: ModelRef,
	level: EffortLevel | undefined,
): Record<string, unknown> | undefined {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return undefined;
	}
	const key = formatModelRef(ref);
	const current = Reflect.get(raw, "effort");
	const saved: Record<string, unknown> =
		typeof current === "object" && current !== null && !Array.isArray(current)
			? { ...current }
			: {};
	const next = Object.fromEntries(
		Object.entries(
			level === undefined ? saved : { ...saved, [key]: level },
		).filter(([k]) => level !== undefined || k !== key),
	);
	const others = Object.fromEntries(
		Object.entries(raw).filter(([k]) => k !== "effort"),
	);
	return Object.keys(next).length === 0 ? others : { ...others, effort: next };
}

/**
 * Saves (or, with no level, removes) a model's effort in a settings file (spec 0045 AC-10, AC-12):
 * `saved`, or `unparsable` when the file was left alone.
 */
export async function saveEffortChoice(
	path: string,
	ref: ModelRef,
	level: EffortLevel | undefined,
	files: ChoiceFiles,
): Promise<"saved" | "unparsable"> {
	const text = await files.read(path);
	let raw: unknown = {};
	if (text !== undefined && text.trim() !== "") {
		try {
			raw = JSON.parse(text);
		} catch {
			return "unparsable";
		}
	}
	const next = withEffortChoice(raw, ref, level);
	if (next === undefined) return "unparsable";
	await files.write(path, `${JSON.stringify(next, null, "\t")}\n`);
	return "saved";
}

/** What `/effort` needs from the composition root: where and how a choice is saved. */
export interface EffortCommandDeps {
	/** `.pk/settings.local.json`, or the user file when the project root is home (spec 0020 AC-7). */
	readonly choiceFile: string;
	/** `this project` or `you`. */
	readonly savedFor: string;
	readonly files: ChoiceFiles;
}

/** The message for a model with no effort levels (spec 0045 AC-11). */
export function unsupportedText(name: string): string {
	return `${name} doesn't support effort levels. Declare them under models."${name}".effort in settings if it does.`;
}

async function save(
	deps: EffortCommandDeps,
	ref: ModelRef,
	level: EffortLevel | undefined,
): Promise<"saved" | "unparsable"> {
	try {
		return await saveEffortChoice(deps.choiceFile, ref, level, deps.files);
	} catch {
		return "unparsable";
	}
}

/** `/effort`: the effort bar, or a level by name, for the main model (spec 0045). */
export function effortCommand(deps: EffortCommandDeps): SlashCommand {
	const notSaved = (name: string, what: string) =>
		`${what} for ${name}, but it was not saved: ${deps.choiceFile} could not be read as JSON.`;
	const apply = async (
		ctx: CommandContext,
		ref: ModelRef,
		level: EffortLevel,
		scope: "saved" | "session",
	): Promise<void> => {
		const session = ctx.session;
		const name = redact(formatModelRef(ref));
		session.setEffort?.(level, scope);
		const used = session.effort?.level ?? level;
		if (scope === "session") {
			ctx.notice(
				"info",
				`Effort for ${name} is now ${used} (this session only).`,
			);
			return;
		}
		// The level you asked for is saved, even when this model uses a nearer one (AC-8).
		if ((await save(deps, ref, level)) === "saved") {
			ctx.notice(
				"info",
				`Effort for ${name} is now ${used} (saved for ${deps.savedFor}).`,
			);
		} else {
			ctx.notice("warning", notSaved(name, `Effort is now ${used}`));
		}
	};
	return {
		name: "effort",
		description: "how hard the main model thinks: faster or smarter",
		args: "[level|default] [session]",
		source: "pk",
		async run(args, ctx) {
			const session = ctx.session;
			if (session.setEffort === undefined) {
				ctx.notice("info", "This session cannot change effort.");
				return;
			}
			const parsed = parseEffortArgs(args);
			const ref = session.models?.main ?? ctx.info.model;
			if (isNoModel(ref)) {
				ctx.notice("info", "No model is set up yet. Run /setup to pick one.");
				return;
			}
			const name = redact(formatModelRef(ref));
			const support = session.effort?.support;
			const supported = (support?.levels.length ?? 0) > 0;
			switch (parsed.kind) {
				case "error":
					ctx.notice("warning", parsed.text);
					return;
				case "bar": {
					const current = session.effort?.level;
					const chosen = await ctx.effort({
						ref: name,
						...(support === undefined ? {} : { support }),
						...(current === undefined ? {} : { current }),
					});
					if (chosen === undefined) return;
					await apply(ctx, ref, chosen.level, chosen.scope);
					return;
				}
				case "set":
					if (!supported) {
						ctx.notice("warning", unsupportedText(name));
						return;
					}
					await apply(ctx, ref, parsed.level, parsed.scope);
					return;
				case "default": {
					session.setEffort(undefined, "default");
					if ((await save(deps, ref, undefined)) === "saved") {
						ctx.notice(
							"info",
							`Effort for ${name} is back to the model's default.`,
						);
					} else {
						ctx.notice(
							"warning",
							notSaved(name, "Effort is back to the model's default"),
						);
					}
					return;
				}
				default: {
					const _exhaustive: never = parsed;
					return _exhaustive;
				}
			}
		},
	};
}
