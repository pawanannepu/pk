import { RGBA } from "@opentui/core";
import { type ResultOutcome, ToolDisplayDetails } from "@pk/schema";
import { type Accessor, Index, Match, Show, Switch } from "solid-js";
import { formatBytes, formatDuration, formatMicroUsd } from "../format.ts";
import type { NoticeLevel, ToolView, TranscriptItem } from "../hud/state.ts";
import { DIFF_MAX_LINES } from "../hud-constants.ts";
import { cutPatch } from "../patch.ts";
import {
	cellWidth,
	sanitizeForScreen,
	truncateEnd,
	truncateMiddle,
} from "../text.ts";
import { useHud } from "./context.tsx";
import { ReplyMarkdown } from "./markdown.tsx";
import { Decor, Panel, Spinner, StatusGlyph, Words } from "./primitives.tsx";

type Of<K extends TranscriptItem["kind"]> = Extract<
	TranscriptItem,
	{ kind: K }
>;

/** Columns tool lines, notices and reply text sit in from the left edge. */
const INDENT = 2;
/** Tool names are padded to this many cells so targets line up. */
const NAME_CELLS = 12;

/** Prompt lines shown before the rest is counted instead. */
export const PROMPT_SHOWN_LINES = 12;

/** A long text's first `PROMPT_SHOWN_LINES` lines and how many are hidden. Pure. */
export function collapseLines(
	text: string,
	max: number = PROMPT_SHOWN_LINES,
): { readonly text: string; readonly hidden: number } {
	const lines = text.split("\n");
	if (lines.length <= max + 2) return { text, hidden: 0 };
	return { text: lines.slice(0, max).join("\n"), hidden: lines.length - max };
}

/**
 * Your prompt (spec 0040): a tinted block with an amber bar on its left, set apart from the replies by
 * blank rows, so each turn is easy to find when scrolling back.
 */
function UserItem(props: { item: Of<"user">; first: boolean }) {
	const hud = useHud();
	const g = hud.glyphs;
	// A long prompt (a big paste) shows its head and a count, so it never floods the transcript.
	const shown = () => collapseLines(sanitizeForScreen(props.item.text));
	return (
		<box
			marginTop={props.first ? 0 : 1}
			marginBottom={1}
			backgroundColor={hud.theme().surfaceBg}
			paddingRight={1}
			border={["left"]}
			customBorderChars={{
				topLeft: g.bar,
				topRight: g.bar,
				bottomLeft: g.bar,
				bottomRight: g.bar,
				horizontal: " ",
				vertical: g.bar,
				topT: g.bar,
				bottomT: g.bar,
				leftT: g.bar,
				rightT: g.bar,
				cross: g.bar,
			}}
			borderColor={hud.theme().accent.fg ?? RGBA.defaultForeground()}
			paddingLeft={1}
			flexShrink={0}
		>
			<box flexDirection="row">
				<text selectable={false} width={2} wrapMode="none">
					<Words tone="accent">{`${g.caret} `}</Words>
				</text>
				<text wrapMode="word" flexGrow={1}>
					<Words tone="text">{shown().text}</Words>
					<Show when={shown().hidden > 0}>
						<Words tone="textDim">
							{`\n${g.ellipsis} [+${shown().hidden} more lines]`}
						</Words>
					</Show>
				</text>
			</box>
		</box>
	);
}

/** Reply text as markdown, streaming while its segment is open (spec 0013 AC-1). */
function TextItem(props: { item: Of<"text"> }) {
	const hud = useHud();
	const streaming = () => {
		const s = hud.store.state();
		return s.turn.status === "running" && s.openSegment?.key === props.item.key;
	};
	return (
		<box paddingLeft={INDENT} flexShrink={0} flexDirection="column">
			<ReplyMarkdown text={props.item.text} streaming={streaming()} />
		</box>
	);
}

