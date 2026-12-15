import type { Candle } from "../core/types";

/**
 * Japanese candle patterns, read on CLOSED candles only.
 *
 * Every pattern is measured against ATR(14), so a "long wick" means the same thing on 5m and
 * on 1h candles, and tiny candles (noise) never count. A pattern has two stages:
 * - forming: the first part is there and the next candle decides (no trade yet);
 * - completed: the last candle of the pattern has closed (a setup can be considered).
 */

export type CandlePatternKind =
	"engulfing" | "pin_bar" | "star" | "inside_bar_breakout" | "inside_bar" | "doji";

export interface CandlePattern {
	readonly family: "candle";
	readonly kind: CandlePatternKind;
	readonly side: "long" | "short" | "neutral";
	readonly stage: "forming" | "completed";
	/** Bar of the last candle of the pattern. */
	readonly index: number;
	/** Price that cancels the idea: beyond the pattern's extreme. */
	readonly invalidation: number;
	/** Arabic name, as shown to the user. */
	readonly label: string;
}

/** A candle smaller than this share of ATR is noise: no pattern is read from it. */
export const MIN_RANGE_ATR = 0.6;

const body = (c: Candle) => Math.abs(c.close - c.open);
const range = (c: Candle) => c.high - c.low;
const upperWick = (c: Candle) => c.high - Math.max(c.open, c.close);
const lowerWick = (c: Candle) => Math.min(c.open, c.close) - c.low;
const bull = (c: Candle) => c.close > c.open;
const bear = (c: Candle) => c.close < c.open;

/**
 * Patterns whose last candle is bar i. `atr` is ATR(14) per bar (null while warming up).
 * Pure function of candles 0..i.
 */
export function candlePatternsAt(
	candles: ReadonlyArray<Candle>,
	atr: ReadonlyArray<number | null>,
	i: number,
): CandlePattern[] {
	const c = candles[i];
	const p = candles[i - 1];
	const a = atr[i];
	if (c === undefined || p === undefined || a == null || a <= 0) return [];
	const out: CandlePattern[] = [];
	const add = (
		kind: CandlePatternKind,
		side: CandlePattern["side"],
		stage: CandlePattern["stage"],
		invalidation: number,
		label: string,
	) => {
		out.push({ family: "candle", kind, side, stage, index: i, invalidation, label });
	};
	const big = range(c) >= MIN_RANGE_ATR * a;

	// Engulfing: the body of bar i covers the whole body of bar i-1, in the other colour.
	if (big && body(c) >= 0.5 * a && body(p) > 0) {
		if (bull(c) && bear(p) && c.close >= p.open && c.open <= p.close)
			add("engulfing", "long", "completed", Math.min(c.low, p.low), "ابتلاع شرائي");
		else if (bear(c) && bull(p) && c.close <= p.open && c.open >= p.close)
			add("engulfing", "short", "completed", Math.max(c.high, p.high), "ابتلاع بيعي");
	}

	// Pin bar: one wick at least two thirds of the candle and twice the body (rejection).
	if (big) {
		const r = range(c);
		if (lowerWick(c) >= (2 / 3) * r && lowerWick(c) >= 2 * body(c))
			add("pin_bar", "long", "completed", c.low, "مطرقة (رفض للأسفل)");
		else if (upperWick(c) >= (2 / 3) * r && upperWick(c) >= 2 * body(c))
			add("pin_bar", "short", "completed", c.high, "شهاب (رفض للأعلى)");
	}

	// Morning / evening star: big candle, small candle, big candle back past the middle.
	const q = candles[i - 2];
	const smallMid = body(p) <= 0.3 * a;
	if (q !== undefined && body(q) >= 0.8 * a && smallMid) {
		const mid = (q.open + q.close) / 2;
		if (bear(q) && bull(c) && body(c) >= 0.5 * a && c.close > mid)
			add("star", "long", "completed", Math.min(p.low, c.low, q.low), "نجمة الصباح");
		else if (bull(q) && bear(c) && body(c) >= 0.5 * a && c.close < mid)
			add("star", "short", "completed", Math.max(p.high, c.high, q.high), "نجمة المساء");
	}
	// The first two candles of a star, waiting for the third.
	if (body(p) >= 0.8 * a && body(c) <= 0.3 * a) {
		if (bear(p)) add("star", "long", "forming", c.low, "نجمة صباح محتملة (تنتظر الشمعة التالية)");
		else add("star", "short", "forming", c.high, "نجمة مساء محتملة (تنتظر الشمعة التالية)");
	}

	// Inside bar: bar i inside bar i-1 (a pause). The break of the mother bar completes it.
	if (c.high <= p.high && c.low >= p.low && range(p) >= MIN_RANGE_ATR * a)
		add("inside_bar", "neutral", "forming", p.low, "شمعة داخلية (انتظار كسر الشمعة الأم)");
	const mother = candles[i - 2];
	if (mother !== undefined && p.high <= mother.high && p.low >= mother.low && big) {
		if (c.close > mother.high)
			add("inside_bar_breakout", "long", "completed", p.low, "كسر شمعة داخلية للأعلى");
		else if (c.close < mother.low)
			add("inside_bar_breakout", "short", "completed", p.high, "كسر شمعة داخلية للأسفل");
	}

	// Doji: indecision, information only.
	if (big && body(c) <= 0.1 * range(c)) add("doji", "neutral", "completed", c.low, "دوجي (تردد)");

	return out;
}
