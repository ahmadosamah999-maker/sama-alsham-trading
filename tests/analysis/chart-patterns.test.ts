import { describe, expect, it } from "vitest";
import { type ChartPattern, chartLabel, chartPatternsAt } from "../../src/analysis/chart-patterns";
import { knownAt, zigzag } from "../../src/analysis/zigzag";
import type { Candle } from "../../src/core/types";
import { atr } from "../../src/indicators";
import { legs, pathCandles } from "../fixtures/synthetic";

const H = 3_600_000;
const T0 = Date.UTC(2026, 0, 5);
const warm = Array.from({ length: 30 }, (_, i) => 100 + (i % 2) * 0.2);

/** Every (kind, stage) seen while walking the path bar by bar, with the bar it first appeared. */
function walk(points: number[], leg = 10) {
	const c = pathCandles([...warm, ...legs(points, leg)], H, T0);
	const a = atr(c, 14);
	const pv = zigzag(c);
	const seen = new Map<string, ChartPattern>();
	for (let i = 40; i < c.length; i++)
		for (const p of chartPatternsAt(c, knownAt(pv, i), a[i] as number, i)) {
			const k = `${p.kind}:${p.stage}`;
			if (!seen.has(k)) seen.set(k, p);
		}
	return { c, seen };
}

describe("chartPatternsAt", () => {
	it("double top: forming at the second top, completed when a close breaks the neckline", () => {
		const { seen } = walk([100, 120, 108, 120.3, 95]);
		const f = seen.get("double_top:forming") as ChartPattern;
		const done = seen.get("double_top:completed") as ChartPattern;
		expect(f.side).toBe("short");
		expect(done.index).toBeGreaterThan(f.index);
		expect(done.trigger).toBeCloseTo(107.5, 6);
		// Measured move: the pattern's height below the neckline; stop above the higher top.
		expect(done.target).toBeCloseTo(107.5 - (120.8 - 107.5), 6);
		expect(done.invalidation).toBeGreaterThan(120.8);
		expect(done.label).toBe("قمة مزدوجة");
	});

	it("a pattern proven wrong before it breaks is dropped", () => {
		// An ascending triangle whose price then falls through its rising lows: no longer read.
		const { c, seen } = walk([100, 120, 104, 120.2, 110, 120.1, 114, 95], 8);
		expect(seen.has("ascending_triangle:forming")).toBe(true);
		const last = c.length - 1;
		const a = atr(c, 14);
		expect(
			chartPatternsAt(c, knownAt(zigzag(c), last), a[last] as number, last).some(
				(p) => p.kind === "ascending_triangle",
			),
		).toBe(false);
	});

	it("a forming pattern whose invalidation price is already passed is not read", () => {
		const c = pathCandles(
			Array.from({ length: 40 }, () => 130),
			H,
			T0,
		);
		const piv = (kind: "high" | "low", index: number, price: number) => ({
			kind,
			index,
			price,
			time: 0,
			confirmedAt: index + 1,
		});
		const tops = [piv("high", 10, 120), piv("low", 20, 100), piv("high", 30, 120.2)];
		expect(chartPatternsAt(c, tops, 2, 39).some((p) => p.kind === "double_top")).toBe(false);
		// The same swings with the price under the second top: forming.
		const under = pathCandles(
			Array.from({ length: 40 }, () => 115),
			H,
			T0,
		);
		expect(chartPatternsAt(under, tops, 2, 39).find((p) => p.kind === "double_top")?.stage).toBe(
			"forming",
		);
	});

	it("double bottom mirrors it", () => {
		const { seen } = walk([120, 100, 112, 99.8, 125]);
		expect(seen.get("double_bottom:completed")?.side).toBe("long");
		// The same swings are not read as a triangle pointing the other way.
		expect([...seen.keys()].some((k) => k.startsWith("descending_triangle"))).toBe(false);
	});

	it("head and shoulders, and the inverse", () => {
		const hs = walk([100, 115, 106, 125, 106, 115, 90]).seen;
		expect(hs.get("head_shoulders:completed")?.side).toBe("short");
		expect(hs.has("head_shoulders:forming")).toBe(true);
		const inv = walk([130, 115, 124, 105, 124, 115, 140]).seen;
		expect(inv.get("inverse_head_shoulders:completed")?.side).toBe("long");
	});

	it("ascending and descending triangles break the expected way", () => {
		const asc = walk([100, 120, 104, 120.2, 110, 120.1, 114, 130], 8).seen;
		expect(asc.has("ascending_triangle:forming")).toBe(true);
		expect(asc.get("ascending_triangle:completed")?.side).toBe("long");
		const desc = walk([120, 100, 116, 100.2, 110, 100.1, 106, 90], 8).seen;
		expect(desc.get("descending_triangle:completed")?.side).toBe("short");
	});

	it("a symmetric triangle is read in the direction of the price inside it", () => {
		const up = walk([100, 130, 104, 126, 108, 122, 112, 140], 8).seen;
		expect([...up.keys()].some((k) => k.startsWith("symmetric_triangle"))).toBe(true);
		const down = walk([140, 110, 136, 114, 132, 118, 128, 90], 8).seen;
		expect([...down.keys()].some((k) => k.startsWith("symmetric_triangle"))).toBe(true);
	});

	it("bull and bear flags: a fast pole, a shallow pause, then the break", () => {
		const bull = walk([100, 100.5, 100, 120, 116, 119, 116.5, 119, 130], 3).seen;
		expect(bull.has("bull_flag:forming")).toBe(true);
		expect(bull.get("bull_flag:completed")?.side).toBe("long");
		const bear = walk([120, 119.5, 120, 100, 104, 101, 103.5, 101, 90], 3).seen;
		expect(bear.has("bear_flag:forming")).toBe(true);
		expect(bear.get("bear_flag:completed")?.side).toBe("short");
	});

	it("nothing without ATR or past the end; labels in Arabic", () => {
		const c: Candle[] = pathCandles(warm, H, T0);
		expect(chartPatternsAt(c, [], 0, 10)).toEqual([]);
		expect(chartPatternsAt(c, [], 1, 999)).toEqual([]);
		expect(chartLabel("bull_flag")).toBe("علم صاعد");
	});
});