function ReasoningItem(props: { item: Of<"reasoning"> }) {
	const hud = useHud();
	const g = hud.glyphs;
	const streaming = () => {
		const s = hud.store.state();
		return s.turn.status === "running" && s.openSegment?.key === props.item.key;
	};
	const seconds = () =>
		Math.max(1, Math.round((props.item.lastAt - props.item.firstAt) / 1000));
	return (
		<box paddingLeft={INDENT} flexShrink={0}>
			<text wrapMode="none">
				<Words tone="textDim">{`${g.reasoning} `}</Words>
				<Show
					when={streaming()}
					fallback={<Words tone="textDim">{`thought for ${seconds()}s`}</Words>}
				>
					<Words tone="textDim">thinking </Words>
					<Spinner tone="textDim" />
				</Show>
			</text>
		</box>
	);
}

/** A notice's glyph and tone: info dim, warning amber, danger red (spec 0006 AC-11). */
function noticeStyle(
	level: NoticeLevel,
	g: { info: string; warn: string },
): { glyph: string; tone: "textDim" | "amber" | "red" } {
	switch (level) {
		case "info":
			return { glyph: g.info, tone: "textDim" };
		case "warning":
			return { glyph: g.warn, tone: "amber" };
		case "danger":
			return { glyph: g.warn, tone: "red" };
		default: {
			const unreachable: never = level;
			return unreachable;
		}
	}
}

function NoticeItem(props: { item: Of<"notice"> }) {
	const g = useHud().glyphs;
	const style = () => noticeStyle(props.item.level, g);
	return (
		<box paddingLeft={INDENT} flexShrink={0}>
			<text wrapMode="word">
				<Words tone={style().tone}>
					{`${style().glyph} ${sanitizeForScreen(props.item.text)}`}
				</Words>
			</text>
		</box>
	);
}

/** A slash command's block: a dim title, then the lines (spec 0012 AC-9). */
function OutputItem(props: { item: Of<"output"> }) {
	return (
		<box
			paddingLeft={INDENT}
			marginTop={1}
			flexDirection="column"
			flexShrink={0}
		>
			<text wrapMode="word">
				<Words tone="title">{sanitizeForScreen(props.item.title)}</Words>
			</text>
			<Index each={props.item.lines}>
				{(line) => (
					<text wrapMode="word">
						<Words tone="textDim">{sanitizeForScreen(line()) || " "}</Words>
					</text>
				)}
			</Index>
		</box>
	);
}

function ErrorItem(props: { item: Of<"error">; width: number }) {
	return (
		<box marginTop={1} flexShrink={0}>
			<Panel
				width={Math.min(props.width, 72)}
				title="ERROR"
				subtitle={sanitizeForScreen(props.item.code)}
				accent="red"
				padY={1}
			>
				<text wrapMode="word">
					<Words tone="text">{sanitizeForScreen(props.item.message)}</Words>
				</text>
				<Show when={props.item.hint}>
					{(hint: Accessor<string>) => (
						<text wrapMode="word">
							<Words tone="textDim">{`try: ${hint()}`}</Words>
						</text>
					)}
				</Show>
			</Panel>
		</box>
	);
}

/** The dim state word of a denied, blocked or not run call (spec 0006 AC-12). */
export function outcomeWord(outcome: ResultOutcome): string {
	switch (outcome) {
		case "denied":
			return "denied";
		case "blocked":
			return "blocked";
		case "not_run":
			return "not run";
		default: {
			const unreachable: never = outcome;
			return unreachable;
		}
	}
}

/**
 * A finished call's result in a few words (spec 0040): a task's tool calls, a file change's line
 * counts, a command's exit code, the output's line count, or its size. Pure.
 */
export function resultSummary(tool: ToolView): string {
	if (tool.subagent !== undefined) {
		const n = tool.subagent.toolCalls;
		return `${n} tool ${n === 1 ? "call" : "calls"}`;
	}
	const display = tool.display;
	const changed = (display?.files ?? []).filter(
		(f) => f.added !== undefined || f.removed !== undefined,
	);
	if (changed.length > 0) {
		const added = changed.reduce((sum, f) => sum + (f.added ?? 0), 0);
		const removed = changed.reduce((sum, f) => sum + (f.removed ?? 0), 0);
		return `+${added} -${removed}`;
	}
	if (display?.timedOut === true) return "timed out";
	if (display?.exitCode !== undefined) return `exit ${display.exitCode}`;
	const lines = (tool.preview?.length ?? 0) + (tool.previewMore ?? 0);
	if (lines > 1) return `${lines} lines`;
	return formatBytes(tool.sizeBytes ?? 0);
}

