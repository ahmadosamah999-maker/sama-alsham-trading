import { describe, expect, it } from "vitest";
import type { JournalEntry } from "../../src/app/journal";
import type { FetchLike } from "../../src/data/binance";
import { HELP, handleCommand, publicView, statusText } from "../../src/server/commands";
import {
	type BotState,
	EMPTY_STATE,
	mt4Platform,
	OFFSET_MAX_AGE_MS,
	resultText,
	signalText,
	sizeLine,
} from "../../src/server/runner";

const T = Date.UTC(2026, 11, 15, 12);
const price: FetchLike = async () => ({
	ok: true,
	status: 200,
	json: async () => ({ symbol: "XAUUSDT", price: "3700.50", time: T }),
});
const down: FetchLike = async () => {
	throw new Error("down");
};
const ctx = (state: BotState = EMPTY_STATE, fetchFn = price) => ({ state, now: T, fetchFn });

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
	it("sets the MT4 offset, accepting Arabic-style input", async () => {
		const r = await handleCommand("/offset −2,25", ctx());
		expect(r.settings).toEqual({ offset: -2.25, offsetAt: T, balance: null });
		expect(r.reply).toContain("-2.25");
		const plus = await handleCommand("/offset@SamaBot 1.5", ctx());
		expect(plus.reply).toContain("+1.50");
		for (const bad of ["/offset", "/offset abc", "/offset 500"]) {
			const b = await handleCommand(bad, ctx());
			expect(b.settings).toBe(EMPTY_STATE.settings);
			expect(b.reply).toContain("/offset -2.25");
		}
	});

	it("sets the balance as an exact decimal string", async () => {
		const r = await handleCommand("/balance 1250.50", ctx());
		expect(r.settings.balance).toBe("1250.50");
		for (const bad of ["/balance -5", "/balance 0", "/balance x", "/balance 99999999"]) {
			expect((await handleCommand(bad, ctx())).settings.balance).toBeNull();
		}
	});

	it("shows the price, adjusted when an offset is set", async () => {
		expect((await handleCommand("/price", ctx())).reply).toContain("3700.50");
		const withOffset = { ...EMPTY_STATE, settings: { offset: -2, offsetAt: T, balance: null } };
		expect((await handleCommand("/price", ctx(withOffset))).reply).toContain("3698.50");
		expect((await handleCommand("/price", ctx(EMPTY_STATE, down))).reply).toContain("تعذّر");
	});

	it("answers /status and anything else with help", async () => {
		expect((await handleCommand("/status", ctx())).reply).toContain("حالة سما الشام");
		expect((await handleCommand("hello", ctx())).reply).toBe(HELP);
		expect((await handleCommand("/HELP", ctx())).reply).toBe(HELP);
	});
});

describe("statusText", () => {
	it("explains every timeframe and the user's settings", () => {
		const state: BotState = {
			...EMPTY_STATE,
			journal: [entry],
			settings: { offset: 1.25, offsetAt: T, balance: "500" },
			decisions: {
				"5m": { kind: "no_trade", reason: "لا يوجد ارتداد بعد", at: T - 1, close: 3700 },
				"15m": { kind: "signal", reason: "شراء", at: T - 1, close: 3700 },
				"1h": { kind: "bad_data", reason: "بيانات قديمة", at: T - 1, close: 3700 },
			},
		};
		const t = statusText(state, Date.UTC(2027, 0, 8, 6));
		expect(t).toContain("⏳ <b>5 دقائق</b>");
		expect(t).toContain("🟢 <b>15 دقيقة</b>");
		expect(t).toContain("⚠️ <b>ساعة</b>");
		expect(t).toContain("صفقات مفتوحة: 1");
		expect(t).toContain("الوظائف");
		expect(t).toContain("1.25");
		expect(t).toContain("500$");
		expect(t).toContain("تجريبية");
		const empty = statusText(EMPTY_STATE, Date.UTC(2027, 0, 20, 6));
		expect(empty).toContain("لم يُحلَّل بعد");
		expect(empty).toContain("غير مضبوط (/offset)");
		expect(empty).toContain("لا أخبار قوية");
	});
});

