import { assertFinite, assertPeriod, at, smoothSeries } from "./_shared";

/**
 * Simple moving average. Each window is summed from scratch (no running sum),
 * so floating-point error does not build up over long series.
 */
export function sma(values: ReadonlyArray<number>, period: number): (number | null)[] {
	assertPeriod("sma", period);
	assertFinite("sma", values);
	const out: (number | null)[] = new Array<number | null>(values.length).fill(null);
	for (let i = period - 1; i < values.length; i++) {
		let sum = 0;
		for (let j = i - period + 1; j <= i; j++) sum += at(values, j);
		out[i] = sum / period;
	}
	return out;
}

/** Exponential moving average, alpha = 2 / (period + 1), seeded with the SMA (Pine `ta.ema`). */
export function ema(values: ReadonlyArray<number>, period: number): (number | null)[] {
	assertPeriod("ema", period);
	assertFinite("ema", values);
	return smoothSeries(values, period, 2 / (period + 1));
}

/** Wilder's moving average, alpha = 1 / period, seeded with the SMA (Pine `ta.rma`). */
export function rma(values: ReadonlyArray<number>, period: number): (number | null)[] {
	assertPeriod("rma", period);
	assertFinite("rma", values);
	return smoothSeries(values, period, 1 / period);
}
