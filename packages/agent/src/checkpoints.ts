import type { TurnId } from "@pk/schema";
import type { FileSystem } from "@pk/tools";

/** One write pk made through the file port (spec 0032 AC-1). `before` is undefined when the file was new. */
export interface JournalEntry {
	readonly turnId: TurnId;
	readonly path: string;
	readonly before: Uint8Array | undefined;
	readonly after: Uint8Array;
}

/** A write the journal could not keep (too large), so that file can never be rewound past it. */
export interface UnrecordedWrite {
	readonly turnId: TurnId;
	readonly path: string;
}

/** The journal's whole memory budget: `before` plus `after` bytes (AC-5). */
export const JOURNAL_MAX_BYTES = 50 * 1024 * 1024;
/** Files larger than this are not recorded (AC-5). */
export const JOURNAL_MAX_FILE_BYTES = 5 * 1024 * 1024;

/** The note put before the next prompt after a rewind (AC-4). */
export const REWIND_NOTE_TEXT =
	"[pk: files were restored to before an earlier prompt; re-read files before editing them]";

/**
 * A file port that records every write for `turnId` (AC-1). Reads pass through. A file over the
 * size limit is written but reported through `unrecorded` instead of `record`.
 */
export function journalFs(
	fs: FileSystem,
	turnId: TurnId,
	record: (entry: JournalEntry) => void,
	unrecorded: (write: UnrecordedWrite) => void,
): FileSystem {
	return {
		...fs,
		async writeFile(path, data) {
			const before = await fs.readFile(path).then(
				(bytes) => bytes,
				() => undefined,
			);
			await fs.writeFile(path, data);
			if (
				data.length > JOURNAL_MAX_FILE_BYTES ||
				(before?.length ?? 0) > JOURNAL_MAX_FILE_BYTES
			) {
				unrecorded({ turnId, path });
				return;
			}
			record({ turnId, path, before, after: new Uint8Array(data) });
		},
	};
}

const sizeOf = (e: JournalEntry): number =>
	e.after.length + (e.before?.length ?? 0);

/**
 * Drops whole oldest turns until the journal fits `maxBytes` (AC-5). Returns the kept entries and the
 * dropped ones as unrecorded writes. Pure.
 */
export function trimJournal(
	entries: readonly JournalEntry[],
	maxBytes: number = JOURNAL_MAX_BYTES,
): {
	readonly kept: readonly JournalEntry[];
	readonly dropped: readonly UnrecordedWrite[];
} {
	let total = entries.reduce((n, e) => n + sizeOf(e), 0);
	let kept = entries;
	while (total > maxBytes && kept.length > 0) {
		const oldest = kept[0]?.turnId;
		const gone = kept.filter((e) => e.turnId === oldest);
		total -= gone.reduce((n, e) => n + sizeOf(e), 0);
		kept = kept.filter((e) => e.turnId !== oldest);
	}
	const keptSet = new Set(kept);
	return {
		kept,
		dropped: entries
			.filter((e) => !keptSet.has(e))
			.map((e) => ({ turnId: e.turnId, path: e.path })),
	};
}

/** What a rewind will do, per file (AC-2). */
export interface RewindPlan {
	readonly restore: readonly {
		readonly path: string;
		readonly data: Uint8Array;
	}[];
	readonly remove: readonly string[];
	readonly conflicts: readonly string[];
	readonly unrecorded: readonly string[];
}

const same = (
	a: Uint8Array | undefined,
	b: Uint8Array | undefined,
): boolean => {
	if (a === undefined || b === undefined) return a === b;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
	return true;
};

/**
 * The rewind for the turns in `turnIds` (the chosen one and every later one), given each touched
 * file's current bytes (`undefined` when missing). Pure (AC-2, AC-5).
 */
export function planRewind(
	entries: readonly JournalEntry[],
	unrecordedWrites: readonly UnrecordedWrite[],
	turnIds: ReadonlySet<TurnId>,
	current: ReadonlyMap<string, Uint8Array | undefined>,
): RewindPlan {
	const inScope = entries.filter((e) => turnIds.has(e.turnId));
	const blocked = new Set(
		unrecordedWrites.filter((w) => turnIds.has(w.turnId)).map((w) => w.path),
	);
	const paths = [...new Set(inScope.map((e) => e.path))].sort();
	const restore: { path: string; data: Uint8Array }[] = [];
	const remove: string[] = [];
	const conflicts: string[] = [];
	for (const path of paths) {
		if (blocked.has(path)) continue;
		const writes = inScope.filter((e) => e.path === path);
		const first = writes[0];
		const last = writes.at(-1);
		if (first === undefined || last === undefined) continue;
		if (!same(current.get(path), last.after)) {
			conflicts.push(path);
			continue;
		}
		if (first.before === undefined) remove.push(path);
		else restore.push({ path, data: first.before });
	}
	return {
		restore,
		remove,
		conflicts,
		unrecorded: [...blocked].sort(),
	};
}
