import { describe, expect, it } from "vitest";
import { computeFeatures } from "../../src/analysis/features";
import { PARAMS_V1 } from "../../src/analysis/params";
import { runBacktest } from "../../src/backtest/engine";
import { evaluateStrategy } from "../../src/backtest/report";
import {
	bonferroni,
	buyAndHoldPct,
	SENSITIVE_KEYS,
	sensitivity,
	WALK_FORWARD,
	walkForward,
} from "../../src/backtest/rigor";
import { syntheticCandles } from "../fixtures/synthetic";

const costs = { feeRate: 0.0005, slippage: 0.1 };
const candles = syntheticCandles(6000, 3);
const f = computeFeatures(candles, PARAMS_V1);

describe("walkForward", () => {
	const wf = walkForward(candles, PARAMS_V1, costs, f);

	it("covers the whole history in consecutive, non-overlapping periods", () => {
		expect(wf.folds).toHaveLength(WALK_FORWARD.folds);
		expect(wf.folds[0]?.range.fromIndex).toBe(0);
		expect(wf.folds.at(-1)?.range.toIndex).toBe(candles.length - 1);
		for (let k = 1; k < wf.folds.length; k++) {
			expect(wf.folds[k]?.range.fromIndex).toBe((wf.folds[k - 1]?.range.toIndex ?? 0) + 1);
		}
	});

	it("matches a backtest run on each period on its own", () => {
		const fold = wf.folds[2];
		if (fold === undefined) throw new Error("fold missing");
		expect(fold.trades).toBe(runBacktest(candles, PARAMS_V1, costs, fold.range, f).trades.length);
	});

	it("only passes with enough periods that have trades", () => {
		expect(wf.passed).toBe(
			wf.counted >= WALK_FORWARD.minCountedFolds &&
				wf.positiveShare >= WALK_FORWARD.minPositiveShare,
		);
		const tiny = syntheticCandles(300, 1);
		const r = walkForward(tiny, PARAMS_V1, costs, computeFeatures(tiny, PARAMS_V1));
		expect(r).toMatchObject({ counted: 0, positiveShare: 0, passed: false });
	});

	it("rejects bad fold counts and lengths", () => {
		expect(() => walkForward(candles, PARAMS_V1, costs, f, 1)).toThrow(RangeError);
		expect(() => walkForward(candles, PARAMS_V1, costs, f, 6, 3)).toThrow(RangeError);
		expect(() => walkForward(candles, PARAMS_V1, costs, f, 6, candles.length + 1)).toThrow(
			RangeError,
		);
	});

	it("can stop before the final test part (no holdout leakage)", () => {
		const r = walkForward(candles, PARAMS_V1, costs, f, 6, 4800);
		expect(r.folds.at(-1)?.range.toIndex).toBe(4799);
		expect(r.folds.every((x) => x.range.toIndex < 4800)).toBe(true);
	});
});

describe("sensitivity", () => {
	const ranges = [{ fromIndex: 3600, toIndex: 5999 }];

	it("tries every listed number at -20% and +20%", () => {
		const r = sensitivity(candles, PARAMS_V1, costs, f, ranges);
		// adxRange x1.2 = 24 stays below adxTrend 25; adxTrend x0.8 = 20 equals adxRange 20 and is skipped.
		expect(r.variants).toHaveLength(SENSITIVE_KEYS.length * 2 - 1);
		expect(r.variants.find((v) => v.key === "trendRR" && v.factor === 1.2)?.value).toBeCloseTo(
			2.4,
			12,
		);
		const withTrades = r.variants.filter((v) => v.trades > 0);
		expect(r.passed).toBe(withTrades.length > 0 && withTrades.every((v) => v.expectancyR > 0));
		expect(r.worst?.expectancyR).toBe(Math.min(...withTrades.map((v) => v.expectancyR)));
	});

	it("does not pass without any trades", () => {
		const r = sensitivity(
			candles,
			PARAMS_V1,
			costs,
			f,
			[{ fromIndex: 0, toIndex: 100 }],
			["trendRR"],
		);
		expect(r).toMatchObject({ worst: null, passed: false });
	});
});

describe("bonferroni and buy-and-hold", () => {
	it("multiplies the p-value by the number of tries, capped at 1", () => {
		expect(bonferroni(0.015, 5)).toBeCloseTo(0.075, 12);
		expect(bonferroni(0.4, 5)).toBe(1);
		expect(bonferroni(0.01, 1)).toBe(0.01);
		expect(() => bonferroni(0.1, 0)).toThrow(RangeError);
		expect(() => bonferroni(2, 3)).toThrow(RangeError);
	});
	it("measures simply holding gold", () => {
		const a = candles[10]?.close ?? 1;
		const b = candles[20]?.close ?? 1;
		expect(buyAndHoldPct(candles, { fromIndex: 10, toIndex: 20 })).toBeCloseTo(
			((b - a) / a) * 100,
			10,
		);
		expect(() => buyAndHoldPct(candles, { fromIndex: 0, toIndex: 99999 })).toThrow(RangeError);
	});
});

describe("evaluateStrategy with stage-2 checks", () => {
	it("includes walk-forward, sensitivity and the corrected benchmark", () => {
		const rep = evaluateStrategy(candles, PARAMS_V1, costs, { trials: 5 });
		const names = rep.checks.map((c) => c.name);
		expect(names).toContain("الثبات عبر الزمن (Walk-Forward)");
		expect(names).toContain("الصمود أمام تغيير الأرقام ±20%");
		expect(rep.adjustedPValue).toBeCloseTo(Math.min(1, rep.benchmarkPValue * 5), 12);
		expect(rep.trials).toBe(5);
		expect(rep.candles).toBe(6000);
		expect(rep.accepted).toBe(rep.checks.every((c) => c.passed));
		expect(Number.isFinite(rep.buyAndHoldPct)).toBe(true);
		// The final test part is never re-used by walk-forward.
		expect(rep.walkForward.folds.at(-1)?.range.toIndex).toBe(rep.validation.range.toIndex);
	});

	it("can skip the slow sensitivity test", () => {
		const rep = evaluateStrategy(candles, PARAMS_V1, costs, { sensitivity: false });
		expect(rep.sensitivity).toBeNull();
		expect(rep.checks.map((c) => c.name)).not.toContain("الصمود أمام تغيير الأرقام ±20%");
	});
});
