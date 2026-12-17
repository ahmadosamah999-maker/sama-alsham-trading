/**
 * Strategy parameters, written down BEFORE any backtest (constitution, section 5).
 * Changing a value means a new version string, and the change is logged in docs/.
 * At most 20 parameter combinations may ever be tried per strategy.
 */
export interface StrategyParams {
	readonly version: string;
	/** ADX at or above this = trending market. */
	readonly adxTrend: number;
	/** ADX below this = ranging market. Between the two = unclear, no trade. */
	readonly adxRange: number;
	/** Bars used to measure EMA slope. */
	readonly slopeBars: number;
	/** Lookback for the ATR percentile. */
	readonly atrPctLookback: number;
	/** ATR percentile above this = abnormal volatility, no trade. */
	readonly atrPctMax: number;
	/** How far the signal bar's low/high may be from EMA21 to count as a pullback, in ATR. */
	readonly trendPullbackAtr: number;
	readonly trendRsiLong: readonly [min: number, max: number];
	readonly trendRsiShort: readonly [min: number, max: number];
	/** Trend stop distance from the signal close, in ATR. */
	readonly trendStopAtr: number;
	/** Trend target = risk x this. */
	readonly trendRR: number;
	/** Mean reversion: RSI at or below this for longs. */
	readonly mrRsiLong: number;
	/** Mean reversion: RSI at or above this for shorts. */
	readonly mrRsiShort: number;
	/** Mean reversion stop buffer beyond the signal bar's extreme, in ATR. */
	readonly mrStopBufferAtr: number;
	/** Mean reversion: reject if the Bollinger middle gives less than this reward/risk. */
	readonly mrMinRR: number;
	/** Next bar must open within this many ATR of the signal close, or the signal is cancelled. */
	readonly entryZoneAtr: number;
	/** A trade that hits neither stop nor target within this many bars is closed (section 6). */
	readonly maxBarsInTrade: number;
}

export const PARAMS_V1: StrategyParams = {
	version: "1.0.0",
	adxTrend: 25,
	adxRange: 20,
	slopeBars: 5,
	atrPctLookback: 100,
	atrPctMax: 0.95,
	trendPullbackAtr: 0.3,
	trendRsiLong: [40, 65],
	trendRsiShort: [35, 60],
	trendStopAtr: 1.5,
	trendRR: 2,
	mrRsiLong: 35,
	mrRsiShort: 65,
	mrStopBufferAtr: 0.5,
	mrMinRR: 1.5,
	entryZoneAtr: 0.5,
	maxBarsInTrade: 24,
};

/**
 * Every try counts (constitution). Today: the 20 pre-registered research trials of
 * docs/RESEARCH.md (T1-T20; the batch-5 correction of T16/T17 was a rerun, not a trial),
 * which already include the V1 rules per timeframe. Pattern families, grade thresholds and
 * the untested 🔥/🧪 ideas are not trials yet: they are measured in the shadow first.
 * Raise this whenever anything new is tested on the same data.
 */
export const TRIALS_SO_FAR = 20;

/**
 * Result of the last full evaluation (docs/DECISIONS.md, docs/RESEARCH.md): no rule set has
 * passed the constitution's checks on gold.
 * While `accepted` is false every signal is labelled experimental, on the page and in Telegram.
 * Only a new evaluation that passes every check may set it to true.
 */
export const STRATEGY_STATUS = {
	accepted: false,
	checkedAt: "2026-12-14",
	warning:
		"⚠️ إشارة تجريبية: القواعد لم تجتز اختبارات الدستور على بيانات الذهب الحقيقية. للحساب التجريبي (Demo) فقط، لا بمال حقيقي.",
} as const;
