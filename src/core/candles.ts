import { type Candle, INTERVALS, type Interval } from "./types";

export type CandleIssueKind =
	| "invalid_ohlc"
	| "wrong_close_time"
	| "misaligned_open_time"
	| "out_of_order"
	| "duplicate"
	| "gap";

export interface CandleIssue {
	readonly kind: CandleIssueKind;
	/** Index in the checked array. */
	readonly index: number;
	readonly openTime: number;
	readonly detail: string;
}

export interface CandleQualityReport {
	readonly ok: boolean;
	readonly count: number;
	readonly issues: ReadonlyArray<CandleIssue>;
	/** Number of candles missing inside gaps. */
	readonly missingCandles: number;
}

/**
 * Checks a candle series before anything is computed from it.
 * Nothing is repaired here and no price is ever invented: the caller decides what to do.
 */
export function checkCandles(
	candles: ReadonlyArray<Candle>,
	interval: Interval,
): CandleQualityReport {
	const step = INTERVALS[interval];
	const issues: CandleIssue[] = [];
	let missing = 0;
	for (let i = 0; i < candles.length; i++) {
		const c = candles[i] as Candle;
		const push = (kind: CandleIssueKind, detail: string) =>
			issues.push({ kind, index: i, openTime: c.openTime, detail });

		const values = [c.open, c.high, c.low, c.close, c.volume];
		if (
			!values.every(Number.isFinite) ||
			c.low <= 0 ||
			c.volume < 0 ||
			c.high < c.low ||
			c.high < Math.max(c.open, c.close) ||
			c.low > Math.min(c.open, c.close)
		) {
			push("invalid_ohlc", `O=${c.open} H=${c.high} L=${c.low} C=${c.close} V=${c.volume}`);
		}
		if (c.closeTime !== c.openTime + step - 1) {
			push("wrong_close_time", `closeTime ${c.closeTime} != openTime + ${step} - 1`);
		}
		if (c.openTime % step !== 0 && interval !== "1d") {
			push("misaligned_open_time", `openTime not on a ${interval} boundary`);
		}
		if (i === 0) continue;
		const prev = candles[i - 1] as Candle;
		const diff = c.openTime - prev.openTime;
		if (diff === 0) push("duplicate", "same openTime as previous candle");
		else if (diff < 0) push("out_of_order", "openTime earlier than previous candle");
		else {
			// A spacing that is not a whole number of intervals is already reported above as
			// misaligned; count only whole missing candles here.
			const gap = Math.floor(diff / step) - 1;
			if (gap > 0) {
				missing += gap;
				push("gap", `${gap} candle(s) missing before this one`);
			}
		}
	}
	return { ok: issues.length === 0, count: candles.length, issues, missingCandles: missing };
}

/**
 * Keeps only candles that have fully closed according to the exchange clock.
 * The last candle an exchange returns is usually still forming; a signal must never use it.
 */
export function closedCandles(candles: ReadonlyArray<Candle>, serverNowMs: number): Candle[] {
	if (!Number.isFinite(serverNowMs)) throw new RangeError("closedCandles: invalid server time");
	return candles.filter((c) => c.closeTime < serverNowMs);
}

/** Milliseconds until the currently forming candle closes, by the exchange clock. */
export function msUntilNextClose(serverNowMs: number, interval: Interval): number {
	const step = INTERVALS[interval];
	return step - (serverNowMs % step);
}
