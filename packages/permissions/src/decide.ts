import type { PermissionMode, ToolKind, ToolName } from "@pk/schema";
import { isDestructive } from "./always-ask.ts";
import { splitCommand } from "./command.ts";
import {
	isBroadAllowRule,
	isProjectFileCommand,
	isProtectedPath,
	isReadOnlyCommand,
} from "./command-kinds.ts";
import {
	type CompiledRule,
	type CompiledRules,
	EMPTY_RULES,
	type PermissionTarget,
	ruleMatches,
} from "./rules.ts";

/** What the loop asks about before a tool runs: which tool, what kind of thing it does, and its allow key. */
export interface PermissionRequest {
	readonly tool: ToolName;
	readonly kind: ToolKind;
	/** From `Tool.permissionKey(input)`: the tool name, or `<name>:<sessionKey(input)>` for `execute`. */
	readonly key: string;
	/** What rules match the call by (spec 0009 AC-2). Absent for tools without a target. */
	readonly target?: PermissionTarget;
}

/** The session's permission state that `decide` reads. */
export interface PermissionState {
	/** The mode at the moment of the call. */
	readonly mode: PermissionMode;
	/** Keys you allowed for the rest of the session with `allow_session`. */
	readonly sessionAllows: ReadonlySet<string>;
	/** The settings rules, compiled. Absent means none. */
	readonly rules?: CompiledRules;
}

/** Why a call was blocked. */
export type BlockReason = "plan_mode" | "deny_rule";

/** Why a call asks even where a mode or rule would allow it (spec 0009 AC-5). */
export type AskReason =
	| "destructive"
	| "outside_project"
	| "ask_rule"
	| "unsandboxed"
	| "protected_path";

/**
 * What `decide` returns: run the call now, ask you first, block it without asking, or (auto mode
 * only) hand it to the reviewer model (spec 0043).
 */
export type PermissionDecision =
	| { readonly decision: "allow" }
	| { readonly decision: "ask"; readonly reason?: AskReason }
	| {
			readonly decision: "review";
			/** Set when the call would ask in Manual for this reason; the reviewer sees it. */
			readonly reason?: AskReason;
	  }
	| {
			readonly decision: "block";
			readonly reason: BlockReason;
			/** The deny rule as written, for `deny_rule`. */
			readonly rule?: string;
	  };

const ALLOW: PermissionDecision = { decision: "allow" };
const ASK: PermissionDecision = { decision: "ask" };
const REVIEW: PermissionDecision = { decision: "review" };
const PLAN_BLOCK: PermissionDecision = {
	decision: "block",
	reason: "plan_mode",
};

/** The subjects rules match: each command part, or the one path (an empty list for no target). */
function subjectsOf(target: PermissionTarget | undefined): {
	subjects: readonly (string | undefined)[];
	complex: boolean;
} {
	if (target === undefined) return { subjects: [undefined], complex: false };
	switch (target.type) {
		case "path":
			return { subjects: [target.path], complex: false };
		case "command": {
			const split = splitCommand(target.command);
			return {
				subjects: split.parts.length === 0 ? [target.command] : split.parts,
				complex: split.complex,
			};
		}
		case "url":
			return { subjects: [target.host], complex: false };
		default: {
			const _exhaustive: never = target;
			return _exhaustive;
		}
	}
}

/** The first rule in `rules` matching any subject. */
function anyMatch(
	rules: readonly CompiledRule[],
	request: PermissionRequest,
	subjects: readonly (string | undefined)[],
): CompiledRule | undefined {
	return rules.find((rule) =>
		subjects.some((s) => ruleMatches(rule, request.tool, request.target, s)),
	);
}

/** True when every subject is matched by some rule in `rules`. */
function everyMatch(
	rules: readonly CompiledRule[],
	request: PermissionRequest,
	subjects: readonly (string | undefined)[],
): boolean {
	return (
		rules.length > 0 &&
		subjects.every((s) =>
			rules.some((rule) => ruleMatches(rule, request.tool, request.target, s)),
		)
	);
}

