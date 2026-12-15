import type { Candle } from "../core/types";
import { atr, bollinger, dmi, ema, macd, rsi } from "../indicators";

/**
 * "Gold today": the trader's own day, read like a professional reads it.
 *
 * Levels, the day's story and the direction on each timeframe come from TODAY's candles only
 * (since the broker's daily candle opened). The indicators need earlier candles to be
 * computed correctly (an RSI of 14 needs 14 candles before it), so they are computed on the
 * recent history and only their values NOW are shown.
 */

export type DayTf = "5m" | "15m" | "30m" | "1h";
export const DAY_TFS: ReadonlyArray<DayTf> = ["5m", "15m", "30m", "1h"];
export type Dir = "up" | "down" | "flat";

export interface TfReading {
	readonly tf: DayTf;
	/** Direction of today's candles on this timeframe (slope of their closes). */
	readonly dir: Dir;
	readonly rsi: number | null;
	/** MACD histogram sign: momentum up or down. */
	readonly macd: Dir;
	/** Close above EMA21 and EMA50 (1), below both (-1), between (0); null if unknown. */
	readonly ema: 1 | 0 | -1 | null;
	readonly adx: number | null;
	/** Position inside the Bollinger bands: 0 = lower band, 1 = upper band. */
	readonly bb: number | null;
	readonly atr: number | null;
}

export interface DayLevel {
	readonly price: number;
	readonly kind: "high" | "low" | "open" | "swing";
}

export interface DayReport {
	readonly at: number;
	readonly price: number;
	readonly dayStart: number;
	readonly open: number;
	readonly high: number;
	readonly highAt: number;
	readonly low: number;
	readonly lowAt: number;
	/** Position of the price in today's range: 0 = today's low, 1 = today's high. */
	readonly position: number;
	readonly changePct: number;
	readonly readings: ReadonlyArray<TfReading>;
	/** Levels of today above / below the price, nearest first. */
	readonly resistances: ReadonlyArray<number>;
	readonly supports: ReadonlyArray<number>;
	/** The day's overall direction from its own candle and the bigger timeframes. */
	readonly bias: Dir;
}

const DAY_MS = 86_400_000;

/** When today's broker day began: right after the last closed daily candle (or 00:00 UTC). */
export function dayStartOf(daily: ReadonlyArray<Candle>, now: number): number {
	const last = daily.at(-1);
	if (last && now - (last.closeTime + 1) < DAY_MS) return last.closeTime + 1;
	return now - (now % DAY_MS);
}

/**
 * 30-minute candles from 15-minute ones (the broker's own M30 on whole-hour offsets). Only
 * COMPLETE ones: a half-hour with one 15-minute candle so far is not a closed 30m candle.
 */
export function to30m(c15: ReadonlyArray<Candle>): Candle[] {
	const out: Candle[] = [];
	const parts: number[] = [];
	const step = 30 * 60_000;
	for (const c of c15) {
		const start = c.openTime - (c.openTime % step);
		const cur = out.at(-1);
		if (cur && cur.openTime === start) {
			out[out.length - 1] = {
				...cur,
				high: Math.max(cur.high, c.high),
				low: Math.min(cur.low, c.low),
				close: c.close,
				closeTime: start + step - 1,
				volume: cur.volume + c.volume,
			};
			parts[parts.length - 1] = (parts.at(-1) as number) + 1;
		} else {
			out.push({ ...c, openTime: start, closeTime: start + step - 1 });
			parts.push(1);
		}
	}
	return out.filter((_, k) => parts[k] === 2);
}

/** Direction of today's candles: least-squares slope of the closes over the last 12 of them. */
export function dirOf(today: ReadonlyArray<Candle>, range: number): Dir {
	const xs = today.slice(-12);
	if (xs.length < 3 || !(range > 0)) return "flat";
	const n = xs.length;
	const mx = (n - 1) / 2;
	const my = xs.reduce((s, c) => s + c.close, 0) / n;
	let num = 0;
	let den = 0;
	xs.forEach((c, k) => {
		num += (k - mx) * (c.close - my);
		den += (k - mx) ** 2;
	});
	// The move the slope implies over the window, against today's range.
	const move = (num / den) * (n - 1);
	return move > 0.2 * range ? "up" : move < -0.2 * range ? "down" : "flat";
}

