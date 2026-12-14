/// <reference lib="webworker" />
import { computeFeatures } from "../analysis/features";
import type { StrategyParams } from "../analysis/params";
import type { Costs } from "../backtest/outcome";
import { evaluateStrategy, type StrategyReport } from "../backtest/report";
import type { Candle } from "../core/types";
import { evaluateNextCandle, type NextCandleResult } from "../ml/next-candle";

export interface WorkerRequest {
	/** Echoed back so the page can ignore answers for a timeframe it has left. */
	readonly id: number;
	readonly type: "backtest" | "model";
	readonly candles: Candle[];
	readonly params: StrategyParams;
	readonly costs: Costs;
	readonly stepMs: number;
}

export type WorkerResponse =
	| {
			readonly id: number;
			readonly ok: true;
			readonly type: "backtest";
			readonly report: StrategyReport;
	  }
	| {
			readonly id: number;
			readonly ok: true;
			readonly type: "model";
			readonly result: NextCandleResult;
	  }
	| {
			readonly id: number;
			readonly ok: false;
			readonly type: "backtest" | "model";
			readonly error: string;
	  };

// Heavy work runs off the main thread so the page stays responsive on a phone.
self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
	const { id, type, candles, params, costs, stepMs } = ev.data;
	try {
		if (type === "backtest") {
			const report = evaluateStrategy(candles, params, costs, 0.005, stepMs);
			self.postMessage({ id, ok: true, type, report } satisfies WorkerResponse);
		} else {
			const result = evaluateNextCandle(computeFeatures(candles, params, stepMs), costs);
			self.postMessage({ id, ok: true, type, result } satisfies WorkerResponse);
		}
	} catch (err) {
		const error = err instanceof Error ? err.message : String(err);
		self.postMessage({ id, ok: false, type, error } satisfies WorkerResponse);
	}
};
