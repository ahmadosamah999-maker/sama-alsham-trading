import type { Features } from "../analysis/features";
import type { StrategyParams } from "../analysis/params";
import type { Candle } from "../core/types";
import { runBacktest } from "./engine";
import type { Costs } from "./outcome";
import type { SplitRange } from "./robustness";
import { computeStats } from "./stats";

/**
 * Stage-2 robustness tests (constitution, section 7). The rules are fixed in advance, so these
 * do not tune anything: they ask whether the result holds over time, survives small changes
 * to the numbers, and is not a lucky winner among several tries.
 */

export interface FoldResult {
	readonly range: SplitRange;
	readonly trades: number;
	readonly expectancyR: number;
}

export interface WalkForwardResult {
	readonly folds: ReadonlyArray<FoldResult>;
	/** Folds with at least MIN_FOLD_TRADES trades. */
	readonly counted: number;
	/** Share of counted folds with a positive expectancy. */
	readonly positiveShare: number;
	readonly passed: boolean;
}

export const WALK_FORWARD = {
	folds: 6,
	minFoldTrades: 5,
	minCountedFolds: 4,
	minPositiveShare: 0.7,
} as const;

/**
 * Splits the history into consecutive periods and measures each one on its own.
 * `n` limits it to the first n bars: the evaluation passes the bars before the final test,
 * so the held-out test is looked at once only, never again through these folds.
 */
export function walkForward(
	candles: ReadonlyArray<Candle>,
	params: StrategyParams,
	costs: Costs,
	f: Features,
	folds: number = WALK_FORWARD.folds,
	n: number = candles.length,
): WalkForwardResult {
	if (!Number.isInteger(folds) || folds < 2) throw new RangeError("folds must be an integer >= 2");
	if (!Number.isInteger(n) || n < folds || n > candles.length)
		throw new RangeError("n must be an integer between folds and the number of candles");
	const size = Math.floor(n / folds);
	const out: FoldResult[] = [];
	for (let k = 0; k < folds; k++) {
		const range = { fromIndex: k * size, toIndex: k === folds - 1 ? n - 1 : (k + 1) * size - 1 };
		const r = runBacktest(candles, params, costs, range, f);
		const s = computeStats(r.trades.map((t) => t.r));
		out.push({ range, trades: s.trades, expectancyR: s.expectancyR });
	}
	const counted = out.filter((x) => x.trades >= WALK_FORWARD.minFoldTrades);
	const positive = counted.filter((x) => x.expectancyR > 0).length;
	const positiveShare = counted.length ? positive / counted.length : 0;
	return {
		folds: out,
		counted: counted.length,
		positiveShare,
		passed:
			counted.length >= WALK_FORWARD.minCountedFolds &&
			positiveShare >= WALK_FORWARD.minPositiveShare,
	};
}

type NumericKey =
	| "adxTrend"
	| "adxRange"
	| "trendPullbackAtr"
	| "trendStopAtr"
	| "trendRR"
	| "mrStopBufferAtr"
	| "mrMinRR"
	| "entryZoneAtr";

/** Parameters varied by +-20%. Indicator lengths are not varied: they define the features. */
export const SENSITIVE_KEYS: ReadonlyArray<NumericKey> = [
	"adxTrend",
	"adxRange",
	"trendPullbackAtr",
	"trendStopAtr",
	"trendRR",
	"mrStopBufferAtr",
	"mrMinRR",
	"entryZoneAtr",
];

export interface Variant {
	readonly key: NumericKey;
	readonly factor: number;
	readonly value: number;
	readonly trades: number;
	readonly expectancyR: number;
}

export interface SensitivityResult {
	readonly variants: ReadonlyArray<Variant>;
	readonly worst: Variant | null;
	/** True if every variant with trades keeps a positive expectancy. */
	readonly passed: boolean;
}

/** Changes one number at a time by +-20% and re-runs the out-of-sample test. */
export function sensitivity(
	candles: ReadonlyArray<Candle>,
	params: StrategyParams,
	costs: Costs,
	f: Features,
	ranges: ReadonlyArray<SplitRange>,
	keys: ReadonlyArray<NumericKey> = SENSITIVE_KEYS,
	factors: ReadonlyArray<number> = [0.8, 1.2],
): SensitivityResult {
	const variants: Variant[] = [];
	for (const key of keys) {
		for (const factor of factors) {
			const value = params[key] * factor;
			const p: StrategyParams = { ...params, [key]: value };
			// A range threshold must stay below the trend threshold, or the regimes overlap.
			if (p.adxRange >= p.adxTrend) continue;
			const rs = ranges.flatMap((range) =>
				runBacktest(candles, p, costs, range, f).trades.map((t) => t.r),
			);
			const s = computeStats(rs);
			variants.push({ key, factor, value, trades: s.trades, expectancyR: s.expectancyR });
		}
	}
	const withTrades = variants.filter((v) => v.trades > 0);
	const worst = withTrades.reduce<Variant | null>(
		(w, v) => (w === null || v.expectancyR < w.expectancyR ? v : w),
		null,
	);
	return {
		variants,
		worst,
		passed: withTrades.length > 0 && withTrades.every((v) => v.expectancyR > 0),
	};
}

/**
 * Bonferroni correction: when several timeframes or rule sets are tried, the best one looks
 * good by luck more often. Multiplying the p-value by the number of tries removes that luck.
 */
export function bonferroni(pValue: number, trials: number): number {
	if (!Number.isInteger(trials) || trials < 1)
		throw new RangeError("trials must be an integer >= 1");
	if (!(pValue >= 0 && pValue <= 1)) throw new RangeError("pValue must be in [0, 1]");
	return Math.min(1, pValue * trials);
}

/** Percent change of simply holding gold over a range (close to close). */
export function buyAndHoldPct(candles: ReadonlyArray<Candle>, range: SplitRange): number {
	const a = candles[range.fromIndex];
	const b = candles[range.toIndex];
	if (a === undefined || b === undefined) throw new RangeError("range outside the candles");
	return ((b.close - a.close) / a.close) * 100;
}
