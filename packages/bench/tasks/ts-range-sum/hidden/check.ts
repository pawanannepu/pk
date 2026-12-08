import assert from "node:assert/strict";
import { rangeSum } from "./range.ts";

assert.equal(rangeSum(1, 3), 6);
assert.equal(rangeSum(5, 5), 5);
assert.equal(rangeSum(-2, 2), 0);
assert.equal(rangeSum(-3, -1), -6);
assert.equal(rangeSum(3, 1), 0);
assert.equal(rangeSum(1, 100), 5050);
process.stdout.write("ok\n");
