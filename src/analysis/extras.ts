import type { Candle } from "../core/types";
import type { Pivot } from "./zigzag";

/**
 * Extra readings for the report and the signals: divergences, Fibonacci retracements, the
 * day's pivot points, the session VWAP and the US dollar's strength.
 *
 * They are information for the trader (shown as notes, weight 0 in the grade): none of
 * them has been tested as part of the signal rules, so none changes which signals are sent.
 */

export interface Divergence {
	/** bearish: price made a higher high, the oscillator a lower high (and the mirror). */
	readonly kind: "bearish" | "bullish";
	readonly on: "RSI" | "MACD";
}

/**
 * Divergence between the last two swing highs (or lows) known at bar i and an oscillator
 * read at those same bars.
 */
export function divergences(
	pivots: ReadonlyArray<Pivot>,
	rsi: ReadonlyArray<number | null>,
	macdHist: ReadonlyArray<number | null>,
): Divergence[] {
	const out: Divergence[] = [];
	const highs = pivots.filter((p) => p.kind === "high").slice(-2);
	const lows = pivots.filter((p) => p.kind === "low").slice(-2);
	const [h1, h2] = highs;
	const [l1, l2] = lows;
	for (const [on, series] of [
		["RSI", rsi],
		["MACD", macdHist],
	] as const) {
		if (h1 && h2 && h2.price > h1.price) {
			const a = series[h1.index];
			const b = series[h2.index];
			if (a != null && b != null && b < a) out.push({ kind: "bearish", on });
		}
		if (l1 && l2 && l2.price < l1.price) {
			const a = series[l1.index];
			const b = series[l2.index];
			if (a != null && b != null && b > a) out.push({ kind: "bullish", on });
		}
	}
	return out;
}

export interface Fibonacci {
	/** The swing measured: from its start to its end. */
	readonly from: number;
	readonly to: number;
	readonly up: boolean;
	readonly levels: ReadonlyArray<{ readonly ratio: number; readonly price: number }>;
	/** How far price has retraced the swing, 0..1+ (null when it is beyond the swing's end). */
	readonly retraced: number;
}

export const FIB_RATIOS = [0.382, 0.5, 0.618] as const;

/** Retracement levels of the last completed swing (last two known pivots). */
export function fibonacci(pivots: ReadonlyArray<Pivot>, price: number): Fibonacci | null {
	const [a, b] = pivots.slice(-2);
	if (!a || !b) return null;
	const up = b.price > a.price;
	const size = Math.abs(b.price - a.price);
	return {
		from: a.price,
		to: b.price,
		up,
		levels: FIB_RATIOS.map((ratio) => ({
			ratio,
			price: up ? b.price - ratio * size : b.price + ratio * size,
		})),
		retraced: (up ? b.price - price : price - b.price) / size,
	};
}

export interface PivotPoints {
	readonly p: number;
	readonly r1: number;
	readonly r2: number;
	readonly s1: number;
	readonly s2: number;
}

/** Classic floor-trader pivots from the previous day's high, low and close. */
export function pivotPoints(prevDay: Candle): PivotPoints {
	const { high: h, low: l, close: c } = prevDay;
	const p = (h + l + c) / 3;
	return { p, r1: 2 * p - l, s1: 2 * p - h, r2: p + (h - l), s2: p - (h - l) };
}

/**
 * Volume-weighted average price since 00:00 UTC (MT4 tick volume as the weight), or null when
 * no candle of the day has volume.
 */
export function sessionVwap(candles: ReadonlyArray<Candle>): number | null {
	const last = candles.at(-1);
	if (!last) return null;
	const dayStart = last.openTime - (last.openTime % 86_400_000);
	let pv = 0;
	let v = 0;
	for (let k = candles.length - 1; k >= 0; k--) {
		const c = candles[k] as Candle;
		if (c.openTime < dayStart) break;
		pv += ((c.high + c.low + c.close) / 3) * c.volume;
		v += c.volume;
	}
	return v > 0 ? pv / v : null;
}

