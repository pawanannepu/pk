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

/** An open pick list: what it shows, the filter typed so far, and where the selection is. */
export interface PickState {
	readonly title: string;
	readonly options: readonly PickOption<unknown>[];
	/** Index into the filtered options. */
	readonly selected: number;
	/** What you typed to narrow the list; every word must appear in the label or detail. */
	readonly query?: string;
}

/** The options a pick list shows for its query: every word matches, label prefix hits first. Pure. */
export function filterPick<T>(
	options: readonly PickOption<T>[],
	query: string | undefined,
): readonly PickOption<T>[] {
	const words = (query ?? "")
		.toLowerCase()
		.split(/\s+/)
		.filter((w) => w !== "");
	if (words.length === 0) return options;
	const hits = options.filter((o) => {
		const hay = `${o.label} ${o.detail ?? ""}`.toLowerCase();
		return words.every((w) => hay.includes(w));
	});
	const first = words[0] ?? "";
	const rank = (o: PickOption<T>) => {
		const label = o.label.toLowerCase();
		const tail = label.slice(label.lastIndexOf("/") + 1);
		return tail.startsWith(first) ? 0 : label.includes(first) ? 1 : 2;
	};
	return hits
		.map((o, i) => ({ o, i, r: rank(o) }))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map((x) => x.o);
}

/** The most pick rows shown at once; the list scrolls with the selection. */
export const PICK_ROWS = 10;

/** The pick list a command opened, in place of the input (spec 0012). Type to filter it. */
export function PickPanel(props: { pick: PickState; width: number }) {
	const hud = useHud();
	const visible = () => filterPick(props.pick.options, props.pick.query);
	const start = () =>
		Math.max(
			0,
			Math.min(
				props.pick.selected - Math.floor(PICK_ROWS / 2),
				visible().length - PICK_ROWS,
			),
		);
	const shown = () => visible().slice(start(), start() + PICK_ROWS);
	const inner = () => props.width - 6;
	const filtering = () => (props.pick.query ?? "") !== "";
	return (
		<Panel
			width={props.width}
			title={props.pick.title}
			right={
				visible().length === 0
					? "0 of 0"
					: `${props.pick.selected + 1} of ${visible().length}`
			}
			accent="bracket"
			padX={1}
			fill={hud.theme().surfaceBg}
		>
			<Show when={filtering() || props.pick.options.length > PICK_ROWS}>
				<text selectable={false} wrapMode="none">
					<Words tone="amber">{`${hud.glyphs.caret} `}</Words>
					<Words tone={filtering() ? "text" : "textDim"}>
						{filtering()
							? sanitizeForScreen(props.pick.query ?? "")
							: "type to filter"}
					</Words>
					<Words tone="title">{filtering() ? "\u2588" : ""}</Words>
				</text>
			</Show>
			<For each={shown()}>
				{(option, i) => {
					const chosen = () => start() + i() === props.pick.selected;
					const detail = () =>
						option.detail === undefined ? "" : `  ${option.detail}`;
					const labelRoom = () =>
						Math.max(8, Math.min(inner() - 2, Math.floor(inner() * 0.55)));
					const label = () =>
						truncateEnd(
							sanitizeForScreen(option.label),
							labelRoom(),
							hud.glyphs.ellipsis,
						);
					return (
						<text selectable={false} wrapMode="none">
							<Words tone={chosen() ? "title" : "text"}>
								{`${chosen() ? hud.glyphs.caret : " "} ${label()}`}
							</Words>
							<Words tone="textDim">
								{truncateEnd(
									sanitizeForScreen(detail()),
									Math.max(0, inner() - label().length - 2),
									hud.glyphs.ellipsis,
								)}
							</Words>
						</text>
					);
				}}
			</For>
			<Show when={visible().length === 0}>
				<text selectable={false}>
					<Words tone="textDim">
						{props.pick.options.length === 0 ? "nothing to pick" : "no match"}
					</Words>
				</text>
			</Show>
			<text selectable={false} wrapMode="none">
				<Words tone="textDim">{`up/down move ${hud.glyphs.info} enter choose ${hud.glyphs.info} type to filter ${hud.glyphs.info} esc cancel`}</Words>
			</text>
		</Panel>
	);
}

/**
 * A masked field a command opened, in place of the input (spec 0017 AC-5). Shows only the length;
 * with `shown` (a plain `ask` field, spec 0042) it shows the text, its tail when it is long.
 */
export function SecretPanel(props: {
	title: string;
	length: number;
	shown?: string;
	width: number;
}) {
	const hud = useHud();
	const dots = () => {
		const room = Math.max(8, props.width - 10);
		if (props.shown !== undefined) {
			const chars = [...props.shown];
			return chars.length > room ? chars.slice(-room).join("") : props.shown;
		}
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
				<Words tone="textDim">{`type or paste ${hud.glyphs.info} enter ${props.shown === undefined ? "save" : "ok"} ${hud.glyphs.info} esc cancel`}</Words>
			</text>
		</Panel>
	);
}
