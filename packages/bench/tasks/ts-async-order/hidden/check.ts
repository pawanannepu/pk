import assert from "node:assert/strict";
import { loadAll } from "./load.ts";

const ids = ["a", "b", "c", "d"];
const started: string[] = [];
const fetch = (id: string): Promise<string> => {
	started.push(id);
	const delay = (ids.length - ids.indexOf(id)) * 10;
	return new Promise((resolve) => setTimeout(() => resolve(id.toUpperCase()), delay));
};
const t0 = Date.now();
assert.deepEqual(await loadAll(ids, fetch), ["A", "B", "C", "D"]);
assert.deepEqual([...started].sort(), ids);
assert.ok(Date.now() - t0 < 90, "fetches should run at the same time");
assert.deepEqual(await loadAll([], fetch), []);
await assert.rejects(loadAll(["x"], () => Promise.reject(new Error("nope"))));
process.stdout.write("ok\n");
