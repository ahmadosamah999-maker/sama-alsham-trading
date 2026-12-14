import { describe, expect, it } from "vitest";
import type { Signal } from "../../src/analysis/decide";
import { groupBy, learn, MIN_SAMPLES, type Outcome, sessionOf } from "../../src/learning/patterns";

const base: Signal = {
	strategy: "trend_pullback",
	strategyVersion: "1.0.0",
	side: "long",
	index: 0,
	issuedAt: Date.UTC(2026, 11, 9, 9) - 1, // London
	reference: 100,
	entryZone: [99, 101],
	stop: 90,
	target: 120,
	rr: 2,
	atr: 10,
	regime: "strong_uptrend",
	reasons: [],
	expiresAt: Date.UTC(2026, 11, 9, 10),
};

function outcomes(n: number, r: (k: number) => number, patch: Partial<Signal> = {}): Outcome[] {
	return Array.from({ length: n }, (_, k) => ({ signal: { ...base, ...patch }, r: r(k) }));
}

describe("sessionOf", () => {
	it("splits the UTC day into trading sessions", () => {
		expect(sessionOf(Date.UTC(2026, 0, 1, 3))).toBe("asia");
		expect(sessionOf(Date.UTC(2026, 0, 1, 7))).toBe("london");
		expect(sessionOf(Date.UTC(2026, 0, 1, 15))).toBe("newyork");
		expect(sessionOf(Date.UTC(2026, 0, 1, 22))).toBe("late");
	});
});

describe("groupBy", () => {
	it("computes the Bayesian estimate, intervals and a verdict per group", () => {
		const list = [
			...outcomes(40, (k) => (k % 2 === 0 ? 2 : -1)),
			...outcomes(10, () => -1, { side: "short" }),
		];
		const g = groupBy(list, "side");
		expect(g.map((x) => x.key)).toEqual(["long", "short"]);
		const long = g[0];
		expect(long).toMatchObject({ n: 40, wins: 20, label: "شراء", verdict: "fine" });
		expect(long?.winRateEstimate).toBeCloseTo(21 / 42, 12);
		expect(long?.meanR).toBeCloseTo(0.5, 12);
		expect(g[1]?.verdict).toBe("too_few");
	});

	it("separates a reliable loss pattern from a weak one", () => {
		const losing = groupBy(
			outcomes(MIN_SAMPLES, (k) => (k % 5 === 0 ? 1 : -1)),
			"strategy",
		)[0];
		expect(losing?.verdict).toBe("losing");
		expect(losing?.meanRCI[1]).toBeLessThan(0);
		const weak = groupBy(
			outcomes(MIN_SAMPLES, (k) => (k % 2 === 0 ? 1.8 : -2)),
			"strategy",
		)[0];
		expect(weak?.meanR).toBeLessThan(0);
		expect(weak?.verdict).toBe("weak");
	});

	it("groups by regime and session too", () => {
		const list = [
			...outcomes(3, () => 1),
			...outcomes(2, () => -1, { regime: "ranging", issuedAt: Date.UTC(2026, 0, 1, 2) - 1 }),
		];
		expect(groupBy(list, "regime").map((g) => g.label)).toEqual(["اتجاه صاعد", "عرضي"]);
		expect(groupBy(list, "session").map((g) => g.key)).toEqual(["london", "asia"]);
		expect(
			groupBy(
				outcomes(1, () => 1),
				"strategy",
			)[0]?.meanRCI[1],
		).toBe(Number.POSITIVE_INFINITY);
		// A state without an Arabic label falls back to its code instead of breaking.
		expect(
			groupBy(
				outcomes(1, () => 1, { regime: "unclear" }),
				"regime",
			)[0]?.label,
		).toBe("unclear");
	});
});

describe("learn", () => {
	it("only suggests filters for reliable loss patterns, never applies them", () => {
		const list = [
			...outcomes(60, (k) => (k % 2 === 0 ? 2 : -1)),
			...outcomes(MIN_SAMPLES, (k) => (k % 5 === 0 ? 1 : -1), { strategy: "mean_reversion" }),
		];
		const l = learn(list);
		expect(l.total).toBe(90);
		expect(l.suggestions.map((s) => s.group.key)).toContain("mean_reversion");
		expect(l.suggestions[0]?.text).toContain("بموافقتك");
		expect(learn([]).groups).toEqual([]);
	});
});
