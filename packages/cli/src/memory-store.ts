import { join } from "node:path";
import {
	type MemoryHeader,
	type MemoryNote,
	type MemoryScope,
	type MemoryStore,
	noteText,
	parseNote,
} from "@pk/tools";

/**
 * Long term memory on disk: one markdown file per note, with a small front matter block. Project
 * notes live in `<state>/memory/<projectKey>/`, user notes (preferences for every project) in
 * `<config>/memory/`. The files are plain text, so you can read, edit or delete them yourself.
 */

/** The file access the store needs. */
export interface MemoryFiles {
	list(dir: string): Promise<readonly string[]>;
	read(path: string): Promise<string | undefined>;
	write(path: string, text: string): Promise<void>;
	remove(path: string): Promise<boolean>;
}

/** Builds the store over two folders. */
export function createMemoryStore(input: {
	readonly projectDir: string;
	readonly userDir: string;
	readonly files: MemoryFiles;
	readonly now: () => Date;
}): MemoryStore {
	const dirOf = (scope: MemoryScope) =>
		scope === "project" ? input.projectDir : input.userDir;
	const pathOf = (scope: MemoryScope, name: string) =>
		join(dirOf(scope), `${name}.md`);

	const readAll = async (): Promise<readonly MemoryNote[]> => {
		const scopes: readonly MemoryScope[] = ["project", "user"];
		const lists = await Promise.all(
			scopes.map(async (scope) => {
				const names = (await input.files.list(dirOf(scope))).filter((n) =>
					n.endsWith(".md"),
				);
				const notes = await Promise.all(
					names.map(async (n) => {
						const text = await input.files.read(join(dirOf(scope), n));
						return text === undefined ? undefined : parseNote(text, scope);
					}),
				);
				return notes.flatMap((n) => (n === undefined ? [] : [n]));
			}),
		);
		return lists.flat();
	};

	return {
		async list(): Promise<readonly MemoryHeader[]> {
			return (await readAll()).map(({ body: _body, ...header }) => header);
		},
		async read(name) {
			// A project note wins over a user note of the same name.
			for (const scope of ["project", "user"] as const) {
				const text = await input.files.read(pathOf(scope, name));
				const note = text === undefined ? undefined : parseNote(text, scope);
				if (note !== undefined) return note;
			}
			return undefined;
		},
		async save(note) {
			await input.files.write(
				pathOf(note.scope, note.name),
				noteText({ ...note, updatedAt: input.now().toISOString() }),
			);
		},
		async forget(name) {
			const removed = await Promise.all(
				(["project", "user"] as const).map((scope) =>
					input.files.remove(pathOf(scope, name)),
				),
			);
			return removed.some((r) => r);
		},
	};
}