/** The right side of a tool line: elapsed while running, a short result and duration, or the error. */
function toolRight(tool: ToolView, now: number, dot: string): string {
	switch (tool.state) {
		case "pending":
			return "";
		case "running":
			return `running ${formatDuration(now - (tool.runAt ?? now))}`;
		case "done":
			return `${resultSummary(tool)} ${dot} ${formatDuration(tool.durationMs ?? 0)}`;
		case "failed":
			return tool.outcome === undefined
				? sanitizeForScreen(tool.errorLine ?? "")
				: outcomeWord(tool.outcome);
		default: {
			const unreachable: never = tool.state;
			return unreachable;
		}
	}
}

function DiffView(props: { diff: string; width: number }) {
	const hud = useHud();
	const cut = () => cutPatch(sanitizeForScreen(props.diff), DIFF_MAX_LINES);
	const colors = () => {
		const t = hud.theme();
		const fg = t.text.fg ?? RGBA.defaultForeground();
		const bg = t.canvasBg;
		const addSign = t.green.fg ?? fg;
		const removeSign = t.red.fg ?? fg;
		const addBg = t.tintDiffRows ? (t.addBg.bg ?? bg) : bg;
		const removeBg = t.tintDiffRows ? (t.removeBg.bg ?? bg) : bg;
		return {
			fg,
			bg,
			addSign,
			removeSign,
			addBg,
			removeBg,
			lineFg: t.textDim.fg ?? fg,
			sel: t.selectionBg.bg ?? bg,
		};
	};
	return (
		<box flexDirection="column" paddingLeft={INDENT + 2} flexShrink={0}>
			<diff
				diff={cut().patch}
				view="unified"
				showLineNumbers={true}
				wrapMode="none"
				width={Math.max(10, props.width - INDENT - 2)}
				fg={colors().fg}
				lineNumberFg={colors().lineFg}
				lineNumberBg={colors().bg}
				addedBg={colors().addBg}
				removedBg={colors().removeBg}
				contextBg={colors().bg}
				addedContentBg={colors().addBg}
				removedContentBg={colors().removeBg}
				contextContentBg={colors().bg}
				addedSignColor={colors().addSign}
				removedSignColor={colors().removeSign}
				addedLineNumberBg={colors().addBg}
				removedLineNumberBg={colors().removeBg}
				selectionBg={colors().sel}
				selectionFg={colors().fg}
			/>
			<Show when={cut().cut > 0}>
				<text>
					<Words tone="textDim">{`${hud.glyphs.ellipsis} ${cut().cut} more lines`}</Words>
				</text>
			</Show>
		</box>
	);
}

interface ToolPreview {
	readonly lines: readonly string[];
	readonly more: number;
}

/** A tool's first output lines, dim and indented under its line (spec 0013 AC-6). */
function PreviewView(props: { preview: ToolPreview }) {
	const g = useHud().glyphs;
	return (
		<box flexDirection="column" paddingLeft={INDENT + 2} flexShrink={0}>
			<Index each={props.preview.lines}>
				{(line) => (
					<text wrapMode="none">
						<Words tone="textDim">{sanitizeForScreen(line()) || " "}</Words>
					</text>
				)}
			</Index>
			<Show when={props.preview.more > 0}>
				<text>
					<Words tone="textDim">{`${g.ellipsis} ${props.preview.more} more lines`}</Words>
				</text>
			</Show>
		</box>
	);
}

/** A task call's label from its input, for its line's target (spec 0040). */
function taskLabel(tool: ToolView): string | undefined {
	if (tool.name !== "task") return undefined;
	const description = tool.input?.description;
	return typeof description === "string"
		? sanitizeForScreen(description.split("\n")[0] ?? "")
		: undefined;
}

