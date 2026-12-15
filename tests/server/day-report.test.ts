import { describe, expect, it } from "vitest";
import { type DayReport, dayReport, type TfReading } from "../../src/analysis/day";
import type { Candle } from "../../src/core/types";
import { adviceOf, dayText, storyOf } from "../../src/server/day-report";
import { dayFixture } from "../fixtures/day";

const f = dayFixture();
const d = dayReport({
	now: (f.c5.at(-1) as Candle).closeTime + 1,
	daily: f.daily,
	c5: f.c5,
	c15: f.c15,
	c1h: f.c1h,
}) as DayReport;

const reading = (tf: TfReading["tf"], patch: Partial<TfReading> = {}): TfReading => ({
	tf,
	dir: "flat",
	rsi: 50,
	macd: "flat",
	ema: 0,
	adx: 20,
	bb: 0.5,
	atr: 2,
	...patch,
});

describe("dayText", () => {
	it("tells the day in plain words, with the indicators, levels and a conclusion", () => {
		const text = dayText(d, ["VWAP اليوم 3690.00: السعر تحته (البائعون مسيطرون)"]);
		expect(text.split("\n")[0]).toMatch(
			/^📊 <b>الذهب اليوم · \d\d:\d\d · السعر <code>3682\.00<\/code><\/b>$/,
		);
		expect(text).toContain("🕯 شمعة اليوم: 🔴 حمراء");
		expect(text).toContain("السعر قرب قاع اليوم");
		expect(text).toContain("📖 <b>قصة اليوم:</b> صعد من الافتتاح");
		expect(text).toContain("🧭 <b>الاتجاه</b>");
		expect(text).toContain("📈 <b>المؤشرات</b>");
		expect(text).toContain("RSI: 5د");
		expect(text).toContain("MACD: 5د");
		expect(text).toContain("VWAP اليوم 3690.00");
		expect(text).toContain("🟥 مقاومات اليوم:");
		expect(text).toContain("💡 <b>الخلاصة:</b> اليوم هابط: لا شراء.");
		expect(text).toContain("⚠️ <b>احذر:</b> قاع اليوم");
	});

	it("writes the other story, new highs or lows, and the remaining indicator lines", () => {
		const up = {
			...d,
			highAt: d.lowAt + 1,
			price: d.open + 5,
			changePct: 0.1,
			position: 0.5,
			bias: "up" as const,
			resistances: [],
			supports: [],
			readings: [
				reading("5m", { ema: 1, bb: 0.9, rsi: null }),
				reading("15m", { ema: 1, bb: 0.9 }),
				reading("30m", { ema: -1 }),
				reading("1h", { adx: 30 }),
			],
		};
		expect(storyOf(up)).toContain("هبط من الافتتاح");
		expect(storyOf(up)).toContain("فوق الافتتاح");
		const text = dayText(up);
		expect(text).toContain("🕯 شمعة اليوم: 🟢 خضراء +0.10%");
		expect(text).toContain("في منتصف نطاق اليوم");
		expect(text).toContain("لا مقاومة فوق السعر اليوم (قمة جديدة)");
		expect(text).toContain("لا دعم تحت السعر اليوم (قاع جديد)");
		expect(text).toContain("EMA21/50: السعر فوقهما على 5د و15د");
		expect(text).toContain("EMA21/50: السعر تحتهما على 30د");
		expect(text).toContain("ADX 1س 30: اتجاه قوي");
		expect(text).toContain("Bollinger 15د: قرب الحد العلوي");
		expect(text).toContain("RSI: 5د —");
		expect(text).toContain("اليوم صاعد: لا بيع.");
		const low = dayText({
			...up,
			position: 0.9,
			readings: [reading("15m", { bb: 0.1, atr: null }), reading("1h", { adx: 12 })],
		});
		expect(low).toContain("قرب قمة اليوم");
		expect(low).toContain("Bollinger 15د: قرب الحد السفلي");
		expect(low).toContain("ADX 1س 12: اتجاه ضعيف");
		expect(dayText({ ...up, readings: [reading("15m", { bb: null })] })).not.toContain("Bollinger");
	});
});

describe("adviceOf", () => {
	const flat = { ...d, bias: "flat" as const, position: 0.5 };
	it("says what to wait for, and warns at the day's extremes and RSI extremes", () => {
		expect(adviceOf({ ...d, bias: "up", supports: [3700, 3695], position: 0.9 })).toEqual({
			advice: "اليوم صاعد: لا بيع. شراء عند تراجع إلى 3695.00–3700.00.",
			warn: `قمة اليوم ${d.high.toFixed(2)} قريبة: التراجع منها وارد، لا تشترِ في القمة.`,
		});
		expect(adviceOf({ ...d, bias: "down", resistances: [3690], position: 0.5 }).advice).toBe(
			"اليوم هابط: لا شراء. بيع عند ارتداد إلى 3690.00.",
		);
		expect(adviceOf({ ...d, bias: "down", resistances: [] }).advice).toBe("اليوم هابط: لا شراء.");
		expect(adviceOf({ ...flat, supports: [3700], resistances: [3710] }).advice).toContain(
			"بين 3700.00 و3710.00",
		);
		expect(adviceOf({ ...flat, supports: [] }).advice).toBe("متذبذب: انتظر اتجاهاً واضحاً.");
		expect(adviceOf({ ...flat, readings: [reading("15m", { rsi: 25 })] }).warn).toContain(
			"تشبع بيع",
		);
		expect(adviceOf({ ...flat, readings: [reading("15m", { rsi: 75 })] }).warn).toContain(
			"تشبع شراء",
		);
		expect(adviceOf({ ...flat, readings: [] }).warn).toBeNull();
	});
});
