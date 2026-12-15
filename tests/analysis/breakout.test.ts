import { describe, expect, it } from "vitest";
import { BREAKOUT, BREAKOUT_AR, breakoutAt } from "../../src/analysis/breakout";
import { breakoutSetup } from "../../src/analysis/setups";
import type { Candle } from "../../src/core/types";

const H = 3_600_000;
const DAY0 = Date.UTC(2026, 11, 14); // a Monday, 00:00 UTC
type Row = [o: number, h: number, l: number, c: number];
/** Hourly candles starting at `start`. */
const hours = (rows: Row[], start = DAY0): Candle[] =>
	rows.map(([open, high, low, close], k) => ({
		openTime: start + k * H,
		closeTime: start + (k + 1) * H - 1,
		open,
		high,
		low,
		close,
		volume: 1,
	}));
const atr = (n: number) => Array.from({ length: n }, () => 2 as number | null);
const quiet = (n: number): Row[] => Array.from({ length: n }, () => [100, 101, 99, 100]);
const day = (high: number, low: number): Candle => ({
	openTime: DAY0 - 86_400_000,
	closeTime: DAY0 - 1,
	open: 100,
	high,
	low,
	close: 100,
	volume: 1,
});

describe("breakoutAt", () => {
	it("A: a close beyond the last 20 hours, only in the daily trend's direction", () => {
		const up = hours([...quiet(21), [100, 103, 100, 102.5]]);
		expect(breakoutAt(up, atr(22), 21, true, null)).toEqual({ side: "long", rule: "donchian" });
		expect(breakoutAt(up, atr(22), 21, false, null)).toBeNull();
		const down = hours([...quiet(21), [100, 100, 97, 97.5]]);
		expect(breakoutAt(down, atr(22), 21, false, null)).toEqual({ side: "short", rule: "donchian" });
	});

	it("B: London breaks the Asia range (07:00-12:00 UTC), when the range is 0.5-3 ATR wide", () => {
		// Hours 00-06 range 99..102 (1.5 ATR); 07:00 candle closes at 102.5 -> closes 08:00.
		// The 20-hour Donchian is higher (the day before reached 106), so rule A stays quiet.
		const before: Row[] = [...quiet(19), [100, 106, 99, 100]];
		const asia: Row[] = Array.from({ length: 7 }, () => [100, 102, 99, 101]);
		const c = hours([...before, ...asia, [101, 103, 100.5, 102.5]], DAY0 - 20 * H);
		const i = c.length - 1;
		expect(breakoutAt(c, atr(c.length), i, true, null)).toEqual({ side: "long", rule: "london" });
		const cs = hours(
			[...before.map((r): Row => [r[0], r[1], 94, r[3]]), ...asia, [99.5, 100, 98, 98.5]],
			DAY0 - 20 * H,
		);
		expect(breakoutAt(cs, atr(cs.length), i, false, null)).toEqual({
			side: "short",
			rule: "london",
		});
		// Too wide a range (3+ ATR) is no setup.
		const wide = hours(
			[...before, ...asia.map((r): Row => [r[0], 109, 92, r[3]]), [101, 110, 100, 109.5]],
			DAY0 - 20 * H,
		);
		expect(breakoutAt(wide, atr(wide.length), i, true, null)?.rule).not.toBe("london");
	});

	it("C: the first close beyond yesterday's high or low", () => {
		const c = hours(
			[...quiet(19), [100, 106, 94, 100], [100, 101, 99, 100], [100, 101.8, 100, 101.6]],
			DAY0 - 6 * H,
		);
		expect(breakoutAt(c, atr(22), 21, true, day(101.5, 98))).toEqual({
			side: "long",
			rule: "prev_day",
		});
		const d = hours(
			[...quiet(19), [100, 106, 94, 100], [100, 101, 99, 100], [100, 100, 98, 98.4]],
			DAY0 - 6 * H,
		);
		expect(breakoutAt(d, atr(22), 21, false, day(103, 98.5))).toEqual({
			side: "short",
			rule: "prev_day",
		});
		expect(breakoutAt(d, atr(22), 21, true, day(103, 98.5))).toBeNull();
	});

	it("nothing without enough data or a known daily trend", () => {
		const c = hours(quiet(25));
		expect(breakoutAt(c, atr(25), 24, null, null)).toBeNull();
		expect(breakoutAt(c, atr(25), 5, true, null)).toBeNull();
		expect(breakoutAt(c, [], 24, true, null)).toBeNull();
		expect(breakoutAt(c, atr(25), 24, true, null)).toBeNull();
		expect(BREAKOUT_AR.london).toContain("لندن");
	});
});

describe("breakoutSetup", () => {
	it("builds the managed 🟡 signal: 1.5 ATR stop, 6R target, 48 candles, the research odds", () => {
		const c = hours([...quiet(21), [100, 103, 100, 102.5]]);
		const s = breakoutSetup(c, 21, { side: "long", rule: "donchian" }, 2, H, null);
		expect(s.send).toBe(true);
		expect(s.signal).toMatchObject({
			strategy: "breakout",
			tier: "yellow",
			stop: 99.5,
			target: 102.5 + 6 * 3,
			rr: 6,
			maxBars: 48,
			manage: { breakevenR: 1, trailAtr: 2 },
		});
		expect(s.signal.odds?.n).toBe(BREAKOUT.record[0]);
		expect(s.signal.odds?.p).toBeCloseTo(402 / 1517, 9);
		const short = breakoutSetup(c, 21, { side: "short", rule: "prev_day" }, 2, H, null);
		expect(short.signal.stop).toBe(105.5);
		expect(short.signal.reasons[1]).toContain("تحت");
	});
});