function reading(
	tf: DayTf,
	all: ReadonlyArray<Candle>,
	dayStart: number,
	range: number,
): TfReading {
	const n = all.length;
	const closes = all.map((c) => c.close);
	const last = closes[n - 1];
	const pick = <T>(xs: ReadonlyArray<T | null>) => (n ? (xs[n - 1] ?? null) : null);
	const e21 = pick(ema(closes, 21));
	const e50 = pick(ema(closes, 50));
	const hist = pick(macd(closes).histogram);
	const bb = bollinger(closes, 20, 2);
	const up = pick(bb.upper);
	const lo = pick(bb.lower);
	return {
		tf,
		dir: dirOf(
			all.filter((c) => c.openTime >= dayStart),
			range,
		),
		rsi: pick(rsi(closes, 14)),
		macd: hist === null ? "flat" : hist > 0 ? "up" : hist < 0 ? "down" : "flat",
		ema:
			last === undefined || e21 === null || e50 === null
				? null
				: last > e21 && last > e50
					? 1
					: last < e21 && last < e50
						? -1
						: 0,
		adx: pick(dmi(all, 14, 14).adx),
		bb:
			last === undefined || up === null || lo === null || up === lo
				? null
				: (last - lo) / (up - lo),
		atr: pick(atr(all, 14)),
	};
}

/**
 * Swing highs and lows of today's 5-minute candles (a high above the two candles on each
 * side), plus the day's open, high and low, merged when closer than `merge`.
 */
export function dayLevels(today: ReadonlyArray<Candle>, merge: number): DayLevel[] {
	const raw: DayLevel[] = [];
	const first = today[0];
	if (!first) return [];
	raw.push({ price: first.open, kind: "open" });
	raw.push({ price: Math.max(...today.map((c) => c.high)), kind: "high" });
	raw.push({ price: Math.min(...today.map((c) => c.low)), kind: "low" });
	for (let k = 2; k < today.length - 2; k++) {
		const c = today[k] as Candle;
		const around = [today[k - 2], today[k - 1], today[k + 1], today[k + 2]] as Candle[];
		if (around.every((x) => x.high < c.high)) raw.push({ price: c.high, kind: "swing" });
		if (around.every((x) => x.low > c.low)) raw.push({ price: c.low, kind: "swing" });
	}
	raw.sort((a, b) => a.price - b.price);
	const out: DayLevel[] = [];
	for (const l of raw) {
		const prev = out.at(-1);
		// Keep the named level (open/high/low) when two are merged.
		if (prev && l.price - prev.price < merge) {
			if (prev.kind === "swing" && l.kind !== "swing") out[out.length - 1] = l;
		} else out.push(l);
	}
	return out;
}

export interface DayInput {
	readonly now: number;
	readonly daily: ReadonlyArray<Candle>;
	readonly c5: ReadonlyArray<Candle>;
	readonly c15: ReadonlyArray<Candle>;
	readonly c1h: ReadonlyArray<Candle>;
}

