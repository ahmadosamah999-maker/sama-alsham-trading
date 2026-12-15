import { describe, expect, it } from "vitest";
import type { JournalEntry } from "../../src/app/journal";
import type { BrokerQuote } from "../../src/data/source";
import {
	feedLine,
	HELP,
	handleCommand,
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
		expect(feedLine({ ...quote, at: T - 10 * 60_000 }, T)).toContain("مغلق");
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
