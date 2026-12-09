import type { MemoryHeader } from "@pk/tools";

/** The most characters of the memory index the system prompt carries. */
export const MEMORY_INDEX_MAX_CHARS = 4_000;

/**
 * The long term memory section of the system prompt: one line per note, newest first, cut to
 * `MEMORY_INDEX_MAX_CHARS`. Only names and descriptions go in; the model reads a note in full with
 * the `memory` tool when it is relevant (just in time retrieval). Empty without notes. Pure.
 */
export function memorySection(notes: readonly MemoryHeader[]): string {
	const head = [
		"# Long-term memory",
		"",
		"Notes you saved in earlier sessions. Read one with the memory tool (action read) before you rely on it; it may be out of date. Save a note when you learn something durable that is not in the code or git history: the user's preferences, a decision and why, a non-obvious gotcha. Update or forget notes that turn out wrong.",
		"",
	];
	if (notes.length === 0) {
		return [...head, "(no notes yet)"].join("\n");
	}
	const sorted = notes.toSorted((a, b) =>
		b.updatedAt.localeCompare(a.updatedAt),
	);
	const lines: string[] = [];
	let used = head.join("\n").length;
	for (const note of sorted) {
		const line = `- ${note.name} (${note.scope}): ${note.description}`;
		if (used + line.length + 1 > MEMORY_INDEX_MAX_CHARS) {
			lines.push(
				`- …and ${sorted.length - lines.length} more; use the memory tool (action list).`,
			);
			break;
		}
		lines.push(line);
		used += line.length + 1;
	}
	return [...head, ...lines].join("\n");
}
