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
	const risk0 = Math.abs(entryPrice - signal.stop);
	const m = signal.manage;
	let stop = signal.stop;
	let peak = long ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
	let armed = false;
	for (let k = entryIndex; k <= last; k++) {
		const bar = candles[k];
		if (bar === undefined) return { kind: "unresolved" };
		// The stop in force at the start of this candle (a managed stop moves only after a
		// candle has closed: the conservative reading of what happened inside it).
		const hitStop = long ? bar.low <= stop : bar.high >= stop;
		const hitTarget = long ? bar.high >= signal.target : bar.low <= signal.target;
		let outcome: Outcome | null = null;
		let exitPrice = 0;
		if (hitStop) {
			// A bar that opens beyond the stop (a gap: news, weekend) fills the stop at that worse
			// open, not at the stop price: a stop order becomes a market order once touched.
			const gapped = long ? bar.open < stop : bar.open > stop;
			const fill = gapped ? bar.open : stop;
			exitPrice = long ? fill - costs.slippage : fill + costs.slippage;
			const gain = long ? exitPrice - entryPrice : entryPrice - exitPrice;
			outcome = stop === signal.stop || gain <= 0 ? "loss" : "win";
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
		if (m) {
			peak = long ? Math.max(peak, bar.high) : Math.min(peak, bar.low);
			const gain = long ? peak - entryPrice : entryPrice - peak;
			if (!armed && gain >= m.breakevenR * risk0) armed = true;
			if (armed) {
				const trail = long ? peak - m.trailAtr * signal.atr : peak + m.trailAtr * signal.atr;
				stop = long ? Math.max(stop, entryPrice, trail) : Math.min(stop, entryPrice, trail);
			}
		}
	}
	/* v8 ignore next */
	return { kind: "unresolved" };
}

interface ManageState {
	readonly stop: number;
	readonly peak: number;
	readonly armed: boolean;
}

/** The managed stop after one more closed candle (see Signal.manage). */
function manageStep(
	signal: Signal,
	entryPrice: number,
	risk0: number,
	st: ManageState,
	bar: Candle,
): ManageState {
	const m = signal.manage as NonNullable<Signal["manage"]>;
	const long = signal.side === "long";
	const peak = long ? Math.max(st.peak, bar.high) : Math.min(st.peak, bar.low);
	const gain = long ? peak - entryPrice : entryPrice - peak;
	const armed = st.armed || gain >= m.breakevenR * risk0;
	if (!armed) return { stop: st.stop, peak, armed };
	const trail = long ? peak - m.trailAtr * signal.atr : peak + m.trailAtr * signal.atr;
	const stop = long ? Math.max(st.stop, entryPrice, trail) : Math.min(st.stop, entryPrice, trail);
	return { stop, peak, armed };
}

/**
 * Where the managed stop of an OPEN trade stands after the last closed candle, by exactly
 * the rules resolveSignal settles it with. Null if the signal is not managed or not entered.
 */
export function managedStop(
	candles: ReadonlyArray<Candle>,
	signal: Signal,
	costs: Costs,
): (ManageState & { readonly entryPrice: number; readonly risk: number }) | null {
	const entryBar = candles[signal.index + 1];
	if (!signal.manage || entryBar === undefined) return null;
	const long = signal.side === "long";
	const entryPrice = long ? entryBar.open + costs.slippage : entryBar.open - costs.slippage;
	const risk = Math.abs(entryPrice - signal.stop);
	let st: ManageState = {
		stop: signal.stop,
		peak: long ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
		armed: false,
	};
	for (let k = signal.index + 1; k < candles.length; k++)
		st = manageStep(signal, entryPrice, risk, st, candles[k] as Candle);
	return { ...st, entryPrice, risk };
}
