import type { ContextReport } from "@pk/agent";
import { type Accessor, createMemo, For, type JSX, Show } from "solid-js";
import { formatMicroUsd, formatTokens } from "../format.ts";
import { CONTEXT_WARN_RATIO } from "../hud-constants.ts";
import { RAIL_WIDTH } from "../layout.ts";
import { PANEL_FRAME_ROWS } from "../rail-fit.ts";
import { truncateEnd } from "../text.ts";
import { type Chats, ChatsPanel } from "./chats.tsx";
import { useHud } from "./context.tsx";
import { type Explorer, ExplorerPanel } from "./explorer.tsx";
import { Decor, Gauge, Panel, Sparkline, Words } from "./primitives.tsx";

/** Panel width inside a rail: the rail minus its `vrule`. */
const PANEL_WIDTH = RAIL_WIDTH - 1;
/** Content width inside a rail panel's 1 column margins. */
const CONTENT = PANEL_WIDTH - 2;
/** Content rows of the CONTEXT panel. */
export const CONTEXT_ROWS = 10;
/** Content rows of the TOKENS and COST panels. */
export const TOKENS_ROWS = 3;
export const COST_ROWS = 3;
/** Bars in the TOKENS sparkline, so the total and the call count still fit beside it. */
const SPARK_BARS = 8;

function Row(props: { children: JSX.Element }) {
	return (
		<text selectable={false} height={1} wrapMode="none">
			{props.children}
		</text>
	);
}

function RailPanel(props: {
	title: string;
	subtitle?: string;
	rows: number;
	children: JSX.Element;
}) {
	return (
		<Panel
			width={PANEL_WIDTH}
			title={props.title}
			{...(props.subtitle === undefined ? {} : { subtitle: props.subtitle })}
			padX={1}
		>
			<box flexDirection="column" height={props.rows} overflow="hidden">
				{props.children}
			</box>
		</Panel>
	);
}

/** The inner edge of a rail: one `vrule` column in `line`. */
function RailEdge(props: { height: number }) {
	const g = useHud().glyphs;
	return (
		<text selectable={false} width={1} height={props.height} wrapMode="char">
			<Decor tone="line">{g.vrule.repeat(props.height)}</Decor>
		</text>
	);
}

/** One slice of the context window, for the CONTEXT bars. */
export interface ContextSlice {
	readonly label: string;
	readonly tokens: number;
}

/** The report's rows grouped into system, tools, memory and chat, in tokens. Pure. */
export function contextSlices(report: ContextReport): readonly ContextSlice[] {
	const sum = { system: 0, tools: 0, memory: 0, chat: 0 };
	for (const row of report.rows) {
		const tokens = Math.ceil(row.chars / 4);
		if (row.label.startsWith("tool definitions")) sum.tools += tokens;
		else if (row.label === "long-term memory") sum.memory += tokens;
		else if (row.label === "messages") sum.chat += tokens;
		else sum.system += tokens;
	}
	return [
		{ label: "system", tokens: sum.system },
		{ label: "tools", tokens: sum.tools },
		{ label: "memory", tokens: sum.memory },
		{ label: "chat", tokens: sum.chat },
	];
}