/** A plan waiting for approval (spec 0043): an accent bar, a title, and the plan as markdown. */
function PlanItem(props: { item: Of<"plan"> }) {
	const hud = useHud();
	const g = hud.glyphs;
	return (
		<box
			marginTop={1}
			marginLeft={INDENT}
			flexShrink={0}
			flexDirection="column"
			border={["left"]}
			customBorderChars={{
				topLeft: g.bar,
				topRight: g.bar,
				bottomLeft: g.bar,
				bottomRight: g.bar,
				horizontal: " ",
				vertical: g.bar,
				topT: g.bar,
				bottomT: g.bar,
				leftT: g.bar,
				rightT: g.bar,
				cross: g.bar,
			}}
			borderColor={hud.theme().accent.fg ?? RGBA.defaultForeground()}
			paddingLeft={1}
		>
			<text selectable={false} wrapMode="none">
				<Words tone="accent">PLAN</Words>
				<Words tone="textDim">{`  ${g.info} waiting for your approval`}</Words>
			</text>
			<ReplyMarkdown
				text={sanitizeForScreen(props.item.text)}
				streaming={false}
			/>
		</box>
	);
}

/** The dim rule that closes a finished turn (spec 0040): `── 1m 05s · 12 tool calls · $0.28 ──`. */
function TurnSummaryItem(props: { item: Of<"turn_summary"> }) {
	const g = useHud().glyphs;
	const n = () => props.item.toolCalls;
	const sep = ` ${g.info} `;
	return (
		<box paddingLeft={INDENT} marginTop={1} flexShrink={0}>
			<text selectable={false} wrapMode="none">
				<Decor tone="textFaint">{`${g.rule.repeat(2)} `}</Decor>
				<Words tone="accent">{formatDuration(props.item.durationMs)}</Words>
				<Show when={n() > 0}>
					<Decor tone="textFaint">{sep}</Decor>
					<Words tone="textDim">{`${n()} tool ${n() === 1 ? "call" : "calls"}`}</Words>
				</Show>
				<Show when={props.item.microUsd !== undefined}>
					<Decor tone="textFaint">{sep}</Decor>
					<Words tone="accentAlt">
						{formatMicroUsd(props.item.microUsd ?? 0)}
					</Words>
				</Show>
				<Decor tone="textFaint">{` ${g.rule.repeat(2)}`}</Decor>
			</text>
		</box>
	);
}

/** The comet that runs along a working subagent's lane: a bright head with a fading tail. Pure. */
export function cometLine(
	width: number,
	frame: number,
): {
	readonly before: string;
	readonly tail: string;
	readonly head: string;
	readonly after: string;
} {
	const w = Math.max(6, width);
	const tailLen = Math.min(6, Math.floor(w / 4));
	const h = frame % (w + tailLen);
	const tailStart = Math.max(0, h - tailLen);
	const before = Math.min(w, tailStart);
	const tail = Math.max(0, Math.min(w, h) - tailStart);
	const head = h < w ? 1 : 0;
	return {
		before: "\u2500".repeat(before),
		tail: "\u2501".repeat(tail),
		head: head === 1 ? "\u25cf" : "",
		after: "\u2500".repeat(Math.max(0, w - before - tail - head)),
	};
}

/**
 * A subagent's block (a `task` call): a violet lane down its left edge, its label, and while it works
 * its current step and a comet running along the lane, so you can see at a glance that a subagent
 * is doing the work. When it ends the lane closes with its result.
 */
