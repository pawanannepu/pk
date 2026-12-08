/** What a rule matches a call by: a file path or a shell command (spec 0009 AC-2). */
export type PermissionTarget =
	| {
			readonly type: "path";
			/** Relative to the project root when inside it, absolute otherwise. */
			readonly path: string;
			readonly outside: boolean;
	  }
	| {
			readonly type: "command";
			readonly command: string;
			/** The call runs outside the sandbox: always asks (spec 0031 AC-5). */
			readonly unsandboxed?: true;
	  }
	| {
			/** A web request; rules match its host (spec 0036 AC-5). */
			readonly type: "url";
			readonly url: string;
			readonly host: string;
	  };

/** One rule, parsed and compiled. */
export interface CompiledRule {
	/** The rule as written, for messages. */
	readonly source: string;
	/** A tool name, or `*` for every tool. */
	readonly tool: string;
	/** Absent: the rule matches every call of its tool. */
	readonly pattern?: string;
	readonly pathRegex?: RegExp;
	readonly commandRegex?: RegExp;
	/** The pattern as a host glob, `domain:` dropped (spec 0036 AC-5). */
	readonly hostRegex?: RegExp;
}

/** The three rule lists from settings, compiled. */
export interface CompiledRules {
	readonly allow: readonly CompiledRule[];
	readonly deny: readonly CompiledRule[];
	readonly ask: readonly CompiledRule[];
}

/** No rules at all. */
export const EMPTY_RULES: CompiledRules = { allow: [], deny: [], ask: [] };

const RULE = /^([A-Za-z0-9_*-]{1,64})(?:\((.*)\))?$/s;

const escapeRegex = (text: string) =>
	text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/** A path glob as a regex: `**` crosses `/`, `*` and `?` do not. */
function pathGlob(pattern: string): RegExp {
	let out = "";
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern.charAt(i);
		if (ch === "*" && pattern.charAt(i + 1) === "*") {
			const slash = pattern.charAt(i + 2) === "/";
			out += slash ? "(?:.*/)?" : ".*";
			i += slash ? 2 : 1;
		} else if (ch === "*") out += "[^/]*";
		else if (ch === "?") out += "[^/]";
		else out += escapeRegex(ch);
	}
	return new RegExp(`^${out}$`, "s");
}

/** A command glob as a regex: `*` matches anything; a trailing ` *` also matches nothing at all. */
function commandGlob(pattern: string): RegExp {
	const normal = pattern.trim().replace(/\s+/g, " ").replace(/:\*$/, " *");
	const trailing = normal.endsWith(" *");
	const body = trailing ? normal.slice(0, -2) : normal;
	const out = body
		.split("*")
		.map((piece) => escapeRegex(piece))
		.join(".*");
	return new RegExp(`^${out}${trailing ? "(?: .*)?" : ""}$`, "s");
}

/** A host glob as a regex: an optional `domain:` prefix, `*` matches anything, case ignored. */
function hostGlob(pattern: string): RegExp {
	const host = pattern.replace(/^domain:/, "").trim();
	return new RegExp(`^${host.split("*").map(escapeRegex).join(".*")}$`, "i");
}

/** Parses one rule (spec 0009 AC-1), or `undefined` when it does not parse. Pure. */
export function parseRule(source: string): CompiledRule | undefined {
	const match = RULE.exec(source.trim());
	if (match === null) return undefined;
	const tool = match[1] ?? "";
	if (tool.includes("*") && tool !== "*") return undefined;
	const pattern = match[2];
	if (pattern === undefined) return { source, tool };
	if (pattern.trim() === "") return undefined;
	const clean = pattern.trim().replace(/^\.\//, "");
	return {
		source,
		tool,
		pattern: clean,
		pathRegex: pathGlob(clean),
		commandRegex: commandGlob(clean),
		hostRegex: hostGlob(clean),
	};
}

/** Compiles the settings lists; rules that do not parse are returned in `bad`. Pure. */
export function compileRules(lists: {
	readonly allow?: readonly string[] | undefined;
	readonly deny?: readonly string[] | undefined;
	readonly ask?: readonly string[] | undefined;
}): { readonly rules: CompiledRules; readonly bad: readonly string[] } {
	const bad: string[] = [];
	const compile = (list: readonly string[] | undefined) =>
		(list ?? []).flatMap((source) => {
			const rule = parseRule(source);
			if (rule === undefined) {
				bad.push(source);
				return [];
			}
			return [rule];
		});
	return {
		rules: {
			allow: compile(lists.allow),
			deny: compile(lists.deny),
			ask: compile(lists.ask),
		},
		bad,
	};
}

/** True when a rule's tool covers `tool`. */
function toolMatches(rule: CompiledRule, tool: string): boolean {
	return rule.tool === "*" || rule.tool === tool;
}

/**
 * True when `rule` matches one subject of a call: the target path, or one command part. A rule with
 * a pattern never matches a call without a target. Pure.
 */
export function ruleMatches(
	rule: CompiledRule,
	tool: string,
	target: PermissionTarget | undefined,
	subject?: string,
): boolean {
	if (!toolMatches(rule, tool)) return false;
	if (rule.pattern === undefined) return true;
	if (target === undefined) return false;
	switch (target.type) {
		case "path":
			return rule.pathRegex?.test(target.path) ?? false;
		case "command":
			return rule.commandRegex?.test(subject ?? target.command) ?? false;
		case "url":
			return rule.hostRegex?.test(target.host) ?? false;
		default: {
			const _exhaustive: never = target;
			return _exhaustive;
		}
	}
}
