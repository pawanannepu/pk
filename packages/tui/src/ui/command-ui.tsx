import { For, Show } from "solid-js";
import type { PickOption, SlashCommand } from "../commands/registry.ts";
import { sanitizeForScreen, truncateEnd } from "../text.ts";
import { useHud } from "./context.tsx";
import { Panel, Words } from "./primitives.tsx";

/** The suggestion list above the input while you type `/` (spec 0012 AC-4). */
export function Suggestions(props: {
	items: readonly SlashCommand[];
	selected: number;
	width: number;
}) {
	const hud = useHud();
	const nameWidth = () =>
		Math.max(...props.items.map((c) => c.name.length + 1), 6);
	return (
		<box flexDirection="column" flexShrink={0} paddingLeft={2}>
			<For each={props.items}>
				{(command, i) => (
					<text selectable={false} wrapMode="none">
						<Words tone={i() === props.selected ? "title" : "text"}>
							{`${i() === props.selected ? hud.glyphs.caret : " "} ${`/${command.name}`.padEnd(nameWidth())}`}
						</Words>
						<Words tone="textDim">
							{`  ${truncateEnd(command.description, Math.max(10, props.width - nameWidth() - 8), hud.glyphs.ellipsis)}`}
						</Words>
					</text>
				)}
			</For>
		</box>
	);
}

/** An open pick list: what it shows and where the selection is. */
export interface PickState {
	readonly title: string;
	readonly options: readonly PickOption<unknown>[];
	readonly selected: number;
}

/** The most pick rows shown at once; the list scrolls with the selection. */
export const PICK_ROWS = 10;

/** The pick list a command opened, in place of the input (spec 0012). */
export function PickPanel(props: { pick: PickState; width: number }) {
	const hud = useHud();
	const start = () =>
		Math.max(
			0,
			Math.min(
				props.pick.selected - Math.floor(PICK_ROWS / 2),
				props.pick.options.length - PICK_ROWS,
			),
		);
	const shown = () => props.pick.options.slice(start(), start() + PICK_ROWS);
	const inner = () => props.width - 6;
	return (
		<Panel
			width={props.width}
			title={props.pick.title}
			right={`${props.pick.selected + 1} of ${props.pick.options.length}`}
			accent="bracket"
			padX={1}
			fill={hud.theme().surfaceBg}
		>
			<For each={shown()}>
				{(option, i) => {
					const chosen = () => start() + i() === props.pick.selected;
					const detail = () =>
						option.detail === undefined ? "" : `  ${option.detail}`;
					return (
						<text selectable={false} wrapMode="none">
							<Words tone={chosen() ? "title" : "text"}>
								{`${chosen() ? hud.glyphs.caret : " "} ${truncateEnd(sanitizeForScreen(option.label), Math.max(8, inner() - detail().length - 2), hud.glyphs.ellipsis)}`}
							</Words>
							<Words tone="textDim">{sanitizeForScreen(detail())}</Words>
						</text>
					);
				}}
			</For>
			<Show when={props.pick.options.length === 0}>
				<text selectable={false}>
					<Words tone="textDim">nothing to pick</Words>
				</text>
			</Show>
			<text selectable={false} wrapMode="none">
				<Words tone="textDim">{`up/down move ${hud.glyphs.info} enter choose ${hud.glyphs.info} esc cancel`}</Words>
			</text>
		</Panel>
	);
}

/** A masked field a command opened, in place of the input (spec 0017 AC-5). Shows only the length. */
export function SecretPanel(props: {
	title: string;
	length: number;
	width: number;
}) {
	const hud = useHud();
	const dots = () => {
		const room = Math.max(8, props.width - 10);
		return props.length > room
			? `${hud.glyphs.secretDot.repeat(room - 6)} (${props.length})`
			: hud.glyphs.secretDot.repeat(props.length);
	};
	return (
		<Panel
			width={props.width}
			title={props.title}
			accent="bracket"
			padX={1}
			fill={hud.theme().surfaceBg}
		>
			<text selectable={false} wrapMode="none">
				<Words tone="title">{`${hud.glyphs.caret} `}</Words>
				<Words tone="text">{dots()}</Words>
			</text>
			<text selectable={false} wrapMode="none">
				<Words tone="textDim">{`type or paste ${hud.glyphs.info} enter save ${hud.glyphs.info} esc cancel`}</Words>
			</text>
		</Panel>
	);
}
