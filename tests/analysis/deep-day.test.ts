import { describe, expect, it } from "vitest";
import {
	type DeepDay,
	dayKey,
	deepDay,
	deepDayLines,
	nyHour,
	pastDays,
	rateText,
} from "../../src/analysis/deep-day";
import type { Candle } from "../../src/core/types";

const H = 3_600_000;
const M5 = 300_000;
const bar = (openTime: number, o: number, h: number, l: number, c: number, step = H): Candle => ({
	openTime,
	closeTime: openTime + step - 1,
	open: o,
	high: h,
	low: l,
	close: c,
	volume: 0,
});
/** Broker day `k` (December: starts 22:00 UTC the evening before), 23 hourly bars. */
const dayStart = (k: number) => Date.UTC(2026, 10, 1, 22) + k * 24 * H;
/**
 * A day: Asia (first 5 hours, 22–03 UTC... until 08 UTC = 03 NY) trades 100–110, then the rest
 * reaches `hi`/`lo` and closes at `close`.
 */
function day(k: number, hi: number, lo: number, close: number): Candle[] {
	const t0 = dayStart(k);
	return Array.from({ length: 23 }, (_, i) => {
		const t = t0 + i * H;
		const asia = i < 10; // 22:00–07:59 UTC = 17:00–02:59 New York
		if (asia) return bar(t, 105, 110, 100, 105);
		if (i === 22) return bar(t, 105, 106, 104, close);
		return bar(t, 105, i === 12 ? hi : 106, i === 14 ? lo : 104, 105);
	});
}

