import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import type { DayReport } from "../../src/analysis/day";
import type { Signal } from "../../src/analysis/decide";
import type { JournalEntry } from "../../src/app/journal";
import { feedDownText, handleCommand } from "../../src/server/commands";
import {
	boardText,
	CHECK_HELP,
	checkText,
	familyStats,
	type HeldSignal,
	heldReasonAr,
	ideaLines,
	ideaResultText,
	ideaText,
	keepHeld,
	lotOf,
	MAX_HELD,
	newsWithin,
	parseHeld,
	signalsText,
	verdict,
	weeklyDue,
	weeklyReport,
	whyText,
} from "../../src/server/insights";
import { type BotState, EMPTY_STATE } from "../../src/server/runner";

const HOUR = 3_600_000;
// Wednesday 2026-12-16 09:00 UTC = 12:00 Damascus.
const NOW = Date.UTC(2026, 11, 16, 9);

const held = (over: Partial<HeldSignal> = {}): HeldSignal => ({
	at: NOW - HOUR,
	tf: "15m",
	side: "long",
	tier: "green",
	price: 3670,
	why: "grade (score 1)",
	...over,
});

const report = (over: Partial<DayReport> = {}): DayReport => ({
	at: NOW - 60_000,
	price: 3670,
	dayStart: NOW - 9 * HOUR,
	open: 3660,
	high: 3680,
	highAt: NOW - 2 * HOUR,
	low: 3655,
	lowAt: NOW - 6 * HOUR,
	position: 0.6,
	changePct: 0.3,
	readings: [
		{ tf: "15m", dir: "up", rsi: 55, macd: "up", ema: 1 },
		{ tf: "1h", dir: "down", rsi: 48, macd: "down", ema: 0 },
	] as unknown as DayReport["readings"],
	resistances: [3685, 3700],
	supports: [3660, 3650],
	bias: "up",
	...over,
});

const state = (over: Partial<BotState> = {}): BotState => ({ ...EMPTY_STATE, ...over });

function entry(issuedAt: number, r: number | null, tier: Signal["tier"] = "green"): JournalEntry {
	const signal = {
		strategy: "trend_pullback",
		strategyVersion: "1.0.0",
		side: "long",
		index: 0,
		issuedAt: issuedAt - 1,
		reference: 100,
		entryZone: [99, 101],
		stop: 90,
		target: 120,
		rr: 2,
		atr: 10,
		regime: "strong_uptrend",
		reasons: [],
		expiresAt: issuedAt + HOUR,
		tier,
	} as Signal;
	const status = r === null ? "open" : r > 0 ? "win" : "loss";
	return { id: String(issuedAt), signal, seenAt: issuedAt, status, r, note: "" };
}

describe("held signals", () => {
	it("reads only well-formed held signals and keeps one week, bounded", () => {
		expect(parseHeld(null)).toEqual([]);
		expect(parseHeld([held(), { ...held(), side: "up" }, { ...held(), tf: "2m" }, 3])).toEqual([
			held(),
		]);
		const old = held({ at: NOW - 8 * 24 * HOUR });
		expect(keepHeld([old], [held()], NOW)).toEqual([held()]);
		const many = Array.from({ length: MAX_HELD + 5 }, (_, i) => held({ at: NOW - i }));
		expect(keepHeld([], many, NOW)).toHaveLength(MAX_HELD);
	});

	it("says every gate reason in plain Arabic", () => {
		expect(heldReasonAr("grade (score -1)")).toContain("درجة ضعيفة");
		expect(heldReasonAr("market closing or closed")).toContain("استراحته");
		expect(heldReasonAr("news CPI")).toBe("خبر قوي قريب: CPI");
		expect(heldReasonAr("shock")).toContain("حركة مفاجئة");
		for (const g of ["daily", "weekly", "drawdown"]) expect(heldReasonAr(g)).toContain("حماية");
		expect(heldReasonAr("الوقف قريب جداً")).toBe("الوقف قريب جداً");
	});
});

