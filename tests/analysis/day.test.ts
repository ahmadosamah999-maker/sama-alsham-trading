import { describe, expect, it } from "vitest";
import { dayLevels, dayReport, dayStartOf, dirOf, goldenAt, to30m } from "../../src/analysis/day";
import type { Candle } from "../../src/core/types";
import { bucketOf, DAY_OPEN, dayFixture, fiveMin, ramp } from "../fixtures/day";

const M5 = 5 * 60_000;

describe("day helpers", () => {
	it("starts today after the last closed daily candle, or at 00:00 UTC", () => {
		const { daily } = dayFixture();
		expect(dayStartOf(daily, DAY_OPEN + 3_600_000)).toBe(DAY_OPEN);
		expect(dayStartOf(daily, DAY_OPEN + 2 * 86_400_000)).toBe(
			DAY_OPEN + 2 * 86_400_000 - (DAY_OPEN % 86_400_000),
		);
		expect(dayStartOf([], Date.UTC(2026, 11, 15, 9))).toBe(Date.UTC(2026, 11, 15));
	});

	it("builds 30-minute candles from 15-minute ones", () => {
		const c15 = fiveMin([1, 2, 3, 4], Date.UTC(2026, 11, 15, 9)).map((c, k) => ({
			...c,
			openTime: Date.UTC(2026, 11, 15, 9) + k * 15 * 60_000,
			closeTime: Date.UTC(2026, 11, 15, 9) + (k + 1) * 15 * 60_000 - 1,
		}));
		const c30 = to30m(c15);
		expect(c30).toHaveLength(2);
		expect(c30[0]).toMatchObject({ open: 1, close: 2, high: 2.6, low: 0.4, volume: 20 });
		expect(c30[0]?.closeTime).toBe(Date.UTC(2026, 11, 15, 9, 30) - 1);
	});

	it("reads the direction of today's candles against today's range", () => {
		const up = fiveMin(ramp(100, 110, 12), 0);
		expect(dirOf(up, 20)).toBe("up");
		expect(dirOf(fiveMin(ramp(110, 100, 12), 0), 20)).toBe("down");
		expect(dirOf(fiveMin([100, 101, 100, 101], 0), 20)).toBe("flat");
		expect(dirOf(up.slice(0, 2), 20)).toBe("flat");
		expect(dirOf(up, 0)).toBe("flat");
	});

	it("finds today's swing levels and keeps the named ones when merging", () => {
		const c = fiveMin([100, 102, 104, 102, 100, 98, 96, 98, 100, 101, 100], 0);
		const levels = dayLevels(c, 0.5);
		expect(levels.map((l) => l.kind)).toContain("open");
		expect(levels.find((l) => l.kind === "high")?.price).toBeCloseTo(104.6, 9);
		expect(levels.find((l) => l.kind === "low")?.price).toBeCloseTo(95.4, 9);
		// The swing high at 104.6 is the day's high: one level, named "high".
		expect(levels.filter((l) => Math.abs(l.price - 104.6) < 0.01)).toHaveLength(1);
		expect(dayLevels([], 1)).toEqual([]);
		// Explicit swings (a high above the two candles on each side) between the extremes.
		const k = (h: number, l: number, t: number): Candle => ({
			openTime: t,
			closeTime: t + 1,
			open: (h + l) / 2,
			high: h,
			low: l,
			close: (h + l) / 2,
			volume: 1,
		});
		const sw = [
			k(101, 99, 0),
			k(102, 100, 1),
			k(105, 103, 2),
			k(102, 100, 3),
			k(101, 99, 4),
			k(100, 97, 5),
			k(101, 98, 6),
			k(110, 108, 7),
			k(101, 99, 8),
			k(102, 100, 9),
		];
		const lv = dayLevels(sw, 0.5).map((l) => `${l.kind}:${l.price}`);
		expect(lv).toContain("swing:105");
		expect(lv).toContain("low:97");
		// Merging a swing into a nearby named level keeps the named one.
		expect(dayLevels(sw, 6).some((l) => l.kind === "high")).toBe(true);
	});
});

