/**
 * Shared helpers for indicators.
 *
 * Conventions used by every indicator in this folder:
 * - Output arrays have the same length as the input and the same index.
 * - A value is `null` while the indicator is warming up. It is never guessed.
 * - A value at index i depends only on inputs 0..i (no look-ahead). Tests enforce this.
 * - Seeding follows TradingView Pine Script (`ta.sma`, `ta.ema`, `ta.rma`) so values can be
 *   checked against a TradingView chart.
 */

export type Series = ReadonlyArray<number | null>;

export function assertPeriod(name: string, period: number): void {
	if (!Number.isInteger(period) || period < 1) {
		throw new RangeError(`${name}: period must be a positive integer, got ${period}`);
	}
}

export function assertFinite(name: string, values: ReadonlyArray<number>): void {
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (v === undefined || !Number.isFinite(v)) {
			throw new RangeError(`${name}: input at index ${i} is not a finite number`);
		}
	}
}

/** Read a value that the loop bounds guarantee exists. */
export function at<T>(arr: ReadonlyArray<T>, i: number): T {
	const v = arr[i];
	if (v === undefined) {
		throw new RangeError(`index ${i} out of range (length ${arr.length})`);
	}
	return v;
}

/**
 * Generic exponential smoothing with an SMA seed, as Pine's `ta.ema` / `ta.rma` do.
 * Works on a series that may start with nulls (e.g. an indicator of an indicator):
 * the seed is the SMA of the first `period` non-null values that follow one another.
 */
export function smoothSeries(values: Series, period: number, alpha: number): (number | null)[] {
	const out: (number | null)[] = new Array<number | null>(values.length).fill(null);
	let count = 0;
	let sum = 0;
	let prev: number | null = null;
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (v === null || v === undefined) {
			if (prev !== null) {
				throw new RangeError("smoothSeries: null value after the series has started");
			}
			count = 0;
			sum = 0;
			continue;
		}
		if (prev === null) {
			count++;
			sum += v;
			if (count === period) {
				prev = sum / period;
				out[i] = prev;
			}
			continue;
		}
		prev = alpha * v + (1 - alpha) * prev;
		out[i] = prev;
	}
	return out;
}