export interface UsdStrength {
	/** Average % move of the dollar against EUR and JPY over the window (+ = stronger). */
	readonly changePct: number;
	readonly hours: number;
}

/**
 * The dollar's move over the last `hours` hourly closes: the opposite of EURUSD's move and
 * USDJPY's move, averaged. Gold usually moves against the dollar.
 */
export function usdStrength(
	eurusd: ReadonlyArray<Candle>,
	usdjpy: ReadonlyArray<Candle>,
	hours = 24,
): UsdStrength | null {
	const move = (c: ReadonlyArray<Candle>) => {
		const now = c.at(-1);
		const then = c.at(-1 - hours);
		return now && then ? (now.close / then.close - 1) * 100 : null;
	};
	const e = move(eurusd);
	const j = move(usdjpy);
	if (e === null && j === null) return null;
	const parts = [e === null ? null : -e, j].filter((x): x is number => x !== null);
	return { changePct: parts.reduce((s, x) => s + x, 0) / parts.length, hours };
}

/** How much a market moved over the last `hours` hourly candles, in %; null without them. */
export function hourlyMove(
	c: ReadonlyArray<Candle>,
	hours = 24,
): { readonly changePct: number; readonly hours: number } | null {
	const now = c.at(-1);
	const then = c.at(-1 - hours);
	return now && then ? { changePct: (now.close / then.close - 1) * 100, hours } : null;
}

export interface Extras {
	readonly divergences: ReadonlyArray<Divergence>;
	readonly fib: Fibonacci | null;
	readonly pivots: PivotPoints | null;
	readonly vwap: number | null;
	readonly usd: UsdStrength | null;
}

/** One short Arabic line per reading, for the report and the signal notes. */
export function extrasLines(x: Extras, price: number): string[] {
	const lines: string[] = [];
	for (const d of x.divergences)
		lines.push(
			d.kind === "bearish"
				? `⚠️ دايفرجنس سلبي على ${d.on}: قمة سعرية أعلى بزخم أضعف (قد يضعف الصعود)`
				: `⚠️ دايفرجنس إيجابي على ${d.on}: قاع سعري أدنى بزخم أقوى (قد يضعف الهبوط)`,
		);
	if (x.fib) {
		const zone = x.fib.levels
			.map((l) => `${Math.round(l.ratio * 1000) / 10}% ${l.price.toFixed(2)}`)
			.join(" · ");
		lines.push(
			`فيبوناتشي لآخر موجة ${x.fib.up ? "صاعدة" : "هابطة"}: ${zone} · التصحيح الآن ${Math.round(x.fib.retraced * 100)}%`,
		);
	}
	if (x.pivots) {
		const p = x.pivots;
		lines.push(
			`البيفوت اليومي ${p.p.toFixed(2)} · مقاومة ${p.r1.toFixed(2)} / ${p.r2.toFixed(2)} · دعم ${p.s1.toFixed(2)} / ${p.s2.toFixed(2)} · السعر ${price >= p.p ? "فوق" : "تحت"} البيفوت`,
		);
	}
	if (x.vwap !== null)
		lines.push(
			`VWAP اليوم ${x.vwap.toFixed(2)}: السعر ${price >= x.vwap ? "فوقه (المشترون مسيطرون)" : "تحته (البائعون مسيطرون)"}`,
		);
	if (x.usd) {
		const c = x.usd.changePct;
		const word = Math.abs(c) < 0.1 ? "مستقر" : c > 0 ? "يقوى" : "يضعف";
		const effect =
			Math.abs(c) < 0.1 ? "لا ضغط واضح منه" : c > 0 ? "ضغط على الذهب للأسفل" : "دعم للذهب للأعلى";
		lines.push(
			`💵 الدولار ${word} (${c >= 0 ? "+" : ""}${c.toFixed(2)}% في ${x.usd.hours} ساعة): ${effect}`,
		);
	}
	return lines;
}
