import { expect, test } from "bun:test";
import { isPkError } from "@pk/env";
import { promptVersionFrom } from "./prompt-version.ts";

test("PK_PROMPT_VERSION picks a known version, else stops start up (spec 0016 AC-5)", () => {
	expect(promptVersionFrom(undefined)).toBe(2);
	expect(promptVersionFrom("")).toBe(2);
	expect(promptVersionFrom(" 1 ")).toBe(1);
	for (const bad of ["7", "v2", "1.5"]) {
		let thrown: unknown;
		try {
			promptVersionFrom(bad);
		} catch (error) {
			thrown = error;
		}
		expect(isPkError(thrown) && thrown.message).toBe(
			`unknown prompt version ${bad}; known: 1, 2.`,
		);
	}
});