describe("/why", () => {
	it("lists today's held signals, newest first, with the reason", () => {
		const s = state({
			held: [
				held({ at: NOW - 30 * HOUR, why: "shock" }),
				held({ at: NOW - 2 * HOUR, side: "short", tier: "yellow" }),
				held({ at: NOW - HOUR, why: "news CPI", tier: "hot" }),
			],
			decisions: { "15m": { kind: "no_trade", reason: "لا اتجاه واضح", at: NOW, close: 3670 } },
		});
		const t = whyText(s, NOW);
		expect(t).toContain("وجد البرنامج اليوم 2 إشارة");
		expect(t).not.toContain("حركة مفاجئة");
		expect(t.indexOf("خبر قوي قريب")).toBeLessThan(t.indexOf("درجة ضعيفة"));
		expect(t).toContain("🔴 بيع عند 3670.00 (نمط)");
		expect(t).toContain("لا اتجاه واضح");
		const many = state({
			held: Array.from({ length: 12 }, (_, i) => held({ at: NOW - i * 60_000 })),
		});
		expect(whyText(many, NOW)).toContain("… و2 غيرها.");
	});

	it("says when the market gave nothing today", () => {
		expect(whyText(state(), NOW)).toContain("لم يجد البرنامج اليوم أي إشارة مرشحة");
	});
});

describe("/check", () => {
	it("explains how to use it, and refuses a stop or target on the wrong side", () => {
		expect(checkText([], state(), NOW, 0.3)).toBe(CHECK_HELP);
		expect(checkText(["hold", "3670", "3660"], state(), NOW, 0.3)).toBe(CHECK_HELP);
		expect(checkText(["شراء", "x", "3660"], state(), NOW, 0.3)).toBe(CHECK_HELP);
		expect(checkText(["شراء", "3670", "3660", "abc"], state(), NOW, 0.3)).toBe(CHECK_HELP);
		expect(checkText(["شراء", "3670", "3680"], state(), NOW, 0.3)).toContain(
			"الوقف في الجهة الخطأ",
		);
		expect(checkText(["sell", "3670", "3660"], state(), NOW, 0.3)).toContain(
			"الوقف في الجهة الخطأ",
		);
		expect(checkText(["buy", "3670", "3660", "3665"], state(), NOW, 0.3)).toContain(
			"الهدف في الجهة الخطأ",
		);
		expect(checkText(["بيع", "3670", "3680", "3690"], state(), NOW, 0.3)).toContain(
			"الهدف في الجهة الخطأ",
		);
	});

	it("passes a sound trade with the day's direction, room to the next level and a good reward", () => {
		const s = state({
			day: { report: report({ resistances: [3700] }), notes: [] },
			settings: { balance: "10000" },
		});
		const t = checkText(["شراء", "3670", "3660", "3695"], s, NOW, 0.3);
		expect(t).toContain("✅ مع اتجاه اليوم (صاعد).");
		expect(t).toContain("الفريمات معك: 1 من 2.");
		expect(t).toContain("أقرب مقاومة 3700.00، على بُعد 3.0R.");
		expect(t).toContain("العائد إلى المخاطرة بعد السبريد 2.40:1");
		// (10 + 0.3) x 100 = 1030$ a lot: 100$ -> 0.09 lot.
		expect(t).toContain("<b>0.09 لوت</b>");
		expect(t).toContain("🟢 لا موانع واضحة");
	});

	it("flags a trade against the day, into a level, with a tight stop, before news", () => {
		const s = state({
			day: { report: report({ bias: "down", resistances: [3670.3] }), notes: [] },
			settings: { balance: "50" },
		});
		const t = checkText(["buy", "3670", "3669.5", "3671"], s, NOW, 0.3);
		expect(t).toContain("❌ ضد اتجاه اليوم (هابط).");
		expect(t).toContain("قريب جداً: قد يرتد السعر");
		expect(t).toContain("الوقف قريب جداً");
		expect(t).toContain("❌ العائد إلى المخاطرة");
		expect(t).toContain("🔴 صفقة ضعيفة");
		expect(t).toContain("لا يكفي لأصغر حجم");
	});

	it("notes a pending order, a flat day, a level before the target, and missing data", () => {
		const s = state({ day: { report: report({ bias: "flat", supports: [3640] }), notes: [] } });
		const t = checkText(["sell", "3650", "3655", "3630"], s, NOW, 0.3);
		expect(t).toContain("هذا أمر معلّق");
		expect(t).toContain("اتجاه اليوم غير واضح");
		expect(t).toContain("⚪ أقرب دعم 3640.00، على بُعد 2.0R. يقع قبل هدفك.");
		expect(t).toContain("/balance 1000");
		const stale = state({ day: { report: report({ at: NOW - 3 * HOUR }), notes: [] } });
		const u = checkText(["sell", "3670", "3680"], stale, NOW, 0.3);
		expect(u).toContain("لا يوجد تحليل حديث");
		expect(u).toContain("⚪ صفقة ممكنة مع تحفّظ");
		const clear = state({ day: { report: report({ bias: "down", supports: [] }), notes: [] } });
		expect(checkText(["sell", "3670", "3680"], clear, NOW, 0.3)).toContain("لا مستوى قريب");
	});

	it("warns about news within two hours and an active loss guard", () => {
		// The US CPI of 2026-12-10 13:30 UTC is in the built-in calendar.
		const before = Date.UTC(2026, 11, 10, 12);
		const losses = [1, 2, 3].map((k) => ({ ...entry(before - k * HOUR, -1), r: -1 }));
		const s = state({ journal: losses });
		const t = checkText(["buy", "3670", "3660"], s, before, 0.3);
		expect(t).toContain("❌ خبر قوي خلال ساعتين: التضخم الأمريكي (CPI)");
		expect(t).toContain("❌ حماية الحساب");
	});

	it("is reached from the buttons and the commands", () => {
		const ctx = { state: state(), now: NOW, quote: null };
		expect(handleCommand("🧭 افحص صفقتي", ctx).reply).toBe(CHECK_HELP);
		expect(handleCommand("🔍 لماذا لا إشارة؟", ctx).reply).toContain("لماذا لا توجد إشارة");
		expect(handleCommand("/check buy 3670 3660", ctx).reply).toContain("فحص صفقتك");
	});
});