/** The CONTEXT panel: the window gauge, what fills it, and the memory tiers. */
function ContextPanel(props: { rows: number }) {
	const hud = useHud();
	const g = hud.glyphs;
	const state = hud.store.state;
	// Pulled from the session after each call, message, model switch or clear.
	const report = createMemo(() => {
		state().usage.calls;
		state().transcript.length;
		state().model;
		state().todos;
		return hud.options.session.contextReport?.();
	});
	const window = () => state().contextWindow ?? report()?.contextWindow;
	const used = () => {
		const r = report();
		const last = state().usage.lastContextTokens;
		if (last > 0) return { tokens: last, estimate: false };
		return { tokens: r?.estimatedTokens ?? 0, estimate: true };
	};
	const ratio = () => {
		const w = window();
		return w === undefined || w === 0 ? 0 : used().tokens / w;
	};
	const warn = () => ratio() >= CONTEXT_WARN_RATIO;
	const slices = () => {
		const r = report();
		return r === undefined ? [] : contextSlices(r);
	};
	const biggest = () => Math.max(1, ...slices().map((s) => s.tokens));
	const memory = () => report()?.memory;
	const barCells = 8;
	return (
		<RailPanel title="CONTEXT" rows={props.rows}>
			<Row>
				<Gauge ratio={ratio()} cells={CONTENT - 6} warn={warn()} />
				<Words tone={warn() ? "amber" : "title"}>
					{` ${String(Math.round(ratio() * 100)).padStart(3)}%`}
				</Words>
			</Row>
			<Row>
				<Words tone="text">{`${used().estimate ? "~" : ""}${formatTokens(used().tokens)}`}</Words>
				<Words tone="textDim">
					{` of ${window() === undefined ? "?" : formatTokens(window() ?? 0)} tokens`}
				</Words>
			</Row>
			<For each={slices()}>
				{(slice) => {
					const filled = () =>
						slice.tokens === 0
							? 0
							: Math.max(1, Math.round((slice.tokens / biggest()) * barCells));
					return (
						<Row>
							<Words tone="textDim">{slice.label.padEnd(7)}</Words>
							<Decor tone={slice.label === "chat" ? "amber" : "bracket"}>
								{g.gaugeFull.repeat(filled())}
							</Decor>
							<Decor tone="line">
								{g.gaugeEmpty.repeat(barCells - filled())}
							</Decor>
							<Words tone="text">
								{` ${formatTokens(slice.tokens)}`.padStart(
									CONTENT - 7 - barCells,
								)}
							</Words>
						</Row>
					);
				}}
			</For>
			<Row>
				<Decor tone="line">{`${g.rule.repeat(2)} `}</Decor>
				<Words tone="textDim">memory</Words>
				<Decor tone="line">{` ${g.rule.repeat(Math.max(0, CONTENT - 10))}`}</Decor>
			</Row>
			<Row>
				<Words tone="textDim">{"short ".padEnd(8)}</Words>
				<Words tone="text">
					{memory() === undefined
						? "-"
						: `${memory()?.keptTurns ?? 0}/${memory()?.turns ?? 0} turns`}
				</Words>
				<Show when={memory()?.sliding}>
					<Words tone="amber">{` ${g.info} ${memory()?.clearedResults ?? 0} cleared`}</Words>
				</Show>
			</Row>
			<Row>
				<Words tone="textDim">{"long ".padEnd(8)}</Words>
				<Words tone="text">
					{memory() === undefined
						? "-"
						: `${memory()?.notes ?? 0} note${memory()?.notes === 1 ? "" : "s"}`}
				</Words>
			</Row>
			<Row>
				<Words tone="textDim">{"summary ".padEnd(8)}</Words>
				<Words tone={memory()?.summarized ? "green" : "text"}>
					{(memory()?.compactions ?? 0) === 0
						? memory()?.summarized
							? "resumed"
							: "none yet"
						: `${memory()?.compactions}x compacted`}
				</Words>
			</Row>
		</RailPanel>
	);
}

/** The left rail: CONTEXT (window, memory tiers) above the FILES explorer. */
export function LeftRail(props: {
	height: number;
	explorer: Explorer;
	explorerFocused: boolean;
	onExplorerClick: (index: number) => void;
	/** Where the rail sits: `right` when files borrow the right rail's place in a narrow window. */
	side?: "left" | "right";
}) {
	const contextRows = () =>
		Math.max(0, Math.min(CONTEXT_ROWS, props.height - PANEL_FRAME_ROWS - 4));
	const filesRows = () =>
		Math.max(
			1,
			props.height -
				(contextRows() > 0 ? contextRows() + PANEL_FRAME_ROWS : 0) -
				PANEL_FRAME_ROWS,
		);
	return (
		<box flexDirection="row" width={RAIL_WIDTH} flexShrink={0}>
			<Show when={props.side === "right"}>
				<RailEdge height={props.height} />
			</Show>
			<box flexDirection="column" width={PANEL_WIDTH}>
				<Show when={contextRows() > 0}>
					<ContextPanel rows={contextRows()} />
				</Show>
				<ExplorerPanel
					explorer={props.explorer}
					width={PANEL_WIDTH}
					rows={filesRows()}
					focused={props.explorerFocused}
					onClick={props.onExplorerClick}
				/>
			</box>
			<Show when={props.side !== "right"}>
				<RailEdge height={props.height} />
			</Show>
		</box>
	);
}

