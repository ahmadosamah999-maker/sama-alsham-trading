import { describe, expect, it } from "vitest";
import { computeFeatures } from "../../src/analysis/features";
import { PARAMS_V1 } from "../../src/analysis/params";
import {
	monteCarlo,
	randomEntryBenchmark,
	seededRandom,
	splitByTime,
} from "../../src/backtest/robustness";
import { computeStats, quantile, wilson } from "../../src/backtest/stats";
import { syntheticCandles } from "../fixtures/synthetic";

describe("wilson", () => {
	it("matches published values", () => {
		const [lo, hi] = wilson(50, 100);
		expect(lo).toBeCloseTo(0.4038, 4);
		expect(hi).toBeCloseTo(0.5962, 4);
		const [lo2, hi2] = wilson(0, 10);
		expect(lo2).toBe(0);
		expect(hi2).toBeCloseTo(0.2775, 4);
	});
	it("handles empty samples and rejects nonsense", () => {
		expect(wilson(0, 0)).toEqual([0, 1]);
		expect(() => wilson(5, 3)).toThrow(RangeError);
		expect(() => wilson(1, 2.5)).toThrow(RangeError);
	});
});

describe("computeStats", () => {
	it("computes every figure for a known sequence", () => {
		const s = computeStats([2, -1, -1, 2, -1], 0.01);
		expect(s.trades).toBe(5);
		expect(s.wins).toBe(2);
		expect(s.winRate).toBe(0.4);
		expect(s.avgWinR).toBe(2);
		expect(s.avgLossR).toBe(-1);
		expect(s.expectancyR).toBeCloseTo(0.2, 12);
		expect(s.profitFactor).toBeCloseTo(4 / 3, 12);
		expect(s.totalR).toBe(1);
		expect(s.maxDrawdownR).toBe(2);
		// equity: 1.02, 1.0098, 0.999702 -> dd from 1.02 = 1.99%
		expect(s.maxDrawdownPct).toBeCloseTo(((1.02 - 1.02 * 0.99 * 0.99) / 1.02) * 100, 10);
		expect(s.longestLosingStreak).toBe(2);
		expect(s.breakevenWinRate).toBeCloseTo(1 / 3, 12);
	});
	it("handles edge cases without dividing by zero", () => {
		expect(computeStats([]).expectancyR).toBe(0);
		expect(computeStats([]).winRate).toBe(0);
		expect(computeStats([1, 2]).profitFactor).toBe(Number.POSITIVE_INFINITY);
		expect(computeStats([1, 2]).breakevenWinRate).toBeNull();
		expect(computeStats([-1]).profitFactor).toBe(0);
		expect(computeStats([0]).profitFactor).toBe(0);
	});
});

describe("quantile", () => {
	it("uses nearest rank", () => {
		expect(quantile([1, 2, 3, 4], 0.5)).toBe(2);
		expect(quantile([1, 2, 3, 4], 0.95)).toBe(4);
		expect(quantile([1, 2, 3, 4], 0)).toBe(1);
		expect(() => quantile([], 0.5)).toThrow(RangeError);
		expect(() => quantile([1], 2)).toThrow(RangeError);
	});
});

describe("monteCarlo", () => {
	it("is reproducible and at least as bad as the worst single loss", () => {
		const rs = [2, -1, -1, 2, -1, -1, -1, 2, 2, -1];
		const a = monteCarlo(rs, 300, 5);
		expect(monteCarlo(rs, 300, 5)).toEqual(a);
		expect(a.drawdownPct95).toBeGreaterThanOrEqual(0.5);
		expect(a.losingStreak95).toBeGreaterThanOrEqual(2);
		expect(monteCarlo([])).toEqual({ drawdownPct95: 0, losingStreak95: 0 });
		expect(() => monteCarlo(rs, 10, 1, 0.005, 0)).toThrow(RangeError);
	});

	it("keeps clustered losses together (blocks), so streaks are not under-stated", () => {
		// 30 trades: losses come in runs of 5. Single-trade resampling (block 1) breaks the runs.
		const rs = Array.from({ length: 30 }, (_, i) => (Math.floor(i / 5) % 2 === 0 ? -1 : 1.2));
		const single = monteCarlo(rs, 500, 3, 0.005, 1);
		const blocks = monteCarlo(rs, 500, 3, 0.005, 5);
		expect(blocks.losingStreak95).toBeGreaterThan(single.losingStreak95);
		// A block longer than the series is clamped to the series.
		expect(monteCarlo([-1, 1], 50, 1, 0.005, 9).losingStreak95).toBe(1);
	});
});

describe("seededRandom", () => {
	it("is deterministic and in [0, 1)", () => {
		const a = seededRandom(9);
		const b = seededRandom(9);
		for (let k = 0; k < 100; k++) {
			const x = a();
			expect(x).toBe(b());
			expect(x >= 0 && x < 1).toBe(true);
		}
	});
});

describe("randomEntryBenchmark", () => {
	const candles = syntheticCandles(2000, 4);
	const features = computeFeatures(candles, PARAMS_V1);
	const base = {
		candles,
		features,
		params: PARAMS_V1,
		costs: { feeRate: 0.0005, slippage: 0.1 },
		tradesPerRun: 30,
		fromIndex: 300,
		toIndex: 1999,
		runs: 40,
	};
	it("ranks a strategy against random entries", () => {
		const r = randomEntryBenchmark({ ...base, strategyExpectancy: 0 });
		expect(r.expectancies).toHaveLength(40);
		expect(r.pValue).toBeGreaterThan(0);
		expect(r.pValue).toBeLessThan(1);
		expect(randomEntryBenchmark({ ...base, strategyExpectancy: 100 }).pValue).toBe(0);
		expect(randomEntryBenchmark({ ...base, strategyExpectancy: -100 }).pValue).toBe(1);
		expect(randomEntryBenchmark({ ...base, strategyExpectancy: 0 })).toEqual(r);
	});
	it("returns no evidence when there is nothing to sample", () => {
		expect(randomEntryBenchmark({ ...base, strategyExpectancy: 0, tradesPerRun: 0 }).pValue).toBe(
			1,
		);
		expect(
			randomEntryBenchmark({ ...base, strategyExpectancy: 0, fromIndex: 0, toIndex: 5 }).pValue,
		).toBe(1);
	});
	it("scores a run with no fills as zero", () => {
		const r = randomEntryBenchmark({
			...base,
			strategyExpectancy: 0,
			fromIndex: 1990,
			toIndex: 1999,
			runs: 3,
		});
		expect(r.expectancies.every((e) => Number.isFinite(e))).toBe(true);
	});
});

describe("splitByTime", () => {
	it("splits 60/20/20 with an embargo between parts", () => {
		const s = splitByTime(1048, 24);
		expect(s.train).toEqual({ fromIndex: 0, toIndex: 599 });
		expect(s.validation).toEqual({ fromIndex: 624, toIndex: 823 });
		expect(s.test).toEqual({ fromIndex: 848, toIndex: 1047 });
	});
	it("rejects bad input", () => {
		expect(() => splitByTime(100, 1, [0.5, 0.5, 0])).toThrow(RangeError);
		expect(() => splitByTime(100, 1, [0.5, 0.3, 0.3])).toThrow(RangeError);
		expect(() => splitByTime(100, -1)).toThrow(RangeError);
		expect(() => splitByTime(10, 4)).toThrow(RangeError);
	});
});
