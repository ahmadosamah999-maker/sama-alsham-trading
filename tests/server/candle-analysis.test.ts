import { describe, expect, it } from "vitest";
import type { Candle } from "../../src/core/types";
import {
	ASK_TF_AR,
	bigPictureLine,
	candleAnalysis,
	chaseWarning,
	driverLines,
	readCandle,
	readMarket,
	simpleAnalysis,
	summaryBox,
} from "../../src/server/candle-analysis";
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

/** The lines after the 🧭 summary box (it ends with a blank line after its note). */
const afterBox = (t: string) => {
	const lines = t.split("\n");
	const end = lines.findIndex((l) => l.startsWith("<i>الميل يصف السوق الآن"));
	return end < 0 ? lines : lines.slice(end + 2);
};

describe("candleAnalysis", () => {
	const up = pathCandles(legs([100, 130], 120), 15 * 60_000, Date.UTC(2026, 11, 15));
	const down = pathCandles(legs([130, 100], 120), 15 * 60_000, Date.UTC(2026, 11, 15));

	it("reads the last closed candle with its indicators, levels and a conclusion", () => {
		const text = candleAnalysis("15m", up);
		const body = afterBox(text);
		expect(text.split("\n")[0]).toBe("🧭 <b>الخلاصة · 15 دقيقة</b>");
		expect(body[0]).toBe("🔍 <b>التفاصيل الفنية</b> · ⏱ 15 دقيقة");
		expect(body[2]).toContain("🕯 <b>آخر شمعة 15 دقيقة مغلقة</b>");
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
		const lines = afterBox(text).slice(2);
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

describe("simple analysis (the timeframe buttons)", () => {
	const T = Date.UTC(2026, 11, 15);
	const M15 = 15 * 60_000;
	// Down with swings: a level above and below the price.
	const down = pathCandles(legs([140, 120, 130, 105, 112, 100, 104], 20), M15, T);
	const up = pathCandles(legs([100, 120, 110, 135, 128, 140, 136], 20), M15, T);
	const flat = pathCandles(
		Array.from({ length: 160 }, (_, i) => 100 + Math.sin(i / 3) * 2),
		M15,
		T,
	);

	it("gives the plain reading: price, direction, strength, control, levels, why", () => {
		const t = simpleAnalysis("15m", down);
		const lines = afterBox(t);
		expect(lines[0]).toBe("🥇 <b>تحليل الذهب GOLD</b> · ⏱ 15 دقيقة");
		expect(t).toContain("💰 السعر عند الإغلاق: <code>104.00</code>");
		expect(t).toMatch(/📊 الاتجاه: (🔴 هابط|⚪ عرضي)/);
		expect(t).toMatch(/📉 القوة: (قوي|متوسط|ضعيف) \(ADX \d+\)/);
		expect(t).toContain("⚖️ السيطرة:");
		expect(t).toContain("🎯 <b>أهم المستويات</b>");
		expect(t).toMatch(/🔍 <b>لماذا؟<\/b> .+: \d صاعدة · \d هابطة · \d محايدة من 6 مؤشرات/);
		expect(t).toContain("عدد المؤشرات المتفقة وحده لا يكفي");
		expect(t).toContain("🤖 <b>قرار النظام: ⏳ انتظار</b>");
		expect(t).toContain("📌 السبب:");
		expect(t).toContain("🔀 <b>السيناريوهان</b>");
		expect(t).toContain("يُلغى إذا");
		expect(t).toContain("⏳ صالح حتى إغلاق الشمعة التالية");
		expect(t).toContain("🔍 التفاصيل الفنية");
	});

	it("names the scenarios after the trend, and says when price is at new highs or lows", () => {
		const d = readMarket(pathCandles(legs([140, 100], 120), M15, T));
		expect(d?.dir).toBe("down");
		expect(d?.support).toBeNull();
		expect(d?.agreement).toMatch(/هبوطي/);
		expect(d?.control.side).toBe("down");
		const dt = simpleAnalysis("15m", pathCandles(legs([140, 100], 120), M15, T));
		expect(dt).toContain("1️⃣ <b>استمرار الهبوط</b>");
		expect(dt).toContain("لا قاع أدنى، السعر عند قيعان جديدة");
		expect(dt).toContain("قيعان جديدة (لا مستوى أقرب)");
		const ut = simpleAnalysis("15m", pathCandles(legs([100, 140], 120), M15, T));
		expect(ut).toContain("1️⃣ <b>استمرار الصعود</b>");
		expect(ut).toContain("📊 الاتجاه: 🟢 صاعد");
		expect(ut).toContain("لا قمة أعلى، السعر عند قمم جديدة");
		expect(readMarket(pathCandles(legs([100, 140], 120), M15, T))?.agreement).toMatch(/صعودي/);
		// A moment of the sideways path where the price sits between its averages.
		const n = Array.from({ length: 80 }, (_, k) => 80 + k).find(
			(k) => readMarket(flat.slice(0, k))?.dir === "flat",
		) as number;
		const ft = simpleAnalysis("15m", flat.slice(0, n));
		expect(ft).toContain("⚪ عرضي");
		expect(ft).toContain("1️⃣ <b>كسر للأعلى</b>");
		expect(ft).toContain("السعر يتحرك بشكل عرضي.");
		expect(simpleAnalysis("15m", up)).toContain("السيناريوهان");
	});

	it("shows the system's own signal as the decision, and its reason otherwise", () => {
		const sig = simpleAnalysis("15m", down, {}, { signal: { side: "short", stop: 108 } });
		expect(sig).toContain("🤖 <b>قرار النظام: 🔴 بيع (إشارة النظام التجريبية على هذا الفريم)</b>");
		expect(sig).toContain("📌 الوقف 108.00");
		expect(simpleAnalysis("15m", down, {}, { signal: { side: "long", stop: 99 } })).toContain(
			"🟢 شراء",
		);
		expect(simpleAnalysis("15m", down, {}, { reason: "لا يوجد ارتداد" })).toContain(
			"قواعد النظام: لا يوجد ارتداد",
		);
	});

	it("marks the open candle as not confirmed, and the analysis valid until it closes", () => {
		const last = down.at(-1) as Candle;
		const t = simpleAnalysis("15m", down, { price: 103.5, now: last.closeTime + 1 + 5 * 60_000 });
		expect(t).toContain("💰 السعر الآن: <code>103.50</code>");
		expect(t).toContain("الشمعة الحالية لم تُغلق بعد");
		expect(t).toContain("⏳ الشمعة الحالية مفتوحة: حركتها غير مؤكدة");
		const wide = [...down.slice(0, -1), { ...last, high: last.close + 30, low: last.close - 30 }];
		expect(simpleAnalysis("15m", wide)).toContain("التقلبات مرتفعة");
	});

	it("says when a trend is there but weak", () => {
		const path = syntheticCandles(600, 7, T);
		const k = Array.from({ length: 500 }, (_, i) => 100 + i).find((i) => {
			const m = readMarket(path.slice(0, i));
			return m !== null && m.dir !== "flat" && m.strength === "ضعيف";
		}) as number;
		const t = simpleAnalysis("1h", path.slice(0, k));
		expect(t).toContain("الاتجاه ضعيف.");
		expect(t).toContain("مبدئياً");
	});

	it("needs enough candles", () => {
		expect(simpleAnalysis("1h", down.slice(0, 30))).toContain("لا توجد شموع ساعة كافية");
		expect(readMarket([])).toBeNull();
	});
});

describe("lessons from the great traders: big picture, the day's driver, don't chase", () => {
	const D = 86_400_000;
	const T = Date.UTC(2026, 11, 15);
	const daily = (closes: number[]) => pathCandles(closes, D, T - closes.length * D);

	it("puts the price against its 200-day average (Paul Tudor Jones)", () => {
		expect(bigPictureLine(undefined, 100)).toBeNull();
		expect(bigPictureLine(daily(Array(150).fill(100)), 100)).toBeNull();
		const flat = daily(Array(220).fill(100));
		expect(bigPictureLine(flat, 110)).toBe(
			"🧭 الصورة الكبيرة: 🟢 السعر فوق متوسط 200 يوم (100.00، +10.0%): السوق الكبير صاعد.",
		);
		expect(bigPictureLine(flat, 95)).toContain("🔴 السعر تحت متوسط 200 يوم (100.00، -5.0%)");
	});

	it("says what the dollar and the big news do today (Soros, Druckenmiller)", () => {
		expect(driverLines({})).toEqual([]);
		expect(driverLines({ usd: { changePct: 0.4, hours: 24 } })[0]).toContain(
			"الدولار يقوى (+0.40% في 24 ساعة)",
		);
		expect(driverLines({ usd: { changePct: -0.3, hours: 24 } })[0]).toContain("الدولار يضعف");
		expect(driverLines({ usd: { changePct: 0.05, hours: 24 } })[0]).toContain("الدولار مستقر");
		const now = T;
		expect(driverLines({ now, events: [{ title: "CPI", at: now + 20 * 60_000 }] })[0]).toContain(
			"📅 خبر قوي بعد 20 دقيقة: CPI",
		);
		expect(
			driverLines({
				now,
				events: [
					{ title: "NFP", at: now - 1 },
					{ title: "FOMC", at: now + 5 * 3_600_000 },
				],
			})[0],
		).toContain("بعد 5 ساعة: FOMC");
		expect(driverLines({ events: [{ title: "CPI", at: now + 1 }] })).toEqual([]);
	});

	it("warns not to chase a move that ran 3 ATR in six candles without a pause (Livermore)", () => {
		const M = 15 * 60_000;
		const run = pathCandles([100, 101, 102, 103, 104, 105, 107], M, T);
		expect(chaseWarning(run, 2)).toContain("🏃 الحركة ممتدة: صعد 7.00$ (3.5 ATR)");
		const drop = pathCandles([107, 106, 105, 104, 103, 102, 100], M, T);
		expect(chaseWarning(drop, 2)).toContain("نزل 7.00$");
		const paused = pathCandles([100, 101, 102, 103, 106, 105.5, 107], M, T);
		expect(chaseWarning(paused, 2)).toBeNull();
		expect(chaseWarning(run, 3)).toBeNull();
		expect(chaseWarning(run.slice(0, 5), 1)).toBeNull();
		expect(chaseWarning(run, 0)).toBeNull();
	});

	it("shows these lines in the simple analysis and the technical details", () => {
		const M15 = 15 * 60_000;
		const c = pathCandles(legs([100, 140], 120), M15, T);
		const last = (c.at(-1) as Candle).close;
		const context = {
			daily: daily(Array(220).fill(120)),
			usd: { changePct: -0.3, hours: 24 },
			events: [{ title: "CPI", at: T + 200 * D }],
			now: T,
		};
		const s = simpleAnalysis("15m", c, {}, {}, context);
		expect(s).toContain("🧭 الصورة الكبيرة: 🟢");
		expect(s).toContain("💵 محرّك اليوم: الدولار يضعف");
		const atr = readMarket(c)?.atr as number;
		const steep = [
			...c.slice(0, -6),
			...pathCandles(
				Array.from({ length: 6 }, (_, k) => last + (k + 1) * atr),
				M15,
				(c.at(-6) as Candle).openTime,
			),
		];
		const chase = simpleAnalysis("15m", steep, {}, {}, {});
		expect(chase).toContain("🏃 الحركة ممتدة");
		expect(chase).toContain("الحركة ممتدة: الدخول الآن مطاردة متأخرة.");
		const d = candleAnalysis("15m", c, {}, context);
		expect(d).toContain("🧭 الصورة الكبيرة");
		expect(d).toContain("💵 محرّك اليوم");
	});
});

describe("🧭 the summary box", () => {
	const T = Date.UTC(2026, 11, 15);
	const M15 = 15 * 60_000;

	it("says up or down, the price that turns it and the next level, and the usual range", () => {
		const down = pathCandles(legs([140, 120, 130, 105, 112, 100, 104], 20), M15, T);
		const m = readMarket(down);
		const box = summaryBox("5m", down, 104, {}).join("\n");
		expect(box).toContain("🧭 <b>الخلاصة · 5 دقائق</b>");
		expect(box).toMatch(
			/(🔴 <b>السوق الآن: نازل<\/b>|⚪ <b>السوق الآن: عرضي<\/b>( · يميل لل(صعود|نزول))?|🟢 <b>السوق الآن: صاعد<\/b>) · قوة (قوية|متوسطة|ضعيفة)/,
		);
		expect(box).toContain(`📏 الشمعة القادمة غالباً بين ${(104 - (m?.atr as number)).toFixed(2)}`);
		expect(box).toMatch(/بقيت داخل هذا النطاق في \d+% من آخر \d+ شمعة/);
		expect(box).toContain("الميل يصف السوق الآن، ولا يضمن الشمعة القادمة.");
		expect(m?.resistance2 === null || (m?.resistance2 as number) > (m?.resistance as number)).toBe(
			true,
		);
	});

	it("puts the side of the trend first, and says when price is at new highs or lows", () => {
		const fall = pathCandles(legs([140, 100], 120), M15, T);
		const f = summaryBox("15m", fall, 100).join("\n");
		expect(f).toContain("🔴 <b>السوق الآن: نازل</b>");
		expect(f.indexOf("📉")).toBeLessThan(f.indexOf("📈"));
		expect(f).toContain("📉 السعر عند قيعان جديدة: النزول مستمر ما دام تحت");
		const rise = pathCandles(legs([100, 140], 120), M15, T);
		const r = summaryBox("15m", rise, 140).join("\n");
		expect(r).toContain("🟢 <b>السوق الآن: صاعد</b>");
		expect(r.indexOf("📈")).toBeLessThan(r.indexOf("📉"));
		expect(r).toContain("📈 السعر عند قمم جديدة");
		expect(summaryBox("15m", rise.slice(0, 20), 1)).toEqual([]);
		// Sideways, but most indicators lean one way: said so.
		const flat = pathCandles(
			Array.from({ length: 160 }, (_, i) => 100 + Math.sin(i / 3) * 2),
			M15,
			T,
		);
		const k = Array.from({ length: 80 }, (_, j) => 80 + j).find((j) => {
			const mm = readMarket(flat.slice(0, j));
			return mm?.dir === "flat" && mm.agreement.startsWith("ميل");
		});
		if (k !== undefined)
			expect(summaryBox("15m", flat.slice(0, k), 100).join("\n")).toMatch(
				/عرضي<\/b> · يميل لل(صعود|نزول)/,
			);
		const k2 = Array.from({ length: 80 }, (_, j) => 80 + j).find((j) => {
			const mm = readMarket(flat.slice(0, j));
			return mm?.dir === "flat" && !mm.agreement.startsWith("ميل");
		}) as number;
		expect(summaryBox("15m", flat.slice(0, k2), 100).join("\n")).toContain(
			"⚪ <b>السوق الآن: عرضي</b> ·",
		);
	});

	it("warns of big news within four hours and of a stretched move", () => {
		const rise = pathCandles(legs([100, 140], 120), M15, T);
		const now = T;
		const soon = summaryBox("15m", rise, 140, {
			now,
			events: [{ title: "CPI", at: now + 30 * 60_000 }],
		}).join("\n");
		expect(soon).toContain("⚠️ خبر قوي بعد 30 دقيقة: CPI");
		const later = summaryBox("15m", rise, 140, {
			now,
			events: [{ title: "NFP", at: now + 3 * 3_600_000 }],
		}).join("\n");
		expect(later).toContain("بعد 3 ساعة: NFP");
		expect(
			summaryBox("15m", rise, 140, {
				now,
				events: [{ title: "FOMC", at: now + 9 * 3_600_000 }],
			}).join("\n"),
		).not.toContain("FOMC");
		const atr = readMarket(rise)?.atr as number;
		const last = (rise.at(-1) as Candle).close;
		const steep = [
			...rise.slice(0, -6),
			...pathCandles(
				Array.from({ length: 6 }, (_, k) => last + (k + 1) * atr),
				M15,
				(rise.at(-6) as Candle).openTime,
			),
		];
		expect(summaryBox("15m", steep, last).join("\n")).toContain("⚠️ الحركة ممتدة: لا تطارد");
	});
});