describe("🗺 the deep day: counts from the broker's own days", () => {
	it("knows the broker's day and New York's hour", () => {
		expect(dayKey(dayStart(0))).toBe("2026-11-02");
		expect(dayKey(dayStart(0) + 22 * H + 55 * 60_000)).toBe("2026-11-02");
		expect(nyHour(Date.UTC(2026, 11, 21, 13))).toBe(8);
	});

	it("reads each past day: its range, the Asian range, and its breaks", () => {
		const h1 = [
			...day(0, 120, 95, 115),
			...day(1, 108, 90, 92),
			...day(2, 107, 101, 105).slice(0, 10),
		];
		const past = pastDays(h1, dayKey(dayStart(3)));
		expect(past.map((d) => d.key)).toEqual(["2026-11-02", "2026-11-03"]);
		expect(past[0]).toMatchObject({
			high: 120,
			low: 95,
			close: 115,
			asiaHigh: 110,
			asiaLow: 100,
			brokeAsiaUp: true,
			brokeAsiaDown: true,
		});
		expect(past[1]).toMatchObject({ brokeAsiaUp: false, brokeAsiaDown: true });
		// Today is never in the past; a day with only Asia bars is not complete.
		expect(pastDays(h1, dayKey(dayStart(1)))).toHaveLength(1);
		// Fewer than 18 hours (a holiday, a gap): left out.
		expect(pastDays(day(0, 120, 95, 115).slice(0, 17), "9999")).toHaveLength(0);
	});

	it("says what a count allows: no verdict under 30 days, an edge only outside the interval", () => {
		expect(rateText({ hits: 0, n: 0 })).toBe("لا أيام مشابهة بعد");
		expect(rateText({ hits: 5, n: 10 }, "y", "n")).toBe("50% من 10 يوماً (عينة صغيرة: لا حكم)");
		expect(rateText({ hits: 80, n: 100 })).toBe("80% من 100 يوماً");
		expect(rateText({ hits: 80, n: 100 }, "يصمد", "يفشل")).toBe("80% من 100 يوماً: يصمد");
		expect(rateText({ hits: 20, n: 100 }, "يصمد", "يفشل")).toBe("20% من 100 يوماً: يفشل");
		expect(rateText({ hits: 52, n: 100 }, "يصمد", "يفشل")).toBe("52% من 100 يوماً: لا أفضلية واضحة");
	});

	// Thirty past days: every one breaks the Asian high and closes above it; half break
	// yesterday's high.
	const history = Array.from({ length: 30 }, (_, k) =>
		day(k, k % 2 ? 125 : 115, k === 1 ? 97 : 99, 112),
	).flat();
	const todayAt = dayStart(30);
	/** Today on 5-minute bars: Asia (first 10 hours) 100–110, then `hi` and `lo`, ending at `last`. */
	const today = (hi: number, lo: number, last: number, hours = 12) =>
		Array.from({ length: hours * 12 }, (_, i) => {
			const t = todayAt + i * M5;
			if (i === hours * 12 - 1)
				return bar(t, 105, Math.max(last, 105), Math.min(last, 105), last, M5);
			if (i === 10) return bar(t, 105, 110, 104, 105, M5);
			if (i === 20) return bar(t, 105, 106, 100, 105, M5);
			if (i === 125) return bar(t, 105, hi, 104, 105, M5);
			if (i === 130) return bar(t, 105, 106, lo, 105, M5);
			return bar(t, 105, 106, 104, 105, M5);
		});

	it("maps today, its share of the usual range, the session, and the breaks", () => {
		expect(deepDay([], history, todayAt)).toBeNull();
		const t5 = today(130, 103, 120);
		const now = (t5.at(-1) as Candle).closeTime + 1;
		const d = deepDay(t5, history, now) as DeepDay;
		expect(d).toMatchObject({
			prevHigh: 125,
			prevLow: 99,
			asiaHigh: 110,
			asiaLow: 100,
			session: "london",
			days: 30,
		});
		expect(d.asiaBreak).toEqual({ up: true, down: false });
		expect(d.asiaUpHeld).toEqual({ hits: 30, n: 30 });
		expect(d.adr).toBeCloseTo(21, 5);
		expect(d.used).toBeCloseTo(30 / 21, 5);
		expect(d.prevUpHeld.n).toBe(15);
		// Above yesterday's high earlier, below it now.
		expect(d.sweep).toBe("up");
		const t = deepDayLines(d).join("\n");
		expect(t).toContain("• قمة أمس 125.00 (السعر تحتها بـ 5.00$)");
		expect(t).toContain("• قاع أمس 99.00 (السعر فوقه بـ 21.00$)");
		expect(t).toContain("• افتتاح اليوم 105.00 (السعر فوقه بـ 15.00$)");
		expect(t).toContain("• نطاق آسيا 100.00–110.00 (10.00$)");
		expect(t).toContain("<b>143%</b> ⚠️ معظم الحركة المعتادة تمّت");
		expect(t).toContain("🕐 <b>الجلسة الآن: لندن</b>");
		expect(t).toContain("↳ أغلق اليوم فوقها في 100% من 30 يوماً: الكسر يصمد غالباً");
		expect(t).toContain("• كُسرت قمة أمس. أغلق اليوم فوقها في 0% من 15 يوماً (عينة صغيرة: لا حكم)");
		expect(t).toContain("النسب من 30 يوماً");
	});

	it("warns of a possible liquidity sweep beyond yesterday's high or low", () => {
		const up = today(130, 103, 120);
		const backUp = [
			...up.slice(0, -1),
			bar((up.at(-1) as Candle).openTime, 121, 122, 118, 118, M5),
		];
		const prevHigh = 125;
		const sweptUp = deepDay(
			backUp.map((c) => (c.high > prevHigh ? c : c)),
			history,
			(backUp.at(-1) as Candle).closeTime + 1,
		) as DeepDay;
		expect(sweptUp.sweep).toBe("up");
		expect(deepDayLines(sweptUp).join("\n")).toContain("كُسرت قمة أمس ثم عاد السعر تحتها");
		const down = today(108, 95, 101);
		const d = deepDay(down, history, (down.at(-1) as Candle).closeTime + 1) as DeepDay;
		expect(d.sweep).toBe("down");
		const t = deepDayLines(d).join("\n");
		expect(t).toContain("كُسر قاع أمس ثم عاد السعر فوقه");
		expect(t).toContain("• كُسر قاع أمس. أغلق اليوم تحته في 0% من 1 يوماً");
		expect(t).toContain("🔴 كُسر قاع آسيا اليوم.");
	});

	it("follows the sessions, and stays quiet without history", () => {
		const asia = today(110, 100, 105, 3);
		const a = deepDay(asia, history, (asia.at(-1) as Candle).closeTime + 1) as DeepDay;
		expect(a.session).toBe("asia");
		expect(a.asiaBreak).toBeNull();
		const at = deepDayLines(a).join("\n");
		expect(at).toContain("• بعد آسيا كُسرت قمتها في 100% من 30 يوماً");
		expect(at).toContain("• اليوم داخل نطاق أمس حتى الآن.");
		const inside = today(109, 101, 105);
		const b = deepDay(inside, history, (inside.at(-1) as Candle).closeTime + 1) as DeepDay;
		expect(deepDayLines(b).join("\n")).toContain("ما زال داخل نطاق آسيا");
		expect(deepDay(inside, history, Date.UTC(2026, 11, 1, 15))?.session).toBe("newyork");
		expect(deepDay(inside, history, Date.UTC(2026, 11, 1, 21, 30))?.session).toBe("late");
		const none = deepDay(inside, [], (inside.at(-1) as Candle).closeTime + 1) as DeepDay;
		expect(none).toMatchObject({ prevHigh: null, used: null, adr: null, days: 0 });
		const nt = deepDayLines(none).join("\n");
		expect(nt).not.toContain("قمة أمس");
		expect(nt).toContain("لا أيام مشابهة بعد");
		const noAsia = deepDay(inside.slice(120), history, Date.UTC(2026, 11, 1, 10)) as DeepDay;
		expect(noAsia.asiaHigh).toBeNull();
		expect(deepDayLines(noAsia).join("\n")).not.toContain("نطاق آسيا");
	});
});

describe("🗺 the deep day survives the 5-minute runs", () => {
	it("keeps the last reading of the same day, and drops yesterday's", async () => {
		const { deepKept } = await import("../../src/server/runner");
		const report = { dayStart: 1 } as never;
		const prev = { report: { dayStart: 1 }, notes: [], deep: ["old"] } as never;
		expect(deepKept(["new"], report, prev)).toEqual({ deep: ["new"] });
		expect(deepKept(null, report, prev)).toEqual({ deep: ["old"] });
		expect(deepKept(null, { dayStart: 2 } as never, prev)).toEqual({});
		expect(deepKept(null, report, null)).toEqual({});
	});
});
