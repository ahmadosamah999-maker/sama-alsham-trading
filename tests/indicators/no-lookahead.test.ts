import { describe, expect, it } from "vitest";
import { atr, bollinger, dmi, ema, macd, rma, rsi, sma } from "../../src/indicators";
import { syntheticCandles } from "../fixtures/synthetic";

// The single most dangerous bug in trading code is using future data.
// Rule: the value at bar i must be exactly the same whether the series ends at bar i
// or continues for 1000 more bars. If it is not, the indicator is reading the future.

const candles = syntheticCandles(1200, 7);
const closes = candles.map((c) => c.close);
const cutPoints = [1, 2, 13, 14, 15, 26, 27, 28, 34, 35, 199, 200, 201, 650, 1199];

type Calc = (n: number) => ReadonlyArray<number | null>;

const calcs: Record<string, Calc> = {
	sma: (n) => sma(closes.slice(0, n), 20),
	ema: (n) => ema(closes.slice(0, n), 200),
	rma: (n) => rma(closes.slice(0, n), 14),
	rsi: (n) => rsi(closes.slice(0, n), 14),
	atr: (n) => atr(candles.slice(0, n), 14),
	adx: (n) => dmi(candles.slice(0, n), 14, 14).adx,
	plusDI: (n) => dmi(candles.slice(0, n), 14, 14).plusDI,
	minusDI: (n) => dmi(candles.slice(0, n), 14, 14).minusDI,
	macdSignal: (n) => macd(closes.slice(0, n)).signal,
	macdHist: (n) => macd(closes.slice(0, n)).histogram,
	bbUpper: (n) => bollinger(closes.slice(0, n), 20, 2).upper,
};

describe("no look-ahead", () => {
	for (const [name, calc] of Object.entries(calcs)) {
		it(`${name}: past values never change when new bars arrive`, () => {
			const full = calc(candles.length);
			for (const cut of cutPoints) {
				const partial = calc(cut);
				expect(partial.length).toBe(cut);
				for (let i = 0; i < cut; i++) {
					expect(partial[i]).toBe(full[i]);
				}
			}
		});
	}
});
