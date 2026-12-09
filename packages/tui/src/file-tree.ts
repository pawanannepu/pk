import type { WorkspaceEntry } from "./session.ts";

/** What the explorer knows: each loaded folder's entries and which folders are open. */
export interface TreeState {
	/** Loaded folders by relative path (`""` is the root). */
	readonly children: ReadonlyMap<string, readonly WorkspaceEntry[]>;
	readonly expanded: ReadonlySet<string>;
	/** Folders being read right now. */
	readonly loading: ReadonlySet<string>;
}

/** One visible row of the tree. */
export interface TreeRow {
	readonly path: string;
	readonly name: string;
	readonly kind: "dir" | "file";
	readonly depth: number;
	readonly open: boolean;
	readonly loading: boolean;
}

/** The empty tree: nothing loaded, the root open. */
export const EMPTY_TREE: TreeState = {
	children: new Map(),
	expanded: new Set([""]),
	loading: new Set(),
};

/** A child path under `dir`. Pure. */
export function joinPath(dir: string, name: string): string {
	return dir === "" ? name : `${dir}/${name}`;
}

/** The folder holding `path` (`""` for a top level entry). Pure. */
export function parentOf(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash < 0 ? "" : path.slice(0, slash);
}

/** The visible rows, depth first, open folders unfolded. Pure. */
export function treeRows(state: TreeState): readonly TreeRow[] {
	const rows: TreeRow[] = [];
	const walk = (dir: string, depth: number) => {
		for (const entry of state.children.get(dir) ?? []) {
			const path = joinPath(dir, entry.name);
			const open = entry.kind === "dir" && state.expanded.has(path);
			rows.push({
				path,
				name: entry.name,
				kind: entry.kind,
				depth,
				open,
				loading: state.loading.has(path),
			});
			if (open) walk(path, depth + 1);
		}
	};
	walk("", 0);
	return rows;
}

/** Opens or closes a folder. Pure. */
export function toggleDir(state: TreeState, path: string): TreeState {
	const expanded = new Set(state.expanded);
	if (expanded.has(path)) expanded.delete(path);
	else expanded.add(path);
	return { ...state, expanded };
}

/** Records a folder's entries (and that it is no longer loading). Pure. */
export function withChildren(
	state: TreeState,
	dir: string,
	entries: readonly WorkspaceEntry[],
): TreeState {
	const children = new Map(state.children);
	children.set(dir, entries);
	const loading = new Set(state.loading);
	loading.delete(dir);
	return { ...state, children, loading };
}

/** Marks a folder as loading. Pure. */
export function withLoading(state: TreeState, dir: string): TreeState {
	const loading = new Set(state.loading);
	loading.add(dir);
	return { ...state, loading };
}

/** The first `start` index that keeps `cursor` in a window of `rows`, near its middle. Pure. */
export function scrollStart(
	cursor: number,
	total: number,
	rows: number,
): number {
	if (total <= rows) return 0;
	return Math.max(0, Math.min(cursor - Math.floor(rows / 2), total - rows));
}

/** `12s ago`, `5m ago`, `3h ago`, `2d ago`, or the date. Pure. */
export function agoText(iso: string, nowMs: number): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const s = Math.max(0, Math.round((nowMs - at) / 1000));
	if (s < 60) return "just now";
	if (s < 3600) return `${Math.floor(s / 60)}m ago`;
	if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
	if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d ago`;
	return iso.slice(0, 10);
}
