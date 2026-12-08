import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

assert.ok(existsSync("validate.ts"), "validate.ts must exist");
const { isValidEmail } = await import("./validate.ts");
const { signup } = await import("./signup.ts");
const { invite } = await import("./invite.ts");

assert.equal(isValidEmail("a@b.co"), true);
assert.equal(isValidEmail("  a@b.co "), true);
assert.equal(isValidEmail("a@b"), false);
assert.equal(isValidEmail("a b@c.de"), false);
assert.equal(isValidEmail(""), false);

assert.equal(signup(" Ann@Example.COM ", "Ann"), "welcome Ann <ann@example.com>");
assert.throws(() => signup("nope", "x"), /invalid email/);
assert.deepEqual(invite(["X@y.io", "bad", " z@w.org "]), ["invited x@y.io", "invited z@w.org"]);

for (const file of ["signup.ts", "invite.ts"]) {
	const source = readFileSync(file, "utf8");
	assert.ok(source.includes("isValidEmail"), `${file} must use isValidEmail`);
	assert.ok(!source.includes("[^\\s@]"), `${file} must not keep its own copy of the pattern`);
}
process.stdout.write("ok\n");