function SubagentItem(props: { tool: ToolView; width: number }) {
	const hud = useHud();
	const g = hud.glyphs;
	const t = () => props.tool;
	const running = () => t().state === "running" || t().state === "pending";
	const label = () =>
		truncateEnd(
			taskLabel(t()) ?? "subagent",
			Math.max(8, props.width - INDENT - 30),
			g.ellipsis,
		);
	const right = () => toolRight(t(), hud.now(), g.info);
	const step = () => {
		const s = t().subagent;
		if (s === undefined) return `starting${g.ellipsis}`;
		return truncateMiddle(
			sanitizeForScreen(s.step),
			Math.max(8, props.width - INDENT - 24),
			g.ellipsis,
		);
	};
	const calls = () => t().subagent?.toolCalls ?? 0;
	const comet = () => cometLine(props.width - INDENT - 6, hud.frame());
	const asciiComet = () => hud.glyphs.lane === "|";
	return (
		<box
			flexDirection="column"
			flexShrink={0}
			paddingLeft={INDENT}
			marginTop={1}
			marginBottom={1}
		>
			<text wrapMode="none">
				<Decor tone="violet">{`${g.cornerTL}${g.rule} `}</Decor>
				<StatusGlyph state={t().state} />
				<span style={{ ...hud.theme().violet, bold: true }}>
					{" subagent "}
				</span>
				<Words tone="text">{label()}</Words>
				<Words tone="textDim">{`  ${right()}`}</Words>
			</text>
			<Show
				when={running()}
				fallback={
					<text wrapMode="none">
						<Decor tone="violet">{`${g.cornerBL}${g.rule} `}</Decor>
						<Words tone={t().state === "failed" ? "red" : "textDim"}>
							{t().state === "failed"
								? sanitizeForScreen(t().errorLine ?? "failed")
								: `finished ${g.info} ${calls()} tool ${calls() === 1 ? "call" : "calls"} ${g.info} summary returned to pk`}
						</Words>
					</text>
				}
			>
				<text wrapMode="none">
					<Decor tone="violet">{`${g.lane}  `}</Decor>
					<Spinner />
					<Words tone="text">{` ${step()}`}</Words>
					<Words tone="textDim">
						{` ${g.info} ${calls()} tool ${calls() === 1 ? "call" : "calls"}`}
					</Words>
				</text>
				<text wrapMode="none">
					<Decor tone="violet">{`${g.lane}  `}</Decor>
					<Show
						when={!asciiComet()}
						fallback={
							<Decor tone="violet">{".".repeat((hud.frame() % 3) + 1)}</Decor>
						}
					>
						<Decor tone="line">{comet().before}</Decor>
						<Decor tone="violet">{comet().tail}</Decor>
						<span style={{ ...hud.theme().title, bold: true }}>
							{comet().head}
						</span>
						<Decor tone="line">{comet().after}</Decor>
					</Show>
				</text>
				<text wrapMode="none">
					<Decor tone="violet">{`${g.cornerBL}${g.rule}`}</Decor>
				</text>
			</Show>
		</box>
	);
}

function ToolItem(props: { item: Of<"tool">; width: number }) {
	const hud = useHud();
	const tool = () => hud.store.state().tools[props.item.callId];
	return (
		<Show
			when={tool()?.name === "task" ? tool() : undefined}
			fallback={<PlainToolItem item={props.item} width={props.width} />}
		>
			{(t: Accessor<ToolView>) => (
				<SubagentItem tool={t()} width={props.width} />
			)}
		</Show>
	);
}

