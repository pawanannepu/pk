import type { PermissionMode } from "@pk/schema";

/** One permission mode as the screen shows it (spec 0043). */
export interface ModeInfo {
	readonly mode: PermissionMode;
	/** The name in the picker, like `Accept edits`. */
	readonly name: string;
	/** The one line description in the picker. */
	readonly description: string;
}

/** The modes in Shift+Tab order, with their names and descriptions (spec 0043 AC-6). */
export const MODE_INFO: readonly ModeInfo[] = [
	{
		mode: "normal",
		name: "Manual",
		description: "Asks before edits and most commands",
	},
	{
		mode: "accept_edits",
		name: "Accept edits",
		description: "Edits and deletes project files without asking",
	},
	{
		mode: "plan",
		name: "Plan",
		description: "Explores and presents a plan before editing",
	},
	{
		mode: "auto",
		name: "Auto",
		description: "Runs what it judges lower-risk, blocks the rest, rarely asks",
	},
	{
		mode: "skip_all",
		name: "Skip all",
		description: "Runs everything without asking; only for sandboxes",
	},
];

/** The mode's name in lower case, as the footer and notices show it: `manual`, `accept edits`. Pure. */
export function modeLabel(mode: PermissionMode): string {
	switch (mode) {
		case "normal":
			return "manual";
		case "accept_edits":
			return "accept edits";
		case "plan":
			return "plan";
		case "auto":
			return "auto";
		case "skip_all":
			return "skip all";
		default: {
			const unreachable: never = mode;
			return unreachable;
		}
	}
}

/**
 * The next mode on Shift+Tab (spec 0043 AC-6): Manual → Accept edits → Plan → Auto → Manual, with
 * skip all after Auto only when it is available. Pure.
 */
export function nextMode(
	mode: PermissionMode,
	skipAllAvailable: boolean,
): PermissionMode {
	switch (mode) {
		case "normal":
			return "accept_edits";
		case "accept_edits":
			return "plan";
		case "plan":
			return "auto";
		case "auto":
			return skipAllAvailable ? "skip_all" : "normal";
		case "skip_all":
			return "normal";
		default: {
			const unreachable: never = mode;
			return unreachable;
		}
	}
}

/**
 * Reads a mode name as typed (spec 0043 AC-5): `manual` or `normal`, `accept edits`, `accept-edits`
 * or `accept_edits`, `plan`, `auto`, `skip all`. Case and separators do not matter. Pure.
 */
export function parseModeName(text: string): PermissionMode | undefined {
	const key = text
		.trim()
		.toLowerCase()
		.replace(/[\s-]+/g, "_");
	switch (key) {
		case "manual":
		case "normal":
		case "default":
			return "normal";
		case "accept_edits":
		case "acceptedits":
		case "edits":
			return "accept_edits";
		case "plan":
			return "plan";
		case "auto":
			return "auto";
		case "skip_all":
		case "skipall":
			return "skip_all";
		default:
			return undefined;
	}
}
