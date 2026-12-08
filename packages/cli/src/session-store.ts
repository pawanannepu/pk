import { join } from "node:path";
import type { RestoreInput } from "@pk/agent";
import { isPkError, type Logger, readSessionFile, redact } from "@pk/env";
import {
	type AgentEvent,
	foldSessionRecords,
	type MessageId,
	type ModelRef,
	type ModelRole,
	type NewId,
	type SessionHeader,
	type SessionId,
	type SessionRecord,
	type SessionState,
	sessionBlobHashes,
	sessionRecordFromEvent,
	toStoredMessage,
} from "@pk/schema";
import type { PickOption, SlashCommand } from "@pk/tui";

/** The file access the session store needs; `cli` builds it on `node:fs`, tests in memory. */
export interface SessionFiles {
	/** Appends one JSON line (file `0600`, folders `0700`). */
	append(path: string, record: unknown): Promise<void>;
	/** Writes a blob unless it exists. */
	writeBlob(path: string, bytes: Uint8Array): Promise<void>;
	/** The file's text, or `undefined` when it does not exist. */
	readText(path: string): Promise<string | undefined>;
	/** The file's bytes, or `undefined` when it does not exist. */
	readBytes(path: string): Promise<Uint8Array | undefined>;
	/** The `.jsonl` file names in a folder; none when it does not exist. */
	list(dir: string): Promise<readonly string[]>;
}

/** What a session writer needs (spec 0023 AC-3). */
export interface SessionWriterOptions {
	/** `<state>/sessions/<projectKey>`. */
	readonly dir: string;
	readonly cwd: string;
	readonly projectRoot: string;
	readonly pkVersion: string;
	/** The main model when the first file opens. */
	readonly model: ModelRef;
	readonly newId: NewId;
	readonly now: () => Date;
	readonly sha256: (bytes: Uint8Array) => string;
	readonly files: SessionFiles;
	/** The secrets to remove from every record, read at each write. */
	readonly secrets: () => readonly string[];
	readonly logger: Logger;
}

/** Writes the session file from the agent's recording tap. */
export interface SessionWriter {
	/** The recording tap: pass it as `AgentDeps.record`. */
	record(event: AgentEvent): void;
	/** The session id records go to now (the next file's id before anything is written). */
	sessionId(): SessionId;
	/** The next file (after the next `cleared`) names `parent` as its parent (spec 0023 AC-4). */
	linkNext(parent: SessionId): void;
	/** Resolves when every write so far has finished. */
	flush(): Promise<void>;
}

/** A session file's path. */
export function sessionPath(dir: string, id: SessionId): string {
	return join(dir, `${id}.jsonl`);
}

/**
 * The session writer (spec 0023 AC-3, AC-4): the header goes with the first record; `cleared` starts
 * a new file; every record is redacted; writes run in order, and a failure warns once.
 */
export function createSessionWriter(
	options: SessionWriterOptions,
): SessionWriter {
	let file: { id: SessionId; parent?: SessionId; opened: boolean } = {
		id: options.newId("ses"),
		opened: false,
	};
	let nextParent: SessionId | undefined;
	let main = options.model;
	let chain: Promise<void> = Promise.resolve();
	let warned = false;
	const blobsWritten = new Set<string>();

	const enqueue = (work: () => Promise<void>): void => {
		chain = chain.then(work).catch((error: unknown) => {
			if (warned) return;
			warned = true;
			options.logger.warn("session write failed", {
				error: error instanceof Error ? error.message : String(error),
			});
		});
	};

	const write = (record: unknown): void => {
		const path = sessionPath(options.dir, file.id);
		const secrets = options.secrets();
		if (!file.opened) {
			file = { ...file, opened: true };
			const header: SessionHeader = {
				type: "header",
				v: 1,
				sessionId: file.id,
				createdAt: options.now().toISOString(),
				cwd: options.cwd,
				projectRoot: options.projectRoot,
				pkVersion: options.pkVersion,
				model: main,
				...(file.parent === undefined ? {} : { parentSessionId: file.parent }),
			};
			enqueue(() => options.files.append(path, redact(header, { secrets })));
		}
		enqueue(() => options.files.append(path, redact(record, { secrets })));
	};

	const recordEvent = (event: AgentEvent): void => {
		if (event.type === "cleared") {
			file = {
				id: options.newId("ses"),
				opened: false,
				...(nextParent === undefined ? {} : { parent: nextParent }),
			};
			nextParent = undefined;
			return;
		}
		if (event.type === "model_change" && event.role === "main") {
			main = event.model;
		}
		if (event.type === "compaction") {
			// spec 0024 AC-6: the summary's message record, then the compaction record.
			recordEvent({
				type: "message",
				seq: event.seq,
				at: event.at,
				agentId: event.agentId,
				message: event.summary,
			});
		}
		let record: SessionRecord | undefined;
		if (event.type === "message") {
			const stored = toStoredMessage(event.message, {
				sha256: options.sha256,
			});
			for (const blob of stored.blobs) {
				if (blobsWritten.has(blob.sha256)) continue;
				blobsWritten.add(blob.sha256);
				const path = join(options.dir, "blobs", blob.sha256);
				enqueue(() => options.files.writeBlob(path, blob.bytes));
			}
			record = sessionRecordFromEvent(event, stored.message);
		} else {
			record = sessionRecordFromEvent(event);
		}
		if (record !== undefined) write(record);
	};

	return {
		record: recordEvent,
		sessionId: () => file.id,
		linkNext(parent) {
			nextParent = parent;
		},
		flush: () => chain,
	};
}

