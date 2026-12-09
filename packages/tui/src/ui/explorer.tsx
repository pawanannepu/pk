import type { Logger } from "@pk/env";
import { type Accessor, createMemo, createSignal, For, Show } from "solid-js";
import {
	EMPTY_TREE,
	parentOf,
	scrollStart,
	type TreeRow,
	type TreeState,
	toggleDir,
	treeRows,
	withChildren,
	withLoading,
} from "../file-tree.ts";
import type { TuiWorkspace } from "../session.ts";
import { cellWidth, sanitizeForScreen, truncateEnd } from "../text.ts";
import { useHud } from "./context.tsx";
import { Decor, Panel, Words } from "./primitives.tsx";

/** The most lines a file preview reads. */
export const PREVIEW_MAX_LINES = 2_000;

/** A file open in the preview over the transcript. */
export interface FilePreview {
	readonly path: string;
	readonly lines: readonly string[];
	/** The first line shown. */
	readonly top: number;
	/** Set when the file could not be shown as text. */
	readonly error?: string;
}

/** The file explorer's state and actions; the shell routes keys and clicks here. */
export interface Explorer {
	readonly rows: Accessor<readonly TreeRow[]>;
	readonly cursor: Accessor<number>;
	readonly preview: Accessor<FilePreview | undefined>;
	readonly loaded: Accessor<boolean>;
	/** Loads the root on first use. */
	start(): void;
	move(step: number): void;
	moveTo(index: number): void;
	/** Enter: a folder opens or closes, a file opens in the preview. */
	activate(): void;
	/** Right: opens a folder. */
	expand(): void;
	/** Left: closes a folder, or jumps to its parent. */
	collapse(): void;
	/** The selected row's path, for an `@path` mention in the prompt. */
	selectedPath(): string | undefined;
	scrollPreview(step: number): void;
	closePreview(): void;
	/** Reads every open folder again (after the agent changed files). */
	refresh(): void;
}

/** Creates the explorer over the workspace port. */
export function createExplorer(
	workspace: TuiWorkspace | undefined,
	logger: Logger,
): Explorer {
	const [tree, setTree] = createSignal<TreeState>(EMPTY_TREE);
	const [cursor, setCursor] = createSignal(0);
	const [preview, setPreview] = createSignal<FilePreview | undefined>();
	const [loaded, setLoaded] = createSignal(false);
	const rows = createMemo(() => treeRows(tree()));

	const load = (dir: string) => {
		if (workspace === undefined) return;
		setTree((t) => withLoading(t, dir));
		workspace.list(dir).then(
			(entries) => {
				setTree((t) => withChildren(t, dir, entries));
				if (dir === "") setLoaded(true);
			},
			(error: unknown) => {
				logger.debug("tui.explorer_list_failed", { dir, error: String(error) });
				setTree((t) => withChildren(t, dir, []));
				if (dir === "") setLoaded(true);
			},
		);
	};

	const selected = () => rows()[cursor()];

	const openFile = (path: string) => {
		if (workspace === undefined) return;
		setPreview({ path, lines: ["reading..."], top: 0 });
		workspace.read(path).then(
			(text) => {
				if (preview()?.path !== path) return;
				setPreview(
					text === undefined
						? { path, lines: [], top: 0, error: "binary or unreadable file" }
						: {
								path,
								lines: text.split(/\r?\n/).slice(0, PREVIEW_MAX_LINES),
								top: 0,
							},
				);
			},
			() => setPreview({ path, lines: [], top: 0, error: "could not read" }),
		);
	};

	const toggle = (row: TreeRow) => {
		const opening = !tree().expanded.has(row.path);
		setTree((t) => toggleDir(t, row.path));
		if (opening && !tree().children.has(row.path)) load(row.path);
	};

	return {
		rows,
		cursor,
		preview,
		loaded,
		start() {
			if (!loaded() && !tree().loading.has("")) load("");
		},
		move(step) {
			const n = rows().length;
			if (n === 0) return;
			setCursor((c) => Math.max(0, Math.min(n - 1, c + step)));
		},
		moveTo(index) {
			const n = rows().length;
			if (n === 0) return;
			setCursor(Math.max(0, Math.min(n - 1, index)));
		},
		activate() {
			const row = selected();
			if (row === undefined) return;
			if (row.kind === "dir") toggle(row);
			else openFile(row.path);
		},
		expand() {
			const row = selected();
			if (row === undefined) return;
			if (row.kind === "dir" && !row.open) toggle(row);
			else if (row.kind === "file") openFile(row.path);
		},
		collapse() {
			const row = selected();
			if (row === undefined) return;
			if (row.kind === "dir" && row.open) {
				toggle(row);
				return;
			}
			const parent = parentOf(row.path);
			if (parent === "") return;
			const index = rows().findIndex((r) => r.path === parent);
			if (index >= 0) setCursor(index);
		},
		selectedPath: () => selected()?.path,
		scrollPreview(step) {
			setPreview((p) =>
				p === undefined
					? p
					: {
							...p,
							top: Math.max(
								0,
								Math.min(Math.max(0, p.lines.length - 1), p.top + step),
							),
						},
			);
		},
		closePreview: () => setPreview(undefined),
		refresh() {
			for (const dir of tree().children.keys()) {
				if (dir === "" || tree().expanded.has(dir)) load(dir);
			}
		},
	};
}

