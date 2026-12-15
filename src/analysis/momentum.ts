import type { Candle } from "../core/types";
import type { ChartPattern } from "./chart-patterns";
import type { Pivot } from "./zigzag";

/**
 * Riding a trend: the two entries professionals use when gold keeps rising or falling.
 *
 * - Resume: the trend is up (EMA21 above a rising EMA50), price pulls back into the EMA21
 *   zone without breaking the trend, then a strong candle closes above the previous candle's
 *   high: the trend has resumed. Stop under the pullback low, target twice the risk.
 * - Breakout: in the same trend, a strong candle closes through the last swing high (a new
 *   high of the move), not yet stretched (the close is near its high, RSI-like stretch is
 *   avoided by requiring the close within 3 ATR of EMA21). Stop under the breakout candle.
 * Mirrored for a falling market.
 *
 * "Forming" = the trend is there and price is inside the pullback zone: the trigger price
 * (the high of the current candle) is where the entry would come.
 * All of it on closed candles and swings known at bar i.
 */

export const MOMENTUM = {
	/** EMA50 must have moved at least this many ATR over 5 bars. */
	minSlopeAtr: 0.1,
	/** Pullback zone: within this many ATR of EMA21. */
	zoneAtr: 0.3,
	pullbackBars: 5,
	/** The trigger candle's range, in ATR. */
	minRangeAtr: 0.6,
	/** Never chase: the close at most this far from EMA21, in ATR. */
	maxStretchAtr: 3,
	rr: 2,
} as const;

const LABEL = {
	resume: { long: "استمرار الصعود (ارتداد ثم انطلاق)", short: "استمرار الهبوط (ارتداد ثم انطلاق)" },
	breakout: { long: "اختراق قمة في اتجاه صاعد", short: "كسر قاع في اتجاه هابط" },
} as const;

export function momentumAt(
	candles: ReadonlyArray<Candle>,
	atr: ReadonlyArray<number | null>,
	e21: ReadonlyArray<number | null>,
	e50: ReadonlyArray<number | null>,
	pivots: ReadonlyArray<Pivot>,
	i: number,
): ChartPattern[] {
	const c = candles[i];
	const p = candles[i - 1];
	const a = atr[i];
	const f = e21[i];
	const s = e50[i];
	const sPrev = e50[i - 5];
	if (!c || !p || a == null || f == null || s == null || sPrev == null || a <= 0) return [];
	const up = f > s && s - sPrev > MOMENTUM.minSlopeAtr * a && c.close > s;
	const down = f < s && sPrev - s > MOMENTUM.minSlopeAtr * a && c.close < s;
	if (!up && !down) return [];
	const long = up;
	const dir = long ? 1 : -1;
	if (Math.abs(c.close - f) > MOMENTUM.maxStretchAtr * a) return [];
	const out: ChartPattern[] = [];
	const push = (
		kind: "trend_resume" | "trend_breakout",
		stage: ChartPattern["stage"],
		startIndex: number,
		trigger: number,
		stop: number,
	) => {
		const risk = Math.abs(c.close - stop);
		out.push({
			family: "chart",
			kind,
			side: long ? "long" : "short",
			stage,
			index: i,
			startIndex,
			trigger,
			target: c.close + dir * MOMENTUM.rr * risk,
			invalidation: stop,
			label: LABEL[kind === "trend_resume" ? "resume" : "breakout"][long ? "long" : "short"],
		});
	};

	// The pullback: the last few candles before i reached the EMA21 zone without breaking EMA50.
	const from = i - MOMENTUM.pullbackBars;
	let touched = false;
	let extreme = long ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
	let held = true;
	for (let k = Math.max(0, from); k < i; k++) {
		const b = candles[k] as Candle;
		// Defined: EMA50 is defined at i-5 (checked above), hence at every later bar.
		const ef = e21[k] as number;
		const es = e50[k] as number;
		if (long ? b.low <= ef + MOMENTUM.zoneAtr * a : b.high >= ef - MOMENTUM.zoneAtr * a)
			touched = true;
		if (long ? b.close < es : b.close > es) held = false;
		extreme = long ? Math.min(extreme, b.low) : Math.max(extreme, b.high);
	}
	const strong =
		c.high - c.low >= MOMENTUM.minRangeAtr * a && (long ? c.close > c.open : c.close < c.open);
	if (touched && held) {
		const stop = long ? Math.min(extreme, c.low) - 0.2 * a : Math.max(extreme, c.high) + 0.2 * a;
		const resumed = long ? c.close > p.high && c.close > f : c.close < p.low && c.close < f;
		if (strong && resumed) push("trend_resume", "completed", from, long ? p.high : p.low, stop);
		else if (
			!resumed &&
			(long ? c.low <= f + MOMENTUM.zoneAtr * a : c.high >= f - MOMENTUM.zoneAtr * a)
		)
			push("trend_resume", "forming", from, long ? c.high : c.low, stop);
	}

	// The breakout: a fresh close through the last known swing in the trend's direction.
	const swing = [...pivots].reverse().find((x) => x.kind === (long ? "high" : "low"));
	if (swing && strong) {
		const through = long
			? c.close > swing.price && p.close <= swing.price
			: c.close < swing.price && p.close >= swing.price;
		// The close sits in the outer 30% of the candle: buyers (sellers) held it to the end.
		const firm = long
			? c.high - c.close <= 0.3 * (c.high - c.low)
			: c.close - c.low <= 0.3 * (c.high - c.low);
		if (through && firm) {
			const stop = long ? Math.min(c.low, p.low) - 0.2 * a : Math.max(c.high, p.high) + 0.2 * a;
			push("trend_breakout", "completed", swing.index, swing.price, stop);
		}
	}
	return out;
}
