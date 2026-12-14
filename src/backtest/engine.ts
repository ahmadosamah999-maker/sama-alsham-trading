import { decideAt, type Signal } from "../analysis/decide";
import { computeFeatures, type Features } from "../analysis/features";
import type { StrategyParams } from "../analysis/params";
import type { Candle } from "../core/types";
import { type Costs, resolveSignal, type Trade } from "./outcome";

export interface BacktestResult {
	readonly trades: ReadonlyArray<Trade>;
	readonly cancelled: ReadonlyArray<{ readonly signal: Signal; readonly reason: string }>;
	/** Signals whose outcome was not known yet when the data ended. */
	readonly unresolved: number;
	readonly barsTested: number;
}

/**
 * Walks through history one closed candle at a time and takes every signal the rules
 * produce, one position at a time. A new signal is only looked for once the previous
 * trade has closed (from the close of its exit candle onwards). Bars before `fromIndex` are used only to warm up indicators.
 */
export function runBacktest(
	candles: ReadonlyArray<Candle>,
	params: StrategyParams,
	costs: Costs,
	range: { readonly fromIndex?: number; readonly toIndex?: number } = {},
	features?: Features,
): BacktestResult {
	const f = features ?? computeFeatures(candles, params);
	const from = range.fromIndex ?? 0;
	const to = Math.min(range.toIndex ?? candles.length - 1, candles.length - 1);
	// Outcomes may not look past the end of the tested range.
	const visible = candles.slice(0, to + 1);
	const trades: Trade[] = [];
	const cancelled: { signal: Signal; reason: string }[] = [];
	let unresolved = 0;
	let i = from;
	while (i <= to) {
		const d = decideAt(f, i, params);
		if (d.kind !== "signal") {
			i++;
			continue;
		}
		const res = resolveSignal(visible, d.signal, costs, params.maxBarsInTrade);
		if (res.kind === "trade") {
			trades.push(res.trade);
			// The position is closed during the exit candle; the next signal may come at its close.
			i = res.trade.exitIndex;
		} else if (res.kind === "cancelled") {
			cancelled.push({ signal: d.signal, reason: res.reason });
			i++;
		} else {
			unresolved++;
			break;
		}
	}
	return { trades, cancelled, unresolved, barsTested: Math.max(0, to - from + 1) };
}
