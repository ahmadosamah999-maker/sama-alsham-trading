import { describe, expect, it } from "vitest";
import { PARAMS_V1 } from "../../src/analysis/params";
import type { JournalEntry } from "../../src/app/journal";
import { buildSnapshot } from "../../src/app/snapshot";
import type { Candle, Interval } from "../../src/core/types";
import type { BrokerQuote, MarketSource } from "../../src/data/source";
import {
	type BotState,
	brokerCosts,
	dailyReport,
	damascusDate,
	EMPTY_STATE,
	FALLBACK_SPREAD,
	FEED_DOWN_MS,
	lastClosedOpen,
	parseSettings,
	parseState,
	resultText,
	runOnce,
	signalText,
	sizeLine,
	WELCOME,
} from "../../src/server/runner";
import { syntheticCandles } from "../fixtures/synthetic";

const HOUR = 3_600_000;
const all = syntheticCandles(2000, 5, Date.UTC(2026, 10, 2));

/** First history length whose last closed hourly candle gives a signal. */
function findSignalEnd(): number {
	for (let n = 1600; n < all.length; n++) {
		const c = all.slice(0, n);
		const last = c.at(-1) as Candle;
		const s = buildSnapshot(c, "1h", PARAMS_V1, 0, last.closeTime + 1 + 60_000);
		if (s.decision.kind === "signal") return n;
	}
	throw new Error("no signal in fixture");
}

/** The test's clock, shared by the fake server so both agree on the time. */
let clockNow = 0;

/** Broker candles from the database: the same 1h series for every interval asked. */
function fakeSource(candles: () => Candle[], fail = false): MarketSource {
	const take = async (_tf: Interval, n: number) => {
		if (fail) throw new Error("database down");
		return candles().slice(-n);
	};
	return { kind: "broker", serverTime: async () => clockNow, history: take, latest: take };
}

const quoteAt = (at: number, spread = 0.3): BrokerQuote => ({
	symbol: "XAUUSD",
	bid: 4000,
	ask: 4000 + spread,
	digits: 2,
	at,
});

describe("helpers", () => {
	it("knows which candle has closed, with a grace period", () => {
		const t = Date.UTC(2026, 0, 1, 10);
		expect(lastClosedOpen(t + 3_000, HOUR)).toBe(t - 2 * HOUR);
		expect(lastClosedOpen(t + 6_000, HOUR)).toBe(t - HOUR);
	});

	it("formats the Damascus date", () => {
		expect(damascusDate(Date.UTC(2026, 0, 1, 22))).toBe("2026-01-02");
	});

	it("uses the broker's live spread for costs, and a safe default without one", () => {
		const t = Date.UTC(2026, 11, 15, 10);
		expect(brokerCosts(quoteAt(t, 0.2), t).slippage).toBeCloseTo(0.1, 10);
		expect(brokerCosts(quoteAt(t - HOUR, 0.2), t).slippage).toBe(FALLBACK_SPREAD / 2);
		expect(brokerCosts(null, t).slippage).toBe(FALLBACK_SPREAD / 2);
	});

	it("parses stored state and settings defensively", () => {
		expect(parseState(null)).toEqual(EMPTY_STATE);
		const s = parseState({
			lastBar: { "1h": 5, bad: "x" },
			sent: ["a", 3],
			lastDaily: "d",
			settings: { balance: "900" },
			decisions: {
				"1h": { kind: "no_trade", reason: "r", at: 1, close: 2 },
				"5m": { kind: "weird" },
				x: null,
			},
			reports: { "15m": { at: 1 }, bad: { at: "x" }, nul: null },
			feedDownSince: 7,
		});
		expect(s).toMatchObject({
			lastBar: { "1h": 5 },
			sent: ["a"],
			lastDaily: "d",
			settings: { balance: "900" },
			decisions: { "1h": { kind: "no_trade" } },
			feedDownSince: 7,
		});
		expect(Object.keys(s.reports)).toEqual(["15m"]);
		expect(parseState({ lastBar: null }).lastBar).toEqual({});
		expect(parseSettings({ balance: 5 })).toEqual({ balance: null });
		expect(parseSettings(null)).toEqual({ balance: null });
	});
});

