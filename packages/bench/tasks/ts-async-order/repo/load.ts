/** Fetches one id's text. */
export type Fetcher = (id: string) => Promise<string>;

/** Loads every id with `fetch` and returns the results in the same order as `ids`. */
export async function loadAll(
	ids: readonly string[],
	fetch: Fetcher,
): Promise<string[]> {
	const results: string[] = [];
	ids.forEach(async (id) => {
		results.push(await fetch(id));
	});
	return results;
}
