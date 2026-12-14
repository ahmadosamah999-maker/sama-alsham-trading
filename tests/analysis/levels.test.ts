import { describe, expect, it } from "vitest";
import {
	type Level,
	nearestLevels,
	previousDayLevels,
	roundLevels,
	stars,
	swingLevels,
} from "../../src/analysis/levels";
import type { Pivot } from "../../src/analysis/zigzag";
import { pathCandles } from "../fixtures/synthetic";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15, 12);
const pv = (price: number, ageDays: number, kind: "high" | "low" = "high"): Pivot => ({
	kind,
	price,
	index: 0,
	time: NOW - ageDays * DAY,
	confirmedAt: 1,
});

describe("swingLevels", () => {
	it("clusters repeated swings into one level and ranks by touches and recency", () => {
		const levels = swingLevels(
			[pv(3670, 1), pv(3670.6, 2), pv(3669.5, 3), pv(3700, 1), pv(3640, 60)],
			2,
			NOW,
		);
		const at = (x: number) => levels.find((l) => Math.abs(l.price - x) < 1.5);
		expect(at(3670)?.touches).toBe(3);
		expect(at(3670)?.strength).toBe(1);
		expect(at(3700)?.strength).toBeLessThan(0.6);
		// A single swing two months old is too weak to keep.
		expect(at(3640)).toBeUndefined();
		expect(levels.map((l) => l.price)).toEqual(
			[...levels.map((l) => l.price)].sort((a, b) => a - b),
		);
	});

	it("returns nothing without swings or volatility", () => {
		expect(swingLevels([], 2, NOW)).toEqual([]);
		expect(swingLevels([pv(1, 0)], 0, NOW)).toEqual([]);
		expect(swingLevels([pv(3670, 0, "low")], 2, NOW, { minStrength: 0 })).toHaveLength(1);
	});
});

describe("other levels", () => {
	it("takes yesterday's high and low from the last closed day", () => {
		const days = pathCandles([3600, 3650, 3620], DAY, Date.UTC(2026, 11, 12), 10);
		const now = Date.UTC(2026, 11, 14, 12); // the third day is still open
		expect(previousDayLevels(days, now).map((l) => l.price)).toEqual([3660, 3590]);
		expect(previousDayLevels([], now)).toEqual([]);
	});

	it("adds the round numbers around the price", () => {
		expect(roundLevels(3672).map((l) => l.price)).toEqual([3650, 3700]);
	});
});

describe("nearestLevels", () => {
	const L = (price: number, strength: number, source: Level["source"] = "swings"): Level => ({
		price,
		strength,
		touches: 1,
		source,
	});
	it("returns the closest levels each side and merges near-duplicates", () => {
		const n = nearestLevels(
			[L(3650, 0.5, "round"), L(3651, 0.9), L(3660, 0.3), L(3680, 0.7), L(3700, 0.5), L(3720, 0.4)],
			3672,
			2,
		);
		expect(n.below.map((l) => l.price)).toEqual([3660, 3651]);
		expect(n.below[1]).toMatchObject({ strength: 1, touches: 2, source: "swings" });
		expect(n.above.map((l) => l.price)).toEqual([3680, 3700]);
		const weakFirst = nearestLevels([L(3651, 0.9), L(3652, 0.2)], 3700, 2);
		expect(weakFirst.below[0]?.price).toBe(3651);
	});

	it("draws one to three stars", () => {
		expect([stars(0.9), stars(0.5), stars(0.2)]).toEqual(["★★★", "★★", "★"]);
	});
});
