/** A shell command split into the parts rules match against (spec 0009 AC-3). */
export interface SplitCommand {
	/** Each simple command, trimmed, whitespace runs collapsed to one space. */
	readonly parts: readonly string[];
	/** The command substitutes commands (`$(`, a backtick, `<(` or `>(`): no allow rule may match it. */
	readonly complex: boolean;
}

/**
 * Splits a command at `&&`, `||`, `;`, `|`, `&` and new lines outside quotes. An `&` next to a
 * redirect (`2>&1`, `&>`) is not a separator. Backslash escapes the next character outside single
 * quotes. Pure.
 */
export function splitCommand(command: string): SplitCommand {
	const parts: string[] = [];
	let current = "";
	let quote: "'" | '"' | undefined;
	let complex = false;
	const flush = () => {
		const part = current.trim().replace(/\s+/g, " ");
		if (part !== "") parts.push(part);
		current = "";
	};
	for (let i = 0; i < command.length; i++) {
		const ch = command.charAt(i);
		const next = command.charAt(i + 1);
		const prev = command.charAt(i - 1);
		if (quote === "'") {
			current += ch;
			if (ch === "'") quote = undefined;
			continue;
		}
		if (ch === "\\") {
			current += ch + next;
			i++;
			continue;
		}
		if (ch === "`" || (ch === "$" && next === "(")) complex = true;
		if (quote === '"') {
			current += ch;
			if (ch === '"') quote = undefined;
			continue;
		}
		if ((ch === "<" || ch === ">") && next === "(") complex = true;
		if (ch === "'" || ch === '"') {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === "\n" || ch === ";") {
			flush();
			continue;
		}
		if (ch === "|") {
			flush();
			if (next === "|" || next === "&") i++;
			continue;
		}
		if (ch === "&") {
			if (prev === ">" || prev === "<" || next === ">") {
				current += ch;
				continue;
			}
			flush();
			if (next === "&") i++;
			continue;
		}
		current += ch;
	}
	flush();
	return { parts, complex };
}

/** The words of one command part, with surrounding quotes removed. Rough, for the always ask list. Pure. */
export function wordsOf(part: string): readonly string[] {
	return (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) =>
		(w.startsWith('"') && w.endsWith('"')) ||
		(w.startsWith("'") && w.endsWith("'"))
			? w.slice(1, -1)
			: w,
	);
}
