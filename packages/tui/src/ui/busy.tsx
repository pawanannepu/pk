import { type Accessor, Show } from "solid-js";
import { formatDuration, formatTokens } from "../format.ts";
import type { HudState } from "../hud/state.ts";
import { type Quote, quoteAt, quoteTones } from "../quotes/quotes.ts";
import { sanitizeForScreen, truncateEnd } from "../text.ts";
import { useHud } from "./context.tsx";
import { Decor, Spinner, Words } from "./primitives.tsx";

/** Columns the busy line sits in from the left edge, like the transcript. */
const INDENT = 2;
/** Characters per token for the estimate of a reply still streaming. */
const CHARS_PER_TOKEN = 4;

/**
 * What pk is doing now, in a few words (spec 0040): the subagents at work, the tool running, thinking
 * or writing. Pure.
 */
export function busyWord(state: HudState): string {
	const running = Object.values(state.tools).filter(
		(t) => t.state === "running",
	);
	const tasks = running.filter((t) => t.name === "task").length;
	if (tasks > 1) return `${tasks} subagents working`;
	if (tasks === 1) return "subagent working";
	const tool = running[0];
	if (tool !== undefined) return `running ${sanitizeForScreen(tool.name)}`;
	const kind = state.openSegment?.kind;
	switch (kind) {
		case "reasoning":
			return "thinking";
		case "text":
			return "writing";
		case undefined:
			return "working";
		default: {
			const unreachable: never = kind;
			return unreachable;
		}
	}
}

/** Output tokens this turn: counted ones plus an estimate for the reply still streaming. Pure. */
export function turnTokens(state: HudState): number {
	return (
		(state.turn.outputTokens ?? 0) +
		Math.round((state.turn.streamedChars ?? 0) / CHARS_PER_TOKEN)
	);
}

/**
 * The line above the input while a turn runs (spec 0040): spinner, what pk is doing, elapsed time,
 * output tokens and the interrupt key, then a quote under it that changes every few seconds.
 */
export function BusyLine(props: { width: number }) {
	const hud = useHud();
	const g = hud.glyphs;
	const state = () => hud.store.state();
	const elapsed = () =>
		Math.max(0, hud.now() - (state().turn.startedAt ?? hud.now()));
	const status = () => {
		const tokens = turnTokens(state());
		return [
			formatDuration(elapsed()),
			...(tokens > 0 ? [`${g.tokensOut} ${formatTokens(tokens)} tokens`] : []),
			"esc to interrupt",
		].join(` ${g.info} `);
	};
	const quote = () => {
		const id = state().turn.turnId;
		return id === undefined ? undefined : quoteAt(id, elapsed());
	};
	const room = () => Math.max(10, props.width - INDENT - 1);
	return (
		<box
			flexDirection="column"
			paddingLeft={INDENT}
			marginTop={1}
			flexShrink={0}
		>
			<text selectable={false} wrapMode="none">
				<Spinner />
				<Words tone="amber">{` ${busyWord(state())}${g.ellipsis} `}</Words>
				<Words tone="textDim">
					{truncateEnd(
						`(${status()})`,
						Math.max(0, room() - busyWord(state()).length - 4),
						g.ellipsis,
					)}
				</Words>
			</text>
			<Show when={quote()}>
				{(q: Accessor<Quote>) => (
					<box
						flexDirection="row"
						marginTop={1}
						paddingLeft={2}
						paddingRight={2}
						width={Math.max(20, Math.min(props.width - INDENT - 2, 96))}
					>
						<text selectable={false} width={2} wrapMode="none">
							<Decor tone={quoteTones(q()).author}>{`${g.bar} `}</Decor>
						</text>
						<box flexDirection="column" flexGrow={1}>
							<text selectable={false} wrapMode="word">
								<span
									style={{ ...hud.theme()[quoteTones(q()).text], italic: true }}
								>
									{`\u201c${sanitizeForScreen(q().text)}\u201d`}
								</span>
							</text>
							<text selectable={false} wrapMode="none">
								<Words
									tone={quoteTones(q()).author}
								>{`${g.dash} ${sanitizeForScreen(q().author)}`}</Words>
							</text>
						</box>
					</box>
				)}
			</Show>
		</box>
	);
}
