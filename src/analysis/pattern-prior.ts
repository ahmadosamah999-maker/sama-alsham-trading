import type { Timeframe } from "../core/types";

/**
 * Long-run record of each pattern on gold, measured ONCE on 4 years of development data
 * (Dukascopy XAUUSD, 2019-01-01 to 2022-12-31) with the exact rules of pattern-stats.ts:
 * entry at the next open, the pattern's stop and target, 0.35$ spread, 24-candle limit.
 * The 2023-2026 holdout of docs/RESEARCH.md was not touched. Reproduce with
 * research/pattern-prior.ts.
 *
 * [trades, wins, average R after costs]. Most patterns LOSE after costs, as the research
 * literature on chart patterns also finds: this table is shown to the user as it is, and it
 * weighs for or against a 🟡 setup in its grade (analysis/grade).
 */
export type PriorRow = readonly [trades: number, wins: number, expectancyR: number];

/**
 * The 🟢 rule set itself, measured the same way on 2019-2022 (research/pattern-prior.ts):
 * it LOSES on every timeframe, as docs/RESEARCH.md already records for 1h. Shown honestly as
 * the estimated success rate of a 🟢 signal.
 */
export const GREEN_PRIOR: Readonly<Record<Timeframe, Readonly<Record<string, PriorRow>>>> = {
	"5m": { trend_pullback: [1243, 429, -0.216], mean_reversion: [128, 42, -0.294] },
	"15m": { trend_pullback: [512, 194, -0.05], mean_reversion: [57, 15, -0.346] },
	"1h": { trend_pullback: [105, 26, -0.306], mean_reversion: [14, 3, -0.386] },
};

export const PATTERN_PRIOR: Readonly<Record<Timeframe, Readonly<Record<string, PriorRow>>>> = {
	"5m": {
		"ascending_triangle:long": [240, 95, -0.172],
		"bear_flag:short": [2321, 834, -0.212],
		"bull_flag:long": [2652, 947, -0.224],
		"descending_triangle:short": [211, 83, -0.169],
		"double_bottom:long": [13, 8, 0.242],
		"double_top:short": [11, 3, -0.364],
		"engulfing:long": [14574, 5714, -0.233],
		"engulfing:short": [14561, 5561, -0.249],
		"head_shoulders:short": [335, 115, -0.233],
		"inside_bar_breakout:long": [7384, 2871, -0.248],
		"inside_bar_breakout:short": [7313, 2752, -0.272],
		"inverse_head_shoulders:long": [347, 123, -0.236],
		"pin_bar:long": [12466, 4991, -0.283],
		"pin_bar:short": [12096, 4596, -0.333],
		"star:long": [1672, 682, -0.178],
		"star:short": [1634, 684, -0.142],
		"symmetric_triangle:long": [863, 306, -0.2],
		"symmetric_triangle:short": [823, 266, -0.238],
		"trend_breakout:long": [2754, 976, -0.202],
		"trend_breakout:short": [2473, 820, -0.254],
		"trend_resume:long": [14194, 5333, -0.168],
		"trend_resume:short": [13079, 4602, -0.204],
	},
	"15m": {
		"ascending_triangle:long": [78, 33, -0.111],
		"bear_flag:short": [827, 279, -0.206],
		"bull_flag:long": [919, 343, -0.107],
		"descending_triangle:short": [54, 29, 0.161],
		"double_bottom:long": [7, 4, 0.053],
		"double_top:short": [5, 2, 0.136],
		"engulfing:long": [4519, 1815, -0.137],
		"engulfing:short": [4580, 1760, -0.176],
		"head_shoulders:short": [111, 52, -0.095],
		"inside_bar_breakout:long": [2241, 862, -0.179],
		"inside_bar_breakout:short": [2197, 837, -0.184],
		"inverse_head_shoulders:long": [88, 40, 0.052],
		"pin_bar:long": [4063, 1602, -0.182],
		"pin_bar:short": [3789, 1438, -0.217],
		"star:long": [477, 183, -0.152],
		"star:short": [467, 191, -0.097],
		"symmetric_triangle:long": [219, 93, -0.015],
		"symmetric_triangle:short": [218, 79, -0.173],
		"trend_breakout:long": [915, 368, -0.065],
		"trend_breakout:short": [767, 268, -0.135],
		"trend_resume:long": [4519, 1817, -0.049],
		"trend_resume:short": [3925, 1437, -0.125],
	},
	"1h": {
		"ascending_triangle:long": [21, 13, 0.308],
		"bear_flag:short": [253, 92, -0.06],
		"bull_flag:long": [304, 108, -0.067],
		"descending_triangle:short": [11, 5, -0.097],
		"engulfing:long": [1043, 432, -0.058],
		"engulfing:short": [1038, 397, -0.125],
		"head_shoulders:short": [27, 13, 0.011],
		"inside_bar_breakout:long": [561, 225, -0.075],
		"inside_bar_breakout:short": [480, 165, -0.202],
		"inverse_head_shoulders:long": [27, 9, -0.213],
		"pin_bar:long": [1011, 408, -0.075],
		"pin_bar:short": [801, 309, -0.139],
		"star:long": [71, 34, 0.085],
		"star:short": [87, 33, -0.154],
		"symmetric_triangle:long": [69, 29, 0.078],
		"symmetric_triangle:short": [50, 21, 0.123],
		"trend_breakout:long": [242, 87, -0.098],
		"trend_breakout:short": [146, 53, -0.106],
		"trend_resume:long": [1141, 481, 0.008],
		"trend_resume:short": [909, 313, -0.113],
	},
};

/** A long-run record counts FOR a setup from this many trades and this average result. */
export const MIN_PRIOR_TRADES = 20;
export const MIN_PRIOR_EXPECTANCY = 0.05;

export function priorOf(tf: Timeframe, key: string): PriorRow | null {
	return PATTERN_PRIOR[tf][key] ?? null;
}

export function greenPriorOf(tf: Timeframe, strategy: string): PriorRow | null {
	return GREEN_PRIOR[tf][strategy] ?? null;
}

/**
 * Estimated chance that a setup reaches its target before its stop: the long-run record plus
 * the recent record on the broker's candles, with a uniform prior (Laplace): (wins+1)/(n+2).
 * Null when nothing at all is known.
 */
export function successOdds(
	prior: PriorRow | null,
	recent:
		| { readonly trades: number; readonly wins: number; readonly expectancyR?: number }
		| undefined = undefined,
): { readonly p: number; readonly n: number; readonly r: number } | null {
	const n = (prior?.[0] ?? 0) + (recent?.trades ?? 0);
	if (n === 0) return null;
	const wins = (prior?.[1] ?? 0) + (recent?.wins ?? 0);
	// The average result per trade (R, after costs): what the record is really worth. The
	// research years (2019-2022) and the broker's recent candles do not overlap.
	const sumR =
		(prior ? prior[0] * prior[2] : 0) + (recent ? recent.trades * (recent.expectancyR ?? 0) : 0);
	return { p: (wins + 1) / (n + 2), n, r: sumR / n };
}
