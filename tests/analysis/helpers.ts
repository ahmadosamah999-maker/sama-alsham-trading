import type { Direction, Features } from "../../src/analysis/features";
import type { Candle } from "../../src/core/types";

export const I = 5; // bar under test; bars 0..4 exist so EMA slope over 5 bars is defined
const WED_10_UTC = Date.UTC(2026, 11, 9, 10); // a Wednesday, gold market open
const HOUR = 3_600_000;

export interface Bar {
	open: number;
	high: number;
	low: number;
	close: number;
}

export interface Scene {
	bar: Bar;
	adx: number | null;
	plusDI: number;
	minusDI: number;
	ema21: number;
	ema50: number;
	ema50Before: number;
	ema200: number;
	rsi: number;
	atr: number;
	atrPct: number | null;
	macdHist: number;
	bb: [lower: number, middle: number, upper: number];
	h4: Direction | null;
	openTime: number;
}

/** A clean strong uptrend with a pullback to EMA21: produces a long trend signal. */
export const UPTREND: Scene = {
	bar: { open: 4000, high: 4006, low: 3999, close: 4005 },
	adx: 30,
	plusDI: 30,
	minusDI: 15,
	ema21: 4000,
	ema50: 3990,
	ema50Before: 3980,
	ema200: 3950,
	rsi: 55,
	atr: 10,
	atrPct: 0.5,
	macdHist: 1,
	bb: [3980, 4000, 4020],
	h4: "up",
	openTime: WED_10_UTC,
};

/** Mirror image: produces a short trend signal. */
export const DOWNTREND: Scene = {
	...UPTREND,
	bar: { open: 4000, high: 4001, low: 3994, close: 3995 },
	plusDI: 15,
	minusDI: 30,
	ema21: 4000,
	ema50: 4010,
	ema50Before: 4020,
	ema200: 4050,
	rsi: 45,
	macdHist: -1,
	h4: "down",
};

/** Ranging market with rejection of the lower band: produces a long mean-reversion signal. */
export const RANGE_LOW: Scene = {
	...UPTREND,
	bar: { open: 3972, high: 3976, low: 3968, close: 3975 },
	adx: 15,
	ema50: 4000,
	ema50Before: 4000,
	ema200: 4000,
	rsi: 30,
	bb: [3970, 4000, 4030],
	h4: "flat",
};

/** Ranging market with rejection of the upper band: produces a short mean-reversion signal. */
export const RANGE_HIGH: Scene = {
	...RANGE_LOW,
	bar: { open: 4028, high: 4032, low: 4024, close: 4025 },
	rsi: 70,
};

export function scene(s: Scene): Features {
	const n = I + 1;
	const fill = <T>(v: T, before: T = v): T[] =>
		Array.from({ length: n }, (_, k) => (k === I ? v : before));
	const candles: Candle[] = Array.from({ length: n }, (_, k) => {
		const openTime = s.openTime - (I - k) * HOUR;
		const b = k === I ? s.bar : { open: 4000, high: 4001, low: 3999, close: 4000 };
		return { openTime, closeTime: openTime + HOUR - 1, ...b, volume: 1 };
	});
	return {
		candles,
		stepMs: HOUR,
		ema21: fill<number | null>(s.ema21),
		ema50: fill<number | null>(s.ema50, s.ema50Before),
		ema200: fill<number | null>(s.ema200),
		rsi14: fill<number | null>(s.rsi),
		atr14: fill<number | null>(s.atr),
		adx: fill<number | null>(s.adx),
		plusDI: fill<number | null>(s.plusDI),
		minusDI: fill<number | null>(s.minusDI),
		bbUpper: fill<number | null>(s.bb[2]),
		bbMiddle: fill<number | null>(s.bb[1]),
		bbLower: fill<number | null>(s.bb[0]),
		macdHist: fill<number | null>(s.macdHist),
		atrPercentile: fill<number | null>(s.atrPct),
		h4Trend: fill<Direction | null>(s.h4),
	};
}
