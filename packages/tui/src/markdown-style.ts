import type { RGBA, StyleDefinitionInput } from "@opentui/core";
import type { Style, Theme } from "./theme.ts";

/** One markdown or code scope's look, as `SyntaxStyle.fromStyles` takes it. */
export type ScopeStyle = StyleDefinitionInput;

const fgOf = (style: Style): { fg?: RGBA } =>
	style.fg === undefined ? {} : { fg: style.fg };

/** A theme token's color and attributes as a scope style (no `inverse`: scopes have none). */
const scope = (style: Style, extra: ScopeStyle = {}): ScopeStyle => ({
	...fgOf(style),
	...(style.bold ? { bold: true } : {}),
	...(style.dim ? { dim: true } : {}),
	...extra,
});

/**
 * The scope table for reply markdown and highlighted code (spec 0013 AC-2). Built from the theme, so
 * `none` mode carries attributes only and the 16 color mode the ANSI slots. Pure.
 */
export function markdownStyles(
	theme: Theme,
): Readonly<Record<string, ScopeStyle>> {
	const heading = scope(theme.accent, { bold: true });
	const code = scope(theme.amber);
	return {
		default: scope(theme.text),
		conceal: scope(theme.textFaint),
		"markup.heading": heading,
		"markup.heading.1": scope(theme.accent, { bold: true, underline: true }),
		"markup.heading.2": heading,
		"markup.heading.3": heading,
		"markup.heading.4": heading,
		"markup.heading.5": heading,
		"markup.heading.6": heading,
		"markup.strong": { bold: true },
		"markup.italic": { italic: true },
		"markup.strikethrough": { strikethrough: true },
		"markup.raw": code,
		"markup.raw.block": code,
		"markup.quote": scope(theme.textDim, { italic: true }),
		"markup.list": scope(theme.accentAlt),
		"markup.list.checked": scope(theme.green),
		"markup.list.unchecked": scope(theme.textDim),
		"markup.link": { underline: true },
		"markup.link.label": scope(theme.accent, { underline: true }),
		"markup.link.url": scope(theme.textDim, { underline: true }),
		// Code tokens, for highlighted fenced blocks (AC-3).
		keyword: scope(theme.red, { bold: theme.mode === "none" }),
		"keyword.import": scope(theme.red),
		string: scope(theme.green),
		comment: scope(theme.textDim, { italic: true }),
		number: scope(theme.amber),
		boolean: scope(theme.amber),
		constant: scope(theme.amber),
		type: scope(theme.bracket),
		"type.builtin": scope(theme.bracket),
		function: scope(theme.title, { bold: false }),
		"function.method": scope(theme.title, { bold: false }),
		operator: scope(theme.textDim),
		punctuation: scope(theme.textDim),
		"punctuation.bracket": scope(theme.textDim),
		"punctuation.delimiter": scope(theme.textDim),
		variable: scope(theme.text),
		property: scope(theme.text),
	};
}

/** True when code blocks may be highlighted by token: a highlighter exists and the mode has color (AC-3, AC-4). */
export function highlightsCode(theme: Theme, hasHighlighter: boolean): boolean {
	return hasHighlighter && theme.mode !== "none";
}
