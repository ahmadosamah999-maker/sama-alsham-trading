import type { Candle } from "../core/types";

/**
 * The breakout portfolio of research batch 4 (T16, docs/RESEARCH.md), on 1h candles.
 * The research harness and the live server call this same function, so live signals follow
 * the tested rules exactly.
 *
 * In the direction of the daily trend (last closed day above/below its EMA50), the first rule
 * that fires, in this order:
 *  A. a close beyond the high/low of the previous 20 hourly candles (Donchian);
 *  B. 07:00-12:00 UTC: the first close beyond the Asia range (hours 00-06 UTC of the same
 *     day), when that range is 0.5 to 3 ATR wide (London breakout);
 *  C. the first close beyond the previous day's high/low.
 * Stop 1.5 ATR; then managed: stop to entry at +1R, then trailing 2 ATR behind the best price;
 * target 6R; at most 48 hourly candles.
 *
 * Result on 2012-2022: +0.127R per trade over 1515 trades, beats random entries managed the
 * same way, positive in 6/6 walk-forward folds; but PF 1.18 (< 1.3), Monte Carlo drawdown
 * 28% at 0.5% risk and a 26% win rate: NOT accepted. Sent as experimental 🟡 at 0.25% risk.
 */

export type BreakoutRule = "donchian" | "london" | "prev_day";

export interface BreakoutSetup {
	readonly side: "long" | "short";
	readonly rule: BreakoutRule;
}

export const BREAKOUT = {
	n: 20,
	stopAtr: 1.5,
	targetR: 6,
	maxBars: 48,
	manage: { breakevenR: 1, trailAtr: 2 },
	/** Share of the account risked per signal (half the usual: the rules are not accepted). */
	riskFraction: "0.0025",
	/** Research record 2012-2022: [trades, wins, average R]. */
	record: [1515, 401, 0.127] as const,
} as const;

export const BREAKOUT_AR: Record<BreakoutRule, string> = {
	donchian: "اختراق قمة/قاع آخر 20 ساعة",
	london: "اختراق نطاق آسيا عند افتتاح لندن",
	prev_day: "اختراق قمة/قاع اليوم السابق",
};

const DAY = 86_400_000;

/**
 * @param dailyUp true if the last closed day closed above its EMA50, false if below, null if
 *   unknown (no signal then).
 * @param prevDay the last closed daily candle, or null.
 */
export function breakoutAt(
	h1: ReadonlyArray<Candle>,
	atr: ReadonlyArray<number | null>,
	i: number,
	dailyUp: boolean | null,
	prevDay: Candle | null,
): BreakoutSetup | null {
	const c = h1[i];
	const prev = h1[i - 1];
	const at = atr[i];
	if (!c || !prev || at == null || dailyUp === null || i < BREAKOUT.n) return null;
	const ok = (long: boolean) => long === dailyUp;

	let hi = Number.NEGATIVE_INFINITY;
	let lo = Number.POSITIVE_INFINITY;
	for (let k = i - BREAKOUT.n; k < i; k++) {
		hi = Math.max(hi, (h1[k] as Candle).high);
		lo = Math.min(lo, (h1[k] as Candle).low);
	}
	if (c.close > hi && ok(true)) return { side: "long", rule: "donchian" };
	if (c.close < lo && ok(false)) return { side: "short", rule: "donchian" };

	const closeHour = new Date(c.closeTime + 1).getUTCHours();
	if (closeHour >= 7 && closeHour <= 12) {
		const dayStart = c.openTime - (c.openTime % DAY);
		let rh = Number.NEGATIVE_INFINITY;
		let rl = Number.POSITIVE_INFINITY;
		let count = 0;
		for (let k = i; k >= 0 && (h1[k] as Candle).openTime >= dayStart; k--) {
			const b = h1[k] as Candle;
			if (new Date(b.openTime).getUTCHours() <= 6) {
				rh = Math.max(rh, b.high);
				rl = Math.min(rl, b.low);
				count++;
			}
		}
		const width = rh - rl;
		if (count >= 5 && width >= 0.5 * at && width <= 3 * at) {
			if (c.close > rh && prev.close <= rh && ok(true)) return { side: "long", rule: "london" };
			if (c.close < rl && prev.close >= rl && ok(false)) return { side: "short", rule: "london" };
		}
	}

	if (prevDay) {
		if (c.close > prevDay.high && prev.close <= prevDay.high && ok(true))
			return { side: "long", rule: "prev_day" };
		if (c.close < prevDay.low && prev.close >= prevDay.low && ok(false))
			return { side: "short", rule: "prev_day" };
	}
	return null;
}
