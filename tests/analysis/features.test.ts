import { describe, expect, it } from "vitest";
import { computeFeatures, slopeDirection, trailingPercentile } from "../../src/analysis/features";
import { PARAMS_V1 } from "../../src/analysis/params";
import { aggregate, aggregateH1ToH4, mapToClosedHigher } from "../../src/analysis/timeframes";
import type { Candle } from "../../src/core/types";
import { syntheticCandles } from "../fixtures/synthetic";

const HOUR = 3_600_000;

describe("aggregateH1ToH4", () => {
	const h1 = syntheticCandles(12, 1, Date.UTC(2026, 11, 7, 0));

	it("builds each H4 candle from its four H1 candles", () => {
		const h4 = aggregateH1ToH4(h1);
		expect(h4).toHaveLength(3);
		const block = h1.slice(4, 8);
		expect(h4[1]).toEqual({
			openTime: Date.UTC(2026, 11, 7, 4),
			closeTime: Date.UTC(2026, 11, 7, 8) - 1,
			open: block[0]?.open,
			high: Math.max(...block.map((c) => c.high)),
			low: Math.min(...block.map((c) => c.low)),
			close: block[3]?.close,
			volume: block.reduce((s, c) => s + c.volume, 0),
		});
	});

	it("skips incomplete blocks instead of filling them", () => {
		const missingOne = h1.filter((_, k) => k !== 5);
		expect(aggregateH1ToH4(missingOne).map((c) => c.openTime)).toEqual([
			Date.UTC(2026, 11, 7, 0),
			Date.UTC(2026, 11, 7, 8),
		]);
		const startsMidBlock = h1.slice(2);
		expect(aggregateH1ToH4(startsMidBlock)).toHaveLength(2);
	});

	it("maps each H1 candle to the last H4 candle already closed", () => {
		const h4 = aggregateH1ToH4(h1);
		const map = mapToClosedHigher(h1, h4);
		expect(map).toEqual([-1, -1, -1, 0, 0, 0, 0, 1, 1, 1, 1, 2]);
	});
});

describe("aggregate", () => {
	it("works for any factor and rejects bad arguments", () => {
		const h1 = syntheticCandles(6, 1, Date.UTC(2026, 11, 7, 0));
		expect(aggregate(h1, HOUR, 2).map((c) => c.close)).toEqual([
			h1[1]?.close,
			h1[3]?.close,
			h1[5]?.close,
		]);
		expect(aggregate(h1, HOUR, 1)).toEqual(h1);
		expect(() => aggregate(h1, HOUR, 0)).toThrow(RangeError);
		expect(() => aggregate(h1, 0, 2)).toThrow(RangeError);
	});
});

describe("trailingPercentile", () => {
	it("ranks the current value inside the window", () => {
		expect(trailingPercentile([1, 2, 3, 4], 4)).toEqual([null, null, null, 1]);
		expect(trailingPercentile([4, 3, 2, 1], 2)).toEqual([null, 0.5, 0.5, 0.5]);
	});
	it("is null when the window holds missing values", () => {
		expect(trailingPercentile([null, 1, 2], 2)).toEqual([null, null, 1]);
		expect(trailingPercentile([1, null, 2], 2)).toEqual([null, null, null]);
	});
});

describe("slopeDirection", () => {
	it("compares with the value `bars` ago", () => {
		expect(slopeDirection([1, 2, 3], 2, 2)).toBe("up");
		expect(slopeDirection([3, 2, 1], 2, 2)).toBe("down");
		expect(slopeDirection([1, 5, 1], 2, 2)).toBe("flat");
		expect(slopeDirection([1, 2], 1, 2)).toBeNull();
		expect(slopeDirection([null, 2], 1, 1)).toBeNull();
	});
});

describe("computeFeatures has no look-ahead", () => {
	const candles: Candle[] = syntheticCandles(1500, 11);
	const full = computeFeatures(candles, PARAMS_V1);
	for (const cut of [250, 251, 252, 253, 900]) {
		it(`values up to bar ${cut - 1} do not change when later bars arrive`, () => {
			const part = computeFeatures(candles.slice(0, cut), PARAMS_V1);
			for (const key of ["atrPercentile", "h4Trend", "adx", "ema200", "macdHist"] as const) {
				expect(part[key]).toEqual(full[key].slice(0, cut));
			}
		});
	}
	it("produces an H4 trend once enough H4 candles exist", () => {
		expect(full.h4Trend.filter((x) => x !== null).length).toBeGreaterThan(1000);
		expect(full.candles[1]?.openTime).toBe((full.candles[0]?.openTime ?? 0) + HOUR);
	});
});
