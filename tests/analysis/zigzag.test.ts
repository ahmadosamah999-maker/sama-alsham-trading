import { describe, expect, it } from "vitest";
import { knownAt, type Pivot, structureOf, zigzag } from "../../src/analysis/zigzag";
import { legs, pathCandles } from "../fixtures/synthetic";

const H = 3_600_000;
const T0 = Date.UTC(2026, 0, 5);

describe("zigzag", () => {
	// Flat warm-up so ATR exists, then clear swings: up to 120, down to 105, up to 130, down to 115.
	const path = [
		...Array.from({ length: 30 }, (_, i) => 100 + (i % 2) * 0.2),
		...legs([100, 120, 105, 130, 115, 140], 15),
	];
	const candles = pathCandles(path, H, T0);
	const pivots = zigzag(candles);

	it("finds the swing highs and lows of a clear zig-zag", () => {
		expect(pivots.map((p) => [p.kind, p.price])).toEqual([
			["high", 120.5],
			["low", 104.5],
			["high", 130.5],
			["low", 114.5],
		]);
	});

	it("is causal: a swing is known only after price has moved away from it", () => {
		for (const p of pivots) {
			expect(p.confirmedAt).toBeGreaterThan(p.index);
			const c = candles[p.confirmedAt];
			const extreme = p.price;
			// The confirming bar is far enough from the extreme.
			if (p.kind === "high") expect(extreme - (c?.low ?? 0)).toBeGreaterThan(0);
			else expect((c?.high ?? 0) - extreme).toBeGreaterThan(0);
		}
		// Re-running on a truncated history never invents a different past swing.
		const cut = pivots[2]?.confirmedAt ?? 0;
		const early = zigzag(candles.slice(0, cut + 1));
		expect(early).toEqual(pivots.slice(0, 3));
		expect(knownAt(pivots, cut - 1)).toEqual(pivots.slice(0, 2));
	});

	it("starts downwards too, and rejects a bad threshold", () => {
		const down = pathCandles(
			[...Array.from({ length: 30 }, () => 200), ...legs([200, 180, 190, 170], 12)],
			H,
			T0,
		);
		expect(zigzag(down)[0]?.kind).toBe("low");
		expect(() => zigzag(down, 0)).toThrow(RangeError);
		expect(zigzag([])).toEqual([]);
	});
});

describe("structureOf", () => {
	const p = (kind: "high" | "low", price: number, index: number): Pivot => ({
		kind,
		price,
		index,
		time: index,
		confirmedAt: index + 1,
	});
	it("reads Dow structure from the last two highs and lows", () => {
		expect(
			structureOf([p("low", 100, 1), p("high", 110, 2), p("low", 105, 3), p("high", 115, 4)])
				.structure,
		).toBe("uptrend");
		expect(
			structureOf([p("high", 115, 1), p("low", 105, 2), p("high", 110, 3), p("low", 100, 4)])
				.structure,
		).toBe("downtrend");
		const expanding = structureOf([
			p("high", 110, 1),
			p("low", 105, 2),
			p("high", 115, 3),
			p("low", 100, 4),
		]);
		expect(expanding).toMatchObject({ structure: "range", label: expect.stringContaining("توسع") });
		const squeeze = structureOf([
			p("high", 115, 1),
			p("low", 100, 2),
			p("high", 110, 3),
			p("low", 105, 4),
		]);
		expect(squeeze.label).toContain("انضغاط");
		expect(structureOf([p("high", 1, 1)])).toMatchObject({ structure: "range", lastLow: null });
	});
});