describe("runOnce", () => {
	const n = findSignalEnd();
	const history = all.slice(0, n);
	const last = history.at(-1) as Candle;
	const now = last.closeTime + 1 + 2 * 60_000;

	it("sends a welcome once, then the signal with broker prices, then its result", async () => {
		const messages: string[] = [];
		let candles = history;
		let t = now;
		const deps = {
			source: fakeSource(() => candles),
			get quote() {
				return quoteAt(t);
			},
			now: () => (clockNow = t),
			send: async (m: string) => {
				messages.push(m);
				return true;
			},
			timeframes: ["1h"] as const,
		};
		const r1 = await runOnce(EMPTY_STATE, deps);
		expect(messages[0]).toBe(WELCOME);
		const sig = messages.find((m) => m.includes("سما الشام · ذهب"));
		expect(sig).toContain("سعر وسيطك في MT4");
		expect(sig).toContain("0.30$");
		expect(r1.state.journal).toHaveLength(1);
		expect(r1.state.journal[0]?.costs?.slippage).toBeCloseTo(0.15, 10);
		expect(r1.state.lastBar["1h"]).toBe(last.openTime);
		expect(r1.state.decisions["1h"]?.kind).toBe("signal");

		// Same minute again: nothing new is sent.
		const count = messages.length;
		const r2 = await runOnce(r1.state, deps);
		expect(messages.length).toBe(count);

		// 30 hours later the signal has resolved; its result is sent once.
		candles = all.slice(0, n + 30);
		t = (candles.at(-1) as Candle).closeTime + 1 + 2 * 60_000;
		const r3 = await runOnce(r2.state, deps);
		const entry = r3.state.journal[0];
		expect(entry?.status).not.toBe("open");
		expect(r3.state.sent).toContain(`res:${entry?.id}`);
	});

	it("writes a market report on new 15m/1h candles", async () => {
		const messages: string[] = [];
		const r = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:3"] },
			{
				source: fakeSource(() => history),
				quote: quoteAt(now),
				now: () => (clockNow = now),
				send: async (m) => {
					messages.push(m);
					return true;
				},
				timeframes: ["1h"],
			},
		);
		expect(r.state.reports["1h"]?.at).toBe(last.closeTime);
		expect(messages.some((m) => m.includes("📊 تحليل الذهب · فريم ساعة"))).toBe(true);
		expect(r.state.sent.some((k) => k.startsWith("rep:1h:"))).toBe(true);
	});

	it("waits for the newest candle instead of re-reading an old one", async () => {
		// The next candle closed 30 s ago but its batch has not arrived yet.
		const later = last.closeTime + 1 + HOUR + 30_000;
		const r = await runOnce(EMPTY_STATE, {
			source: fakeSource(() => history),
			quote: quoteAt(later),
			now: () => (clockNow = later),
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(r.state.lastBar["1h"]).toBeUndefined();
		expect(r.log).toContain("1h: waiting for the newest candle");
	});

	it("reads nothing without fresh broker data, and logs data errors", async () => {
		let reads = 0;
		const counting: MarketSource = {
			...fakeSource(() => history),
			history: async (_tf, k) => {
				reads++;
				return history.slice(-k);
			},
		};
		const idle = await runOnce(EMPTY_STATE, {
			source: counting,
			quote: null,
			now: () => (clockNow = now),
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(reads).toBe(0);
		expect(idle.state.lastBar).toEqual({});

		const stale = await runOnce(EMPTY_STATE, {
			source: fakeSource(() => history),
			quote: quoteAt(now + 5 * HOUR),
			now: () => (clockNow = now + 5 * HOUR),
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(stale.state.decisions["1h"]?.kind).toBe("bad_data");
		const empty = await runOnce(EMPTY_STATE, {
			source: fakeSource(() => []),
			quote: quoteAt(now),
			now: () => (clockNow = now),
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(empty.state.decisions["1h"]?.kind).toBe("bad_data");
		const broken = await runOnce(EMPTY_STATE, {
			source: fakeSource(() => history, true),
			quote: quoteAt(now),
			now: () => (clockNow = now),
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(broken.log.some((l) => l.includes("database down"))).toBe(true);
	});

	it("logs a report failure without losing the analysis", async () => {
		let calls = 0;
		const flaky: MarketSource = {
			...fakeSource(() => history),
			history: async (_tf, k) => {
				calls++;
				if (calls > 1) throw new Error("context down");
				return history.slice(-k);
			},
		};
		const r = await runOnce(EMPTY_STATE, {
			source: flaky,
			quote: quoteAt(now),
			now: () => (clockNow = now),
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(r.state.lastBar["1h"]).toBe(last.openTime);
		expect(r.log.some((l) => l.includes("context down"))).toBe(true);
	});

	it("retries failed messages and never sends a result for an unseen signal", async () => {
		let ok = false;
		const sent: string[] = [];
		const deps = {
			source: fakeSource(() => history),
			quote: quoteAt(now),
			now: () => (clockNow = now),
			send: async (m: string) => {
				if (ok) sent.push(m);
				return ok;
			},
			timeframes: ["1h"] as const,
		};
		const r1 = await runOnce(EMPTY_STATE, deps);
		expect(r1.state.sent).toEqual([]);
		expect(r1.log.some((l) => l.startsWith("send failed"))).toBe(true);
		ok = true;
		const r2 = await runOnce(r1.state, deps);
		expect(sent.some((m) => m.includes("سما الشام · ذهب"))).toBe(true);
		expect(r2.state.sent.some((k) => k.startsWith("sig:"))).toBe(true);
	});

	it("says once when the broker feed stops in market hours, and once when it is back", async () => {
		const tue = Date.UTC(2026, 11, 15, 12);
		const msgs: string[] = [];
		const base = {
			source: fakeSource(() => []),
			send: async (m: string) => {
				msgs.push(m);
				return true;
			},
			timeframes: [] as const,
		};
		const start = { ...EMPTY_STATE, sent: ["welcome:3"], lastDaily: damascusDate(tue) };
		const down = await runOnce(start, {
			...base,
			quote: quoteAt(tue - FEED_DOWN_MS - 1),
			now: () => (clockNow = tue),
		});
		expect(down.state.feedDownSince).toBe(tue - FEED_DOWN_MS - 1);
		expect(msgs.filter((m) => m.includes("توقفت بيانات وسيطك"))).toHaveLength(1);
		await runOnce(down.state, {
			...base,
			quote: quoteAt(tue - FEED_DOWN_MS - 1),
			now: () => (clockNow = tue + 60_000),
		});
		expect(msgs.filter((m) => m.includes("توقفت"))).toHaveLength(1);
		const up = await runOnce(down.state, {
			...base,
			quote: quoteAt(tue + 120_000),
			now: () => (clockNow = tue + 130_000),
		});
		expect(up.state.feedDownSince).toBeNull();
		expect(msgs.some((m) => m.includes("عادت بيانات وسيطك"))).toBe(true);
		// The weekend is not an outage.
		const sat = Date.UTC(2026, 11, 19, 12);
		const weekend = await runOnce(
			{ ...start, lastDaily: damascusDate(sat) },
			{ ...base, quote: quoteAt(sat - 3 * HOUR), now: () => (clockNow = sat) },
		);
		expect(weekend.state.feedDownSince).toBeNull();
	});

	it("sends the daily report once a day after 09:00 Damascus", async () => {
		const morning = Date.UTC(2026, 11, 15, 7);
		const messages: string[] = [];
		const state: BotState = { ...EMPTY_STATE, sent: ["welcome:3"] };
		const deps = {
			source: fakeSource(() => []),
			quote: null,
			now: () => (clockNow = morning),
			send: async (m: string) => {
				messages.push(m);
				return true;
			},
			timeframes: [] as const,
		};
		const r = await runOnce(state, deps);
		expect(r.state.lastDaily).toBe("2026-12-15");
		expect(messages[0]).toContain("تقرير سما الشام اليومي");
		await runOnce(r.state, deps);
		expect(messages).toHaveLength(1);
		const failed = await runOnce(state, { ...deps, send: async () => false });
		expect(failed.state.lastDaily).toBe("");
	});

	it("caps the sent list", async () => {
		const sent = Array.from({ length: 1200 }, (_, i) => `k${i}`);
		const r = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:3", ...sent], lastDaily: damascusDate(now) },
			{
				source: fakeSource(() => []),
				quote: null,
				now: () => (clockNow = now),
				send: async () => true,
				timeframes: [],
			},
		);
		expect(r.state.sent).toHaveLength(1000);
	});
});

describe("dailyReport", () => {
	it("mentions the broker feed, news, results and the guard", () => {
		const t = Date.UTC(2027, 0, 8, 6);
		expect(dailyReport(EMPTY_STATE, t, quoteAt(t))).toContain("بيانات وسيطك تصل");
		expect(dailyReport(EMPTY_STATE, t, null)).toContain("لا تصل بيانات");
		expect(dailyReport(EMPTY_STATE, t, null)).toContain("الوظائف");
		expect(dailyReport(EMPTY_STATE, Date.UTC(2027, 0, 20, 6), null)).toContain("لا أخبار قوية");
	});
});

describe("messages from journal entries", () => {
	const t = Date.UTC(2026, 11, 14, 12);
	const signal = {
		strategy: "trend_pullback" as const,
		strategyVersion: "1.0.0",
		side: "long" as "long" | "short",
		index: 0,
		issuedAt: t - 1,
		reference: 3680,
		entryZone: [3679, 3681] as [number, number],
		stop: 3670,
		target: 3700,
		rr: 2,
		atr: 5,
		regime: "strong_uptrend" as const,
		reasons: ["سبب"],
		expiresAt: t + 15 * 60_000,
	};
	const entry = (patch: Partial<JournalEntry>, sig: Partial<typeof signal> = {}): JournalEntry => ({
		id: `${t}:${patch.status ?? "open"}:${Math.random()}`,
		signal: { ...signal, ...sig },
		seenAt: t,
		status: "open",
		r: null,
		note: "",
		...patch,
	});
	const fill = {
		entryTime: t,
		entryPrice: 3680.15,
		exitBarOpen: t + 600_000,
		exitTime: t + 900_000 - 1,
		exitPrice: 3700,
	};

	it("gives exact entry and exit, duration and dollars at the user's lot", () => {
		const text = resultText(entry({ status: "win", r: 1.98, fill }), { balance: "10000" });
		expect(text).toContain("✅ <b>نتيجة إشارة الشراء</b>");
		expect(text).toContain("الدخول: <code>3680.15</code>");
		expect(text).toContain("الخروج: <code>3700.00</code> · خلال الشمعة");
		expect(text).toContain("المدة: 15 دقيقة");
		expect(text).toMatch(/النتيجة بحجم 0\.\d\d لوت: <b>\+\d+\.\d\d\$<\/b>/);
		const loss = resultText(
			entry({ status: "loss", r: -1.05, fill: { ...fill, exitPrice: 3669.8 } }, { side: "short" }),
			{ balance: "10000" },
		);
		expect(loss).toContain("❌");
		expect(loss).toContain("البيع");
		const expired = resultText(entry({ status: "expired", r: 0.3, fill }));
		expect(expired).toContain("(انتهاء المدة)");
		expect(expired).not.toContain("لوت");
		expect(resultText(entry({ status: "cancelled" }))).toContain("أُلغيت إشارة الشراء");
		expect(resultText(entry({ status: "win", r: null }, { expiresAt: t + 7 }))).toContain("+0.00R");
	});

	it("puts broker prices, the spread at the signal and the send time in the signal", () => {
		const text = signalText(
			entry({ costs: { feeRate: 0, slippage: 0.12 } }),
			"0.01",
			{ balance: "10000" },
			t + 4000,
		);
		expect(text).toContain("0.24$");
		expect(text).toMatch(/أُرسلت الرسالة: .*\d\d:\d\d:\d\d/);
		expect(text).toMatch(/حجم الصفقة: 0\.\d\d لوت/);
		expect(signalText(entry({}, { expiresAt: t + 7 }), "0.01")).toContain("أرسل /balance");
	});

	it("sizes from the worst edge of the entry zone, and refuses what the balance cannot carry", () => {
		const e = entry({});
		expect(sizeLine(e, { balance: "10" })).toContain("لا تدخل");
		expect(sizeLine(entry({}, { stop: 3700 }), { balance: "10000" })).toContain("تعذّر");
		const z = sizeLine(e, { balance: "10000" });
		// 0.5% of 10000 = 50$; from 3681 (worst long edge) to 3670 minus spread is about 11.35$ per ounce.
		expect(z).toContain("0.04 لوت");
	});

	it("reports the guard and sends a guard stop once", async () => {
		const losses = Array.from({ length: 8 }, (_, k) =>
			entry(
				{ status: "loss", r: -1.05 },
				{ issuedAt: t - (k + 1) * 60_000 - 1, expiresAt: t - 1000 },
			),
		);
		const state: BotState = {
			...EMPTY_STATE,
			journal: losses,
			sent: ["welcome:3"],
			lastDaily: damascusDate(t),
		};
		expect(dailyReport(state, t, null)).toContain("نتائج مغلقة: 8");
		expect(dailyReport(state, t, null)).toContain("⛔️");
		const messages: string[] = [];
		const deps = {
			source: fakeSource(() => []),
			quote: null,
			now: () => (clockNow = t),
			send: async (m: string) => {
				messages.push(m);
				return true;
			},
			timeframes: [] as const,
		};
		const r = await runOnce(state, deps);
		await runOnce(r.state, deps);
		expect(messages.filter((m) => m.includes("توقف الحماية"))).toHaveLength(1);
	});
});
