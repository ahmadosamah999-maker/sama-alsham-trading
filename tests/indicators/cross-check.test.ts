import {
	ADX as RefADX,
	ATR as RefATR,
	BollingerBands as RefBB,
	EMA as RefEMA,
	MACD as RefMACD,
	RSI as RefRSI,
	SMA as RefSMA,
} from "trading-signals";
import { describe, expect, it } from "vitest";
import { atr, bollinger, dmi, ema, macd, rsi, sma } from "../../src/indicators";
import { syntheticCandles } from "../fixtures/synthetic";

// Cross-check against an independent, widely used implementation (trading-signals).
// Libraries can differ in how they seed the first value; exponential smoothing forgets the
// seed over time, so the comparison is made on the last part of a long series. Any real
// formula mistake would still show up there as a large difference.

const candles = syntheticCandles(3000);
const closes = candles.map((c) => c.close);
const TAIL = 500;

function expectTailClose(
	ours: ReadonlyArray<number | null>,
	theirs: ReadonlyArray<number | null>,
	tolerance: number,
) {
	expect(ours.length).toBe(theirs.length);
	let compared = 0;
	for (let i = ours.length - TAIL; i < ours.length; i++) {
		const a = ours[i];
		const b = theirs[i];
		expect(a).not.toBeNull();
		expect(b).not.toBeNull();
		if (a === null || a === undefined || b === null || b === undefined) continue;
		expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance);
		compared++;
	}
	expect(compared).toBe(TAIL);
}

function feed<T>(
	inputs: ReadonlyArray<T>,
	ind: { add(v: T): unknown; getResult(): unknown },
): (number | null)[] {
	return inputs.map((v) => {
		ind.add(v);
		const r = ind.getResult();
		return typeof r === "number" ? r : null;
	});
}

describe("cross-check with trading-signals", () => {
	it("SMA matches exactly", () => {
		expectTailClose(sma(closes, 50), feed(closes, new RefSMA(50)), 1e-9);
	});

	it("EMA matches", () => {
		expectTailClose(ema(closes, 21), feed(closes, new RefEMA(21)), 1e-8);
		expectTailClose(ema(closes, 200), feed(closes, new RefEMA(200)), 1e-6);
	});

	it("RSI matches", () => {
		expectTailClose(rsi(closes, 14), feed(closes, new RefRSI(14)), 1e-8);
	});

	it("ATR matches", () => {
		expectTailClose(atr(candles, 14), feed(candles, new RefATR(14)), 1e-8);
	});

	it("ADX matches", () => {
		expectTailClose(dmi(candles, 14, 14).adx, feed(candles, new RefADX(14)), 1e-6);
	});

	it("Bollinger middle and bands match", () => {
		const ours = bollinger(closes, 20, 2);
		const ref = new RefBB(20, 2);
		const mid: (number | null)[] = [];
		const up: (number | null)[] = [];
		const lo: (number | null)[] = [];
		for (const c of closes) {
			ref.add(c);
			const r = ref.getResult();
			mid.push(r ? r.middle : null);
			up.push(r ? r.upper : null);
			lo.push(r ? r.lower : null);
		}
		expectTailClose(ours.middle, mid, 1e-9);
		expectTailClose(ours.upper, up, 1e-9);
		expectTailClose(ours.lower, lo, 1e-9);
	});

	it("MACD line, signal and histogram match", () => {
		const ours = macd(closes, 12, 26, 9);
		const ref = new RefMACD(new RefEMA(12), new RefEMA(26), new RefEMA(9));
		const line: (number | null)[] = [];
		const sig: (number | null)[] = [];
		const hist: (number | null)[] = [];
		for (const c of closes) {
			ref.add(c);
			const r = ref.getResult();
			line.push(r ? r.macd : null);
			sig.push(r ? r.signal : null);
			hist.push(r ? r.histogram : null);
		}
		expectTailClose(ours.macd, line, 1e-8);
		expectTailClose(ours.signal, sig, 1e-8);
		expectTailClose(ours.histogram, hist, 1e-8);
	});
});
