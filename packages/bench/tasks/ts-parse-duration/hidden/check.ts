import assert from "node:assert/strict";
import { parseDuration } from "./duration.ts";

assert.equal(parseDuration("1h30m"), 5400);
assert.equal(parseDuration("45s"), 45);
assert.equal(parseDuration("2h5s"), 7205);
assert.equal(parseDuration("90m"), 5400);
assert.equal(parseDuration("0s"), 0);
assert.equal(parseDuration("1h1m1s"), 3661);
for (const bad of ["", "1x", "30m1h", "h", "1.5h", "1h 30m", "-5s", "1h1h"]) {
	assert.throws(() => parseDuration(bad), `should throw for ${JSON.stringify(bad)}`);
}
process.stdout.write("ok\n");
