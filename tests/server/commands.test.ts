import { describe, expect, it } from "vitest";
import type { JournalEntry } from "../../src/app/journal";
import type { BrokerQuote } from "../../src/data/source";
import {
	BUTTONS,
	calcText,
	feedLine,
	HELP,
	handleCommand,
	KEYBOARD,
	MENU,
	priceText,
	publicView,
	statusText,
} from "../../src/server/commands";
import { type BotState, EMPTY_STATE } from "../../src/server/runner";

const T = Date.UTC(2026, 11, 15, 12);
const quote: BrokerQuote = { symbol: "XAUUSD", bid: 3667.22, ask: 3667.5, digits: 2, at: T - 5000 };
const ctx = (state: BotState = EMPTY_STATE, q: BrokerQuote | null = quote) => ({
	state,
	now: T,
	quote: q,
});

const entry: JournalEntry = {
	id: "x",
	signal: {
		strategy: "trend_pullback",
		strategyVersion: "1.0.0",
		side: "long",
		index: 0,
		issuedAt: T - 1,
		reference: 3700,
		entryZone: [3698, 3702],
		stop: 3690,
		target: 3720,
		rr: 2,
		atr: 5,
		regime: "strong_uptrend",
		reasons: ["سبب"],
		expiresAt: T + 3_600_000,
	},
	seenAt: T,
	status: "open",
	r: null,
	note: "",
};

describe("handleCommand", () => {
	it("sets the balance as an exact decimal string", () => {
		const r = handleCommand("/balance 1250,50", ctx());
		expect(r.settings.balance).toBe("1250.50");
		expect(r.reply).toContain("1250.50$");
		for (const bad of ["/balance -5", "/balance 0", "/balance x", "/balance 99999999"]) {
			expect(handleCommand(bad, ctx()).settings.balance).toBeNull();
		}
	});

	it("explains that /offset is no longer needed", () => {
		const r = handleCommand("/offset -2.25", ctx());
		expect(r.reply).toContain("لم يعد");
		expect(r.settings).toBe(EMPTY_STATE.settings);
	});

	it("shows the broker price, status and help", () => {
		expect(handleCommand("/price@SamaBot", ctx()).reply).toContain("3667.22");
		expect(handleCommand("/status", ctx()).reply).toContain("حالة سما الشام");
		expect(handleCommand("hello", ctx()).reply).toBe(HELP);
		expect(handleCommand("/HELP", ctx()).reply).toBe(HELP);
	});
});

describe("feed and price lines", () => {
	it("says whether the broker feed is live, stale or never set up", () => {
		expect(feedLine(quote, T)).toContain("🟢");
		expect(feedLine({ ...quote, at: T - 10 * 60_000 }, T)).toContain("MT4 لا يرسل شيئاً");
		expect(feedLine(null, T)).toContain("SamaFeed");
		const p = priceText(quote, T);
		expect(p).toContain("<code>3667.22</code>");
		expect(p).toContain("<code>3667.50</code>");
		expect(p).toContain("0.28$");
		expect(priceText(null, T)).toContain("SamaFeed");
	});
});

describe("statusText", () => {
	it("explains every timeframe, the feed and the user's balance", () => {
		const state: BotState = {
			...EMPTY_STATE,
			journal: [entry],
			settings: { balance: "500" },
			decisions: {
				"5m": { kind: "no_trade", reason: "لا يوجد ارتداد بعد", at: T - 1, close: 3700 },
				"15m": { kind: "signal", reason: "شراء", at: T - 1, close: 3700 },
				"1h": { kind: "bad_data", reason: "بيانات قديمة", at: T - 1, close: 3700 },
			},
		};
		const t = statusText(state, Date.UTC(2027, 0, 8, 6), null);
		expect(t).toContain("⏳ <b>5 دقائق</b>");
		expect(t).toContain("🟢 <b>15 دقيقة</b>");
		expect(t).toContain("⚠️ <b>ساعة</b>");
		expect(t).toContain("صفقات مفتوحة: 1");
		expect(t).toContain("الوظائف");
		expect(t).toContain("500$");
		expect(t).toContain("تجريبية");
		const empty = statusText(EMPTY_STATE, Date.UTC(2027, 0, 20, 6), quote);
		expect(empty).toContain("لم يُحلَّل بعد");
		expect(empty).toContain("غير مضبوط (/balance)");
		expect(empty).toContain("لا أخبار قوية");
	});
});

