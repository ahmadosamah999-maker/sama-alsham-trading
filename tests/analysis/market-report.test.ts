import { describe, expect, it } from "vitest";
import { biasLabel, marketReport, sessionAt, trendOf } from "../../src/analysis/market-report";
import { legs, pathCandles } from "../fixtures/synthetic";

const M = 60_000;
const T0 = Date.UTC(2026, 11, 7);
const rising = (n: number, step: number, slope = 0.5) =>
	pathCandles(
		Array.from({ length: n }, (_, i) => 3600 + i * slope + (i % 3) * 0.4),
		step,
		T0,
	);
const falling = (n: number, step: number) =>
	pathCandles(
		Array.from({ length: n }, (_, i) => 3800 - i * 0.5 - (i % 3) * 0.4),
		step,
		T0,
	);
const flat = (n: number, step: number) =>
	pathCandles(
		Array.from({ length: n }, (_, i) => 3700 + (i % 2 ? 1 : -1)),
		step,
		T0,
	);

describe("trendOf", () => {
	it("reads up, down and range, and needs enough candles", () => {
		expect(trendOf("1h", rising(200, 60 * M))?.trend).toBe("up");
		expect(trendOf("1h", falling(200, 60 * M))?.trend).toBe("down");
		expect(trendOf("1h", flat(200, 60 * M))?.trend).toBe("range");
		expect(trendOf("1h", rising(30, 60 * M))).toBeNull();
		expect(trendOf("1h", rising(200, 60 * M))?.strong).toBe(true);
	});
});

describe("sessionAt", () => {
	it("maps hours to gold sessions by London and New York local time", () => {
		// Winter: London = UTC, New York = UTC-5.
		const at = (h: number) => sessionAt(Date.UTC(2026, 11, 15, h));
		expect([at(3), at(8), at(14), at(18), at(22), at(1)]).toEqual([
			"asia",
			"london",
			"overlap",
			"newyork",
			"late",
			"asia",
		]);
		// Summer moves them an hour earlier: London opens at 07:00 UTC, overlap from 12:00.
		const summer = (h: number) => sessionAt(Date.UTC(2026, 6, 15, h));
		expect([summer(7), summer(12), summer(21)]).toEqual(["london", "overlap", "late"]);
		expect(sessionAt(Date.UTC(2026, 11, 15, 7))).toBe("asia");
	});
});

describe("marketReport", () => {
	it("combines every timeframe into one bias, with levels, structure and volatility", () => {
		const swings = pathCandles(
			[
				...Array.from({ length: 40 }, (_, i) => 3600 + (i % 2) * 0.3),
				...legs([3600, 3640, 3620, 3660, 3640, 3680, 3665, 3700], 25),
			],
			60 * M,
			T0,
		);
		const r = marketReport(
			"15m",
			{
				"5m": rising(300, 5 * M),
				"15m": rising(300, 15 * M),
				"1h": swings,
				"4h": rising(200, 240 * M),
				"1d": rising(100, 1440 * M),
			},
			Date.UTC(2026, 11, 20),
		);
		expect(r).not.toBeNull();
		if (!r) return;
		expect(r.bias).toBeGreaterThan(60);
		expect(biasLabel(r.bias)).toBe("ميل صاعد قوي");
		expect(r.trends).toHaveLength(5);
		expect(r.levels.above.length + r.levels.below.length).toBeGreaterThan(0);
		expect(["calm", "normal", "high"]).toContain(r.volatility);
		expect(r.at).toBe((rising(300, 15 * M).at(-1) as { closeTime: number }).closeTime);
	});

	it("works with only its own timeframe, and refuses too little data", () => {
		const own = falling(300, 5 * M);
		const r = marketReport("5m", { "5m": own }, Date.UTC(2026, 11, 20));
		expect(r?.bias).toBeLessThan(0);
		expect(r?.trends.map((t) => t.tf)).toEqual(["5m"]);
		expect(marketReport("5m", { "5m": own.slice(0, 50) }, 0)).toBeNull();
		expect(marketReport("1h", {}, 0)).toBeNull();
		const neutral = marketReport("5m", { "5m": flat(300, 5 * M) }, Date.UTC(2026, 11, 20));
		expect(neutral?.bias).toBe(0);
	});

	it("falls back to its own volatility when the hourly series is too short", () => {
		const r = marketReport(
			"5m",
			{ "5m": rising(300, 5 * M), "1h": rising(10, 60 * M) },
			Date.UTC(2026, 11, 20),
		);
		expect(r?.atr).toBeGreaterThan(0);
	});

	it("labels every bias range", () => {
		expect([biasLabel(70), biasLabel(30), biasLabel(0), biasLabel(-30), biasLabel(-70)]).toEqual([
			"ميل صاعد قوي",
			"ميل صاعد",
			"محايد",
			"ميل هابط",
			"ميل هابط قوي",
		]);
	});
});
