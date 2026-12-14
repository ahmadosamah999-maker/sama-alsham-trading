import type { Bar } from "../core/types";
import { assertFinite, assertPeriod, at, smoothSeries } from "./_shared";
import { ema, rma } from "./moving-averages";

/**
 * Relative Strength Index with Wilder smoothing (Pine `ta.rsi`).
 * First value at index `period`.
 *
 * One deliberate difference from Pine: when price did not move at all over the window
 * (average gain and average loss both 0), Pine returns 100. That reads as "extremely
 * overbought" on a dead market, so this returns 50 (neutral) instead.
 */
export function rsi(closes: ReadonlyArray<number>, period = 14): (number | null)[] {
	assertPeriod("rsi", period);
	assertFinite("rsi", closes);
	const out: (number | null)[] = new Array<number | null>(closes.length).fill(null);
	if (closes.length < 2) return out;

	const gains: number[] = [];
	const losses: number[] = [];
	for (let i = 1; i < closes.length; i++) {
		const change = at(closes, i) - at(closes, i - 1);
		gains.push(Math.max(change, 0));
		losses.push(Math.max(-change, 0));
	}
	const avgGain = rma(gains, period);
	const avgLoss = rma(losses, period);
	for (let k = 0; k < gains.length; k++) {
		const up = avgGain[k];
		const down = avgLoss[k];
		if (up === null || up === undefined || down === null || down === undefined) continue;
		let value: number;
		if (up === 0 && down === 0) value = 50;
		else if (down === 0) value = 100;
		else if (up === 0) value = 0;
		else value = 100 - 100 / (1 + up / down);
		out[k + 1] = value;
	}
	return out;
}

/** True range. The first bar has no previous close, so it uses high - low (as Pine does). */
export function trueRange(bars: ReadonlyArray<Bar>): number[] {
	const out: number[] = [];
	for (let i = 0; i < bars.length; i++) {
		const b = at(bars, i);
		assertFinite("trueRange", [b.high, b.low, b.close]);
		if (b.high < b.low) throw new RangeError(`trueRange: high < low at index ${i}`);
		if (i === 0) {
			out.push(b.high - b.low);
			continue;
		}
		const prevClose = at(bars, i - 1).close;
		out.push(Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose)));
	}
	return out;
}

/** Average True Range with Wilder smoothing (Pine `ta.atr`). First value at index period - 1. */
export function atr(bars: ReadonlyArray<Bar>, period = 14): (number | null)[] {
	assertPeriod("atr", period);
	return rma(trueRange(bars), period);
}

export interface DmiResult {
	plusDI: (number | null)[];
	minusDI: (number | null)[];
	adx: (number | null)[];
}

/**
 * Directional Movement Index and ADX (Pine `ta.dmi(diLength, adxSmoothing)`).
 * Bar 0 has no previous bar, so directional movement starts at bar 1.
 */
export function dmi(bars: ReadonlyArray<Bar>, diLength = 14, adxSmoothing = 14): DmiResult {
	assertPeriod("dmi.diLength", diLength);
	assertPeriod("dmi.adxSmoothing", adxSmoothing);
	const n = bars.length;
	const plusDI: (number | null)[] = new Array<number | null>(n).fill(null);
	const minusDI: (number | null)[] = new Array<number | null>(n).fill(null);
	const adx: (number | null)[] = new Array<number | null>(n).fill(null);
	if (n < 2) return { plusDI, minusDI, adx };

	const tr = trueRange(bars).slice(1);
	const plusDM: number[] = [];
	const minusDM: number[] = [];
	for (let i = 1; i < n; i++) {
		const up = at(bars, i).high - at(bars, i - 1).high;
		const down = at(bars, i - 1).low - at(bars, i).low;
		plusDM.push(up > down && up > 0 ? up : 0);
		minusDM.push(down > up && down > 0 ? down : 0);
	}
	const trS = rma(tr, diLength);
	const plusS = rma(plusDM, diLength);
	const minusS = rma(minusDM, diLength);

	const dx: (number | null)[] = new Array<number | null>(n - 1).fill(null);
	for (let k = 0; k < n - 1; k++) {
		const t = trS[k];
		const p = plusS[k];
		const m = minusS[k];
		// The three series share one warm-up, so they are null on the same bars.
		if (t == null || p == null || m == null) continue;
		const pdi = t === 0 ? 0 : (100 * p) / t;
		const mdi = t === 0 ? 0 : (100 * m) / t;
		plusDI[k + 1] = pdi;
		minusDI[k + 1] = mdi;
		const sum = pdi + mdi;
		dx[k] = sum === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / sum;
	}
	const adxS = smoothSeries(dx, adxSmoothing, 1 / adxSmoothing);
	for (let k = 0; k < adxS.length; k++) {
		const v = adxS[k];
		if (v !== null && v !== undefined) adx[k + 1] = v;
	}
	return { plusDI, minusDI, adx };
}

export interface MacdResult {
	macd: (number | null)[];
	signal: (number | null)[];
	histogram: (number | null)[];
}

/** MACD (Pine `ta.macd`): fast EMA - slow EMA, signal = EMA of MACD seeded with its SMA. */
export function macd(
	closes: ReadonlyArray<number>,
	fast = 12,
	slow = 26,
	signalPeriod = 9,
): MacdResult {
	assertPeriod("macd.fast", fast);
	assertPeriod("macd.slow", slow);
	assertPeriod("macd.signal", signalPeriod);
	if (fast >= slow) throw new RangeError("macd: fast period must be shorter than slow period");
	const f = ema(closes, fast);
	const s = ema(closes, slow);
	const line: (number | null)[] = closes.map((_, i) => {
		const a = f[i];
		const b = s[i];
		return a === null || a === undefined || b === null || b === undefined ? null : a - b;
	});
	const signal = smoothSeries(line, signalPeriod, 2 / (signalPeriod + 1));
	const histogram = line.map((m, i) => {
		const sg = signal[i];
		return m === null || sg === null || sg === undefined ? null : m - sg;
	});
	return { macd: line, signal, histogram };
}

export interface BollingerResult {
	middle: (number | null)[];
	upper: (number | null)[];
	lower: (number | null)[];
	/** (upper - lower) / middle. Used to spot squeezes. */
	width: (number | null)[];
}

/** Bollinger Bands with population standard deviation (Pine `ta.bb` / `ta.stdev`). */
export function bollinger(
	closes: ReadonlyArray<number>,
	period = 20,
	multiplier = 2,
): BollingerResult {
	assertPeriod("bollinger", period);
	assertFinite("bollinger", closes);
	if (!(multiplier > 0)) throw new RangeError("bollinger: multiplier must be > 0");
	const n = closes.length;
	const middle: (number | null)[] = new Array<number | null>(n).fill(null);
	const upper: (number | null)[] = new Array<number | null>(n).fill(null);
	const lower: (number | null)[] = new Array<number | null>(n).fill(null);
	const width: (number | null)[] = new Array<number | null>(n).fill(null);
	for (let i = period - 1; i < n; i++) {
		let sum = 0;
		for (let j = i - period + 1; j <= i; j++) sum += at(closes, j);
		const mean = sum / period;
		let sq = 0;
		for (let j = i - period + 1; j <= i; j++) {
			const d = at(closes, j) - mean;
			sq += d * d;
		}
		const dev = Math.sqrt(sq / period) * multiplier;
		middle[i] = mean;
		upper[i] = mean + dev;
		lower[i] = mean - dev;
		width[i] = mean === 0 ? null : (2 * dev) / mean;
	}
	return { middle, upper, lower, width };
}
