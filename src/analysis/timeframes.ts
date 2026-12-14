import type { Candle } from "../core/types";
import { INTERVALS } from "../core/types";

/**
 * Builds candles of `factor` times the interval from consecutive candles of `stepMs`.
 * A bigger candle is produced only when every smaller candle of its block is present;
 * an incomplete block is skipped, never filled. Blocks are aligned to multiples of the
 * bigger interval since the epoch (so 4h blocks start at 00:00, 04:00, ... UTC).
 * Input must be sorted by openTime without duplicates (see checkCandles).
 */
export function aggregate(
	candles: ReadonlyArray<Candle>,
	stepMs: number,
	factor: number,
): Candle[] {
	if (!Number.isInteger(factor) || factor < 1)
		throw new RangeError("factor must be a positive integer");
	if (!(stepMs > 0)) throw new RangeError("stepMs must be > 0");
	const big = stepMs * factor;
	const out: Candle[] = [];
	let block: Candle[] = [];
	let blockStart = Number.NaN;
	const flush = () => {
		if (block.length === factor) {
			const first = block[0] as Candle;
			const last = block[factor - 1] as Candle;
			out.push({
				openTime: blockStart,
				closeTime: blockStart + big - 1,
				open: first.open,
				high: Math.max(...block.map((c) => c.high)),
				low: Math.min(...block.map((c) => c.low)),
				close: last.close,
				volume: block.reduce((s, c) => s + c.volume, 0),
			});
		}
		block = [];
	};
	for (const c of candles) {
		const start = c.openTime - (c.openTime % big);
		if (start !== blockStart) {
			flush();
			blockStart = start;
		}
		// Only accept the expected next candle of the block; anything else breaks the block.
		if (c.openTime === blockStart + block.length * stepMs) block.push(c);
		else block = [];
	}
	flush();
	return out;
}

/** H4 candles from H1 candles. */
export function aggregateH1ToH4(h1: ReadonlyArray<Candle>): Candle[] {
	return aggregate(h1, INTERVALS["1h"], 4);
}

/**
 * For each lower-timeframe candle, the index of the latest higher-timeframe candle that had
 * already closed when that candle closed, or -1 if none. Both arrays must be sorted by time.
 */
export function mapToClosedHigher(
	lower: ReadonlyArray<Candle>,
	higher: ReadonlyArray<Candle>,
): number[] {
	const out: number[] = [];
	let j = -1;
	for (const c of lower) {
		while (j + 1 < higher.length && (higher[j + 1] as Candle).closeTime <= c.closeTime) j++;
		out.push(j);
	}
	return out;
}
