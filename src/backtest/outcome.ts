import type { Signal } from "../analysis/decide";
import { resultInR } from "../core/money";
import type { Candle } from "../core/types";

export interface Costs {
	/** Taker fee rate per side, e.g. 0.0005. */
	readonly feeRate: number;
	/** Adverse price slippage on market fills (entry, stop, time exit), in price units. */
	readonly slippage: number;
}

export type Outcome = "win" | "loss" | "expired";

export interface Trade {
	readonly signal: Signal;
	readonly entryIndex: number;
	readonly entryTime: number;
	readonly entryPrice: number;
	readonly exitIndex: number;
	readonly exitTime: number;
	readonly exitPrice: number;
	readonly outcome: Outcome;
	/** Result in multiples of the risk taken at the actual fill, after fees and slippage. */
	readonly r: number;
}

export type Resolution =
	| { readonly kind: "trade"; readonly trade: Trade }
	| { readonly kind: "cancelled"; readonly reason: string }
	| { readonly kind: "unresolved" };

/**
 * Applies the constitution's outcome rules (section 6) to a signal.
 * - Entry: market order at the open of the next candle, plus slippage.
 *   Cancelled if that open is outside the entry zone or already beyond stop/target.
 * - Exit: stop or target, whichever is touched first. Both touched in one candle = loss.
 *   A candle that opens beyond the stop exits at that open (the real, worse fill).
 * - Neither within maxBars candles: closed at the last candle's close ("expired").
 * - Not enough future candles yet: "unresolved" (never counted as a result).
 */
export function resolveSignal(
	candles: ReadonlyArray<Candle>,
	signal: Signal,
	costs: Costs,
	maxBars: number,
): Resolution {
	const entryIndex = signal.index + 1;
	const entryBar = candles[entryIndex];
	if (entryBar === undefined) return { kind: "unresolved" };

	const long = signal.side === "long";
	const [zoneLow, zoneHigh] = signal.entryZone;
	if (entryBar.open < zoneLow || entryBar.open > zoneHigh) {
		return { kind: "cancelled", reason: "next open outside entry zone" };
	}
	const entryPrice = long ? entryBar.open + costs.slippage : entryBar.open - costs.slippage;
	if (
		long
			? entryPrice <= signal.stop || entryPrice >= signal.target
			: entryPrice >= signal.stop || entryPrice <= signal.target
	) {
		return { kind: "cancelled", reason: "fill already beyond stop or target" };
	}

	const last = entryIndex + maxBars - 1;
	for (let k = entryIndex; k <= last; k++) {
		const bar = candles[k];
		if (bar === undefined) return { kind: "unresolved" };
		const hitStop = long ? bar.low <= signal.stop : bar.high >= signal.stop;
		const hitTarget = long ? bar.high >= signal.target : bar.low <= signal.target;
		let outcome: Outcome | null = null;
		let exitPrice = 0;
		if (hitStop) {
			outcome = "loss";
			// A bar that opens beyond the stop (a gap: news, weekend) fills the stop at that worse
			// open, not at the stop price: a stop order becomes a market order once touched.
			const gapped = long ? bar.open < signal.stop : bar.open > signal.stop;
			const fill = gapped ? bar.open : signal.stop;
			exitPrice = long ? fill - costs.slippage : fill + costs.slippage;
		} else if (hitTarget) {
			outcome = "win";
			exitPrice = signal.target; // resting limit order: no slippage
		} else if (k === last) {
			outcome = "expired";
			exitPrice = long ? bar.close - costs.slippage : bar.close + costs.slippage;
		}
		if (outcome !== null) {
			const r = Number(
				resultInR({
					side: signal.side,
					entry: String(entryPrice),
					stop: String(signal.stop),
					exit: String(exitPrice),
					feeRate: String(costs.feeRate),
				}),
			);
			return {
				kind: "trade",
				trade: {
					signal,
					entryIndex,
					entryTime: entryBar.openTime,
					entryPrice,
					exitIndex: k,
					exitTime: bar.closeTime,
					exitPrice,
					outcome,
					r,
				},
			};
		}
	}
	/* v8 ignore next */
	return { kind: "unresolved" };
}
