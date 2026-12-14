import type { Candle } from "../core/types";
import { INTERVALS } from "../core/types";

const H1 = INTERVALS["1h"];

/**
 * Builds H4 candles from H1 candles. An H4 candle is produced only when all four
 * H1 candles of its 4-hour block are present; an incomplete block is skipped, never filled.
 * Input must be sorted by openTime without duplicates (see checkCandles).
 */
export function aggregateH1ToH4(h1: ReadonlyArray<Candle>): Candle[] {
	const step = INTERVALS["4h"];
	const out: Candle[] = [];
	let block: Candle[] = [];
	let blockStart = Number.NaN;
	const flush = () => {
		if (block.length === 4) {
			const first = block[0] as Candle;
			const last = block[3] as Candle;
			out.push({
				openTime: blockStart,
				closeTime: blockStart + step - 1,
				open: first.open,
				high: Math.max(...block.map((c) => c.high)),
				low: Math.min(...block.map((c) => c.low)),
				close: last.close,
				volume: block.reduce((s, c) => s + c.volume, 0),
			});
		}
		block = [];
	};
	for (const c of h1) {
		const start = c.openTime - (c.openTime % step);
		if (start !== blockStart) {
			flush();
			blockStart = start;
		}
		// Only accept the expected next hour of the block; anything else breaks the block.
		if (c.openTime === blockStart + block.length * H1) block.push(c);
		else block = [];
	}
	flush();
	return out;
}

/**
 * For each H1 candle, the index of the latest H4 candle that had already closed when
 * that H1 candle closed, or -1 if none. Both arrays must be sorted by time.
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
