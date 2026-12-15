import { describe, expect, it } from "vitest";
import type { Candle } from "../../src/core/types";
import { ASK_TF_AR, candleAnalysis, readCandle } from "../../src/server/candle-analysis";
import { legs, pathCandles, syntheticCandles } from "../fixtures/synthetic";

const k = (open: number, high: number, low: number, close: number): Candle => ({
	openTime: 0,
	closeTime: 1,
	open,
	high,
	low,
	close,
	volume: 1,
});

describe("readCandle", () => {
	it("says who won the candle, in plain words", () => {
		expect(readCandle(k(100, 100, 100, 100), 1).side).toBe("balanced");
		expect(readCandle(k(100, 102, 98, 100.1), 1).text).toContain("تردد");
		expect(readCandle(k(100, 101, 94, 100.8), 2)).toMatchObject({ side: "buyers" });
		expect(readCandle(k(100, 106, 98.5, 99), 2).text).toContain("رفض للأعلى");
		expect(readCandle(k(100, 104.2, 99.8, 104), 2).text).toContain("صعود قوية");
		expect(readCandle(k(100, 101.4, 99.9, 101), 2).text).toContain("صعود عادية");
		expect(readCandle(k(104, 104.2, 99.8, 100), 2).text).toContain("هبوط قوية");
		expect(readCandle(k(101, 101.1, 99.6, 100), 2).text).toContain("هبوط عادية");
	});
});

describe("candleAnalysis", () => {
	const up = pathCandles(legs([100, 130], 120), 15 * 60_000, Date.UTC(2026, 11, 15));
	const down = pathCandles(legs([130, 100], 120), 15 * 60_000, Date.UTC(2026, 11, 15));

	it("reads the last closed candle with its indicators, levels and a conclusion", () => {
		const text = candleAnalysis("15m", up);
		expect(text.split("\n")[0]).toContain("🕯 <b>آخر شمعة 15 دقيقة مغلقة</b>");
		expect(text).toContain("🟢 خضراء");
		expect(text).toContain("الاتجاه 🟢 صاعد");
		expect(text).toContain("RSI");
		expect(text).toContain("MACD");
		expect(text).toContain("🟥 أقرب مقاومة: لا قمة أعلى");
		expect(text).toContain("💡 <b>الخلاصة:</b> الشمعة مع الاتجاه");
		expect(text).not.toContain("الحالية");
		const d = candleAnalysis("1h", down);
		expect(d).toContain("الاتجاه 🔴 هابط");
		expect(d).toMatch(/MACD 🟢|MACD 🔴/);
		expect(d).toContain("🟩 أقرب دعم: لا قاع أدنى");
	});

	it("starts with the candle open now: open, price, high and low so far, time passed and left", () => {
		const last = up.at(-1) as Candle;
		const start = last.closeTime + 1;
		// The hour opened at the last close; two 5-minute candles have closed since.
		const sub = [
			{
				...last,
				openTime: start,
				closeTime: start + 300_000 - 1,
				open: 130.1,
				high: 131.4,
				low: 129.6,
				close: 130.9,
			},
			{
				...last,
				openTime: start + 300_000,
				closeTime: start + 600_000 - 1,
				open: 130.9,
				high: 131,
				low: 129.2,
				close: 129.5,
			},
		];
		const text = candleAnalysis("15m", up, { price: 129.8, now: start + 11 * 60_000, sub });
		const lines = text.split("\n");
		expect(lines[0]).toContain("⏳ <b>شمعة 15 دقيقة الحالية</b>");
		expect(lines[0]).toContain("مضى 11 د وبقي 4 د");
		expect(lines[1]).toBe("الافتتاح 130.10 · السعر الآن <code>129.80</code>");
		expect(lines[2]).toBe("الأعلى حتى الآن 131.40 · الأقل حتى الآن 129.20");
		expect(lines[3]).toBe("🔴 هابطة حتى الآن (−0.30$)");
		// SamaFeed's open wins; without any, ≈ the last close.
		expect(candleAnalysis("15m", up, { forming: [start, 130.2], price: 131 })).toContain(
			"الافتتاح 130.20",
		);
		const approx = candleAnalysis("15m", up, { forming: [1, 1], price: 131 });
		expect(approx).toContain("الافتتاح ≈ 130.00");
		expect(approx).toContain("🟢 صاعدة حتى الآن (+1.00$)");
		expect(candleAnalysis("15m", up, { price: 130 })).toContain("⚪ بلا تغيير");
	});

	it("flags a candle against the trend, a flat market, and too few candles", () => {
		const c = [...up];
		const last = c.at(-1) as Candle;
		c[c.length - 1] = { ...last, open: 130, high: 130.5, low: 128.7, close: 128.9 };
		expect(candleAnalysis("5m", c)).toContain("الشمعة ضد الاتجاه");
		const flat = syntheticCandles(200, 4);
		expect(candleAnalysis("4h", flat)).toContain("💡");
		expect(candleAnalysis("1d", up.slice(0, 20))).toBe(
			`لا توجد شموع ${ASK_TF_AR["1d"]} كافية بعد للتحليل.`,
		);
	});
});