describe("dayReport", () => {
	const f = dayFixture();
	const now = (f.c5.at(-1) as Candle).closeTime + 1;
	const d = dayReport({ now, daily: f.daily, c5: f.c5, c15: f.c15, c1h: f.c1h });

	it("tells the day: open, high, low, where the price is, its story and direction", () => {
		expect(d).not.toBeNull();
		if (!d) return;
		expect(d.dayStart).toBe(DAY_OPEN);
		expect(d.open).toBe((f.c5[300] as Candle).open);
		expect(d.high).toBeCloseTo(3712.6, 6);
		expect(d.low).toBeCloseTo(3675.4, 6);
		expect(d.highAt).toBeLessThan(d.lowAt);
		expect(d.price).toBeCloseTo(3682, 6);
		expect(d.position).toBeLessThan(0.25);
		expect(d.changePct).toBeLessThan(0);
		expect(d.readings.map((r) => r.tf)).toEqual(["5m", "15m", "30m", "1h"]);
		expect(d.readings.find((r) => r.tf === "1h")?.dir).toBe("down");
		expect(d.bias).toBe("down");
		expect(d.resistances[0]).toBeGreaterThan(d.price);
		for (const r of d.readings) {
			expect(r.rsi).not.toBeNull();
			expect(r.atr).not.toBeNull();
		}
	});

	it("waits for six candles of the day", () => {
		expect(
			dayReport({
				now: DAY_OPEN + 10 * M5,
				daily: f.daily,
				c5: f.c5.slice(0, 303),
				c15: [],
				c1h: [],
			}),
		).toBeNull();
	});

	it("reads an up day and a flat day", () => {
		const up = fiveMin(
			[...Array.from({ length: 300 }, () => 3700), ...ramp(3700, 3730, 60)],
			DAY_OPEN - 300 * M5,
		);
		const r = dayReport({
			now: (up.at(-1) as Candle).closeTime + 1,
			daily: f.daily,
			c5: up,
			c15: bucketOf(up, (15 * M5) / 5),
			c1h: bucketOf(up, 12 * M5),
		});
		expect(r?.bias).toBe("up");
		const flat = fiveMin(
			[
				...Array.from({ length: 300 }, () => 3700),
				...Array.from({ length: 30 }, (_, k) => 3700 + (k % 2)),
			],
			DAY_OPEN - 300 * M5,
		);
		expect(
			dayReport({
				now: (flat.at(-1) as Candle).closeTime + 1,
				daily: f.daily,
				c5: flat,
				c15: flat,
				c1h: flat,
			})?.bias,
		).toBe("flat");
	});
});

describe("goldenAt", () => {
	const f = dayFixture();
	const base = (patch: (c: Candle[]) => Candle[]) => {
		const c5 = patch([...f.c5]);
		const now = (c5.at(-1) as Candle).closeTime + 1;
		const d = dayReport({ now, daily: f.daily, c5, c15: f.c15, c1h: f.c1h });
		return { d: d as NonNullable<typeof d>, today: c5.filter((c) => c.openTime >= DAY_OPEN) };
	};
	const last = (c: Candle[], o: number, h: number, l: number, cl: number) => {
		const t = c.at(-1) as Candle;
		c[c.length - 1] = { ...t, open: o, high: h, low: l, close: cl };
		return c;
	};

	it("a second rejection of today's high is a sell; of today's low a buy", () => {
		const hi = base((c) => last(c, 3705, 3712.5, 3703.5, 3704));
		expect(goldenAt(hi.d, hi.today)).toMatchObject({ side: "short", kind: "reject_high" });
		const lo = base((c) => last(c, 3680.5, 3682, 3675.5, 3681));
		expect(goldenAt(lo.d, lo.today)).toMatchObject({ side: "long", kind: "reject_low" });
	});

	it("a strong close through today's open with the bigger timeframes", () => {
		const open = (f.c5[300] as Candle).open;
		const down = base((c) => {
			const p = c.at(-2) as Candle;
			c[c.length - 2] = { ...p, close: open + 1 };
			return last(c, open + 1, open + 1.5, open - 6, open - 5.5);
		});
		expect(goldenAt(down.d, down.today)).toMatchObject({ side: "short", kind: "break_open_down" });
	});

	it("a strong close up through today's open in an up day", () => {
		const up = fiveMin(
			[
				...Array.from({ length: 300 }, () => 3700),
				...ramp(3700, 3730, 40),
				...ramp(3730, 3698, 30),
			],
			DAY_OPEN - 300 * M5,
		);
		const c = [...up];
		const open = (c[300] as Candle).open;
		const p = c.at(-2) as Candle;
		c[c.length - 2] = { ...p, close: open - 1 };
		const t = c.at(-1) as Candle;
		c[c.length - 1] = { ...t, open: open - 1, high: open + 6, low: open - 1.5, close: open + 5.5 };
		const now = (c.at(-1) as Candle).closeTime + 1;
		const h1 = up.slice(0, 340);
		const d = dayReport({ now, daily: f.daily, c5: c, c15: h1, c1h: h1 });
		expect(
			goldenAt(
				d as NonNullable<typeof d>,
				c.filter((x) => x.openTime >= DAY_OPEN),
			),
		).toMatchObject({
			side: "long",
			kind: "break_open_up",
		});
	});

	it("nothing on an ordinary candle", () => {
		const plain = base((c) => c);
		expect(goldenAt(plain.d, plain.today)).toBeNull();
		expect(goldenAt(plain.d, [])).toBeNull();
	});
});
