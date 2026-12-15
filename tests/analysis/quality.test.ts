import { describe, expect, it } from "vitest";
import { to30m } from "../../src/analysis/day";
import type { Signal } from "../../src/analysis/decide";
import {
	breakEvenRate,
	effectiveRR,
	MIN_EFFECTIVE_RR,
	minStopDistance,
	qualityBlock,
	worstEntry,
} from "../../src/analysis/quality";
import type { Candle } from "../../src/core/types";

const long: Signal = {
	strategy: "trend_pullback",
	strategyVersion: "1.0.0",
	side: "long",
	index: 0,
	issuedAt: 0,
	reference: 100,
	entryZone: [99, 101],
	stop: 90,
	target: 121,
	atr: 10,
	factors: [],
} as unknown as Signal;
const short = { ...long, side: "short", stop: 110, target: 79 } as Signal;

describe("signal quality after costs (review phase 2)", () => {
	it("measures reward/risk from the worst entry the zone allows, with the spread", () => {
		expect(worstEntry(long)).toBe(101);
		expect(worstEntry(short)).toBe(99);
		// long: risk 11 + 2 x 0.5 = 12, reward 20 - 0.5 = 19.5.
		expect(effectiveRR(long, 0.5)).toBeCloseTo(19.5 / 12);
		expect(effectiveRR(short, 0.5)).toBeCloseTo(19.5 / 12);
		expect(effectiveRR({ ...long, target: 101.2 }, 0.5)).toBe(0);
		expect(effectiveRR({ ...long, stop: 101 }, 0)).toBe(0);
		expect(breakEvenRate(1)).toBe(0.5);
		expect(breakEvenRate(2)).toBeCloseTo(1 / 3);
	});

	it("holds a signal whose stop sits in the noise or whose reward does not pay the costs", () => {
		expect(minStopDistance(0.3, 10)).toBe(5);
		expect(minStopDistance(3, 1)).toBe(9);
		expect(qualityBlock(long, 0.3)).toBeNull();
		expect(qualityBlock({ ...long, stop: 97 }, 0.3)).toContain("الوقف قريب جداً");
		expect(qualityBlock({ ...long, target: 108 }, 0.3)).toContain("العائد بعد السبريد");
		expect(MIN_EFFECTIVE_RR).toBe(1);
	});
});

describe("strict 30-minute candles (review phase 2)", () => {
	const c = (openTime: number, close: number): Candle => ({
		openTime,
		closeTime: openTime + 15 * 60_000 - 1,
		open: close,
		high: close + 1,
		low: close - 1,
		close,
		volume: 1,
	});
	it("builds a 30m candle only from its two 15m halves, never from one", () => {
		const t = Date.UTC(2026, 11, 15, 10);
		const out = to30m([c(t, 1), c(t + 15 * 60_000, 2), c(t + 30 * 60_000, 3)]);
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ openTime: t, open: 1, close: 2, high: 3, low: 0, volume: 2 });
		expect(to30m([c(t + 15 * 60_000, 2)])).toEqual([]);
	});
});