/** Today's report, or null before the day has six 5-minute candles. */
export function dayReport(x: DayInput): DayReport | null {
	const dayStart = dayStartOf(x.daily, x.now);
	const today = x.c5.filter((c) => c.openTime >= dayStart);
	const first = today[0];
	const last = today.at(-1);
	if (!first || !last || today.length < 6) return null;
	let high = first.high;
	let highAt = first.openTime;
	let low = first.low;
	let lowAt = first.openTime;
	for (const c of today) {
		if (c.high > high) {
			high = c.high;
			highAt = c.openTime;
		}
		if (c.low < low) {
			low = c.low;
			lowAt = c.openTime;
		}
	}
	const range = high - low;
	const price = last.close;
	const sets: Record<DayTf, ReadonlyArray<Candle>> = {
		"5m": x.c5,
		"15m": x.c15,
		"30m": to30m(x.c15),
		"1h": x.c1h,
	};
	const readings = DAY_TFS.map((tf) => reading(tf, sets[tf], dayStart, range));
	const merge = Math.max(range * 0.08, 0.5);
	const levels = dayLevels(today, merge).map((l) => l.price);
	const near = 0.15 * (readings[0]?.atr ?? range * 0.1);
	const resistances = levels.filter((p) => p > price + near).slice(0, 3);
	const supports = levels
		.filter((p) => p < price - near)
		.reverse()
		.slice(0, 3);
	const changePct = (price / first.open - 1) * 100;
	const big = readings.filter((r) => r.tf === "30m" || r.tf === "1h");
	const downs = big.filter((r) => r.dir === "down").length;
	const ups = big.filter((r) => r.dir === "up").length;
	const bias: Dir =
		price < first.open && downs >= 1 && ups === 0
			? "down"
			: price > first.open && ups >= 1 && downs === 0
				? "up"
				: "flat";
	return {
		at: last.closeTime,
		price,
		dayStart,
		open: first.open,
		high,
		highAt,
		low,
		lowAt,
		position: range > 0 ? (price - low) / range : 0.5,
		changePct,
		readings,
		resistances,
		supports,
		bias,
	};
}

export interface GoldenSetup {
	readonly side: "long" | "short";
	readonly kind: "reject_high" | "reject_low" | "break_open_down" | "break_open_up";
	readonly stop: number;
	readonly label: string;
}

/**
 * 🔥 A "golden opportunity" on the 5-minute candle that just closed, from today's levels:
 * - a second rejection of today's high (a long upper wick, closing low) -> sell;
 * - a second rejection of today's low -> buy;
 * - a strong close through today's open, with the 30m/1h direction -> follow it.
 * NOT tested yet: each one is recorded and measured on its own.
 */
export function goldenAt(day: DayReport, today5: ReadonlyArray<Candle>): GoldenSetup | null {
	const c = today5.at(-1);
	const p = today5.at(-2);
	const a = day.readings.find((r) => r.tf === "5m")?.atr;
	if (!c || !p || a == null || !(a > 0)) return null;
	const range = c.high - c.low;
	const body = Math.abs(c.close - c.open);
	const before = today5.slice(0, -1);
	const prevHigh = Math.max(...before.map((x) => x.high));
	const prevLow = Math.min(...before.map((x) => x.low));
	const bigBias = (d: "up" | "down") =>
		day.readings.filter((r) => (r.tf === "30m" || r.tf === "1h") && r.dir === d).length >= 1;

	// Rejection: the candle reaches within 0.3 ATR of the earlier high (a second test) but
	// does not close beyond it, with the wick at least half the candle.
	if (
		range >= 0.8 * a &&
		Math.abs(c.high - prevHigh) <= 0.3 * a &&
		c.close < prevHigh &&
		c.high - Math.max(c.open, c.close) >= 0.5 * range &&
		c.close < c.open
	)
		return {
			side: "short",
			kind: "reject_high",
			stop: Math.max(c.high, prevHigh) + 0.3 * a,
			label: "رفض ثانٍ عند قمة اليوم",
		};
	if (
		range >= 0.8 * a &&
		Math.abs(c.low - prevLow) <= 0.3 * a &&
		c.close > prevLow &&
		Math.min(c.open, c.close) - c.low >= 0.5 * range &&
		c.close > c.open
	)
		return {
			side: "long",
			kind: "reject_low",
			stop: Math.min(c.low, prevLow) - 0.3 * a,
			label: "رفض ثانٍ عند قاع اليوم",
		};
	// A strong candle closing through today's open, after closing on the other side.
	if (body >= a && p.close >= day.open && c.close < day.open && bigBias("down"))
		return {
			side: "short",
			kind: "break_open_down",
			stop: c.high + 0.3 * a,
			label: "كسر افتتاح اليوم للأسفل",
		};
	if (body >= a && p.close <= day.open && c.close > day.open && bigBias("up"))
		return {
			side: "long",
			kind: "break_open_up",
			stop: c.low - 0.3 * a,
			label: "كسر افتتاح اليوم للأعلى",
		};
	return null;
}
