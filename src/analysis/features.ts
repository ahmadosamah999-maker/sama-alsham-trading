import type { Candle } from "../core/types";
import { atr, bollinger, dmi, ema, macd, rsi } from "../indicators";
import type { StrategyParams } from "./params";
import { aggregate, mapToClosedHigher } from "./timeframes";

export type Direction = "up" | "down" | "flat";

/** Every value at index i is computed from H1 candles 0..i only. */
export interface Features {
	readonly candles: ReadonlyArray<Candle>;
	/** Length of one candle in ms (1 hour by default). */
	readonly stepMs: number;
	readonly ema21: ReadonlyArray<number | null>;
	readonly ema50: ReadonlyArray<number | null>;
	readonly ema200: ReadonlyArray<number | null>;
	readonly rsi14: ReadonlyArray<number | null>;
	readonly atr14: ReadonlyArray<number | null>;
	readonly adx: ReadonlyArray<number | null>;
	readonly plusDI: ReadonlyArray<number | null>;
	readonly minusDI: ReadonlyArray<number | null>;
	readonly bbUpper: ReadonlyArray<number | null>;
	readonly bbMiddle: ReadonlyArray<number | null>;
	readonly bbLower: ReadonlyArray<number | null>;
	readonly macdHist: ReadonlyArray<number | null>;
	/** Share of the last N ATR values that are <= the current one (0..1). */
	readonly atrPercentile: ReadonlyArray<number | null>;
	/** Direction of the higher timeframe's EMA50 (4x the candle length), latest closed candle. */
	readonly h4Trend: ReadonlyArray<Direction | null>;
}

/** Percentile rank of values[i] among the last `lookback` values ending at i. */
export function trailingPercentile(
	values: ReadonlyArray<number | null>,
	lookback: number,
): (number | null)[] {
	return values.map((v, i) => {
		if (v === null || i + 1 < lookback) return null;
		let count = 0;
		for (let j = i - lookback + 1; j <= i; j++) {
			const w = values[j];
			if (w === null || w === undefined) return null;
			if (w <= v) count++;
		}
		return count / lookback;
	});
}

function slopeDirection(
	series: ReadonlyArray<number | null>,
	i: number,
	bars: number,
): Direction | null {
	if (i - bars < 0) return null;
	const now = series[i];
	const before = series[i - bars];
	if (now === null || now === undefined || before === null || before === undefined) return null;
	if (now > before) return "up";
	if (now < before) return "down";
	return "flat";
}

/** The higher timeframe used for confirmation is 4 times the candle length (H1 -> H4). */
export const HIGHER_TF_FACTOR = 4;

export function computeFeatures(
	candles: ReadonlyArray<Candle>,
	params: StrategyParams,
	stepMs = 3_600_000,
): Features {
	const closes = candles.map((c) => c.close);
	const d = dmi(candles, 14, 14);
	const bb = bollinger(closes, 20, 2);
	const atr14 = atr(candles, 14);

	const h4 = aggregate(candles, stepMs, HIGHER_TF_FACTOR);
	const h4Ema50 = ema(
		h4.map((c) => c.close),
		50,
	);
	const h4Index = mapToClosedHigher(candles, h4);
	const h4Trend = h4Index.map((j) => (j < 0 ? null : slopeDirection(h4Ema50, j, 3)));

	return {
		candles,
		stepMs,
		ema21: ema(closes, 21),
		ema50: ema(closes, 50),
		ema200: ema(closes, 200),
		rsi14: rsi(closes, 14),
		atr14,
		adx: d.adx,
		plusDI: d.plusDI,
		minusDI: d.minusDI,
		bbUpper: bb.upper,
		bbMiddle: bb.middle,
		bbLower: bb.lower,
		macdHist: macd(closes).histogram,
		atrPercentile: trailingPercentile(atr14, params.atrPctLookback),
		h4Trend,
	};
}

export { slopeDirection };
