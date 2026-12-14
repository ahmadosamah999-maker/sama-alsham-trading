/// <reference lib="webworker" />
import type { StrategyParams } from "../analysis/params";
import type { Costs } from "../backtest/outcome";
import { evaluateStrategy } from "../backtest/report";
import type { Candle } from "../core/types";

export interface BacktestRequest {
	readonly candles: Candle[];
	readonly params: StrategyParams;
	readonly costs: Costs;
}

// Runs off the main thread so the page stays responsive on a phone.
self.onmessage = (ev: MessageEvent<BacktestRequest>) => {
	try {
		const { candles, params, costs } = ev.data;
		const report = evaluateStrategy(candles, params, costs);
		self.postMessage({ ok: true, report });
	} catch (err) {
		self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
	}
};
