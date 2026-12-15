import { describe, expect, it } from "vitest";
import { MIN_SECRET_LENGTH, secretMatches } from "../../src/server/auth";

// A made-up value: no real secret ever appears in the repository.
const S = "test-only-secret-0123456789abcdef";

describe("secretMatches", () => {
	it("accepts only the exact secret", () => {
		expect(secretMatches(S, S)).toBe(true);
		expect(secretMatches(`${S}x`, S)).toBe(false);
		expect(secretMatches(S.slice(0, -1), S)).toBe(false);
		expect(secretMatches(S.replace("t", "x"), S)).toBe(false);
	});

	it("never lets a missing header through, even if the stored secret is empty or missing", () => {
		expect(secretMatches(null, S)).toBe(false);
		expect(secretMatches(undefined, S)).toBe(false);
		expect(secretMatches(null, null)).toBe(false);
		expect(secretMatches("", "")).toBe(false);
		expect(secretMatches(null, "")).toBe(false);
		expect(secretMatches("short", "short")).toBe(false);
		expect(secretMatches("x".repeat(MIN_SECRET_LENGTH), "x".repeat(MIN_SECRET_LENGTH))).toBe(true);
	});
});