/** Why the call is on the always ask list, or `undefined`. */
function alwaysAskReason(
	request: PermissionRequest,
	rules: CompiledRules,
	subjects: readonly (string | undefined)[],
): AskReason | undefined {
	const target = request.target;
	if (target?.type === "path" && target.outside) return "outside_project";
	if (
		request.kind === "write" &&
		target?.type === "path" &&
		isProtectedPath(target.path)
	)
		return "protected_path";
	if (target?.type === "command" && target.unsandboxed === true)
		return "unsandboxed";
	if (
		target?.type === "command" &&
		subjects.some((s) => s !== undefined && isDestructive(s))
	)
		return "destructive";
	if (anyMatch(rules.ask, request, subjects) !== undefined) return "ask_rule";
	return undefined;
}

/** True when the command target only reads: every part is a read-only program (spec 0043). */
function readOnlyCommand(
	request: PermissionRequest,
	subjects: readonly (string | undefined)[],
	complex: boolean,
): boolean {
	return (
		request.kind === "execute" &&
		request.target?.type === "command" &&
		!complex &&
		isReadOnlyCommand(subjects.flatMap((s) => (s === undefined ? [] : [s])))
	);
}

/** True when the command target is a plain file command on project paths (spec 0043). */
function projectFileCommand(
	request: PermissionRequest,
	subjects: readonly (string | undefined)[],
	complex: boolean,
): boolean {
	return (
		request.kind === "execute" &&
		request.target?.type === "command" &&
		!complex &&
		isProjectFileCommand(subjects.flatMap((s) => (s === undefined ? [] : [s])))
	);
}

/**
 * Decides whether a tool call runs, asks you, is blocked, or (auto) goes to the reviewer model
 * (spec 0009 AC-4, spec 0043 AC-2). First match wins:
 *
 * 1. A deny rule blocks, in every mode.
 * 2. `skip_all` allows.
 * 3. `plan` blocks `write` and any `execute` that is not read-only.
 * 4. An ask rule or a command outside the sandbox asks, in every other mode.
 * 5. The rest of the always ask list (destructive, outside the project, protected path) asks, or in
 *    `auto` goes to the reviewer.
 * 6. A `read` call, or a read-only command, allows.
 * 7. A `write` allows in `accept_edits` and `auto`; a plain file command on project paths allows in
 *    `accept_edits`.
 * 8. Allow rules covering every command part allow (broad ones are ignored in `auto`), and a session
 *    allow allows.
 * 9. Anything else asks, or in `auto` goes to the reviewer.
 *
 * Pure: no I/O, no clock.
 */
export function decide(
	request: PermissionRequest,
	state: PermissionState,
): PermissionDecision {
	const rules = state.rules ?? EMPTY_RULES;
	const { kind } = request;
	const { mode } = state;
	const { subjects, complex } = subjectsOf(request.target);

	const denied = anyMatch(rules.deny, request, subjects);
	if (denied !== undefined) {
		return { decision: "block", reason: "deny_rule", rule: denied.source };
	}
	if (mode === "skip_all") return ALLOW;
	const readOnly = readOnlyCommand(request, subjects, complex);
	if (
		mode === "plan" &&
		(kind === "write" || (kind === "execute" && !readOnly))
	) {
		return PLAN_BLOCK;
	}
	const always = alwaysAskReason(request, rules, subjects);
	if (always === "ask_rule" || always === "unsandboxed") {
		return { decision: "ask", reason: always };
	}
	if (always !== undefined) {
		return mode === "auto"
			? { decision: "review", reason: always }
			: { decision: "ask", reason: always };
	}

	switch (kind) {
		case "read":
			return ALLOW;
		case "write":
			if (mode === "accept_edits" || mode === "auto") return ALLOW;
			break;
		case "execute":
			if (readOnly) return ALLOW;
			if (
				mode === "accept_edits" &&
				projectFileCommand(request, subjects, complex)
			)
				return ALLOW;
			break;
		case "network":
			break;
		default: {
			const unhandled: never = kind;
			return unhandled;
		}
	}
	const allow =
		mode === "auto"
			? rules.allow.filter((rule) => !isBroadAllowRule(rule))
			: rules.allow;
	if (!complex && everyMatch(allow, request, subjects)) return ALLOW;
	if (state.sessionAllows.has(request.key)) return ALLOW;
	return mode === "auto" ? REVIEW : ASK;
}
