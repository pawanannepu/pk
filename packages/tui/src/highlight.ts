import { TreeSitterClient } from "@opentui/core";

/** A lazily created tree-sitter client with pk's own data folder (spec 0013 AC-3). */
export interface Highlighter {
	/** The client, created on the first call. */
	client(): TreeSitterClient;
	/** Stops the worker, if it started. Safe to call twice. */
	destroy(): Promise<void>;
}

/** Makes the holder. Nothing starts until `client()` is first called. */
export function createHighlighter(dataPath: string): Highlighter {
	let made: TreeSitterClient | undefined;
	return {
		client() {
			made ??= new TreeSitterClient({ dataPath });
			return made;
		},
		async destroy() {
			const current = made;
			made = undefined;
			if (current !== undefined) await current.destroy();
		},
	};
}
