import { describe, expect, it } from "vitest";
import { candlePatternsAt } from "../../src/analysis/candle-patterns";
import type { Candle } from "../../src/core/types";

const M = 15 * 60_000;
const T0 = Date.UTC(2026, 11, 14, 8);
/** Candles from [open, high, low, close]; ATR fixed at 10 for every bar. */
function bars(rows: Array<[number, number, number, number]>): Candle[] {
	return rows.map(([open, high, low, close], k) => ({
		openTime: T0 + k * M,
		closeTime: T0 + (k + 1) * M - 1,
		open,
		high,
		low,
		close,
		volume: 1,
	}));
}
const atr = (n: number, v: number | null = 10) => Array.from({ length: n }, () => v);
const kinds = (c: Candle[], i = c.length - 1) =>
	candlePatternsAt(c, atr(c.length), i).map((p) => `${p.kind}:${p.side}:${p.stage}`);

describe("candlePatternsAt", () => {
	it("reads engulfing candles both ways, with the invalidation at the pattern's extreme", () => {
		const bull = bars([
			[100, 101, 99, 100],
			[105, 106, 99, 100],
			[99, 108, 97, 107],
		]);
		expect(kinds(bull)).toContain("engulfing:long:completed");
		expect(
			candlePatternsAt(bull, atr(3), 2).find((p) => p.kind === "engulfing")?.invalidation,
		).toBe(97);
		const bear = bars([
			[100, 101, 99, 100],
			[100, 106, 99, 105],
			[106, 107, 96, 98],
		]);
		expect(kinds(bear)).toContain("engulfing:short:completed");
	});

	it("reads pin bars (hammer and shooting star)", () => {
		expect(
			kinds(
				bars([
					[100, 101, 99, 100],
					[100, 101, 88, 100.5],
				]),
			),
		).toContain("pin_bar:long:completed");
		expect(
			kinds(
				bars([
					[100, 101, 99, 100],
					[100, 112, 99, 99.5],
				]),
			),
		).toContain("pin_bar:short:completed");
	});

	it("reads morning and evening stars, and the forming first two candles", () => {
		const morning = bars([
			[110, 111, 99, 100],
			[100, 101, 97, 99],
			[99, 108, 98, 107],
		]);
		expect(kinds(morning)).toContain("star:long:completed");
		expect(kinds(morning, 1)).toContain("star:long:forming");
		const evening = bars([
			[100, 111, 99, 110],
			[110, 113, 109, 111],
			[111, 112, 101, 102],
		]);
		expect(kinds(evening)).toContain("star:short:completed");
		expect(kinds(evening, 1)).toContain("star:short:forming");
	});

	it("reads an inside bar, then its breakout either way", () => {
		const inside = bars([
			[100, 110, 95, 105],
			[104, 106, 100, 102],
		]);
		expect(kinds(inside)).toContain("inside_bar:neutral:forming");
		expect(
			kinds(
				bars([
					[100, 110, 95, 105],
					[104, 106, 100, 102],
					[102, 113, 101, 112],
				]),
			),
		).toContain("inside_bar_breakout:long:completed");
		expect(
			kinds(
				bars([
					[100, 110, 95, 105],
					[104, 106, 100, 102],
					[102, 103, 90, 91],
				]),
			),
		).toContain("inside_bar_breakout:short:completed");
	});

	it("reads a doji, and nothing from tiny candles or without ATR", () => {
		expect(
			kinds(
				bars([
					[100, 101, 99, 100],
					[100, 104, 96, 100.2],
				]),
			),
		).toContain("doji:neutral:completed");
		expect(
			kinds(
				bars([
					[100, 101, 99, 100],
					[100, 100.5, 99.8, 100.1],
				]),
			),
		).toEqual([]);
		const c = bars([
			[100, 101, 99, 100],
			[100, 112, 99, 99.5],
		]);
		expect(candlePatternsAt(c, atr(2, null), 1)).toEqual([]);
		expect(candlePatternsAt(c, atr(2), 0)).toEqual([]);
	});
});
