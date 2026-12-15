import { describe, expect, it } from "vitest";
import type { MarketReport } from "../../src/analysis/market-report";
import type { PatternView } from "../../src/analysis/setups";
import { patternLine, planOf, reportText } from "../../src/server/report";

const T = Date.UTC(2026, 11, 15, 12, 44, 59, 999);
const lvl = (price: number) => ({ price, strength: 1, touches: 3, source: "swings" as const });
const trend = (tf: "15m" | "1h", t: "up" | "down" | "range", strong = true) => ({
	tf,
	trend: t,
	strong,
	adx: 30,
});
const base = (patch: Partial<MarketReport> = {}): MarketReport => ({
	tf: "15m",
	at: T,
	price: 3706,
	atr: 6,
	trends: [trend("15m", "range"), trend("1h", "range", false)],
	bias: 0,
	structure: { structure: "range", lastHigh: null, lastLow: null, label: "عرضي" },
	levels: { above: [lvl(3712)], below: [lvl(3700)] },
	volatility: "normal",
	atrPercentile: 0.5,
	session: "london",
	events: [],
	...patch,
});
const forming = (
	side: "long" | "short",
	trigger: number,
	prior: PatternView["prior"] = null,
): PatternView => ({
	label: side === "long" ? "قاع مزدوج" : "قمة مزدوجة",
	family: "chart",
	side,
	stage: "forming",
	trigger,
	target: side === "long" ? 3730 : 3680,
	invalidation: 0,
	prior,
});

describe("planOf", () => {
	it("explains why there is no entry, in plain words", () => {
		expect(planOf(base()).reason).toContain("لا اتجاه واضح");
		expect(planOf(base({ volatility: "high" })).reason).toContain("التذبذب مرتفع");
		expect(planOf(base({ bias: -40, trends: [trend("15m", "up")] })).reason).toBe(
			"الفريمات متعارضة: 15 دقيقة صاعدة والفريمات الأكبر هابطة",
		);
		expect(planOf(base({ bias: 50, trends: [trend("15m", "up")] })).reason).toContain(
			"الاتجاه صاعد،",
		);
		expect(planOf(base({ trends: [trend("15m", "down")] })).reason).toContain("الاتجاه هابط،");
		expect(planOf(base({ trends: [] })).reason).toContain("لا اتجاه واضح");
	});

	it("says which closing price would make an entry: patterns first, else the nearest levels", () => {
		const p = planOf(
			base({
				patterns: [
					{ ...forming("long", 3711.75, [7, 4, 0.05]), stage: "completed" },
					forming("long", 3711.75, [7, 4, 0.05]),
					{ ...forming("short", 3699), target: null },
					forming("short", 3698),
					{ ...forming("long", 1), side: "neutral" },
				],
			}),
		);
		expect(p.scenarios).toEqual([
			"🟢 شراء إذا أغلقت شمعة 15 دقيقة فوق <code>3711.75</code> (قاع مزدوج) · الهدف 3730.00 · نجح تاريخياً 57%",
			"🔴 بيع إذا أغلقت شمعة 15 دقيقة تحت <code>3699.00</code> (قمة مزدوجة)",
		]);
		expect(planOf(base()).scenarios).toEqual([
			"🟢 شراء إذا أغلقت شمعة 15 دقيقة فوق المقاومة <code>3712.00</code>",
			"🔴 بيع إذا أغلقت شمعة 15 دقيقة تحت الدعم <code>3700.00</code>",
		]);
		// Levels too far away are no plan.
		expect(planOf(base({ levels: { above: [lvl(3800)], below: [lvl(3600)] } })).scenarios).toEqual(
			[],
		);
		expect(planOf(base({ levels: { above: [], below: [] } })).scenarios).toEqual([]);
	});

	it("gives a one-line reading of where the pressure is", () => {
		expect(planOf(base()).view).toContain("التذبذب بين 3700.00 و3712.00");
		expect(planOf(base({ levels: { above: [], below: [] } })).view).toBe(
			"الأرجح استمرار التذبذب حتى يُكسر أحد الطرفين بإغلاق واضح.",
		);
		const up = planOf(
			base({
				bias: 40,
				structure: { structure: "downtrend", lastHigh: null, lastLow: null, label: "" },
			}),
		);
		expect(up.view).toContain("الضغط للأعلى أقوى رغم القمم الهابطة");
		expect(planOf(base({ bias: 40 })).view).toBe(
			"الضغط للأعلى أقوى: الأفضل البحث عن شراء عند الارتداد، لا عن بيع.",
		);
		const down = planOf(
			base({
				bias: -40,
				structure: { structure: "uptrend", lastHigh: null, lastLow: null, label: "" },
			}),
		);
		expect(down.view).toContain("الضغط للأسفل أقوى رغم القيعان الصاعدة");
		expect(planOf(base({ bias: -40 })).view).not.toContain("رغم");
	});
});

describe("reportText", () => {
	it("starts with what to do, then the plan, the AI reading and folded details", () => {
		const text = reportText(base({ patterns: [forming("long", 3711.75, [7, 4, 0.05])] }));
		const lines = text.split("\n");
		expect(lines[0]).toBe("📊 <b>تحليل الذهب · 15 دقيقة · ⏸ لا دخول الآن</b>");
		expect(text).toContain("<b>السبب:</b>");
		expect(text).toContain("<b>متى ندخل؟</b>");
		expect(text).toContain("🤖 <b>قراءة الذكاء الاصطناعي:</b>");
		expect(text).toContain("<blockquote expandable>");
		expect(text).toContain("الدعم القريب: <code>3700.00</code>");
		const withNotes = reportText(base({ notes: ["💵 الدولار يقوى", "VWAP اليوم 3700"] }));
		expect(withNotes.split("<blockquote")[0]).toContain("💵 الدولار يقوى");
		expect(withNotes.split("<blockquote")[1]).toContain("VWAP اليوم 3700");
	});

	it("says when a signal went out, and lists news; no levels, no plan lines", () => {
		const text = reportText(
			base({
				levels: { above: [], below: [] },
				events: [{ at: T + 3_600_000, kind: "cpi", title: "CPI" }],
			}),
			true,
		);
		expect(text.split("\n")[0]).toContain("أُرسلت إشارة دخول");
		expect(text).not.toContain("السبب:");
		expect(text).not.toContain("متى ندخل");
		expect(text).toContain("⚠️ خبر قوي: CPI");
		expect(text).not.toContain("المقاومة القريبة");
	});

	it("writes one pattern per line with its stage, trigger, target and record", () => {
		expect(patternLine(forming("long", 3711.75, [7, 4, 0.05]))).toBe(
			"📈 قاع مزدوج · يتكوّن · كسر فوق <code>3711.75</code> · الهدف <code>3730.00</code> · تاريخياً 57% من 7 (+0.05R)",
		);
		expect(
			patternLine({ ...forming("short", 3699, [10, 3, -0.2]), stage: "completed", target: null }),
		).toBe("📉 قمة مزدوجة · <b>مكتمل</b> · تاريخياً 30% من 10 (-0.20R)");
		expect(
			patternLine({
				...forming("long", 1),
				side: "neutral",
				trigger: null,
				target: null,
				label: "دوجي",
			}),
		).toBe("◆ دوجي · يتكوّن");
	});
});
