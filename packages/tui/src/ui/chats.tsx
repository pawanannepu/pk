import type { Logger } from "@pk/env";
import { type Accessor, createSignal, For, Show } from "solid-js";
import { agoText, scrollStart } from "../file-tree.ts";
import type { ChatSummary, TuiChats } from "../session.ts";
import { sanitizeForScreen, truncateEnd } from "../text.ts";
import { useHud } from "./context.tsx";
import { Decor, Panel, Words } from "./primitives.tsx";

/** What Enter on a chats row does. */
export type ChatAction =
	| { readonly kind: "new" }
	| { readonly kind: "open"; readonly id: string }
	| { readonly kind: "none" };

/** The chats rail's state: this project's saved chats and the selection (row 0 is "new chat"). */
export interface Chats {
	readonly list: Accessor<readonly ChatSummary[]>;
	readonly cursor: Accessor<number>;
	readonly current: Accessor<string | undefined>;
	refresh(): void;
	move(step: number): void;
	moveTo(index: number): void;
	/** What the selected row asks for. */
	action(): ChatAction;
}

/** Creates the chats state over the chats port. */
export function createChats(
	chats: TuiChats | undefined,
	logger: Logger,
): Chats {
	const [list, setList] = createSignal<readonly ChatSummary[]>([]);
	const [cursor, setCursor] = createSignal(0);
	const [current, setCurrent] = createSignal<string | undefined>(
		chats?.current(),
	);
	let generation = 0;
	const count = () => list().length + 1;
	return {
		list,
		cursor,
		current,
		refresh() {
			if (chats === undefined) return;
			const mine = ++generation;
			setCurrent(chats.current());
			chats.list().then(
				(all) => {
					if (mine !== generation) return;
					setList(all);
					setCursor((c) => Math.min(c, all.length));
				},
				(error: unknown) =>
					logger.debug("tui.chats_list_failed", { error: String(error) }),
			);
		},
		move(step) {
			setCursor((c) => Math.max(0, Math.min(count() - 1, c + step)));
		},
		moveTo(index) {
			setCursor(Math.max(0, Math.min(count() - 1, index)));
		},
		action() {
			const c = cursor();
			if (c === 0) return { kind: "new" };
			const chat = list()[c - 1];
			if (chat === undefined || chat.id === current()) return { kind: "none" };
			return { kind: "open", id: chat.id };
		},
	};
}

/** The CHATS panel: a new chat row, then every saved chat of this project, newest first. */
export function ChatsPanel(props: {
	chats: Chats;
	width: number;
	rows: number;
	focused: boolean;
	onClick: (index: number) => void;
}) {
	const hud = useHud();
	const g = hud.glyphs;
	const state = hud.store.state;
	const content = () => props.width - 2;
	/** Each chat takes two rows: title, then when and how long. */
	const fits = () => Math.max(1, Math.floor((props.rows - 1) / 2));
	const start = () =>
		props.chats.cursor() === 0
			? 0
			: scrollStart(
					props.chats.cursor() - 1,
					props.chats.list().length,
					fits(),
				);
	const shown = () => props.chats.list().slice(start(), start() + fits());
	const liveTitle = () => {
		const first = state().transcript.find((t) => t.kind === "user");
		return first !== undefined && first.kind === "user"
			? first.text.replace(/\s+/g, " ").trim()
			: undefined;
	};
	const isCurrentSaved = () =>
		props.chats.list().some((c) => c.id === props.chats.current());
	return (
		<Panel
			width={props.width}
			title="CHATS"
			right={props.focused ? "esc" : "^s"}
			accent={props.focused ? "amber" : "bracket"}
			padX={1}
		>
			<box flexDirection="column" height={props.rows} overflow="hidden">
				{/* biome-ignore lint/a11y/noStaticElementInteractions: an OpenTUI box in a terminal, not a DOM element; keys reach it through the shell */}
				<box
					height={1}
					backgroundColor={
						props.focused && props.chats.cursor() === 0
							? hud.theme().selectionBg.bg
							: "transparent"
					}
					onMouseDown={() => props.onClick(0)}
				>
					<text selectable={false} wrapMode="none">
						<Decor tone="amber">{`${g.plus} `}</Decor>
						<Words
							tone={
								props.focused && props.chats.cursor() === 0 ? "title" : "text"
							}
						>
							new chat
						</Words>
						<Words tone="textDim">{"  /clear"}</Words>
					</text>
				</box>
				<Show when={!isCurrentSaved() && liveTitle() !== undefined}>
					<text selectable={false} height={1} wrapMode="none">
						<Decor tone="green">{`${g.lamp} `}</Decor>
						<Words tone="text">
							{truncateEnd(
								sanitizeForScreen(liveTitle() ?? ""),
								content() - 2,
								g.ellipsis,
							)}
						</Words>
					</text>
				</Show>
				<Show
					when={props.chats.list().length > 0}
					fallback={
						<text selectable={false} height={1} wrapMode="none">
							<Words tone="textDim">no saved chats yet</Words>
						</text>
					}
				>
					<For each={shown()}>
						{(chat, i) => {
							const index = () => start() + i() + 1;
							const active = () =>
								props.focused && props.chats.cursor() === index();
							const mine = () => chat.id === props.chats.current();
							return (
								// biome-ignore lint/a11y/noStaticElementInteractions: an OpenTUI box in a terminal, not a DOM element; keys reach it through the shell
								<box
									flexDirection="column"
									height={2}
									backgroundColor={
										active() ? hud.theme().selectionBg.bg : "transparent"
									}
									onMouseDown={() => props.onClick(index())}
								>
									<text selectable={false} height={1} wrapMode="none">
										<Decor tone={mine() ? "green" : "textDim"}>
											{`${mine() ? g.lamp : g.pending} `}
										</Decor>
										<Words tone={active() || mine() ? "title" : "text"}>
											{truncateEnd(
												sanitizeForScreen(chat.title),
												content() - 2,
												g.ellipsis,
											)}
										</Words>
									</text>
									<text selectable={false} height={1} wrapMode="none">
										<Words tone="textDim">
											{truncateEnd(
												`  ${mine() ? `this chat ${g.info} ` : ""}${agoText(chat.lastAt, hud.clock.now())} ${g.info} ${chat.messages} msgs`,
												content(),
												g.ellipsis,
											)}
										</Words>
									</text>
								</box>
							);
						}}
					</For>
				</Show>
			</box>
		</Panel>
	);
}