/** One saved session in the resume list (spec 0023 AC-5). */
export interface SessionSummary {
	readonly id: SessionId;
	readonly path: string;
	readonly createdAt: string;
	readonly lastAt: string;
	readonly cwd: string;
	readonly messages: number;
	/** The first prompt, cut to 60 cells; `(no prompt)` when there is none. */
	readonly title: string;
}

const TITLE_CELLS = 60;

/** Keeps the first `max` characters, ending with `…` when cut. Pure. */
export function cutText(text: string, max: number): string {
	const chars = [...text];
	return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

function firstPrompt(records: readonly SessionRecord[]): string {
	for (const record of records) {
		if (record.type !== "message" || record.message.role !== "user") continue;
		const text = record.message.content
			.flatMap((block) => (block.type === "text" ? [block.text] : []))
			.join(" ")
			.replace(/\s+/g, " ")
			.trim();
		if (text !== "") return cutText(text, TITLE_CELLS);
	}
	return "(no prompt)";
}

/**
 * This project's saved sessions, newest first by last activity (spec 0023 AC-5). Files that do not
 * parse are skipped; a session another one names as its parent is hidden.
 */
export async function listSessions(
	dir: string,
	files: SessionFiles,
): Promise<readonly SessionSummary[]> {
	const names = await files.list(dir);
	const read = await Promise.all(
		names.map(async (name) => {
			const path = join(dir, name);
			const text = await files.readText(path);
			if (text === undefined) return undefined;
			try {
				return { path, ...readSessionFile(text) };
			} catch {
				return undefined;
			}
		}),
	);
	const sessions = read.flatMap((r) => (r === undefined ? [] : [r]));
	const parents = new Set(
		sessions.flatMap((s) =>
			s.header.parentSessionId === undefined ? [] : [s.header.parentSessionId],
		),
	);
	return sessions
		.filter((s) => !parents.has(s.header.sessionId))
		.map((s) => ({
			id: s.header.sessionId,
			path: s.path,
			createdAt: s.header.createdAt,
			lastAt: s.records.at(-1)?.at ?? s.header.createdAt,
			cwd: s.header.cwd,
			messages: s.records.filter((r) => r.type === "message").length,
			title: firstPrompt(s.records),
		}))
		.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Reads a session file and its blobs, and folds it (spec 0023 AC-6). Throws `SessionError`. */
export async function loadSession(
	path: string,
	files: SessionFiles,
	newId: (prefix: "msg") => MessageId,
): Promise<SessionState & { readonly skippedLines: number }> {
	const text = (await files.readText(path)) ?? "";
	const read = readSessionFile(text);
	const dir = join(path, "..");
	const blobs = new Map<string, Uint8Array>();
	for (const hash of sessionBlobHashes(read.records)) {
		const bytes = await files.readBytes(join(dir, "blobs", hash));
		if (bytes !== undefined) blobs.set(hash, bytes);
	}
	const state = foldSessionRecords(read.header, read.records, {
		newId,
		blobs,
	});
	return { ...state, skippedLines: read.skipped };
}

/** The session calls a resume needs. */
export interface Resumable {
	setModel?(role: ModelRole, ref: ModelRef): boolean;
	restore(input: RestoreInput): boolean;
	notify(level: "info" | "warning", text: string): void;
}

/** A notice a resume produces. */
export interface ResumeNotice {
	readonly level: "info" | "warning";
	readonly text: string;
}

/** `2026-12-08 14:03 UTC` from an ISO time. Pure. */
export function whenText(iso: string): string {
	return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * Resumes a saved session into a live one (spec 0023 AC-6): the main model (unless `keepModel`), a
 * link from the next file to the old one, then `restore`. Returns the notices to show.
 */
export async function resumeSession(
	target: Pick<SessionSummary, "path" | "id">,
	deps: {
		readonly session: Resumable;
		readonly writer: Pick<SessionWriter, "linkNext">;
		readonly files: SessionFiles;
		readonly newId: NewId;
		/** `--model` was given: it wins over the saved model. */
		readonly keepModel: boolean;
	},
): Promise<readonly ResumeNotice[]> {
	let state: Awaited<ReturnType<typeof loadSession>>;
	try {
		state = await loadSession(target.path, deps.files, (prefix) =>
			deps.newId(prefix),
		);
	} catch (error) {
		return [
			{
				level: "warning",
				text: `Could not resume ${target.id}: ${isPkError(error) ? error.message : "the file could not be read"}.`,
			},
		];
	}
	const notices: ResumeNotice[] = [];
	const saved = state.models.main;
	if (!deps.keepModel && saved !== undefined && deps.session.setModel) {
		try {
			deps.session.setModel("main", saved);
		} catch (error) {
			notices.push({
				level: "warning",
				text: `The saved model ${saved.provider}/${saved.model} is not available (${isPkError(error) ? error.message : "unknown error"}); keeping the current model.`,
			});
		}
	}
	for (const role of ["summarize", "subagent"] as const) {
		const ref = state.models[role];
		if (ref !== undefined) deps.session.setModel?.(role, ref);
	}
	deps.writer.linkNext(state.header.sessionId);
	if (!deps.session.restore({ messages: state.context, todos: state.todos })) {
		return [
			{
				level: "info",
				text: "Wait for the turn to end, or press Esc, then resume.",
			},
		];
	}
	notices.unshift({
		level: "info",
		text: `Resumed session from ${whenText(state.header.createdAt)} (${state.transcript.length} messages).`,
	});
	const skipped = state.skipped + state.skippedLines;
	if (skipped > 0) {
		notices.push({
			level: "warning",
			text: `${skipped} damaged or repeated records were skipped.`,
		});
	}
	if (state.missingBlobs.length > 0) {
		notices.push({
			level: "warning",
			text: `${state.missingBlobs.length} images could not be found and show as [image unavailable].`,
		});
	}
	return notices;
}

/** What `/resume` needs. */
export interface ResumeCommandDeps {
	readonly dir: string;
	readonly files: SessionFiles;
	readonly writer: Pick<SessionWriter, "linkNext" | "sessionId">;
	readonly newId: NewId;
	readonly session: Resumable;
}

/** The pick list rows for a session list. Pure. */
export function sessionOptions(
	sessions: readonly SessionSummary[],
): readonly PickOption<SessionSummary>[] {
	return sessions.map((s) => ({
		label: s.title,
		detail: `${whenText(s.lastAt)} · ${s.messages} messages`,
		value: s,
	}));
}

/** `/resume`: pick one of this project's sessions and continue it (spec 0023 AC-8). */
export function resumeCommand(deps: ResumeCommandDeps): SlashCommand {
	return {
		name: "resume",
		description: "continue a saved session of this project",
		source: "pk",
		async run(_args, ctx) {
			if (ctx.running()) {
				ctx.notice(
					"info",
					"Wait for the turn to end, or press Esc, then resume.",
				);
				return;
			}
			const current = deps.writer.sessionId();
			const sessions = (await listSessions(deps.dir, deps.files)).filter(
				(s) => s.id !== current,
			);
			if (sessions.length === 0) {
				ctx.notice("info", "No saved session for this project.");
				return;
			}
			const chosen = await ctx.pick(
				"Resume a session",
				sessionOptions(sessions),
			);
			if (chosen === undefined) return;
			const notices = await resumeSession(chosen, {
				session: deps.session,
				writer: deps.writer,
				files: deps.files,
				newId: deps.newId,
				keepModel: false,
			});
			for (const notice of notices) {
				deps.session.notify(notice.level, notice.text);
			}
		},
	};
}
