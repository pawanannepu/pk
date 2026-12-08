import type { PermissionMode, ToolKind, ToolName } from "@pk/schema";
import { isDestructive } from "./always-ask.ts";
import { splitCommand } from "./command.ts";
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
	| "unsandboxed";

/** What `decide` returns: run the call now, ask you first, or block it without asking. */
export type PermissionDecision =
	| { readonly decision: "allow" }
	| { readonly decision: "ask"; readonly reason?: AskReason }
	| {
			readonly decision: "block";
			readonly reason: BlockReason;
			/** The deny rule as written, for `deny_rule`. */
			readonly rule?: string;
	  };

const ALLOW: PermissionDecision = { decision: "allow" };
const ASK: PermissionDecision = { decision: "ask" };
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

/**
 * Decides whether a tool call runs, asks you, or is blocked (spec 0009 AC-4). First match wins:
 * a deny rule blocks; `skip_all` allows; `plan` blocks `write` and `execute`; the always ask list or
 * an ask rule asks; a `read` call allows; `accept_edits` allows `write`; allow rules covering every
 * command part allow; a session allow allows; anything else asks. Pure: no I/O, no clock.
 */
export function decide(
	request: PermissionRequest,
	state: PermissionState,
): PermissionDecision {
	const rules = state.rules ?? EMPTY_RULES;
	const { kind } = request;
	const { subjects, complex } = subjectsOf(request.target);

	const denied = anyMatch(rules.deny, request, subjects);
	if (denied !== undefined) {
		return { decision: "block", reason: "deny_rule", rule: denied.source };
	}
	if (state.mode === "skip_all") return ALLOW;
	if (state.mode === "plan" && (kind === "write" || kind === "execute")) {
		return PLAN_BLOCK;
	}
	const always = alwaysAskReason(request, rules, subjects);
	if (always !== undefined) return { decision: "ask", reason: always };

	switch (kind) {
		case "read":
			return ALLOW;
		case "write":
			if (state.mode === "accept_edits") return ALLOW;
			break;
		case "execute":
		case "network":
			break;
		default: {
			const unhandled: never = kind;
			return unhandled;
		}
	}
	if (!complex && everyMatch(rules.allow, request, subjects)) return ALLOW;
	return state.sessionAllows.has(request.key) ? ALLOW : ASK;
}