function PlainToolItem(props: { item: Of<"tool">; width: number }) {
	const hud = useHud();
	const g = hud.glyphs;
	const tool = () => hud.store.state().tools[props.item.callId];
	const line = () => {
		const t = tool();
		if (!t) return undefined;
		const name = truncateEnd(
			sanitizeForScreen(t.name),
			NAME_CELLS - 1,
			g.ellipsis,
		);
		const right = toolRight(t, hud.now(), g.info);
		const inner = props.width - INDENT - 1;
		const rightCells = Math.min(cellWidth(right), Math.floor(inner / 2));
		const rightText = truncateEnd(right, rightCells, g.ellipsis);
		const targetRoom = Math.max(0, inner - 2 - NAME_CELLS - rightCells - 2);
		const target = truncateMiddle(
			t.target ?? taskLabel(t) ?? "",
			targetRoom,
			g.ellipsis,
		);
		const pad = Math.max(
			1,
			inner - 2 - NAME_CELLS - cellWidth(target) - cellWidth(rightText),
		);
		return { t, name, target, rightText, pad };
	};
	// spec 0040: a running task shows its subagent's current step under the line.
	const progress = (): string | undefined => {
		const t = tool();
		if (t?.subagent === undefined || t.state !== "running") return undefined;
		const n = t.subagent.toolCalls;
		const tail = ` ${g.info} ${n} tool ${n === 1 ? "call" : "calls"}`;
		const room = Math.max(4, props.width - INDENT - 4 - cellWidth(tail) - 2);
		return `${g.branch} ${truncateMiddle(sanitizeForScreen(t.subagent.step), room, g.ellipsis)}${tail}`;
	};
	// A diff shows only when `details` parses as `ToolDisplayDetails` with a `diff`; anything else is ignored.
	const diff = () => {
		const parsed = ToolDisplayDetails.safeParse(tool()?.display);
		return parsed.success ? parsed.data.diff : undefined;
	};
	// The output preview shows while Ctrl+O is on, for finished tools with no diff (spec 0013 AC-6).
	const preview = (): ToolPreview | undefined => {
		const t = tool();
		if (
			!hud.store.state().toolOutput ||
			t === undefined ||
			diff() !== undefined
		)
			return undefined;
		const lines = t.preview ?? [];
		return lines.length === 0 ? undefined : { lines, more: t.previewMore ?? 0 };
	};
	return (
		<Show when={line()}>
			{(l: Accessor<NonNullable<ReturnType<typeof line>>>) => (
				<box flexDirection="column" flexShrink={0}>
					<box paddingLeft={INDENT}>
						<text wrapMode="none">
							<StatusGlyph state={l().t.state} />
							<span> </span>
							<span style={{ ...hud.theme().title, bold: true }}>
								{l().name.padEnd(NAME_CELLS - 1)}
							</span>
							<span> </span>
							<Words tone="textDim">{l().target}</Words>
							<span>{" ".repeat(l().pad)}</span>
							<Show
								when={l().t.state === "failed"}
								fallback={<Words tone="textDim">{l().rightText}</Words>}
							>
								<Words tone={l().t.outcome === undefined ? "red" : "textDim"}>
									{l().rightText}
								</Words>
							</Show>
						</text>
					</box>
					<Show when={progress()}>
						{(p: Accessor<string>) => (
							<box paddingLeft={INDENT + 2}>
								<text wrapMode="none">
									<Words tone="textDim">{p()}</Words>
								</text>
							</box>
						)}
					</Show>
					<Show when={diff()}>
						{(d: Accessor<string>) => (
							<DiffView diff={d()} width={props.width} />
						)}
					</Show>
					<Show when={preview()}>
						{(p: Accessor<ToolPreview>) => <PreviewView preview={p()} />}
					</Show>
				</box>
			)}
		</Show>
	);
}

function isKind<K extends TranscriptItem["kind"]>(
	item: TranscriptItem,
	kind: K,
): item is Of<K> {
	return item.kind === kind;
}

/** One transcript item, by kind (AC-11 to AC-14). */
function Item(props: {
	item: Accessor<TranscriptItem>;
	index: number;
	width: number;
}) {
	const as = <K extends TranscriptItem["kind"]>(kind: K): Of<K> | undefined => {
		const item = props.item();
		return isKind(item, kind) ? item : undefined;
	};
	return (
		<Switch>
			<Match when={as("user")}>
				{(item: Accessor<Of<"user">>) => (
					<UserItem item={item()} first={props.index === 0} />
				)}
			</Match>
			<Match when={as("text")}>
				{(item: Accessor<Of<"text">>) => <TextItem item={item()} />}
			</Match>
			<Match when={as("reasoning")}>
				{(item: Accessor<Of<"reasoning">>) => <ReasoningItem item={item()} />}
			</Match>
			<Match when={as("tool")}>
				{(item: Accessor<Of<"tool">>) => (
					<ToolItem item={item()} width={props.width} />
				)}
			</Match>
			<Match when={as("notice")}>
				{(item: Accessor<Of<"notice">>) => <NoticeItem item={item()} />}
			</Match>
			<Match when={as("output")}>
				{(item: Accessor<Of<"output">>) => <OutputItem item={item()} />}
			</Match>
			<Match when={as("turn_summary")}>
				{(item: Accessor<Of<"turn_summary">>) => (
					<TurnSummaryItem item={item()} />
				)}
			</Match>
			<Match when={as("plan")}>
				{(item: Accessor<Of<"plan">>) => <PlanItem item={item()} />}
			</Match>
			<Match when={as("error")}>
				{(item: Accessor<Of<"error">>) => (
					<ErrorItem item={item()} width={props.width} />
				)}
			</Match>
		</Switch>
	);
}

/**
 * The transcript items in order. `<Index>` keeps each slot, so a streaming segment updates its text
 * in place instead of remounting.
 */
export function TranscriptItems(props: { width: number }) {
	const hud = useHud();
	return (
		<Index each={hud.store.state().transcript}>
			{(item, index) => <Item item={item} index={index} width={props.width} />}
		</Index>
	);
}