describe("publicView", () => {
	it("exposes market data, signals and reports, never secrets or the balance", () => {
		const v = publicView(
			{ ...EMPTY_STATE, journal: [entry], settings: { balance: "987654" } },
			T,
			"now",
			quote,
		);
		expect(v.version).toBe(4);
		expect(v.quote).toBe(quote);
		expect(v.journal[0]).toMatchObject({ id: "x", side: "long", status: "open" });
		const text = JSON.stringify(v);
		expect(text).not.toContain("987654");
		expect(text).not.toContain("token");
		expect(v.journal[0]).toMatchObject({ tier: "green", grade: null, pattern: null, why: [] });
		const lost = publicView(
			{
				...EMPTY_STATE,
				journal: [
					{
						...entry,
						status: "loss",
						why: [{ key: "news", text: "خبر" }],
						signal: { ...entry.signal, tier: "yellow", grade: "B", pattern: "علم" },
					},
				],
			},
			T,
			"now",
			null,
		);
		expect(lost.journal[0]).toMatchObject({
			tier: "yellow",
			grade: "B",
			pattern: "علم",
			why: ["خبر"],
		});
	});
});

describe("/calc and /scan", () => {
	it("sizes a planned trade from the entry, stop, balance and risk, rounding the lot down", () => {
		const r = handleCommand("/calc 3697 3712 10000 1", ctx()).reply;
		// 1% of 10000 = 100$; (15$ stop + 0.28$ live spread) x 100 oz = 1528$ per lot -> 0.065 -> 0.06 lot.
		expect(r).toContain("بيع · الدخول 3697.00 · الوقف 3712.00");
		expect(r).toContain("الحجم: <b>0.06 لوت</b> (مخاطرة 1% من 10000$)");
		expect(r).toContain("الخسارة عند الوقف: <b>91.68$</b> (مع السبريد 0.28$)");
		expect(r).toContain("الربح عند 1R (3682.00): +88.32$");
		expect(r).toContain("الربح عند 2R (3667.00): +178.32$");
		// No live quote: a typical 0.35$ spread; a commission per lot adds to the loss.
		expect(handleCommand("/calc 3697 3712 10000 1", ctx(EMPTY_STATE, null)).reply).toContain(
			"0.35$",
		);
		expect(calcText(["3700", "3690", "10000", "1"], null, 0.3, 7)).toContain("<b>0.09 لوت</b>");
		expect(calcText(["3700", "3690", "10000", "1"], null, 0.3, 7)).toContain("والعمولة 7$ للوت");
		// The saved balance and the default 1% risk.
		const saved = { ...EMPTY_STATE, settings: { balance: "5000" } };
		expect(handleCommand("/calc 3700 3690", ctx(saved)).reply).toContain("شراء");
		expect(handleCommand("/calc 3700,5 3690 5000 0,5", ctx()).reply).toContain("0.02 لوت");
	});

	it("refuses what makes no sense, and explains how to use it", () => {
		expect(handleCommand("/calc", ctx()).reply).toContain("حاسبة اللوت");
		expect(handleCommand("/calc 3700 3700 1000", ctx()).reply).toContain("حاسبة اللوت");
		expect(handleCommand("/calc 3700 3690", ctx()).reply).toContain("حاسبة اللوت");
		expect(handleCommand("/calc 3700 3690 1000 25", ctx()).reply).toContain("لا تتجاوز 1%");
		expect(handleCommand("/calc 3700 3690 1000 1.5", ctx()).reply).toContain("لا تتجاوز 1%");
		expect(handleCommand("/calc 3700 abc 1000", ctx()).reply).toContain("حاسبة اللوت");
		expect(handleCommand("/calc 3700 3600 100 1", ctx()).reply).toContain("لا يكفي لأصغر حجم");
	});

	it("/scan replies with the latest day report, or says it is not ready", () => {
		expect(handleCommand("/scan", ctx()).reply).toContain("لا يوجد تحليل لليوم بعد");
		const report = {
			at: T - 1,
			price: 3682,
			dayStart: T - 3_600_000 * 10,
			open: 3704,
			high: 3712,
			highAt: T - 3_600_000 * 8,
			low: 3676,
			lowAt: T - 3_600_000,
			position: 0.17,
			changePct: -0.6,
			readings: [],
			resistances: [3690],
			supports: [3676],
			bias: "down" as const,
		};
		const r = handleCommand(
			"/scan",
			ctx({ ...EMPTY_STATE, day: { report, notes: ["💵 الدولار يقوى"] } }),
		).reply;
		expect(r).toContain("📊 <b>الذهب اليوم");
		expect(r).toContain("💵 الدولار يقوى");
		// The deep day and the council come as they are (HTML), not escaped.
		const vote = {
			ai: "trend" as const,
			tf: "4h" as const,
			dir: "up" as const,
			at: T - 60_000,
			start: T,
		};
		const deep = handleCommand(
			"/scan",
			ctx({
				...EMPTY_STATE,
				aiVotes: [vote],
				day: { report, notes: [], deep: ["", "🗺 <b>خريطة اليوم</b>"] },
			}),
		).reply;
		expect(deep).toContain("\n🗺 <b>خريطة اليوم</b>");
		expect(deep).toContain("👥 <b>المجلس</b>");
		expect(deep).not.toContain("&lt;b&gt;");
		expect(HELP).toContain("/calc");
		expect(HELP).toContain("/scan");
	});
});

