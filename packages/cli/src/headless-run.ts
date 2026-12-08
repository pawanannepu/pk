import { UsageError } from "./errors.ts";

/** The headless flags (spec 0025 AC-4). */
export interface PrintFlags {
	/** `true` for a bare `-p` (read stdin), or the prompt; `-` also reads stdin. */
	readonly print?: boolean | string;
	readonly outputFormat?: string;
	readonly maxTurns?: string;
	readonly allow?: readonly string[];
	readonly timeout?: string;
	readonly model?: string;
}

/** The output formats `--output-format` accepts. */
export const OUTPUT_FORMATS = ["text", "json"] as const;

/** A parsed headless invocation. */
export interface PrintPlan {
	readonly format: (typeof OUTPUT_FORMATS)[number];
	/** `undefined`: read the prompt from stdin. */
	readonly prompt?: string;
	readonly timeoutMs?: number;
	/** The settings layer the flags add: model, turn limit and allow rules. */
	readonly settingsFlags: Readonly<Record<string, unknown>>;
}

const wholeNumber = (flag: string, value: string): number => {
	const n = Number(value);
	if (!Number.isInteger(n) || n <= 0) {
		throw new UsageError(
			`${flag} needs a whole number above 0, not "${value}".`,
		);
	}
	return n;
};

/** Checks the headless flags and builds the settings layer they add (spec 0025 AC-4). Pure. */
export function printPlan(flags: PrintFlags): PrintPlan {
	const format = flags.outputFormat ?? "text";
	if (format !== "text" && format !== "json") {
		throw new UsageError(
			`--output-format must be text or json, not "${format}".`,
		);
	}
	const prompt =
		typeof flags.print === "string" && flags.print !== "-"
			? flags.print
			: undefined;
	if (prompt !== undefined && prompt.trim() === "") {
		throw new UsageError('The prompt is empty. Use pk -p "<prompt>".');
	}
	const maxTurns =
		flags.maxTurns === undefined
			? undefined
			: wholeNumber("--max-turns", flags.maxTurns);
	const timeoutMs =
		flags.timeout === undefined
			? undefined
			: wholeNumber("--timeout", flags.timeout) * 1000;
	const allow = flags.allow ?? [];
	return {
		format,
		...(prompt === undefined ? {} : { prompt }),
		...(timeoutMs === undefined ? {} : { timeoutMs }),
		settingsFlags: {
			...(flags.model === undefined ? {} : { model: { main: flags.model } }),
			...(maxTurns === undefined ? {} : { limits: { maxTurns } }),
			...(allow.length === 0 ? {} : { permissions: { allow } }),
		},
	};
}