describe("lot size", () => {
	it("rounds down so the risk is never more than asked", () => {
		const { lots, perLot } = lotOf(new Decimal(3700), new Decimal(3690), new Decimal(100), 0.3, 7);
		expect(perLot.toNumber()).toBe(1037);
		expect(lots.toFixed(2)).toBe("0.09");
	});
});

describe("weekly report", () => {
	it("goes out on Saturday from 10:00 Damascus, once a week", () => {
		expect(weeklyDue(Date.UTC(2026, 11, 19, 6, 59))).toBeNull();
		expect(weeklyDue(Date.UTC(2026, 11, 19, 7))).toBe("week:2026-12-19");
		expect(weeklyDue(Date.UTC(2026, 11, 20, 7))).toBeNull();
		expect(weeklyDue(NOW)).toBeNull();
	});

	it("sums the week per family, the losses' causes, the held signals and the whole record", () => {
		const sat = Date.UTC(2026, 11, 19, 8);
		const s = state({
			journal: [
				entry(sat - 30 * 24 * HOUR, 2),
				entry(sat - 3 * 24 * HOUR, 2),
				entry(sat - 2 * 24 * HOUR, -1),
				{ ...entry(sat - 24 * HOUR, -1, "yellow"), why: [{ key: "tight_stop", text: "x" }] },
				entry(sat - HOUR, null, "hot"),
			],
			held: [
				held({ at: sat - HOUR, why: "news CPI" }),
				held({ at: sat - 2 * HOUR, why: "news NFP" }),
			],
			shadow: [
				entry(sat - 5 * HOUR, -1),
				entry(sat - 4 * HOUR, -1),
				entry(sat - 3 * HOUR, 1),
				entry(sat - HOUR, null),
			],
		});
		const t = weeklyReport(s, sat);
		expect(t).toContain("أرسل البرنامج 4 إشارة، وأُغلقت 3.");
		expect(t).toContain("النتيجة: <b>+0.00R</b>");
		expect(t).toContain("⭐ القواعد الأصلية: 2 إشارة · أُغلقت 2 · ربحت 1 · المجموع +1.00R");
		expect(t).toContain("🔥 مستويات اليوم: 1 إشارة · أُغلقت 0 · مفتوحة 1");
		expect(t).toContain("أكثر أسباب الخسارة");
		expect(t).toContain("أوقفت البوابة 2 إشارة مرشحة: خبر قوي قريب (2).");
		expect(t).toContain("منذ البداية: 4 صفقة مغلقة · المجموع +2.00R.");
		expect(t).toContain(
			"👻 لو أُرسلت الموقوفة: 3 صفقة أُغلقت · ربحت 1 · المجموع -1.00R (البوابة حمتك).",
		);
		const missed = weeklyReport({ ...s, shadow: [entry(sat - HOUR, 2)] }, sat);
		expect(missed).toContain("(البوابة فوّتت ربحاً)");
	});

	it("says plainly when the week was empty", () => {
		const t = weeklyReport(state(), NOW);
		expect(t).toContain("لا نتائج مغلقة هذا الأسبوع");
		expect(t).toContain("🔸 الأنماط: لا إشارات");
		expect(t).toContain("لم توقف البوابة أي إشارة");
		expect(t).toContain("منذ البداية: لا صفقات مغلقة بعد.");
		expect(t).toContain("👻 لا نتائج بعد للإشارات الموقوفة.");
	});
});