describe("buttons", () => {
	it("turn a button or a timeframe command into a candle analysis request", () => {
		expect(handleCommand(BUTTONS["15m"], ctx())).toMatchObject({ analyze: "15m", reply: "" });
		// The timeframe asked is remembered for the details button.
		expect(handleCommand(BUTTONS["1h"], ctx()).settings.lastTf).toBe("1h");
		expect(handleCommand("/h4", ctx()).settings.lastTf).toBe("4h");
		expect(handleCommand(BUTTONS.detail, ctx())).toMatchObject({ analyze: "15m", detail: true });
		const asked = {
			...ctx(),
			state: { ...ctx().state, settings: { balance: null, lastTf: "4h" as const } },
		};
		expect(handleCommand("/detail", asked)).toMatchObject({ analyze: "4h", detail: true });
		expect(handleCommand(`  ${BUTTONS["1d"]} `, ctx()).analyze).toBe("1d");
		expect(handleCommand("/h4", ctx()).analyze).toBe("4h");
		expect(handleCommand("/m30@SamaBot", ctx()).analyze).toBe("30m");
		expect(handleCommand(BUTTONS.price, ctx()).reply).toContain("3667.22");
		expect(handleCommand(BUTTONS.calc, ctx()).reply).toContain("حاسبة اللوت");
		expect(handleCommand(BUTTONS.day, ctx()).reply).toContain("لا يوجد تحليل لليوم بعد");
		expect(handleCommand("/status", ctx()).analyze).toBeUndefined();
	});

	it("always stay under the chat, with the menu of commands", () => {
		expect(KEYBOARD.is_persistent).toBe(true);
		const shown = KEYBOARD.keyboard.flat().map((b) => b.text);
		expect(shown).toEqual([
			BUTTONS["5m"],
			BUTTONS["15m"],
			BUTTONS["1h"],
			BUTTONS.detail,
			BUTTONS.council,
			BUTTONS.more,
		]);
		expect(handleCommand(BUTTONS.groq, ctx())).toMatchObject({ ai: "groq" });
		expect(handleCommand("/gemini", ctx())).toMatchObject({ ai: "gemini" });
		expect(handleCommand(BUTTONS.gemini, ctx()).reply).toContain("✨ Gemini يقرأ كل الفريمات");
		// Labels of an older keyboard still answer.
		for (const old of [BUTTONS["30m"], BUTTONS["1d"], BUTTONS.day, BUTTONS.why])
			expect(shown).not.toContain(old);
		expect(handleCommand(BUTTONS.why, ctx()).reply).toContain("لماذا لا توجد إشارة");
		expect(handleCommand(BUTTONS.market, ctx()).reply).toContain("لا يوجد تحليل لليوم بعد");
		expect(handleCommand(BUTTONS.signals, ctx()).reply).toContain("🎯 <b>إشارات اليوم</b>");
		expect(MENU.map((m) => m.command)).toContain("detail");
		expect(MENU.map((m) => m.command)).toContain("m15");
	});
});
