import { describe, expect, it } from "vitest";
import { backtest, makeSignal, type Strategy } from "../../research/harness";
import type { Candle } from "../../src/core/types";

const HOUR = 3_600_000;
// Wednesday: away from the weekend window.
const T0 = Date.UTC(2026, 11, 16, 8);
const bar = (k: number, open: number, high: number, low: number, close: number): Candle => ({
	openTime: T0 + k * HOUR,
	closeTime: T0 + (k + 1) * HOUR - 1,
	open,
	high,
	low,
	close,
	volume: 1,
});
// Signal at 100 (stop 99, target 104); +1R next bar, back to the entry, then the target.
const candles = [
	bar(0, 100, 100.2, 99.9, 100),
	bar(1, 100, 101.5, 99.8, 101.2),
	bar(2, 101.2, 101.3, 99.5, 100.4),
	bar(3, 100.4, 104.5, 100.3, 104.2),
	bar(4, 104.2, 104.3, 104, 104.1),
];
const free = { feeRate: 0, slippage: 0 };
const base = (extra: Partial<Strategy> = {}): Strategy => ({
	name: "t",
	maxBars: 10,
	decide: (i) => (i === 0 ? makeSignal(candles, 0, "long", 99, 104, 1, HOUR, "t") : null),
	...extra,
});

describe("research harness: trade management is really applied (batch 5 fix)", () => {
	it("applies the strategy's management to its own trades, not only to the random benchmark", () => {
		expect(backtest(candles, base(), free, 0, 4)[0]?.r).toBeCloseTo(4);
		// Break-even after +1R: stopped at the entry on the pullback.
		const managed = base({ manage: { breakevenR: 1, trailAtr: 2 } });
		expect(backtest(candles, managed, free, 0, 4)[0]?.r).toBeCloseTo(0);
	});

	it("averages the half closed at 1R with the managed half", () => {
		const s = base({ manage: { breakevenR: 1, trailAtr: 2 }, partial: { firstR: 1 } });
		expect(backtest(candles, s, free, 0, 4)[0]?.r).toBeCloseTo(0.5);
		expect(backtest(candles, base({ partial: { firstR: 1 } }), free, 0, 4)[0]?.r).toBeCloseTo(2.5);
	});
});
