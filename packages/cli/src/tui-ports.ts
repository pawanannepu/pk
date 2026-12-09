import type { Dirent } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";
import type { NewId } from "@pk/schema";
import type {
	ChatSummary,
	TuiChats,
	TuiWorkspace,
	WorkspaceEntry,
} from "@pk/tui";
import {
	listSessions,
	type Resumable,
	type ResumeNotice,
	resumeSession,
	type SessionFiles,
	type SessionWriter,
} from "./session-store.ts";

/** Entries the explorer never shows: version control internals and OS litter. */
const HIDDEN = new Set([".git", ".DS_Store", ".hg", ".svn"]);
/** The most bytes the explorer's preview reads. */
export const PREVIEW_MAX_BYTES = 256 * 1024;

/** A folder's entries for the explorer: hidden noise dropped, folders first, then by name. Pure. */
export function workspaceEntries(
	entries: readonly Pick<Dirent, "name" | "isDirectory">[],
): readonly WorkspaceEntry[] {
	return entries
		.filter((e) => !HIDDEN.has(e.name))
		.map(
			(e): WorkspaceEntry => ({
				name: e.name,
				kind: e.isDirectory() ? "dir" : "file",
			}),
		)
		.sort((a, b) =>
			a.kind !== b.kind
				? a.kind === "dir"
					? -1
					: 1
				: a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
		);
}

/** The real path of a project relative path, or `undefined` when it would leave the root. Pure. */
export function insideRoot(root: string, path: string): string | undefined {
	if (isAbsolute(path)) return undefined;
	const clean = normalize(path === "" ? "." : path);
	if (clean === ".." || clean.startsWith(`..${sep}`)) return undefined;
	return join(root, clean);
}

/** True when the bytes look like a binary file (a NUL in the first 8 KB). Pure. */
export function looksBinary(bytes: Uint8Array): boolean {
	const end = Math.min(bytes.length, 8192);
	for (let i = 0; i < end; i++) if (bytes[i] === 0) return true;
	return false;
}

/** The file explorer's port over the project folder (read only). */
export function createWorkspace(input: {
	readonly root: string;
	readonly readdir: (path: string) => Promise<readonly Dirent[]>;
	readonly readHead: (path: string, max: number) => Promise<Uint8Array>;
}): TuiWorkspace {
	return {
		async list(dir) {
			const path = insideRoot(input.root, dir);
			if (path === undefined) return [];
			return workspaceEntries(await input.readdir(path));
		},
		async read(path) {
			const full = insideRoot(input.root, path);
			if (full === undefined) return undefined;
			const bytes = await input.readHead(full, PREVIEW_MAX_BYTES);
			if (looksBinary(bytes)) return undefined;
			return new TextDecoder().decode(bytes);
		},
	};
}

/** The chats rail's port: this project's saved sessions, and resuming one in place. */
export function createChats(input: {
	readonly dir: string;
	readonly files: SessionFiles;
	readonly writer: Pick<SessionWriter, "linkNext" | "sessionId">;
	readonly newId: NewId;
	readonly session: Resumable;
	readonly notify: (notice: ResumeNotice) => void;
}): TuiChats {
	return {
		async list(): Promise<readonly ChatSummary[]> {
			const sessions = await listSessions(input.dir, input.files);
			const current = input.writer.sessionId();
			// A chat that never got a message is noise: keep only real ones (and this one).
			return sessions
				.filter((s) => s.messages > 0 || s.id === current)
				.map((s) => ({
					id: s.id,
					title: s.title,
					lastAt: s.lastAt,
					messages: s.messages,
				}));
		},
		current: () => input.writer.sessionId(),
		async open(id) {
			const sessions = await listSessions(input.dir, input.files);
			const target = sessions.find((s) => s.id === id);
			if (target === undefined) {
				input.notify({
					level: "warning",
					text: "That chat is no longer saved.",
				});
				return;
			}
			const notices = await resumeSession(target, {
				session: input.session,
				writer: input.writer,
				files: input.files,
				newId: input.newId,
				keepModel: false,
			});
			for (const notice of notices) input.notify(notice);
		},
	};
}
