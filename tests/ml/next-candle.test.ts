import { describe, expect, it } from "vitest";
import { computeFeatures } from "../../src/analysis/features";
import { PARAMS_V1 } from "../../src/analysis/params";
import type { Candle } from "../../src/core/types";
import {
	buildDataset,
	CONFIDENCE,
	costPerTrade,
	evaluateNextCandle,
	FEATURE_NAMES,
	featureRow,
	predict,
	train,
} from "../../src/ml/next-candle";
import { mulberry32, syntheticCandles } from "../fixtures/synthetic";

const HOUR = 3_600_000;

/** A market where each candle tends to reverse the previous one: a learnable pattern. */
function alternating(n: number, seed = 3): Candle[] {
	const rand = mulberry32(seed);
	const out: Candle[] = [];
	let price = 4000;
	const start = Date.UTC(2026, 0, 5);
	for (let i = 0; i < n; i++) {
		const dir = i % 2 === 0 ? 1 : -1;
		const size = 2 + rand() * 2;
		// 85% of candles follow the pattern, 15% go the other way.
		const move = (rand() < 0.85 ? dir : -dir) * size + (rand() - 0.5) * 0.2;
		const open = price;
		const close = Math.round((open + move) * 100) / 100;
		const openTime = start + i * HOUR;
		out.push({
			openTime,
			closeTime: openTime + HOUR - 1,
			open,
			high: Math.max(open, close) + rand(),
			low: Math.min(open, close) - rand(),
			close,
			volume: 1,
		});
		price = close;
	}
	return out;
}

describe("featureRow", () => {
	const candles = syntheticCandles(800, 21);
	const f = computeFeatures(candles, PARAMS_V1);

	it("has one value per named feature and waits for warm-up", () => {
		expect(featureRow(f, 10)).toBeNull();
		const row = featureRow(f, 700);
		expect(row).toHaveLength(FEATURE_NAMES.length);
		expect(row?.every(Number.isFinite)).toBe(true);
	});

	it("refuses degenerate values instead of dividing by zero", () => {
		expect(featureRow(f, 0)).toBeNull();
		expect(featureRow({ ...f, atr14: f.atr14.map(() => 0) }, 700)).toBeNull();
		expect(featureRow({ ...f, bbUpper: f.bbLower }, 700)).toBeNull();
	});

	it("uses no future data", () => {
		for (const i of [260, 400, 799]) {
			const part = computeFeatures(candles.slice(0, i + 1), PARAMS_V1);
			expect(featureRow(part, i)).toEqual(featureRow(f, i));
		}
	});
});

describe("buildDataset", () => {
	it("labels each row with the next candle only", () => {
		const candles = syntheticCandles(600, 2);
		const ds = buildDataset(computeFeatures(candles, PARAMS_V1));
		expect(ds.x.length).toBe(ds.y.length);
		const k = 100;
		const i = ds.index[k] as number;
		const next = candles[i + 1] as Candle;
		expect(ds.move[k]).toBeCloseTo(next.close - next.open, 10);
		expect(ds.y[k]).toBe(next.close > next.open ? 1 : 0);
		expect(ds.index.at(-1)).toBeLessThan(candles.length - 1);
	});
});

describe("train / predict", () => {
	it("learns a clear relationship", () => {
		const x = Array.from({ length: 400 }, (_, i) => [((i % 20) - 10) / 10, 0.5]);
		const y = x.map((r) => ((r[0] as number) > 0 ? 1 : 0));
		const m = train(x, y);
		expect(predict(m, [0.9, 0.5])).toBeGreaterThan(0.8);
		expect(predict(m, [-0.9, 0.5])).toBeLessThan(0.2);
		// A constant column does not break standardisation.
		expect(m.std[1]).toBe(1);
	});
	it("rejects bad input", () => {
		expect(() => train([], [])).toThrow(RangeError);
		expect(() => train([[1]], [1, 0])).toThrow(RangeError);
	});
});

describe("evaluateNextCandle", () => {
	it("finds and accepts a real, repeatable pattern", () => {
		const f = computeFeatures(alternating(2500), PARAMS_V1);
		const r = evaluateNextCandle(f, { feeRate: 0, slippage: 0.05 });
		// Best possible here: 0.85 * 0.85 + 0.15 * 0.15 = 0.745 (both candles must follow the pattern).
		expect(r.evaluation.accuracy).toBeGreaterThan(0.7);
		expect(r.evaluation.accuracy).toBeGreaterThan(r.evaluation.baseline);
		expect(r.evaluation.trades).toBeGreaterThanOrEqual(100);
		expect(r.evaluation.meanNetCI[0]).toBeGreaterThan(0);
		expect(r.evaluation.accepted).toBe(true);
		expect(r.pUp).not.toBeNull();
	});

	it("refuses the same pattern when costs eat the edge", () => {
		const f = computeFeatures(alternating(2500), PARAMS_V1);
		expect(evaluateNextCandle(f, { feeRate: 0, slippage: 5 }).evaluation.accepted).toBe(false);
	});

	it("does not accept a random walk", () => {
		const f = computeFeatures(syntheticCandles(3000, 8), PARAMS_V1);
		const r = evaluateNextCandle(f, { feeRate: 0.0005, slippage: 0.1 });
		expect(r.evaluation.accepted).toBe(false);
		expect(r.evaluation.trainRows + r.evaluation.testRows).toBe(buildDataset(f).x.length);
	});

	it("reports no trades and no verdict when the model is never confident enough", () => {
		const f = computeFeatures(syntheticCandles(1500, 8), PARAMS_V1);
		const r = evaluateNextCandle(f, { feeRate: 0, slippage: 0 }, 1.01);
		expect(r.evaluation.trades).toBe(0);
		expect(r.evaluation.meanNet).toBe(0);
		expect(r.evaluation.tradeWinRate).toBe(0);
		expect(r.evaluation.meanNetCI[0]).toBe(Number.NEGATIVE_INFINITY);
		expect(r.evaluation.accepted).toBe(false);
	});

	it("gives no live forecast when the last candle's features are missing", () => {
		const f = computeFeatures(syntheticCandles(1500, 8), PARAMS_V1);
		const last = f.candles.length - 1;
		const broken = { ...f, atr14: f.atr14.map((v, i) => (i === last ? null : v)) };
		expect(evaluateNextCandle(broken, { feeRate: 0, slippage: 0 }).pUp).toBeNull();
	});

	it("needs enough history", () => {
		expect(() =>
			evaluateNextCandle(computeFeatures(syntheticCandles(250, 1), PARAMS_V1), {
				feeRate: 0,
				slippage: 0,
			}),
		).toThrow(RangeError);
	});

	it("prices a round trip and keeps its thresholds fixed", () => {
		expect(costPerTrade({ feeRate: 0.0005, slippage: 0.1 }, 4000)).toBeCloseTo(4.2, 10);
		expect(CONFIDENCE).toBe(0.55);
	});
});
