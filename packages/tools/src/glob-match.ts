const SPECIAL = /[.+^${}()|\\]/;

/**
 * A path glob as an anchored regular expression (spec 0010 AC-2): `*` and `?` stay within one `/`
 * segment, `**` spans segments (`**\/` also matches nothing), `[abc]` and `[!abc]` are classes,
 * `{a,b}` is a choice, and `\` escapes. Pure.
 */
export function globToRegExp(pattern: string): RegExp {
	return new RegExp(`^${globSource(pattern)}$`, "s");
}

function globSource(pattern: string): string {
	let out = "";
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern.charAt(i);
		if (ch === "\\") {
			const next = pattern.charAt(i + 1);
			out += SPECIAL.test(next) || "*?[]{}".includes(next) ? `\\${next}` : next;
			i++;
		} else if (ch === "*") {
			if (pattern.charAt(i + 1) === "*") {
				const before = i === 0 || pattern.charAt(i - 1) === "/";
				const after = pattern.charAt(i + 2);
				if (before && after === "/") {
					out += "(?:.*/)?";
					i += 2;
				} else if (before && after === "") {
					out += ".*";
					i += 1;
				} else {
					out += "[^/]*";
					i += 1;
				}
			} else out += "[^/]*";
		} else if (ch === "?") {
			out += "[^/]";
		} else if (ch === "[") {
			const close = pattern.indexOf("]", i + 2);
			if (close < 0) {
				out += "\\[";
				continue;
			}
			let body = pattern.slice(i + 1, close);
			const negate = body.startsWith("!") || body.startsWith("^");
			if (negate) body = body.slice(1);
			out += `[${negate ? "^" : ""}${body.replace(/\\/g, "\\\\").replace(/\]/g, "\\]")}]`;
			i = close;
		} else if (ch === "{") {
			const close = matchingBrace(pattern, i);
			if (close < 0) {
				out += "\\{";
				continue;
			}
			const options = splitTop(pattern.slice(i + 1, close));
			out += `(?:${options.map(globSource).join("|")})`;
			i = close;
		} else if (SPECIAL.test(ch)) {
			out += `\\${ch}`;
		} else out += ch;
	}
	return out;
}

function matchingBrace(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const ch = text.charAt(i);
		if (ch === "\\") i++;
		else if (ch === "{") depth++;
		else if (ch === "}") {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

function splitTop(body: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = "";
	for (let i = 0; i < body.length; i++) {
		const ch = body.charAt(i);
		if (ch === "\\") {
			current += ch + body.charAt(i + 1);
			i++;
			continue;
		}
		if (ch === "{") depth++;
		if (ch === "}") depth--;
		if (ch === "," && depth === 0) {
			parts.push(current);
			current = "";
		} else current += ch;
	}
	parts.push(current);
	return parts;
}

/** A file filter from a glob: a pattern without `/` matches the file name at any depth. Pure. */
export function fileFilter(pattern: string): (relPath: string) => boolean {
	const regex = globToRegExp(pattern);
	if (!pattern.includes("/")) {
		return (relPath) => regex.test(relPath.slice(relPath.lastIndexOf("/") + 1));
	}
	const clean = pattern.replace(/^\.\//, "");
	const anchored = clean === pattern ? regex : globToRegExp(clean);
	return (relPath) => anchored.test(relPath);
}