/** The FILES panel: the project tree, navigable with keys or the mouse. */
export function ExplorerPanel(props: {
	explorer: Explorer;
	width: number;
	rows: number;
	focused: boolean;
	onClick: (index: number) => void;
}) {
	const hud = useHud();
	const g = hud.glyphs;
	const state = hud.store.state;
	const content = () => props.width - 2;
	const all = () => props.explorer.rows();
	const start = () =>
		scrollStart(props.explorer.cursor(), all().length, props.rows);
	const shown = () => all().slice(start(), start() + props.rows);
	/** Files this session touched, by path, so the tree marks them. */
	const touched = createMemo(() => {
		const map = new Map<string, "edit" | "read">();
		for (const f of state().files) {
			map.set(f.path, f.added > 0 || f.removed > 0 ? "edit" : "read");
		}
		return map;
	});
	const markOf = (path: string) => {
		for (const [p, kind] of touched()) {
			if (p === path || p.endsWith(`/${path}`)) return kind;
		}
		return undefined;
	};
	const folderName = () => {
		const parts = hud.options.info.projectRoot
			.split("/")
			.filter((p) => p !== "");
		return sanitizeForScreen(parts.at(-1) ?? "project");
	};
	return (
		<Panel
			width={props.width}
			title="FILES"
			subtitle={folderName()}
			right={props.focused ? "esc" : "^e"}
			accent={props.focused ? "amber" : "bracket"}
			padX={1}
		>
			<box flexDirection="column" height={props.rows} overflow="hidden">
				<Show
					when={hud.options.workspace !== undefined}
					fallback={
						<text selectable={false} height={1}>
							<Words tone="textDim">no folder</Words>
						</text>
					}
				>
					<Show
						when={props.explorer.loaded()}
						fallback={
							<text selectable={false} height={1}>
								<Words tone="textDim">{`reading${g.ellipsis}`}</Words>
							</text>
						}
					>
						<Show
							when={all().length > 0}
							fallback={
								<text selectable={false} height={1}>
									<Words tone="textDim">empty folder</Words>
								</text>
							}
						>
							<For each={shown()}>
								{(row, i) => {
									const index = () => start() + i();
									const active = () =>
										props.focused && index() === props.explorer.cursor();
									const indent = () => "  ".repeat(Math.min(row.depth, 6));
									const icon = () =>
										row.kind === "dir"
											? row.loading
												? (g.spinner[hud.frame() % g.spinner.length] ?? "~")
												: row.open
													? g.treeOpen
													: g.treeClosed
											: " ";
									const mark = () => markOf(row.path);
									const room = () =>
										content() - cellWidth(indent()) - 2 - (mark() ? 2 : 0);
									const name = () =>
										truncateEnd(
											sanitizeForScreen(
												row.kind === "dir" ? `${row.name}/` : row.name,
											),
											Math.max(3, room()),
											g.ellipsis,
										);
									return (
										// biome-ignore lint/a11y/noStaticElementInteractions: an OpenTUI box in a terminal, not a DOM element; keys reach it through the shell
										<box
											height={1}
											flexDirection="row"
											backgroundColor={
												active() ? hud.theme().selectionBg.bg : "transparent"
											}
											onMouseDown={() => props.onClick(index())}
										>
											<text selectable={false} wrapMode="none">
												<span>{indent()}</span>
												<Decor
													tone={row.kind === "dir" ? "bracket" : "textDim"}
												>
													{`${icon()} `}
												</Decor>
												<Words
													tone={
														active()
															? "title"
															: row.kind === "dir"
																? "text"
																: "textDim"
													}
												>
													{name()}
												</Words>
												<Show when={mark()}>
													{(m: Accessor<"edit" | "read">) => (
														<Decor tone={m() === "edit" ? "amber" : "textDim"}>
															{` ${m() === "edit" ? g.lamp : g.info}`}
														</Decor>
													)}
												</Show>
											</text>
										</box>
									);
								}}
							</For>
						</Show>
					</Show>
				</Show>
			</box>
		</Panel>
	);
}

/** The file preview drawn over the transcript while a file is open. */
export function PreviewPane(props: {
	preview: FilePreview;
	width: number;
	height: number;
}) {
	const hud = useHud();
	const g = hud.glyphs;
	const body = () => Math.max(1, props.height - 3);
	const gutter = () => String(props.preview.lines.length).length;
	const shown = () =>
		props.preview.lines.slice(props.preview.top, props.preview.top + body());
	const inner = () => props.width - 4;
	return (
		<box
			flexDirection="column"
			width={props.width}
			height={props.height}
			backgroundColor={hud.theme().canvasBg}
		>
			<Panel
				width={props.width}
				title={sanitizeForScreen(props.preview.path)}
				right={
					props.preview.error ??
					`${Math.min(props.preview.lines.length, props.preview.top + 1)}-${Math.min(props.preview.lines.length, props.preview.top + body())} of ${props.preview.lines.length}`
				}
				accent="amber"
				padX={1}
				fill={hud.theme().surfaceBg}
			>
				<box flexDirection="column" height={body()} overflow="hidden">
					<For each={shown()}>
						{(line, i) => (
							<text selectable={true} height={1} wrapMode="none">
								<Decor tone="textFaint">
									{`${String(props.preview.top + i() + 1).padStart(gutter())} ${g.vrule} `}
								</Decor>
								<Words tone="text">
									{truncateEnd(
										sanitizeForScreen(line.replace(/\t/g, "  ")),
										Math.max(4, inner() - gutter() - 3),
										g.ellipsis,
									)}
								</Words>
							</text>
						)}
					</For>
				</box>
			</Panel>
			<text selectable={false} height={1} wrapMode="none">
				<Words tone="textDim">
					{`  up/down scroll ${g.info} pgup/pgdn page ${g.info} @ mention in prompt ${g.info} esc close`}
				</Words>
			</text>
		</box>
	);
}
