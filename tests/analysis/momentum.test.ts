import { describe, expect, it } from "vitest";
import { MOMENTUM, momentumAt } from "../../src/analysis/momentum";
import type { Pivot } from "../../src/analysis/zigzag";
import type { Candle } from "../../src/core/types";

const M = 15 * 60_000;
type Row = [o: number, h: number, l: number, c: number];
const bars = (rows: Row[]): Candle[] =>
	rows.map(([open, high, low, close], k) => ({
		openTime: k * M,
		closeTime: (k + 1) * M - 1,
		open,
		high,
		low,
		close,
		volume: 1,
	}));
/** Flat series helper: ATR 2, EMA21 and EMA50 given per bar. */
const series = (n: number, e21: number, e50: number, slope: number) => ({
	atr: Array.from({ length: n }, () => 2 as number | null),
	e21: Array.from({ length: n }, () => e21 as number | null),
	e50: Array.from({ length: n }, (_, k) => (e50 + slope * k) as number | null),
});
const pivot = (kind: "high" | "low", price: number): Pivot => ({
	kind,
	index: 1,
	price,
	time: 0,
	confirmedAt: 2,
});

describe("momentumAt", () => {
	// Uptrend: EMA21 at 105 above a rising EMA50 (100 + 0.5/bar). Five quiet bars that dip to
	// the EMA21 zone, then a strong candle closing above the previous high.
	const quiet: Row[] = Array.from({ length: 6 }, () => [106, 107, 105, 106]);
	const up = series(7, 105, 100, 0.5);

	it("reads a resumed uptrend: pullback to EMA21, then a strong close above the last high", () => {
		const c = bars([...quiet, [106, 109, 105.5, 108.8]]);
		const r = momentumAt(c, up.atr, up.e21, up.e50, [], 6);
		const resume = r.find((p) => p.kind === "trend_resume");
		expect(resume).toMatchObject({ side: "long", stage: "completed", trigger: 107 });
		// Stop under the pullback low minus 0.2 ATR; target twice the risk.
		expect(resume?.invalidation).toBeCloseTo(105 - 0.4, 9);
		expect(resume?.target).toBeCloseTo(108.8 + MOMENTUM.rr * (108.8 - 104.6), 9);
		expect(resume?.label).toContain("استمرار الصعود");
	});

	it("waits (forming) while price sits in the pullback zone, with the trigger at its high", () => {
		const c = bars([...quiet, [106, 106.5, 105, 105.8]]);
		const r = momentumAt(c, up.atr, up.e21, up.e50, [], 6);
		expect(r).toEqual([
			expect.objectContaining({ kind: "trend_resume", stage: "forming", trigger: 106.5 }),
		]);
	});

	it("reads a fresh breakout through the last swing high, closed near its high", () => {
		const c = bars([...quiet, [106.5, 110, 106, 109.8]]);
		const r = momentumAt(c, up.atr, up.e21, up.e50, [pivot("high", 108)], 6);
		const b = r.find((p) => p.kind === "trend_breakout");
		expect(b).toMatchObject({ side: "long", stage: "completed", trigger: 108 });
		// A close in the middle of the candle is not firm: no breakout.
		const soft = bars([...quiet, [106.5, 112, 106, 109]]);
		expect(
			momentumAt(soft, up.atr, up.e21, up.e50, [pivot("high", 108)], 6).some(
				(p) => p.kind === "trend_breakout",
			),
		).toBe(false);
	});

	it("mirrors everything in a downtrend", () => {
		const down = series(7, 95, 100, -0.5);
		const q: Row[] = Array.from({ length: 6 }, () => [94, 95, 93, 94]);
		const c = bars([...q, [94, 94.5, 91, 91.2]]);
		const r = momentumAt(c, down.atr, down.e21, down.e50, [pivot("low", 92)], 6);
		expect(r.map((p) => `${p.kind}:${p.side}`)).toEqual([
			"trend_resume:short",
			"trend_breakout:short",
		]);
		expect(r[0]?.label).toContain("استمرار الهبوط");
		expect(r[1]?.label).toContain("كسر قاع");
		const waiting = bars([...q, [94, 95, 93.5, 94.2]]);
		expect(momentumAt(waiting, down.atr, down.e21, down.e50, [], 6)[0]).toMatchObject({
			stage: "forming",
			trigger: 93.5,
		});
	});

	it("stays out without a trend, when stretched, when the pullback broke the trend, or without data", () => {
		const flat = series(7, 100, 100, 0);
		expect(
			momentumAt(bars([...quiet, [106, 109, 105.5, 108.8]]), flat.atr, flat.e21, flat.e50, [], 6),
		).toEqual([]);
		// Seven ATR above EMA21: chasing.
		expect(
			momentumAt(bars([...quiet, [118, 120, 117, 119.5]]), up.atr, up.e21, up.e50, [], 6),
		).toEqual([]);
		// A pullback that closed under EMA50 broke the trend.
		const broken = bars([
			quiet[0] as Row,
			[106, 107, 99, 99.5],
			...quiet.slice(2),
			[106, 109, 105.5, 108.8],
		]);
		expect(
			momentumAt(broken, up.atr, up.e21, up.e50, [], 6).some((p) => p.kind === "trend_resume"),
		).toBe(false);
		// No pullback at all (price far above the zone): nothing to resume.
		const high: Row[] = Array.from({ length: 6 }, () => [109, 110, 108.5, 109]);
		expect(
			momentumAt(bars([...high, [109, 112, 108.9, 111.8]]), up.atr, up.e21, up.e50, [], 6),
		).toEqual([]);
		expect(momentumAt(bars(quiet), up.atr, up.e21, up.e50, [], 0)).toEqual([]);
		expect(momentumAt(bars(quiet), up.atr, up.e21, up.e50, [], 3)).toEqual([]);
	});
});
