/** Fetches one id's text. */
export type Fetcher = (id: string) => Promise<string>;

/** Loads every id with `fetch` and returns the results in the same order as `ids`. */
export async function loadAll(
	ids: readonly string[],
	fetch: Fetcher,
): Promise<string[]> {
	return Promise.all(ids.map((id) => fetch(id)));
}
