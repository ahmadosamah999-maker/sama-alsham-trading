import { describe, expect, it } from "vitest";
import { atr, bollinger, dmi, ema, macd, rma, rsi, sma, trueRange } from "../../src/indicators";

// Small inputs whose answers are worked out by hand, so the formulas themselves are checked,
// not only agreement with another library.

describe("sma", () => {
	it("averages each window", () => {
		expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
	});
	it("period 1 returns the input", () => {
		expect(sma([7, 8], 1)).toEqual([7, 8]);
	});
});

describe("ema", () => {
	it("seeds with the SMA, then applies alpha = 2/(n+1)", () => {
		// period 3 -> alpha 0.5; seed = (1+2+3)/3 = 2; then 0.5*4+0.5*2 = 3; then 0.5*5+0.5*3 = 4
		expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
	});
	it("is null when there are fewer values than the period", () => {
		expect(ema([1, 2], 3)).toEqual([null, null]);
	});
});

describe("rma (Wilder)", () => {
	it("uses alpha = 1/n", () => {
		// period 2 -> alpha 0.5; seed (2+4)/2 = 3; then 0.5*6 + 0.5*3 = 4.5
		expect(rma([2, 4, 6], 2)).toEqual([null, 3, 4.5]);
	});
});

describe("rsi", () => {
	it("is 100 when price only rises", () => {
		expect(rsi([1, 2, 3, 4, 5], 3).at(-1)).toBe(100);
	});
	it("is 0 when price only falls", () => {
		expect(rsi([5, 4, 3, 2, 1], 3).at(-1)).toBe(0);
	});
	it("is 50 on a completely flat market (deliberate, see source)", () => {
		expect(rsi([3, 3, 3, 3, 3], 3).at(-1)).toBe(50);
	});
	it("matches a hand calculation", () => {
		// changes: +2, -1, +1 ; period 2
		// gains [2,0,1] -> rma2: seed 1, then 0.5*1+0.5*1 = 1
		// losses [0,1,0] -> rma2: seed 0.5, then 0.25
		// rsi at last = 100 - 100/(1 + 1/0.25) = 80
		const out = rsi([10, 12, 11, 12], 2);
		expect(out[0]).toBeNull();
		expect(out[1]).toBeNull();
		expect(out[2]).toBeCloseTo(100 - 100 / (1 + 1 / 0.5), 12);
		expect(out[3]).toBeCloseTo(80, 12);
	});
	it("returns all nulls for fewer than two prices", () => {
		expect(rsi([5], 14)).toEqual([null]);
	});
});

describe("trueRange / atr", () => {
	const bars = [
		{ high: 10, low: 8, close: 9 },
		{ high: 12, low: 9, close: 11 }, // max(3, |12-9|=3, |9-9|=0) = 3
		{ high: 11, low: 7, close: 8 }, // max(4, |11-11|=0, |7-11|=4) = 4
		{ high: 15, low: 13, close: 14 }, // gap up: max(2, |15-8|=7, |13-8|=5) = 7
	];
	it("uses previous close for gaps", () => {
		expect(trueRange(bars)).toEqual([2, 3, 4, 7]);
	});
	it("atr is Wilder smoothing of the true range", () => {
		// period 2: seed (2+3)/2 = 2.5 ; 0.5*4+0.5*2.5 = 3.25 ; 0.5*7+0.5*3.25 = 5.125
		expect(atr(bars, 2)).toEqual([null, 2.5, 3.25, 5.125]);
	});
	it("rejects a bar whose high is below its low", () => {
		expect(() => trueRange([{ high: 1, low: 2, close: 1.5 }])).toThrow(RangeError);
	});
});

describe("bollinger", () => {
	it("uses population standard deviation", () => {
		// window [2,4,4,4,5,5,7,9]: mean 5, population sd 2
		const out = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
		expect(out.middle.at(-1)).toBe(5);
		expect(out.upper.at(-1)).toBe(9);
		expect(out.lower.at(-1)).toBe(1);
		expect(out.width.at(-1)).toBeCloseTo(8 / 5, 12);
	});
	it("width is null when the mean is zero", () => {
		expect(bollinger([0, 0], 2).width.at(-1)).toBeNull();
	});
	it("rejects a non-positive multiplier", () => {
		expect(() => bollinger([1, 2, 3], 2, 0)).toThrow(RangeError);
	});
});

describe("dmi / adx", () => {
	it("is zero on a market with no range at all", () => {
		const flat = Array.from({ length: 10 }, () => ({ high: 5, low: 5, close: 5 }));
		const out = dmi(flat, 3, 3);
		expect(out.plusDI.at(-1)).toBe(0);
		expect(out.minusDI.at(-1)).toBe(0);
		expect(out.adx.at(-1)).toBe(0);
	});
	it("is 100 for +DI and ADX on a perfect uptrend", () => {
		const up = Array.from({ length: 12 }, (_, i) => ({ high: 10 + i, low: 9 + i, close: 9.5 + i }));
		const out = dmi(up, 3, 3);
		expect(out.minusDI.at(-1)).toBe(0);
		expect(out.adx.at(-1)).toBeCloseTo(100, 12);
	});
	it("returns nulls for fewer than two bars", () => {
		expect(dmi([{ high: 2, low: 1, close: 1.5 }]).adx).toEqual([null]);
	});
});

describe("macd", () => {
	it("rejects fast >= slow", () => {
		expect(() => macd([1, 2, 3], 5, 5)).toThrow(RangeError);
	});
});

describe("input validation", () => {
	it("rejects bad periods", () => {
		expect(() => sma([1, 2], 0)).toThrow(RangeError);
		expect(() => ema([1, 2], 1.5)).toThrow(RangeError);
		expect(() => rsi([1, 2], -1)).toThrow(RangeError);
	});
	it("rejects NaN and Infinity", () => {
		expect(() => sma([1, Number.NaN, 3], 2)).toThrow(RangeError);
		expect(() => ema([1, Number.POSITIVE_INFINITY], 1)).toThrow(RangeError);
		expect(() => trueRange([{ high: Number.NaN, low: 1, close: 1 }])).toThrow(RangeError);
	});
});