describe("🧪 practice idea messages", () => {
	const idea = (over: Partial<JournalEntry> = {}, sig: Partial<Signal> = {}): JournalEntry => ({
		id: "i1",
		signal: {
			strategy: "pattern",
			strategyVersion: "practice-move",
			side: "short",
			index: 0,
			issuedAt: NOW - 1,
			reference: 3669,
			entryZone: [3667, 3671],
			stop: 3681,
			target: 3651,
			rr: 1.5,
			atr: 12,
			regime: "unclear",
			reasons: [],
			expiresAt: NOW + 15 * 60_000,
			maxBars: 8,
			...sig,
		} as Signal,
		seenAt: NOW,
		status: "open",
		r: null,
		note: "3688.00|19.00",
		costs: { feeRate: 0, slippage: 0.15 },
		...over,
	});

	it("says what moved, where to enter, the stop, the target and the loss per 0.01 lot", () => {
		const t = ideaText(idea(), null);
		expect(t).toContain("🧪 <b>اقتراح تجريبي: 🔴 بيع</b> · حركة قوية");
		expect(t).toContain("الذهب نزل 19.00$ خلال ساعة (3688.00 ← 3669.00)");
		expect(t).toContain("الوقف <code>3681.00</code> (12.00$)");
		expect(t).toContain("خسارة ≈ 12.30$ عند الوقف، وربح ≈ 17.70$ عند الهدف");
		expect(t).toContain("للتجربة فقط");
		expect(t).not.toContain("خبر قوي");
		const ext = ideaText(
			idea(
				{ note: "3652.00|7.00", costs: undefined },
				{ strategyVersion: "practice-extreme", side: "long" },
			),
			"CPI",
		);
		expect(ext).toContain("ارتداد من طرف اليوم");
		expect(ext).toContain("لمس قاع اليوم (3652.00)");
		expect(ext).toContain("⚠️ خبر قوي قريب: CPI");
		expect(ideaText(idea({}, { side: "long" }), null)).toContain("الذهب صعد");
		expect(ideaText(idea({}, { strategyVersion: "practice-extreme" }), null)).toContain(
			"لمس قمة اليوم",
		);
	});

	it("reports each result in dollars per 0.01 lot", () => {
		const fill = (exitPrice: number) => ({
			entryTime: NOW,
			entryPrice: 3669,
			exitBarOpen: NOW,
			exitTime: NOW,
			exitPrice,
		});
		expect(ideaResultText(idea({ status: "win", r: 1.5, fill: fill(3651) }))).toContain(
			"✅ وصل الهدف: +18.00$ لكل 0.01 لوت (+1.50R)",
		);
		expect(ideaResultText(idea({ status: "loss", r: -1, fill: fill(3681) }))).toContain(
			"❌ ضرب الوقف: -12.00$",
		);
		expect(
			ideaResultText(idea({ status: "expired", r: 0.2, fill: fill(3666) }, { side: "long" })),
		).toContain("⏱ انتهت المدة: -3.00$");
		expect(ideaResultText(idea({ status: "cancelled" }))).toContain("لم يُدخل");
	});

	it("sums the week's ideas per kind", () => {
		const fill = (exitPrice: number) => ({
			entryTime: NOW,
			entryPrice: 3669,
			exitBarOpen: NOW,
			exitTime: NOW,
			exitPrice,
		});
		expect(ideaLines([], NOW - 1)).toEqual(["🧪 لا اقتراحات تجريبية هذا الأسبوع."]);
		const lines = ideaLines(
			[
				idea({ id: "a", status: "win", r: 1.5, fill: fill(3651) }),
				idea({ id: "b", status: "loss", r: -1, fill: fill(3681) }),
				idea({ id: "c", status: "expired", r: 0, fill: undefined }),
				idea({ id: "d" }, { strategyVersion: "practice-extreme" }),
			],
			NOW - 7 * 24 * HOUR,
		);
		expect(lines[0]).toBe("🧪 حركة قوية: 3 صفقة · ربحت 1 (33%) · +6.00$ لكل 0.01 لوت");
		expect(lines[1]).toBe("🧪 ارتداد من طرف اليوم: لا نتائج بعد");
		const long = ideaLines(
			[idea({ status: "win", r: 1, fill: fill(3681) }, { side: "long" })],
			NOW - HOUR,
		);
		expect(long[0]).toContain("+12.00$");
	});
});