/** TOKENS: session totals by kind and the output of recent calls. */
function TokensPanel() {
	const hud = useHud();
	const g = hud.glyphs;
	const usage = () => hud.store.state().usage;
	return (
		<RailPanel title="TOKENS" rows={TOKENS_ROWS}>
			<Show
				when={usage().calls > 0}
				fallback={
					<Row>
						<Words tone="textDim">no calls yet</Words>
					</Row>
				}
			>
				<Row>
					<Words tone="textDim">in </Words>
					<Words tone="text">
						{formatTokens(usage().inputTokens).padEnd(8)}
					</Words>
					<Words tone="textDim">out </Words>
					<Words tone="text">{formatTokens(usage().outputTokens)}</Words>
				</Row>
				<Row>
					<Words tone="textDim">cache </Words>
					<Words tone="text">{formatTokens(usage().cacheReadTokens)}</Words>
					<Words tone="textDim">{` read ${g.info} `}</Words>
					<Words tone="text">{formatTokens(usage().cacheWriteTokens)}</Words>
					<Words tone="textDim"> write</Words>
				</Row>
				<Row>
					<Sparkline values={usage().recentOutput.slice(-SPARK_BARS)} />
					<Words tone="text">{` ${formatTokens(usage().totalTokens)}`}</Words>
					<Words tone="textDim">{` ${g.info} ${usage().calls} call${usage().calls === 1 ? "" : "s"}`}</Words>
				</Row>
			</Show>
		</RailPanel>
	);
}

const usd = (n: number): string =>
	`$${n < 1 ? n.toFixed(2) : n.toFixed(n < 10 ? 2 : 1)}`;

/** COST: the session's real spend, the last turn's, and the current model's price. */
function CostPanel() {
	const hud = useHud();
	const g = hud.glyphs;
	const state = hud.store.state;
	const price = () => hud.options.priceOf?.(state().model);
	return (
		<RailPanel title="COST" rows={COST_ROWS}>
			<Row>
				<Show
					when={state().cost.pricedCalls > 0}
					fallback={
						<Words tone="textDim">
							{state().usage.calls === 0 ? "no calls yet" : "price unknown"}
						</Words>
					}
				>
					<span style={{ ...hud.theme().green, bold: true }}>
						{formatMicroUsd(state().cost.knownMicroUsd)}
					</span>
					<Words tone="textDim"> this session</Words>
				</Show>
			</Row>
			<Show when={state().usage.calls > 0}>
				<Row>
					<Show
						when={state().cost.unknownCalls > 0}
						fallback={
							<>
								<Words tone="textDim">last turn </Words>
								<Words tone="text">
									{formatMicroUsd(state().cost.lastTurnMicroUsd)}
								</Words>
							</>
						}
					>
						<Words tone="amber">
							{`${state().cost.unknownCalls} unpriced call${state().cost.unknownCalls === 1 ? "" : "s"}`}
						</Words>
					</Show>
				</Row>
			</Show>
			<Row>
				<Show
					when={price()}
					fallback={<Words tone="textDim">model price unknown</Words>}
				>
					{(p: Accessor<{ input: number; output: number }>) => (
						<Words tone="textDim">
							{truncateEnd(
								`${usd(p().input)} in ${g.info} ${usd(p().output)} out /M`,
								CONTENT,
								g.ellipsis,
							)}
						</Words>
					)}
				</Show>
			</Row>
		</RailPanel>
	);
}

/** The right rail: CHATS (this project's sessions) above TOKENS and COST. */
export function RightRail(props: {
	height: number;
	chats: Chats;
	chatsFocused: boolean;
	onChatClick: (index: number) => void;
}) {
	const below = TOKENS_ROWS + COST_ROWS + PANEL_FRAME_ROWS * 2;
	const chatsRows = () => Math.max(1, props.height - below - PANEL_FRAME_ROWS);
	const showStats = () => props.height - below >= PANEL_FRAME_ROWS + 3;
	return (
		<box flexDirection="row" width={RAIL_WIDTH} flexShrink={0}>
			<RailEdge height={props.height} />
			<box flexDirection="column" width={PANEL_WIDTH}>
				<ChatsPanel
					chats={props.chats}
					width={PANEL_WIDTH}
					rows={
						showStats()
							? chatsRows()
							: Math.max(1, props.height - PANEL_FRAME_ROWS)
					}
					focused={props.chatsFocused}
					onClick={props.onChatClick}
				/>
				<Show when={showStats()}>
					<TokensPanel />
					<CostPanel />
				</Show>
			</box>
		</box>
	);
}
