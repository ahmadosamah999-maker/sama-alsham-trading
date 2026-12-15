import { describe, expect, it } from "vitest";
import {
	divergences,
	extrasLines,
	fibonacci,
	pivotPoints,
	sessionVwap,
	usdStrength,
} from "../../src/analysis/extras";
import type { Pivot } from "../../src/analysis/zigzag";
import type { Candle } from "../../src/core/types";

const piv = (kind: "high" | "low", index: number, price: number): Pivot => ({
	kind,
	index,
	price,
	time: 0,
	confirmedAt: index + 1,
});
const H = 3_600_000;
const candle = (t: number, h: number, l: number, c: number, v = 1): Candle => ({
	openTime: t,
	closeTime: t + H - 1,
	open: c,
	high: h,
	low: l,
	close: c,
	volume: v,
});

describe("divergences", () => {
	it("finds a higher high with a weaker oscillator, and the mirror at lows", () => {
		const pv = [piv("high", 1, 100), piv("low", 2, 90), piv("high", 3, 105), piv("low", 4, 85)];
		const rsi = [null, 70, 30, 60, 35];
		const macd = [null, 2, -3, 3, -4];
		expect(divergences(pv, rsi, macd)).toEqual([
			{ kind: "bearish", on: "RSI" },
			{ kind: "bullish", on: "RSI" },
		]);
		// No divergence when the oscillator confirms, or is unknown.
		expect(divergences(pv, [null, 50, 30, 60, 25], [null, null, null, null, null])).toEqual([]);
		expect(divergences([piv("high", 1, 100)], rsi, macd)).toEqual([]);
	});
});

describe("fibonacci, pivots, VWAP and the dollar", () => {
	it("measures the retracement of the last swing", () => {
		const up = fibonacci([piv("low", 1, 100), piv("high", 2, 120)], 110);
		expect(up?.levels.map((l) => l.price)).toEqual([120 - 7.64, 110, 120 - 12.36]);
		expect(up?.retraced).toBeCloseTo(0.5, 9);
		const down = fibonacci([piv("high", 1, 120), piv("low", 2, 100)], 105);
		expect(down?.levels[0]?.price).toBeCloseTo(107.64, 9);
		expect(down?.retraced).toBeCloseTo(0.25, 9);
		expect(fibonacci([piv("low", 1, 100)], 1)).toBeNull();
	});

	it("computes classic pivots and today's volume-weighted price", () => {
		expect(pivotPoints(candle(0, 110, 90, 100))).toEqual({
			p: 100,
			r1: 110,
			s1: 90,
			r2: 120,
			s2: 80,
		});
		const day = Date.UTC(2026, 11, 15);
		const c = [
			candle(day - H, 200, 200, 200, 9),
			candle(day, 102, 98, 100, 1),
			candle(day + H, 112, 108, 110, 3),
		];
		expect(sessionVwap(c)).toBeCloseTo((100 + 3 * 110) / 4, 9);
		expect(sessionVwap([candle(day, 1, 1, 1, 0)])).toBeNull();
		expect(sessionVwap([])).toBeNull();
	});

	it("reads the dollar from EURUSD falling and USDJPY rising", () => {
		const series = (from: number, to: number) =>
			Array.from({ length: 25 }, (_, k) => candle(k * H, 0, 0, from + ((to - from) * k) / 24));
		const strong = usdStrength(series(1.1, 1.089), series(150, 151.5));
		expect(strong?.changePct).toBeCloseTo((1 + 1) / 2, 6);
		expect(usdStrength(series(1.1, 1.1), [])?.changePct).toBe(0);
		expect(usdStrength([], [])).toBeNull();
	});
});

describe("extrasLines", () => {
	it("writes one short line per reading", () => {
		const lines = extrasLines(
			{
				divergences: [
					{ kind: "bearish", on: "RSI" },
					{ kind: "bullish", on: "MACD" },
				],
				fib: fibonacci([piv("low", 1, 100), piv("high", 2, 120)], 110),
				pivots: pivotPoints(candle(0, 110, 90, 100)),
				vwap: 105,
				usd: { changePct: 0.4, hours: 24 },
			},
			108,
		);
		expect(lines[0]).toContain("دايفرجنس سلبي على RSI");
		expect(lines[1]).toContain("دايفرجنس إيجابي على MACD");
		expect(lines[2]).toContain("التصحيح الآن 50%");
		expect(lines[3]).toContain("فوق البيفوت");
		expect(lines[4]).toContain("المشترون مسيطرون");
		expect(lines[5]).toContain("الدولار يقوى (+0.40%");
		const other = extrasLines(
			{
				divergences: [],
				fib: fibonacci([piv("high", 1, 120), piv("low", 2, 100)], 105),
				pivots: pivotPoints(candle(0, 110, 90, 100)),
				vwap: 105,
				usd: { changePct: -0.3, hours: 24 },
			},
			95,
		);
		expect(other.join("\n")).toContain("هابطة");
		expect(other.join("\n")).toContain("تحت البيفوت");
		expect(other.join("\n")).toContain("البائعون مسيطرون");
		expect(other.join("\n")).toContain("يضعف");
		expect(
			extrasLines(
				{
					divergences: [],
					fib: null,
					pivots: null,
					vwap: null,
					usd: { changePct: 0.05, hours: 24 },
				},
				1,
			),
		).toEqual(["💵 الدولار مستقر (+0.05% في 24 ساعة): لا ضغط واضح منه"]);
	});
});