describe("🩺 status button", () => {
	it("says plainly whether MT4 is connected, and for how long it has been down", () => {
		const q = (at: number) => ({ symbol: "XAUUSD", bid: 3655, ask: 3655.3, digits: 2, at });
		const press = (quote: ReturnType<typeof q> | null) =>
			handleCommand("🩺 الحالة", { state: state(), now: NOW, quote }).reply;
		expect(press(q(NOW - 5_000))).toContain("🟢 <b>MT4 متصل</b>: آخر سعر قبل 5 ثانية");
		expect(press(q(NOW - 30 * 60_000))).toContain("🔴 <b>MT4 لا يرسل شيئاً</b>");
		expect(press(q(NOW - 30 * 60_000))).toContain("(آخر سعر قبل 30 دقيقة)");
		expect(press(q(NOW - 170 * 60_000))).toContain("(آخر سعر قبل 2 ساعة و50 دقيقة)");
		expect(press(null)).toContain("🔴 لم تصل أي بيانات");
	});
});

describe("🎯 today's signals", () => {
	it("lists today's signals and ideas with their outcome, then what was held", () => {
		const today = state({
			journal: [entry(NOW - HOUR, 1.5), entry(NOW - 30 * HOUR, -1), entry(NOW - 2 * HOUR, null)],
			ideas: [{ ...entry(NOW - HOUR, -1), status: "loss" }],
			held: [held()],
		});
		const t = signalsText(today, NOW);
		expect(t).toContain("🎯 <b>إشارات اليوم</b>");
		expect(t).toContain("🟢 شراء 100.00 → ✅ ربحت (+1.50R)");
		expect(t).toContain("→ ⏳ مفتوحة");
		expect(t.match(/→ /g)).toHaveLength(3);
		expect(t).toContain("🧪 🟢 شراء 100.00 → ❌ خسرت (-1.00R)");
		expect(t).toContain("وجد البرنامج اليوم 1 إشارة");
		const empty = signalsText(state(), NOW);
		expect(empty).toContain("لا إشارات رسمية اليوم.");
		expect(empty).toContain("لا اقتراحات تجريبية اليوم.");
	});
});

describe("🧪 ideas on and off", () => {
	it("toggles the practice ideas, keeping the other settings", () => {
		const s0 = state({ settings: { balance: "100" } });
		const off = handleCommand("/ideas", { state: s0, now: NOW, quote: null });
		expect(off.settings).toEqual({ balance: "100", ideas: false });
		expect(off.reply).toContain("<b>موقوفة</b>");
		const on = handleCommand("/ideas", {
			state: state({ settings: off.settings }),
			now: NOW,
			quote: null,
		});
		expect(on.settings).toEqual({ balance: "100" });
		expect(on.reply).toContain("<b>تعمل</b>");
		expect(
			handleCommand("/status", { state: state({ settings: off.settings }), now: NOW, quote: null })
				.reply,
		).toContain("الاقتراحات التجريبية: موقوفة");
		expect(handleCommand("/status", { state: s0, now: NOW, quote: null }).reply).toContain(
			"الاقتراحات التجريبية: تعمل",
		);
	});
});

