/**
 * Caller authentication for the server. A secret only counts when it is present and long
 * enough on BOTH sides (a missing or empty value in the database never matches a missing
 * header), and the comparison takes the same time whatever the input (no timing leak).
 */

export const MIN_SECRET_LENGTH = 16;

export function secretMatches(
	given: string | null | undefined,
	expected: string | null | undefined,
): boolean {
	if (typeof given !== "string" || typeof expected !== "string") return false;
	if (expected.length < MIN_SECRET_LENGTH) return false;
	const a = new TextEncoder().encode(given);
	const b = new TextEncoder().encode(expected);
	// Compare every byte of the expected secret, also when the lengths differ.
	let diff = a.length ^ b.length;
	for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ (b[i] as number);
	return diff === 0;
}
