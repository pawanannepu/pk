import { dirname, join } from "node:path";
import type { DirEntry, FileSystem } from "./tool.ts";

/** A `FileSystem` in memory, for tests in any package, plus helpers to look at and change it. */
export interface MemoryFileSystem extends FileSystem {
	/** The text at an absolute path, or `undefined`. */
	text(path: string): string | undefined;
	/** Changes a file behind pk's back: new content and a later mtime. */
	touch(path: string, text: string): void;
	/** Every write `writeFile` made, in order, by absolute path. */
	readonly writes: readonly string[];
}

const fsError = (code: string, path: string) =>
	Object.assign(new Error(`${code}: ${path}`), { code });

/**
 * A file system holding `files` (path relative to `root`, to text or bytes). Every folder on the way
 * to a file exists, and so does `root`. Each write bumps a shared clock, so a stat after a change
 * always shows a new `mtimeMs`. `realpath` is the identity (no symlinks).
 */
export function createMemoryFileSystem(
	root: string,
	files: Readonly<Record<string, string | Uint8Array>> = {},
): MemoryFileSystem {
	const encode = (value: string | Uint8Array) =>
		typeof value === "string" ? new TextEncoder().encode(value) : value;
	const store = new Map<string, { bytes: Uint8Array; mtimeMs: number }>(
		Object.entries(files).map(([p, v]) => [
			join(root, p),
			{ bytes: encode(v), mtimeMs: 1000 },
		]),
	);
	const dirs = new Set<string>(["/", root]);
	const addDirsFor = (path: string) => {
		for (let d = dirname(path); !dirs.has(d); d = dirname(d)) dirs.add(d);
	};
	for (const path of store.keys()) addDirsFor(path);
	let clock = 2000;
	const writes: string[] = [];

	return {
		writes,
		text: (path) => {
			const entry = store.get(path);
			return entry === undefined
				? undefined
				: new TextDecoder("utf-8", { ignoreBOM: true }).decode(entry.bytes);
		},
		touch: (path, text) => {
			clock += 1000;
			store.set(path, { bytes: encode(text), mtimeMs: clock });
			addDirsFor(path);
		},
		realpath: async (path) => {
			if (store.has(path) || dirs.has(path)) return path;
			throw fsError("ENOENT", path);
		},
		stat: async (path) => {
			const entry = store.get(path);
			if (entry !== undefined) {
				return {
					kind: "file",
					size: entry.bytes.length,
					mtimeMs: entry.mtimeMs,
				};
			}
			if (dirs.has(path)) return { kind: "directory", size: 0, mtimeMs: 1000 };
			throw fsError("ENOENT", path);
		},
		readFile: async (path) => {
			const entry = store.get(path);
			if (entry === undefined) {
				throw fsError(dirs.has(path) ? "EISDIR" : "ENOENT", path);
			}
			return entry.bytes;
		},
		writeFile: async (path, data) => {
			if (dirs.has(path)) throw fsError("EISDIR", path);
			clock += 1000;
			store.set(path, { bytes: data, mtimeMs: clock });
			addDirsFor(path);
			writes.push(path);
		},
		removeFile: async (path) => {
			if (!store.delete(path)) throw fsError("ENOENT", path);
			clock += 1000;
		},
		readdir: async (path) => {
			if (!dirs.has(path)) throw fsError("ENOENT", path);
			const prefix = path === "/" ? "/" : `${path}/`;
			const names = new Map<string, DirEntry["kind"]>();
			for (const file of store.keys()) {
				if (!file.startsWith(prefix)) continue;
				const rest = file.slice(prefix.length);
				const [first, ...more] = rest.split("/");
				if (first === undefined || first === "") continue;
				names.set(first, more.length > 0 ? "directory" : "file");
			}
			for (const dir of dirs) {
				if (dir === path || !dir.startsWith(prefix)) continue;
				const [first] = dir.slice(prefix.length).split("/");
				if (first !== undefined && first !== "") names.set(first, "directory");
			}
			return [...names]
				.map(([name, kind]) => ({ name, kind }))
				.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
		},
	};
}
