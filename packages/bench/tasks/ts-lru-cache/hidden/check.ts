import assert from "node:assert/strict";
import { LruCache } from "./lru.ts";

const c = new LruCache<string, number>(2);
assert.equal(c.size, 0);
assert.equal(c.get("a"), undefined);
c.set("a", 1);
c.set("b", 2);
assert.equal(c.get("a"), 1);
c.set("c", 3);
assert.equal(c.get("b"), undefined, "b was least recently used");
assert.equal(c.get("a"), 1);
assert.equal(c.get("c"), 3);
assert.equal(c.size, 2);
c.set("a", 10);
assert.equal(c.size, 2, "replacing does not grow the cache");
c.set("d", 4);
assert.equal(c.get("c"), undefined, "c was least recently used after a was set");
assert.equal(c.get("a"), 10);
assert.equal(c.get("d"), 4);

const one = new LruCache<number, string>(1);
one.set(1, "x");
one.set(2, "y");
assert.equal(one.get(1), undefined);
assert.equal(one.get(2), "y");
assert.equal(one.size, 1);

const zero = new LruCache<string, number | undefined>(2);
zero.set("u", undefined);
zero.set("v", 1);
zero.get("u");
zero.set("w", 2);
assert.equal(zero.size, 2);
assert.equal(zero.get("v"), undefined, "a stored undefined still counts as used");
process.stdout.write("ok\n");
