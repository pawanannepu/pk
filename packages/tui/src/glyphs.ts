import type { TuiEnv } from "./session.ts";

/**
 * Every glyph the screen draws, by name (spec 0003, *Glyphs*). Code never writes a raw glyph; it asks
 * the active set. `spark` has 8 levels and `spinner` holds the animation frames.
 */
export interface GlyphSet {
	readonly cornerTL: string;
	readonly cornerTR: string;
	readonly cornerBL: string;
	readonly cornerBR: string;
	readonly rule: string;
	readonly vrule: string;
	readonly tick: string;
	readonly bar: string;
	readonly caret: string;
	readonly done: string;
	readonly pending: string;
	readonly failed: string;
	readonly warn: string;
	readonly info: string;
	readonly lamp: string;
	readonly marker: string;
	readonly reasoning: string;
	readonly newBelow: string;
	readonly ellipsis: string;
	/** Leads a subagent's progress line under its task call (spec 0040). */
	readonly branch: string;
	/** Output tokens on the busy line (spec 0040). */
	readonly tokensOut: string;
	/** Before a quote's author on the busy line (spec 0040). */
	readonly dash: string;
	/** Markdown task boxes (spec 0013). */
	readonly taskOpen: string;
	readonly taskDone: string;
	/** One character of a masked secret (spec 0017). */
	readonly secretDot: string;
	readonly gaugeFull: string;
	readonly gaugeEmpty: string;
	readonly spark: readonly string[];
	readonly spinner: readonly string[];
	/** An open and a closed folder in the file explorer. */
	readonly treeOpen: string;
	readonly treeClosed: string;
	/** The new chat row of the chats rail. */
	readonly plus: string;
	/** The lane a running subagent draws down the left of its block. */
	readonly lane: string;
	/** The left and right arrow keys, in hint lines (spec 0045). */
	readonly arrowLeft: string;
	readonly arrowRight: string;
}

/** The Unicode set: box drawing, geometric shapes and Braille. */
export const UNICODE_GLYPHS: GlyphSet = {
	cornerTL: "┌",
	cornerTR: "┐",
	cornerBL: "└",
	cornerBR: "┘",
	rule: "─",
	vrule: "│",
	tick: "┬",
	bar: "┃",
	caret: "›",
	done: "◆",
	pending: "◇",
	failed: "✖",
	warn: "▲",
	info: "·",
	lamp: "◉",
	marker: "■",
	reasoning: "∿",
	newBelow: "↓",
	ellipsis: "…",
	branch: "↳",
	tokensOut: "↓",
	dash: "—",
	taskOpen: "☐",
	taskDone: "☑",
	secretDot: "•",
	gaugeFull: "▓",
	gaugeEmpty: "░",
	spark: ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"],
	spinner: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
	treeOpen: "▾",
	treeClosed: "▸",
	plus: "✚",
	lane: "┃",
	arrowLeft: "←",
	arrowRight: "→",
};

/** The ASCII set, for non UTF-8 locales and `ui.ascii`. Every glyph is printable ASCII. */
export const ASCII_GLYPHS: GlyphSet = {
	cornerTL: "+",
	cornerTR: "+",
	cornerBL: "+",
	cornerBR: "+",
	rule: "-",
	vrule: "|",
	tick: "+",
	bar: "|",
	caret: ">",
	done: "*",
	pending: "o",
	failed: "x",
	warn: "!",
	info: ".",
	lamp: "@",
	marker: "#",
	reasoning: "~",
	newBelow: "v",
	ellipsis: "...",
	branch: "`-",
	tokensOut: "v",
	dash: "--",
	taskOpen: "[ ]",
	taskDone: "[x]",
	secretDot: "*",
	gaugeFull: "#",
	gaugeEmpty: ".",
	spark: [" ", ".", ":", "-", "=", "+", "*", "#"],
	spinner: ["|", "/", "-", "\\"],
	treeOpen: "v",
	treeClosed: ">",
	plus: "+",
	lane: "|",
	arrowLeft: "left",
	arrowRight: "right",
};

/**
 * The glyph set to draw with (AC-5): ASCII when `ascii` is true or the first non empty of `LC_ALL`,
 * `LC_CTYPE`, `LANG` does not name UTF-8 (all empty counts as not UTF-8), else Unicode.
 */
export function glyphSet(
	env: Pick<TuiEnv, "LC_ALL" | "LC_CTYPE" | "LANG">,
	ascii: boolean,
): GlyphSet {
	if (ascii) return ASCII_GLYPHS;
	const locale = [env.LC_ALL, env.LC_CTYPE, env.LANG].find(
		(value) => value !== undefined && value !== "",
	);
	return locale !== undefined && /utf-?8/i.test(locale)
		? UNICODE_GLYPHS
		: ASCII_GLYPHS;
}

/**
 * pk's badge: a bold `pk` inside a small rounded ring, 6 columns by 3 rows. The middle row's sides
 * frame the word. Not part of the glyph table: ASCII mode draws ASCII art instead.
 */
export const PK_BADGE = {
	top: "╭────╮",
	side: "│",
	bottom: "╰────╯",
} as const;
