import { describe, expect, test } from "bun:test";
import { QUOTE_ROTATE_MS, QUOTES, quoteAt } from "./quotes.ts";

describe("busy line quotes (spec 0040)", () => {
	test("the collection holds over a thousand short, attributed quotes", () => {
		expect(QUOTES.length).toBeGreaterThan(1000);
		for (const quote of QUOTES) {
			expect(quote.text.trim()).not.toBe("");
			expect(quote.author.trim()).not.toBe("");
			expect(quote.text.length).toBeLessThanOrEqual(220);
			// No control characters: the text goes straight to the terminal.
			expect(/\p{Cc}/u.test(quote.text + quote.author)).toBe(false);
		}
	});

	test("a turn keeps its quote until the rotation, then moves on", () => {
		const first = quoteAt("turn_a", 0);
		expect(quoteAt("turn_a", QUOTE_ROTATE_MS - 1)).toBe(first);
		const later = [1, 2, 3, 4].map((n) =>
			quoteAt("turn_a", n * QUOTE_ROTATE_MS),
		);
		expect(later.some((q) => q !== first)).toBe(true);
	});

	test("different turns open on different quotes", () => {
		const opening = new Set(
			Array.from({ length: 20 }, (_, i) => quoteAt(`turn_${i}`, 0)),
		);
		expect(opening.size).toBeGreaterThan(10);
	});

	test("an empty list gives no quote", () => {
		expect(quoteAt("turn_a", 0, [])).toBeUndefined();
	});
});