describe("📋 the performance board and its kill rule", () => {
	const rs = (values: number[], tier: Signal["tier"] = "yellow", note = "") =>
		values.map((r, k) => ({
			...entry(NOW - (values.length - k) * HOUR, r, tier),
			id: `${tier}${note}${k}`,
			note,
		}));

	it("measures each family: trades, mean with its 95% interval, PF and the worst fall", () => {
		const s = familyStats(rs([1, -1, 2, -1, -1, 1]));
		expect(s.n).toBe(6);
		expect(s.mean).toBeCloseTo(1 / 6);
		expect(s.pf).toBeCloseTo(4 / 3);
		expect(s.maxDD).toBe(2);
		expect(s.ci?.[0]).toBeLessThan(0);
		expect(familyStats([])).toMatchObject({ n: 0, mean: 0, ci: null, pf: null, maxDD: 0 });
		expect(familyStats(rs([1, 2])).pf).toBeNull();
		// Open trades do not count.
		expect(familyStats([...rs([1]), entry(NOW, null)]).n).toBe(1);
	});

	it("applies the rule written in advance", () => {
		const f = (n: number, mean: number, lo: number, hi: number) => ({
			n,
			mean,
			ci: [lo, hi] as const,
			pf: 1,
			maxDD: 0,
		});
		expect(verdict(f(10, -1, -2, 0))).toBe("⏳ عينة قليلة");
		expect(verdict(f(50, -0.3, -0.5, -0.1))).toContain("❌");
		expect(verdict(f(220, -0.02, -0.2, 0.15))).toContain("❌");
		expect(verdict(f(320, 0.15, 0.02, 0.28))).toContain("✅");
		expect(verdict(f(320, 0.05, -0.05, 0.15))).toBe("🔄 قيد القياس");
		expect(verdict(f(100, 0.1, -0.1, 0.3))).toBe("🔄 قيد القياس");
	});

	it("lists every family, sent, shadow, held and practice", () => {
		const many = Array.from({ length: 40 }, (_, k) => (k % 3 === 0 ? 1.5 : -1));
		const s = state({
			journal: rs([1, -1]),
			shadow: [
				...rs(many, "green", "shadow"),
				...rs([-1], "hot", "shadow"),
				...rs([1], "yellow", "grade (score 0)"),
			],
			ideas: [
				{
					...entry(NOW - HOUR, 1),
					signal: { ...entry(NOW, 1).signal, strategyVersion: "practice-extreme" },
				},
			],
		});
		const t = boardText(s);
		expect(t).toContain("<b>📨 🟡 الأنماط المرسلة</b>: 2 صفقة · متوسط +0.00R");
		expect(t).toContain("📨 🟢🔥 أُرسلت قبل الظل: لا صفقات مغلقة بعد");
		expect(t).toContain("<b>👻 🟢 القواعد الأصلية (ظل)</b>: 40 صفقة");
		expect(t).toContain("<b>👻 🔥 مستويات اليوم (ظل)</b>: 1 صفقة · متوسط -1.00R · PF 0.00");
		expect(t).toContain("<b>🚫 ما أوقفته البوابة</b>: 1 صفقة");
		expect(t).toContain("🧪 حركة قوية: لا صفقات مغلقة بعد");
		expect(t).toContain("<b>🧪 ارتداد من طرف اليوم</b>: 1 صفقة");
		expect(t).toContain("القاعدة مكتوبة مسبقاً");
		expect(handleCommand("/board", { state: s, now: NOW, quote: null }).reply).toBe(t);
		expect(weeklyReport(s, NOW)).toContain("📋 <b>لوحة أداء الإشارات</b>");
		expect(signalsText(s, NOW)).toContain("/board");
	});
});

describe("small helpers", () => {
	it("names the news ahead and the shadow reason", () => {
		// The US CPI of 2026-12-10 is at 13:30 UTC.
		expect(newsWithin(Date.UTC(2026, 11, 10, 12), 2 * HOUR)).toContain("CPI");
		expect(newsWithin(Date.UTC(2026, 11, 10, 10), 2 * HOUR)).toBeNull();
		expect(heldReasonAr("shadow")).toContain("تُقاس في الظل");
	});
});

describe("why the feed stopped", () => {
	it("says MT4 is not connected, or connected without prices, or sends nothing at all", () => {
		const since = NOW - 20 * 60_000;
		const st = (connected: boolean, age: number) => ({
			connected,
			idleSec: 900,
			seenAt: NOW - age,
		});
		expect(feedDownText(since, st(false, 30_000), NOW)).toContain(
			"MT4 مفتوح لكنه غير متصل بسيرفر الوسيط",
		);
		expect(feedDownText(since, st(true, 30_000), NOW)).toContain("MT4 متصل لكن لا تصل أسعار جديدة");
		expect(feedDownText(since, st(false, 10 * 60_000), NOW)).toContain("MT4 لا يرسل شيئاً");
		expect(feedDownText(since, null, NOW)).toContain("زر AutoTrading مطفأ");
		const q = { symbol: "XAUUSD", bid: 3655, ask: 3655.3, digits: 2, at: since };
		const t = handleCommand("/status", {
			state: state(),
			now: NOW,
			quote: q,
			feed: st(false, 30_000),
		}).reply;
		expect(t).toContain("غير متصل بسيرفر الوسيط");
		expect(t).toContain("(آخر سعر قبل 20 دقيقة)");
	});
});
