import type { Candle } from "../../src/core/types";

/** Small deterministic PRNG (mulberry32) so every test run sees the same prices. */
export function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Gold-like hourly candles: random walk around 4000 with trending and ranging phases,
 * prices rounded to 0.01 like XAUUSDT.
 */
export function syntheticCandles(count: number, seed = 42, start = Date.UTC(2026, 0, 5)): Candle[] {
	const rand = mulberry32(seed);
	const hour = 3_600_000;
	const round = (x: number) => Math.round(x * 100) / 100;
	const candles: Candle[] = [];
	let price = 4000;
	let drift = 0;
	for (let i = 0; i < count; i++) {
		if (i % 150 === 0) drift = (rand() - 0.5) * 1.2;
		const open = round(price);
		const move = drift + (rand() - 0.5) * 12;
		const close = round(Math.max(1, open + move));
		const high = round(Math.max(open, close) + rand() * 5);
		const low = round(Math.max(0.01, Math.min(open, close) - rand() * 5));
		const openTime = start + i * hour;
		candles.push({
			openTime,
			closeTime: openTime + hour - 1,
			open,
			high,
			low,
			close,
			volume: round(100 + rand() * 900),
		});
		price = close;
	}
	return candles;
}