describe("publicView", () => {
	it("exposes signals and decisions, never secrets", () => {
		const v = publicView(
			{ ...EMPTY_STATE, journal: [entry], settings: { offset: 1, offsetAt: T, balance: "900" } },
			T,
			"now",
		);
		expect(v.journal[0]).toMatchObject({ id: "x", side: "long", status: "open" });
		const text = JSON.stringify(v);
		expect(text).not.toContain("900");
		expect(text).not.toContain("token");
	});
});

describe("MT4 prices and lot size in signals", () => {
	const fresh = { offset: -2, offsetAt: T, balance: "10000" };
	it("moves levels to the broker's prices and adds the lot", () => {
		const t = signalText(entry, "0.01", fresh, T);
		expect(t).toContain("3696.00 – 3700.00");
		expect(t).toContain("<code>3688.00</code>");
		expect(t).toContain("الفرق -2.00");
		expect(t).toMatch(/حجم الصفقة: 0\.\d\d لوت/);
		expect(signalText(entry, null, { ...fresh, offset: 1.5 }, T)).toContain("الفرق +1.50");
	});

	it("falls back to Binance prices when the offset is missing or stale", () => {
		expect(
			mt4Platform({ offset: 1, offsetAt: T, balance: null }, T + OFFSET_MAX_AGE_MS + 1),
		).toBeNull();
		const t = signalText(entry, "0.01", { offset: null, offsetAt: 0, balance: null }, T);
		expect(t).toContain("3698.00 – 3702.00");
		expect(t).toContain("أرسل /offset");
		expect(t).toContain("أرسل /balance");
	});

	it("refuses to size a trade the balance cannot carry", () => {
		expect(sizeLine(entry, { offset: null, offsetAt: 0, balance: "10" }, T)).toContain("لا تدخل");
		expect(
			sizeLine(
				{ ...entry, signal: { ...entry.signal, stop: 3710 } },
				{ offset: null, offsetAt: 0, balance: "10000" },
				T,
			),
		).toContain("تعذّر");
	});
});

describe("detailed results", () => {
	const fill = {
		entryTime: T,
		entryPrice: 3700.175,
		exitBarOpen: T + 600_000,
		exitTime: T + 900_000 - 1,
		exitPrice: 3720,
	};
	const done = (patch: Partial<JournalEntry>): JournalEntry => ({
		...entry,
		status: "win",
		r: 1.98,
		fill,
		...patch,
	});

	it("gives exact entry and exit prices and times, duration and dollars", () => {
		const t = resultText(done({}), { offset: -2, offsetAt: T, balance: "10000" }, T);
		expect(t).toContain("✅ <b>نتيجة إشارة الشراء</b>");
		expect(t).toContain("+1.98R");
		expect(t).toContain("الدخول: <code>3698.18</code>");
		expect(t).toContain("الخروج: <code>3718.00</code> · خلال الشمعة");
		expect(t).toMatch(/\d\d:\d\d:\d\d/);
		expect(t).toContain("المدة: 15 دقيقة");
		expect(t).toMatch(/النتيجة بحجم 0\.\d\d لوت: <b>\+\d+\.\d\d\$<\/b>/);
		expect(t).toContain("أسعار وسيطك");
	});

	it("handles losses, time exits, shorts and missing settings", () => {
		const loss = resultText(
			done({ status: "loss", r: -1.05, fill: { ...fill, exitPrice: 3689.825 } }),
			{ offset: null, offsetAt: 0, balance: "10000" },
			T,
		);
		expect(loss).toContain("❌");
		expect(loss).toMatch(/<b>−\d+\.\d\d\$<\/b>/);
		expect(loss).toContain("أسعار Binance");
		const expired = resultText(done({ status: "expired", r: 0.3 }), EMPTY_STATE.settings, T);
		expect(expired).toContain("⏱");
		expect(expired).toContain("(انتهاء المدة)");
		expect(expired).not.toContain("لوت");
		const short = resultText(done({ signal: { ...entry.signal, side: "short" } }));
		expect(short).toContain("البيع");
		expect(resultText({ ...entry, status: "win", r: null })).toContain("+0.00R");
		expect(resultText(entry)).toContain("أُلغيت");
	});

	it("puts the send time to the second in the signal", () => {
		expect(signalText(entry, "0.01", EMPTY_STATE.settings, T)).toMatch(
			/أُرسلت الرسالة: .*\d\d:\d\d:\d\d/,
		);
	});
});
