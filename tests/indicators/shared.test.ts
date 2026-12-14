import { describe, expect, it } from "vitest";
import { at, smoothSeries } from "../../src/indicators/_shared";

describe("internal helpers", () => {
	it("at() refuses to read past the end instead of returning undefined", () => {
		expect(at([1, 2], 1)).toBe(2);
		expect(() => at([1, 2], 2)).toThrow(RangeError);
	});

	it("smoothSeries waits for `period` consecutive values after leading nulls", () => {
		expect(smoothSeries([null, 2, null, 4, 6, 8], 2, 0.5)).toEqual([
			null,
			null,
			null,
			null,
			5,
			6.5,
		]);
	});

	it("smoothSeries refuses a hole in the middle of a started series", () => {
		expect(() => smoothSeries([1, 2, null, 3], 2, 0.5)).toThrow(RangeError);
	});
});
