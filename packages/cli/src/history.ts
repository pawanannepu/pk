import { appendJsonl, type Logger, redact } from "@pk/env";
import { HistoryEntry } from "@pk/schema";

/** The most entries the TUI gets (spec 0014 AC-3). */
export const HISTORY_MAX = 500;

/**
 * This project's prompts from the text of `history.jsonl`, oldest first, the last `max` at most.
 * Lines that do not parse are skipped; repeats in a row collapse. Pure.
 */
export function parseHistory(
	text: string,
	projectRoot: string,
	max = HISTORY_MAX,
): readonly string[] {
	const texts = text.split("\n").flatMap((line) => {
		if (line.trim() === "") return [];
		let json: unknown;
		try {
			json = JSON.parse(line);
		} catch {
			return [];
		}
		const entry = HistoryEntry.safeParse(json);
		return entry.success && entry.data.projectRoot === projectRoot
			? [entry.data.text]
			: [];
	});
	const collapsed = texts.filter((t, i) => t !== texts[i - 1]);
	return collapsed.slice(-max);
}

/** What `createHistory` needs: the file, the project, and the edges. */
export interface HistoryDeps {
	readonly path: string;
	readonly projectRoot: string;
	/** Reads the file, or `undefined` when it does not exist. */
	readonly read: (path: string) => Promise<string | undefined>;
	readonly append?: typeof appendJsonl;
	readonly now: () => Date;
	readonly logger: Logger;
}

/** The TUI's history port (spec 0014). */
export interface HistoryPort {
	readonly entries: readonly string[];
	append(text: string): void;
}

/**
 * Loads this project's history and returns the port. `append` redacts, skips a repeat of the last
 * entry, and writes in order; a failed write logs a warning and never throws (AC-2).
 */
export async function createHistory(deps: HistoryDeps): Promise<HistoryPort> {
	let raw: string | undefined;
	try {
		raw = await deps.read(deps.path);
	} catch (error) {
		deps.logger.warn("history could not be read", { error: String(error) });
	}
	const entries = parseHistory(raw ?? "", deps.projectRoot);
	const write = deps.append ?? appendJsonl;
	let last = entries.at(-1);
	let chain: Promise<void> = Promise.resolve();
	return {
		entries,
		append(text) {
			const trimmed = text.trim();
			if (trimmed === "" || trimmed === last) return;
			last = trimmed;
			const entry: HistoryEntry = {
				v: 1,
				at: deps.now().toISOString(),
				projectRoot: deps.projectRoot,
				text: redact(trimmed),
			};
			chain = chain
				.then(() => write(deps.path, entry, { mode: 0o600, dirMode: 0o700 }))
				.catch((error: unknown) => {
					deps.logger.warn("history could not be written", {
						error: String(error),
					});
				});
		},
	};
}
