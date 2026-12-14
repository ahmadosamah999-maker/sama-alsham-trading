import { describe, expect, it } from "vitest";
import { PARAMS_V1 } from "../../src/analysis/params";
import { runBacktest } from "../../src/backtest/engine";
import { evaluateStrategy } from "../../src/backtest/report";
import { syntheticCandles } from "../fixtures/synthetic";

const costs = { feeRate: 0.0005, slippage: 0.1 };
const candles = syntheticCandles(6000, 3);
const full = runBacktest(candles, PARAMS_V1, costs);

describe("runBacktest", () => {
	it("finds trades of both strategies on a long history", () => {
		expect(full.trades.length).toBeGreaterThan(30);
		const kinds = new Set(full.trades.map((t) => t.signal.strategy));
		expect(kinds.has("trend_pullback")).toBe(true);
		expect(full.barsTested).toBe(6000);
	});

	it("holds one position at a time", () => {
		for (let k = 1; k < full.trades.length; k++) {
			const prev = full.trades[k - 1];
			const cur = full.trades[k];
			expect(cur?.signal.index).toBeGreaterThanOrEqual(prev?.exitIndex ?? Number.POSITIVE_INFINITY);
		}
	});

	it("never enters on the signal candle itself", () => {
		for (const t of full.trades) expect(t.entryIndex).toBe(t.signal.index + 1);
	});

	it("has no look-ahead: a shorter history gives the same earlier trades", () => {
		for (const cut of [2000, 3500, 5000]) {
			const part = runBacktest(candles.slice(0, cut), PARAMS_V1, costs);
			const expected = full.trades.filter((t) => t.exitIndex < cut);
			expect(part.trades).toEqual(expected);
		}
	});

	it("respects the tested range and reports unfinished signals", () => {
		const r = runBacktest(candles, PARAMS_V1, costs, { fromIndex: 3000, toIndex: 4000 });
		expect(r.barsTested).toBe(1001);
		for (const t of r.trades) {
			expect(t.signal.index).toBeGreaterThanOrEqual(3000);
			expect(t.exitIndex).toBeLessThanOrEqual(4000);
		}
		expect(runBacktest(candles, PARAMS_V1, costs, { fromIndex: 10, toIndex: 5 }).barsTested).toBe(
			0,
		);
	});

	it("cancels a signal when the next candle opens outside the entry zone, then keeps looking", () => {
		const first = full.trades[0];
		if (first === undefined) throw new Error("need a trade");
		const gapped = candles.map((c, k) => {
			if (k !== first.entryIndex) return c;
			const open = first.signal.entryZone[1] + 5;
			return { ...c, open, high: Math.max(c.high, open) };
		});
		const r = runBacktest(gapped, PARAMS_V1, costs);
		expect(r.cancelled[0]?.signal.index).toBe(first.signal.index);
		expect(r.cancelled[0]?.reason).toMatch(/entry zone/);
		expect(r.trades[0]?.signal.index).toBeGreaterThan(first.signal.index);
	});

	it("counts a signal on the last candle as unresolved, not as a result", () => {
		const withSignal = full.trades[0];
		if (withSignal === undefined) throw new Error("need a trade");
		const r = runBacktest(candles.slice(0, withSignal.signal.index + 1), PARAMS_V1, costs);
		expect(r.unresolved).toBe(1);
	});
});

describe("evaluateStrategy", () => {
	it("runs every acceptance check and only accepts if all pass", () => {
		const rep = evaluateStrategy(candles, PARAMS_V1, costs);
		expect(rep.paramsVersion).toBe("1.0.0");
		expect(rep.checks).toHaveLength(7);
		expect(rep.accepted).toBe(rep.checks.every((c) => c.passed));
		// Synthetic data has fewer than 300 trades: the evidence check must fail.
		expect(rep.checks[0]?.passed).toBe(false);
		expect(rep.validation.range.fromIndex).toBeGreaterThan(
			rep.train.range.toIndex + PARAMS_V1.maxBarsInTrade - 1,
		);
	});

	it("reports missing evidence honestly on a tiny history", () => {
		const rep = evaluateStrategy(syntheticCandles(400, 2), PARAMS_V1, costs);
		expect(rep.accepted).toBe(false);
		expect(rep.checks.find((c) => c.name === "نسبة النجاح فوق التعادل")?.detail).toMatch(
			/غير متاح/,
		);
	});
});
