import type { Candle } from "../../src/core/types";

const M5 = 5 * 60_000;
/** The broker day opens at 22:00 UTC (17:00 New York, winter). */
export const DAY_OPEN = Date.UTC(2026, 11, 14, 22);

/** 5-minute candles following a path of closes, open = previous close, wick 0.6. */
export function fiveMin(closes: ReadonlyArray<number>, start: number, volume = 10): Candle[] {
	return closes.map((close, k) => {
		const open = k === 0 ? close : (closes[k - 1] as number);
		return {
			openTime: start + k * M5,
			closeTime: start + (k + 1) * M5 - 1,
			open,
			high: Math.max(open, close) + 0.6,
			low: Math.min(open, close) - 0.6,
			close,
			volume,
		};
	});
}

/** Candles of a longer step from shorter ones (aligned on the step). */
export function bucketOf(c: ReadonlyArray<Candle>, step: number): Candle[] {
	const out: Candle[] = [];
	for (const x of c) {
		const start = x.openTime - (x.openTime % step);
		const cur = out.at(-1);
		if (cur && cur.openTime === start)
			out[out.length - 1] = {
				...cur,
				high: Math.max(cur.high, x.high),
				low: Math.min(cur.low, x.low),
				close: x.close,
				volume: cur.volume + x.volume,
			};
		else out.push({ ...x, openTime: start, closeTime: start + step - 1 });
	}
	return out;
}

/** A line from a to b in n steps (b included, a excluded). */
export const ramp = (a: number, b: number, n: number) =>
	Array.from({ length: n }, (_, k) => a + ((b - a) * (k + 1)) / n);

/**
 * Yesterday: 300 calm candles around 3700. Today: up from 3704 to 3712 (first 3 hours),
 * then down to 3676, then a small bounce to 3682: the day of the user's screenshot.
 */
export function dayFixture() {
	const before = Array.from({ length: 300 }, (_, k) => 3700 + Math.sin(k / 7) * 3);
	const today = [...ramp(3704, 3712, 36), ...ramp(3712, 3676, 60), ...ramp(3676, 3682, 12)];
	const start = DAY_OPEN - before.length * M5;
	const c5 = fiveMin([...before, ...today], start);
	const daily: Candle[] = [
		{
			openTime: DAY_OPEN - 86_400_000,
			closeTime: DAY_OPEN - 1,
			open: 3700,
			high: 3706,
			low: 3694,
			close: 3703,
			volume: 1,
		},
	];
	return {
		c5,
		c15: bucketOf(c5, (15 * M5) / 5),
		c1h: bucketOf(c5, 3_600_000),
		daily,
		todayCount: today.length,
	};
}
