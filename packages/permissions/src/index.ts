/**
 * @pk/permissions: Permission modes, allow and deny rules, the always ask list, and a pure decision function.
 *
 * The modes (spec 0006, spec 0043): Manual (`normal`), Accept edits, Plan, Auto and skip all. `decide`
 * is one table over the tool's kind, the mode, the rules and the session allows, and
 * `resolveStartMode` picks the mode pk starts in.
 */

/** The built in always ask check for one command part (spec 0009 AC-5). */
export { isDestructive } from "./always-ask.ts";
/** Shell command splitting for rule matching (spec 0009 AC-3). */
export { type SplitCommand, splitCommand, wordsOf } from "./command.ts";
/** Read-only and project file commands, protected paths, and broad allow rules (spec 0043). */
export {
	isBroadAllowRule,
	isProjectFileCommand,
	isProjectRelativePath,
	isProtectedPath,
	isReadOnlyCommand,
} from "./command-kinds.ts";
/** The pure decision the loop calls before every tool run, and its request, state and result types. */
export {
	type AskReason,
	type BlockReason,
	decide,
	type PermissionDecision,
	type PermissionRequest,
	type PermissionState,
} from "./decide.ts";
/** Permission rules: parse, compile, match (spec 0009 AC-1, AC-2). */
export {
	type CompiledRule,
	type CompiledRules,
	compileRules,
	EMPTY_RULES,
	type PermissionTarget,
	parseRule,
	ruleMatches,
} from "./rules.ts";
/** Resolves the start mode from the flags and settings, with the notices to show. */
export {
	resolveStartMode,
	SKIP_ALL_SETTING_IGNORED_CODE,
	SKIP_ALL_SETTING_IGNORED_TEXT,
	type StartMode,
	type StartModeInput,
	type StartNotice,
} from "./start-mode.ts";
