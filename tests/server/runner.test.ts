import { describe, expect, it } from "vitest";
import { breakoutAt } from "../../src/analysis/breakout";
import type { Signal } from "../../src/analysis/decide";
import { marketReport } from "../../src/analysis/market-report";
import { PARAMS_V1 } from "../../src/analysis/params";
import { readPatterns } from "../../src/analysis/setups";
import { SHOCK_PAUSE_MS } from "../../src/analysis/shock";
import type { JournalEntry } from "../../src/app/journal";
import { buildSnapshot } from "../../src/app/snapshot";
import type { Candle, Interval } from "../../src/core/types";
import type { BrokerQuote, MarketSource } from "../../src/data/source";
import { atr as atrOf, ema } from "../../src/indicators";
import {
	type BotState,
	BREAKOUT_LIVE,
	brokerCosts,
	contextLines,
	DEEP_HOURS,
	dailyReport,
	damascusDate,
	EMPTY_STATE,
	eventSoon,
	FALLBACK_SPREAD,
	FEED_DOWN_MS,
	KEYS_TEXT,
	LIVE_TIERS,
	lastClosedOpen,
	MAX_JOURNAL,
	parseSettings,
	parseState,
	perLotLine,
	resultText,
	runOnce,
	sendBlock,
	shockText,
	signalText,
	stopText,
	systemDecision,
	updateStop,
	WELCOME,
} from "../../src/server/runner";
import { bucketOf, DAY_OPEN, dayFixture, fiveMin, ramp } from "../fixtures/day";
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

/** Every family sent, as before the shadow-only rule: for tests of the sending itself. */
const ALL_TIERS = ["green", "yellow", "hot"] as const;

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
			greenTimeframes: ["1h"] as const,
			liveTiers: ALL_TIERS,
		};
		const r1 = await runOnce(EMPTY_STATE, deps);
		expect(messages[0]).toBe(WELCOME);
		expect(messages[1]).toBe(KEYS_TEXT);
		const sig = messages.find((m) => m.includes("إشارة تجريبية"));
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
			{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7"] },
			{
				source: fakeSource(() => history),
				quote: quoteAt(now),
				now: () => (clockNow = now),
				send: async (m) => {
					messages.push(m);
					return true;
				},
				timeframes: ["1h"],
				greenTimeframes: ["1h"],
				liveTiers: ALL_TIERS,
			},
		);
		// The market report is kept for the page; Telegram gets the "gold today" report instead.
		expect(r.state.reports["1h"]?.at).toBe(last.closeTime);
		expect(r.state.sent.some((k) => k.startsWith("rep:"))).toBe(false);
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
			greenTimeframes: ["1h"],
			liveTiers: ALL_TIERS,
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
			greenTimeframes: ["1h"],
			liveTiers: ALL_TIERS,
		});
		expect(reads).toBe(0);
		expect(idle.state.lastBar).toEqual({});

		const stale = await runOnce(EMPTY_STATE, {
			source: fakeSource(() => history),
			quote: quoteAt(now + 5 * HOUR),
			now: () => (clockNow = now + 5 * HOUR),
			send: async () => true,
			timeframes: ["1h"],
			greenTimeframes: ["1h"],
			liveTiers: ALL_TIERS,
		});
		expect(stale.state.decisions["1h"]?.kind).toBe("bad_data");
		const empty = await runOnce(EMPTY_STATE, {
			source: fakeSource(() => []),
			quote: quoteAt(now),
			now: () => (clockNow = now),
			send: async () => true,
			timeframes: ["1h"],
			greenTimeframes: ["1h"],
			liveTiers: ALL_TIERS,
		});
		expect(empty.state.decisions["1h"]?.kind).toBe("bad_data");
		const broken = await runOnce(EMPTY_STATE, {
			source: fakeSource(() => history, true),
			quote: quoteAt(now),
			now: () => (clockNow = now),
			send: async () => true,
			timeframes: ["1h"],
			greenTimeframes: ["1h"],
			liveTiers: ALL_TIERS,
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
			greenTimeframes: ["1h"],
			liveTiers: ALL_TIERS,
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
			greenTimeframes: ["1h"] as const,
			liveTiers: ALL_TIERS,
		};
		const r1 = await runOnce(EMPTY_STATE, deps);
		expect(r1.state.sent).toEqual([]);
		expect(r1.log.some((l) => l.startsWith("send failed"))).toBe(true);
		ok = true;
		const r2 = await runOnce(r1.state, deps);
		expect(sent.some((m) => m.includes("إشارة تجريبية"))).toBe(true);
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
		const start = { ...EMPTY_STATE, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(tue) };
		const down = await runOnce(start, {
			...base,
			quote: quoteAt(tue - FEED_DOWN_MS - 1),
			now: () => (clockNow = tue),
		});
		expect(down.state.feedDownSince).toBe(tue - FEED_DOWN_MS - 1);
		expect(msgs.filter((m) => m.includes("MT4 لا يرسل شيئاً"))).toHaveLength(1);
		// With SamaFeed 4.6 still reporting, the alert says MT4 is not connected to the broker.
		const said: string[] = [];
		await runOnce(start, {
			...base,
			send: async (m: string) => {
				said.push(m);
				return true;
			},
			quote: quoteAt(tue - FEED_DOWN_MS - 1),
			feed: { connected: false, idleSec: 700, seenAt: tue - 30_000 },
			now: () => (clockNow = tue),
		});
		expect(said.some((m) => m.includes("غير متصل بسيرفر الوسيط"))).toBe(true);
		await runOnce(down.state, {
			...base,
			quote: quoteAt(tue - FEED_DOWN_MS - 1),
			now: () => (clockNow = tue + 60_000),
		});
		expect(msgs.filter((m) => m.includes("MT4 لا يرسل شيئاً"))).toHaveLength(1);
		const up = await runOnce(down.state, {
			...base,
			quote: quoteAt(tue + 120_000),
			now: () => (clockNow = tue + 130_000),
		});
		expect(up.state.feedDownSince).toBeNull();
		expect(msgs.some((m) => m.includes("MT4 متصل من جديد"))).toBe(true);
		// The weekend is not an outage.
		const sat = Date.UTC(2026, 11, 19, 12);
		const weekend = await runOnce(
			{ ...start, lastDaily: damascusDate(sat) },
			{ ...base, quote: quoteAt(sat - 3 * HOUR), now: () => (clockNow = sat) },
		);
		expect(weekend.state.feedDownSince).toBeNull();
	});

	it("says once that the market closed, and does not call the daily break an outage", async () => {
		const run = async (state: BotState, at: number, quoteTime: number | null) => {
			const msgs: string[] = [];
			const r = await runOnce(state, {
				source: fakeSource(() => []),
				quote: quoteTime === null ? null : quoteAt(quoteTime),
				now: () => (clockNow = at),
				send: async (m: string) => {
					msgs.push(m);
					return true;
				},
				timeframes: [] as const,
			});
			return { state: r.state, closed: msgs.filter((m) => m.includes("أغلق سوق الذهب")), msgs };
		};
		const start = (at: number): BotState => ({
			...EMPTY_STATE,
			sent: ["welcome:4", "keys:7"],
			lastDaily: damascusDate(at),
		});
		const mon = Date.UTC(2026, 11, 21, 22); // 17:00 in New York, winter
		const min = 60_000;
		// A price still arrives: not closed yet.
		expect((await run(start(mon), mon + min, mon + min)).closed).toHaveLength(0);
		const first = await run(start(mon), mon + 3 * min, mon);
		expect(first.closed).toHaveLength(1);
		expect(first.closed[0]).toContain("02:00");
		expect(first.closed[0]).toContain("الثلاثاء");
		const later = await run(first.state, mon + 30 * min, mon);
		expect(later.msgs).toHaveLength(0);
		expect(later.state.feedDownSince).toBeNull();
		// Still silent after the reopen: now it is an outage.
		expect((await run(later.state, mon + 80 * min, mon)).state.feedDownSince).toBe(mon);
		const fri = Date.UTC(2026, 11, 18, 22);
		const weekend = await run(start(fri), fri + 5 * min, null);
		expect(weekend.closed[0]).toContain("نهاية الأسبوع");
		expect(weekend.closed[0]).toContain("الاثنين");
	});

	it("sends the daily report once a day after 09:00 Damascus", async () => {
		const morning = Date.UTC(2026, 11, 15, 7);
		const messages: string[] = [];
		const state: BotState = { ...EMPTY_STATE, sent: ["welcome:4", "keys:7"] };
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

	it("sends the weekly report once, on Saturday from 10:00 Damascus", async () => {
		const sat = Date.UTC(2026, 11, 19, 7, 5);
		const messages: string[] = [];
		const deps = {
			source: fakeSource(() => []),
			quote: null,
			now: () => (clockNow = sat),
			send: async (m: string) => {
				messages.push(m);
				return true;
			},
			timeframes: [] as const,
		};
		const state: BotState = {
			...EMPTY_STATE,
			sent: ["welcome:4", "keys:7"],
			lastDaily: "2026-12-19",
		};
		const r = await runOnce(state, deps);
		expect(messages.filter((m) => m.includes("تقرير الأسبوع"))).toHaveLength(1);
		expect(r.state.sent).toContain("week:2026-12-19");
		await runOnce(r.state, deps);
		expect(messages.filter((m) => m.includes("تقرير الأسبوع"))).toHaveLength(1);
	});

	it("reads the held signals back from the stored state", () => {
		const h = { at: 1, tf: "15m", side: "long", tier: "green", price: 3670, why: "shock" };
		expect(parseState({ held: [h, { bad: 1 }] }).held).toEqual([h]);
		expect(parseState({}).held).toEqual([]);
		expect(parseState({}).shadow).toEqual([]);
	});

	it("caps the sent list", async () => {
		const sent = Array.from({ length: 1200 }, (_, i) => `k${i}`);
		const r = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7", ...sent], lastDaily: damascusDate(now) },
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
		expect(text).toContain("نتيجة إشارة الشراء");
		expect(text).toContain("الدخول: <code>3680.15</code>");
		expect(text).toContain("الخروج: <code>3700.00</code> · خلال الشمعة");
		expect(text).toContain("المدة: 15 دقيقة");
		expect(text).toContain("لكل 0.01 لوت: <b>+19.85$</b>");
		const loss = resultText(
			entry({ status: "loss", r: -1.05, fill: { ...fill, exitPrice: 3669.8 } }, { side: "short" }),
			{ balance: "10000" },
		);
		expect(loss).toContain("❌");
		expect(loss).toContain("البيع");
		const expired = resultText(entry({ status: "expired", r: 0.3, fill }));
		expect(expired).toContain("(انتهاء المدة)");
		expect(expired).toContain("لكل 0.01 لوت");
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
		expect(text).toMatch(/أُرسلت: .*\d\d:\d\d:\d\d/);
		// 3681 (worst long edge) to 3670 = 11$ + 0.24$ spread per ounce.
		expect(text).toContain("كل 0.01 لوت = 11.24$ خسارة عند الوقف");
	});

	it("gives the loss per 0.01 lot from the worst edge, with the breakout's lower risk", () => {
		expect(perLotLine(entry({}, { strategy: "breakout" as never }))).toContain("خاطر بـ 0.25% فقط");
		expect(perLotLine(entry({}))).not.toContain("خاطر");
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
			sent: ["welcome:4", "keys:7"],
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

describe("grading, patterns, shocks and failures (4.0)", () => {
	const n = findSignalEnd();
	const history = all.slice(0, n);
	const last = history.at(-1) as Candle;
	const now = last.closeTime + 1 + 2 * 60_000;
	const run = (state: BotState, patch: Partial<Parameters<typeof runOnce>[1]> = {}) => {
		const messages: string[] = [];
		return runOnce(
			{ ...state, sent: ["welcome:4", "keys:7", ...state.sent], lastDaily: damascusDate(now) },
			{
				source: fakeSource(() => history),
				quote: quoteAt(now),
				now: () => (clockNow = now),
				send: async (m: string) => {
					messages.push(m);
					return true;
				},
				timeframes: ["1h"],
				greenTimeframes: ["1h"],
				liveTiers: ALL_TIERS,
				...patch,
			},
		).then((r) => ({ ...r, messages }));
	};

	it("sends a 🟢 signal with its grade, reasons and market context", async () => {
		const r = await run(EMPTY_STATE);
		const e = r.state.journal[0] as JournalEntry;
		expect(e.signal.tier).toBe("green");
		expect(e.signal.grade).toMatch(/[ABC]/);
		const text = r.messages.find((m) => m.includes("⭐ القواعد الأصلية")) as string;
		expect(text).toContain("سجل هذا النوع");
		expect(text).toContain("الميل العام");
		// The page's report carries the patterns of the candle.
		expect(Array.isArray(r.state.reports["1h"]?.patterns)).toBe(true);
	});

	it("adds the extra readings to the report, with the dollar when the pairs are known", async () => {
		const fxCandles = (from: number, to: number) =>
			Array.from({ length: 25 }, (_, k) => ({
				openTime: k * HOUR,
				closeTime: (k + 1) * HOUR - 1,
				open: from,
				high: from,
				low: from,
				close: from + ((to - from) * k) / 24,
				volume: 0,
			}));
		const r = await run(EMPTY_STATE, {
			fx: async (s) => (s === "EURUSD" ? fxCandles(1.1, 1.089) : fxCandles(150, 151.5)),
		});
		const rep = r.state.reports["1h"];
		expect(rep?.extras?.usd?.changePct).toBeCloseTo(1, 6);
		expect(rep?.notes?.some((n) => n.startsWith("💵 الدولار يقوى"))).toBe(true);
		expect(rep?.notes?.some((n) => n.startsWith("البيفوت اليومي"))).toBe(true);
		const broken = await run(EMPTY_STATE, {
			fx: async () => {
				throw new Error("fx down");
			},
		});
		expect(broken.log.some((l) => l.includes("fx down"))).toBe(true);
		expect(broken.state.reports["1h"]?.extras?.usd).toBeNull();
	});

	it("holds a signal back during a shock pause, a guard stop or too much open risk", async () => {
		const shock = await run({ ...EMPTY_STATE, shockUntil: now + HOUR });
		expect(shock.state.journal).toEqual([]);
		expect(shock.log.some((l) => l.includes("held back: shock"))).toBe(true);

		const open = (side: "long" | "short", k: number): JournalEntry => ({
			id: `o${k}`,
			// 15-minute signals: the hourly run does not settle them.
			signal: {
				...openSignal(side, k),
				issuedAt: now - HOUR + k,
				expiresAt: now - HOUR + k + 1 + 15 * 60_000,
			},
			seenAt: now,
			status: "open",
			r: null,
			note: "",
		});
		const full = await run({ ...EMPTY_STATE, journal: [open("long", 1), open("short", 2)] });
		expect(full.log.some((l) => l.includes("held back: توجد إشارة مفتوحة"))).toBe(true);

		const losses = Array.from(
			{ length: 8 },
			(_, k): JournalEntry => ({
				...open("long", 10 + k),
				status: "loss",
				r: -1,
			}),
		);
		const guarded = await run({ ...EMPTY_STATE, journal: losses });
		expect(guarded.log.some((l) => /held back: (daily|streak|weekly)/.test(l))).toBe(true);
	});

	it("claims each message once in the database, and frees it when sending fails", async () => {
		const claimed: string[] = [];
		const released: string[] = [];
		const r = await runOnce(
			{ ...EMPTY_STATE, lastDaily: damascusDate(now) },
			{
				source: fakeSource(() => history),
				quote: quoteAt(now),
				now: () => (clockNow = now),
				timeframes: ["1h"],
				greenTimeframes: ["1h"],
				liveTiers: ALL_TIERS,
				claim: async (k) => {
					claimed.push(k);
					return !k.startsWith("welcome");
				},
				release: async (k) => {
					released.push(k);
				},
				send: async (m) => !m.includes("⭐ القواعد الأصلية"),
			},
		);
		// A message someone else already claimed is marked sent without sending it again.
		expect(r.state.sent).toContain("welcome:4");
		// The signal failed to send: its key is released for the next run.
		expect(released.some((k) => k.startsWith("sig:"))).toBe(true);
		expect(r.state.sent.some((k) => k.startsWith("sig:"))).toBe(false);
		expect(claimed.length).toBeGreaterThan(1);
	});

	it("alerts once on a sudden move and pauses new signals", async () => {
		const M5 = 5 * 60_000;
		const start = Date.UTC(2026, 11, 14, 0);
		const five = all.slice(0, 1600).map((c, k) => ({
			...c,
			openTime: start + k * M5,
			closeTime: start + (k + 1) * M5 - 1,
		}));
		const prev = five.at(-2) as Candle;
		const spike = {
			...(five.at(-1) as Candle),
			open: prev.close,
			high: prev.close + 60,
			low: prev.close - 1,
			close: prev.close + 55,
		};
		five[five.length - 1] = spike;
		const t = spike.closeTime + 1 + 30_000;
		const messages: string[] = [];
		const openEntry: JournalEntry = {
			id: "x",
			signal: {
				...openSignal("long", 1),
				issuedAt: t - HOUR,
				expiresAt: t + HOUR,
			} as JournalEntry["signal"],
			seenAt: t,
			status: "open",
			r: null,
			note: "",
		};
		const r = await runOnce(
			{
				...EMPTY_STATE,
				journal: [openEntry],
				sent: ["welcome:4", "keys:7", "sig:x"],
				lastDaily: damascusDate(t),
			},
			{
				source: fakeSource(() => five),
				quote: quoteAt(t),
				now: () => (clockNow = t),
				send: async (m: string) => {
					messages.push(m);
					return true;
				},
				timeframes: ["5m"],
			},
		);
		expect(r.state.shockUntil).toBe(spike.closeTime + 1 + SHOCK_PAUSE_MS);
		const alert = messages.find((m) => m.includes("⚡️")) as string;
		expect(alert).toContain("⬆️ صعود");
		expect(alert).toContain("لديك 1 إشارة مفتوحة");
	});

	it("explains a loss and summarises each tier in the daily report", () => {
		const base = {
			id: "l1",
			signal: { ...openSignal("long", 1), tier: "yellow", grade: "B", pattern: "علم صاعد" },
			seenAt: 0,
			status: "loss",
			r: -1,
			note: "",
			why: [{ key: "news", text: "خبر قوي أثناء الصفقة: CPI" }],
		} as unknown as JournalEntry;
		const text = resultText(base);
		expect(text).toContain("🔸 فريم");
		expect(text).toContain("الدرجة B");
		expect(text).toContain("علم صاعد");
		expect(text).toContain("<b>🔍 لماذا خسرت</b>\n• خبر قوي أثناء الصفقة: CPI");
		const win = {
			...base,
			id: "w",
			status: "win",
			r: 2,
			why: undefined,
			signal: { ...base.signal, tier: undefined },
		} as JournalEntry;
		const daily = dailyReport({ ...EMPTY_STATE, journal: [base, win] }, now, null);
		expect(daily).toContain("⭐ 1 صفقة · نجاح 100%");
		expect(daily).toContain("🔸 1 صفقة · نجاح 0%");
		expect(daily).toContain("أكثر أسباب الخسارة: خبر اقتصادي (1)");
		expect(dailyReport(EMPTY_STATE, now, null)).toContain("🔸 لا نتائج بعد");
		const lessons = Array.from({ length: 20 }, (_, k) => ({
			...base,
			id: `k${k}`,
			status: k < 10 ? "loss" : "win",
			r: k < 10 ? -1 : 1,
			why: [{ key: "mystery", text: "" }],
			signal: {
				...base.signal,
				factors: k < 10 ? [{ key: "session", text: "x", weight: -1 }] : [],
			},
		})) as JournalEntry[];
		const withLessons = dailyReport({ ...EMPTY_STATE, journal: lessons }, now, null);
		expect(withLessons).toContain("دروس مطبّقة الآن: 1");
		expect(withLessons).toContain("mystery (10)");
	});

	it("writes the context, the shock alert and the next release", () => {
		const r = marketReport("1h", { "1h": history }, now);
		expect(contextLines(r)[0]).toContain("الميل العام");
		expect(contextLines(null)).toEqual([]);
		const bare = { ...(r as NonNullable<typeof r>), levels: { above: [], below: [] } };
		expect(contextLines(bare)).toHaveLength(2);
		const down = shockText(
			{ kind: "gap", index: 1, at: now, direction: "down", move: 12.5, atrMultiple: 4.2 },
			[],
		);
		expect(down).toContain("⬇️ هبوط 12.50$ (4.2 ضعف");
		expect(down).not.toContain("مفتوحة");
		// CPI on 2027-01-13 at 08:30 New York = 13:30 UTC.
		expect(eventSoon(Date.UTC(2027, 0, 13, 11))).toContain("16:30");
		expect(eventSoon(Date.UTC(2027, 0, 20, 11))).toBeNull();
	});

	it("can send a 🟡 pattern signal when one is graded A or B", async () => {
		// In the fixture with seed 2, the candle ending the first 1909 sends a graded 🟡 pattern
		// setup on 1h that also passes every live gate (news, exposure, R:R after the spread).
		const found = 1909;
		const all = syntheticCandles(2000, 2, Date.UTC(2026, 10, 2));
		const c = all.slice(0, found as number);
		const t = (c.at(-1) as Candle).closeTime + 1 + 60_000;
		const r = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(t) },
			{
				source: fakeSource(() => c),
				quote: quoteAt(t),
				now: () => (clockNow = t),
				send: async () => true,
				timeframes: ["1h"],
				greenTimeframes: ["1h"],
				liveTiers: ALL_TIERS,
			},
		);
		const yellow = r.state.journal.find((e) => e.signal.tier === "yellow");
		expect(yellow?.signal.pattern).toBeTruthy();
		expect(r.state.decisions["1h"]?.reason).toContain("🟡");
	});
});

/** Fields of an open signal used by the exposure and guard tests. */
function openSignal(side: "long" | "short", k: number) {
	const t = Date.UTC(2026, 10, 30, 12) + k * 60_000;
	return {
		strategy: "trend_pullback" as const,
		strategyVersion: "1.0.0",
		side,
		index: 0,
		issuedAt: t - 1,
		reference: 4000,
		entryZone: [3999, 4001] as [number, number],
		stop: 3990,
		target: 4020,
		rr: 2,
		atr: 5,
		regime: "strong_uptrend" as const,
		reasons: [],
		expiresAt: t + HOUR,
	};
}

describe("breakout signals with a managed stop (experimental 🟡)", () => {
	it("sends a breakout found on the hourly candle, sized at 0.25% risk", async () => {
		// The fake database returns the same hourly series for every timeframe, "1d" included.
		let k = 1700;
		for (; k < all.length; k++) {
			const c = all.slice(0, k);
			// As the server reads it: the last 120 "daily" candles.
			const ev = ema(
				c.slice(-120).map((x) => x.close),
				50,
			).at(-1) as number;
			const last = c.at(-1) as Candle;
			const hour = new Date(last.closeTime + 1).getUTCHours();
			const weekday = new Date(last.closeTime + 1).getUTCDay();
			const calm = weekday >= 1 && weekday <= 4 && hour >= 1 && hour <= 20;
			if (
				calm &&
				breakoutAt(c.slice(-1500), atrOf(c.slice(-1500), 14), 1499, last.close > ev, last)
			)
				break;
		}
		const c = all.slice(0, k);
		const t = (c.at(-1) as Candle).closeTime + 1 + 60_000;
		const messages: string[] = [];
		const run = (breakoutLive?: boolean) =>
			runOnce(
				{
					...EMPTY_STATE,
					sent: ["welcome:4", "keys:7"],
					lastDaily: damascusDate(t),
					settings: { balance: "10000" },
				},
				{
					source: fakeSource(() => c),
					quote: quoteAt(t),
					now: () => (clockNow = t),
					send: async (m: string) => {
						messages.push(m);
						return true;
					},
					timeframes: ["1h"],
					greenTimeframes: ["1h"],
					liveTiers: ALL_TIERS,
					...(breakoutLive === undefined ? {} : { breakoutLive }),
				},
			);
		// Off by default since the corrected test (BREAKOUT_LIVE).
		expect(BREAKOUT_LIVE).toBe(false);
		const off = await run();
		expect(off.state.journal.some((e) => e.signal.strategy === "breakout")).toBe(false);
		const r = await run(true);
		const b = r.state.journal.find((e) => e.signal.strategy === "breakout");
		expect(b?.signal.maxBars).toBe(48);
		const text = messages.find((m) => m.includes("🔁 وقف متحرك")) as string;
		expect(text).toContain("كل 0.01 لوت =");
		expect(text).toContain("غالباً تُغلق بالوقف المتحرك");
	});

	it("records the managed stop once it moves, and tells the user to move theirs", () => {
		const H = HOUR;
		const t0 = Date.UTC(2026, 11, 14, 8);
		const row = (k: number, o: number, h: number, l: number, cl: number): Candle => ({
			openTime: t0 + k * H,
			closeTime: t0 + (k + 1) * H - 1,
			open: o,
			high: h,
			low: l,
			close: cl,
			volume: 1,
		});
		const signal = {
			strategy: "breakout" as const,
			strategyVersion: "T16",
			side: "long" as const,
			index: 0,
			issuedAt: t0 + H - 1,
			reference: 100,
			entryZone: [99, 101] as [number, number],
			stop: 97,
			target: 118,
			rr: 6,
			atr: 2,
			regime: "unclear" as const,
			reasons: [],
			expiresAt: t0 + 2 * H,
			manage: { breakevenR: 1, trailAtr: 2 },
			maxBars: 48,
		};
		const e: JournalEntry = { id: "b1", signal, seenAt: 0, status: "open", r: null, note: "" };
		const costs = { feeRate: 0, slippage: 0 };
		const start = [row(0, 100, 100.5, 99.5, 100), row(1, 100, 101, 99.5, 100.5)];
		// Not yet +1R: nothing to move.
		expect(updateStop(e, start, H, costs)).toBe(e);
		// +1R reached (103): stop to the entry, 100.
		const be = updateStop(e, [...start, row(2, 100.5, 103.2, 100.2, 103)], H, costs);
		expect(be.lastStop).toBe(100);
		expect(stopText(be, "0.01")).toContain("حرّك وقف الخسارة إلى <code>100.00</code>");
		expect(stopText(be, "0.01")).toContain("بلا خسارة");
		// Trailing: best 108 -> stop 104.
		const trail = updateStop(
			be,
			[...start, row(2, 100.5, 103.2, 100.2, 103), row(3, 103, 108, 103, 107.5)],
			H,
			costs,
		);
		expect(trail.lastStop).toBe(104);
		expect(stopText(trail, "0.01")).toContain("يتبع السعر");
		// A tiny move (under 0.25 ATR) sends nothing new.
		expect(
			updateStop(
				trail,
				[...start, row(2, 100.5, 103.2, 100.2, 103), row(3, 103, 108.3, 103, 107.5)],
				H,
				costs,
			),
		).toBe(trail);
		// Other timeframes, closed entries, unmanaged or unknown candles are left alone.
		expect(updateStop(e, start, 15 * 60_000, costs)).toBe(e);
		expect(updateStop({ ...e, status: "win" }, start, H, costs).status).toBe("win");
		expect(
			updateStop({ ...e, signal: { ...signal, manage: undefined } }, start, H, costs).lastStop,
		).toBeUndefined();
		expect(updateStop(e, [], H, costs)).toBe(e);
	});

	it("sends each stop move once, only for a signal the user received", async () => {
		const t = Date.UTC(2026, 11, 14, 12);
		const open: JournalEntry = {
			id: "m1",
			signal: {
				...openSignal("long", 1),
				issuedAt: t - HOUR - 1,
				expiresAt: t - 1,
				manage: { breakevenR: 1, trailAtr: 2 },
			},
			seenAt: t,
			status: "open",
			r: null,
			note: "",
			lastStop: 4001.5,
		};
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
		const base = { ...EMPTY_STATE, journal: [open], lastDaily: damascusDate(t) };
		await runOnce({ ...base, sent: ["welcome:4", "keys:7"] }, deps);
		expect(messages).toEqual([]);
		const r = await runOnce({ ...base, sent: ["welcome:4", "keys:7", "sig:m1"] }, deps);
		expect(messages[0]).toContain("حرّك وقف الخسارة إلى <code>4001.50</code>");
		expect(r.state.sent).toContain("mgmt:m1:4001.50");
	});
});

describe("gold today: the 15-minute day report and 🔥 golden setups", () => {
	it("sends the day report at the 15-minute close and a 🔥 alert on a rejection of today's low", async () => {
		const f = dayFixture();
		const c5 = [...f.c5];
		const lastBar = c5.at(-1) as Candle;
		// A long lower wick back to today's low, closing up: not big enough to count as a shock.
		c5[c5.length - 1] = { ...lastBar, open: 3679.5, high: 3680.3, low: 3675.5, close: 3680 };
		const c15 = bucketOf(c5, 15 * 60_000);
		const c1h = bucketOf(c5, HOUR);
		const byTf: Record<string, Candle[]> = {
			"5m": c5,
			"15m": c15,
			"1h": c1h,
			"4h": c1h,
			"1d": f.daily,
		};
		const source: MarketSource = {
			kind: "broker",
			serverTime: async () => clockNow,
			history: async (tf, n) => (byTf[tf] ?? []).slice(-n),
			latest: async (tf, n) => (byTf[tf] ?? []).slice(-n),
		};
		const t = (c5.at(-1) as Candle).closeTime + 1 + 30_000;
		const messages: string[] = [];
		const r = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(t) },
			{
				source,
				quote: quoteAt(t),
				now: () => (clockNow = t),
				send: async (m: string) => {
					messages.push(m);
					return true;
				},
				timeframes: ["5m", "15m"],
			},
		);
		const day = messages.find((m) => m.startsWith("📊 <b>الذهب اليوم")) as string;
		expect(day).toContain("📖 <b>قصة اليوم:</b>");
		expect(r.state.day?.report.open).toBe((c5[300] as Candle).open);
		// The rejection is found, but graded C: like every family it must pass the same gate
		// (audit phase 3), so it is logged and not sent.
		expect(r.log.some((l) => /🔥 long C held back: grade/.test(l))).toBe(true);
		// Shadow mode: the held signal becomes a virtual trade, apart from the journal.
		const ghost = r.state.shadow.find((e) => e.signal.tier === "hot");
		expect(ghost?.note).toContain("grade");
		expect(ghost?.status).toBe("open");
		expect(r.state.shadow).toHaveLength(r.state.held.length);
		expect(r.state.journal.some((e) => e.signal.tier === "hot")).toBe(false);
		// Kept for /why and the weekly report.
		expect(r.state.held).toContainEqual(
			expect.objectContaining({ tier: "hot", side: "long", why: expect.stringContaining("grade") }),
		);
		expect(r.state.journal.some((e) => e.signal.tier === "hot")).toBe(false);
		expect(messages.some((m) => m.includes("إشارة تجريبية"))).toBe(false);
		// The day report is kept: parsed back from storage, it serves /scan.
		expect(parseState(JSON.parse(JSON.stringify(r.state))).day?.report.at).toBe(
			r.state.day?.report.at,
		);
		expect(parseState({ day: { report: 1 } }).day).toBeNull();
	});
});

describe("journal integrity on the server", () => {
	it("reports damaged entries and archives old settled ones instead of deleting them", async () => {
		const t = Date.UTC(2026, 11, 14, 12);
		const settled = (k: number): JournalEntry => ({
			id: `s${k}`,
			signal: openSignal("long", k) as JournalEntry["signal"],
			seenAt: 0,
			status: "win",
			r: 1,
			note: "",
		});
		const raw = {
			journal: [...Array.from({ length: MAX_JOURNAL + 3 }, (_, k) => settled(k)), { id: "broken" }],
		};
		const state = parseState(JSON.parse(JSON.stringify(raw)));
		expect(state.journal).toHaveLength(MAX_JOURNAL + 3);
		const r = await runOnce(
			{ ...state, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(t) },
			{
				source: fakeSource(() => []),
				quote: null,
				now: () => (clockNow = t),
				send: async () => true,
				timeframes: [],
			},
		);
		expect(r.log[0]).toContain("1 damaged");
		expect(r.archived.map((e) => e.id)).toEqual(["s0", "s1", "s2"]);
		expect(r.state.journal).toHaveLength(MAX_JOURNAL);
		expect(r.state.journalDropped).toBe(0);
	});
});

describe("one send gate for every family (review phase 3)", () => {
	// Wednesday 10:00 UTC: market open, away from the daily break.
	const at = Date.UTC(2026, 11, 16, 10);
	const sig = (over: Partial<Signal> = {}): Signal =>
		({
			strategy: "pattern",
			strategyVersion: "1.0.0",
			side: "long",
			index: 0,
			issuedAt: at - 1,
			reference: 4000,
			entryZone: [3999, 4001],
			stop: 3990,
			target: 4030,
			atr: 10,
			factors: [],
			tier: "yellow",
			grade: "B",
			...over,
		}) as Signal;
	const setup = (s: Signal, send = true, grade: "A" | "B" | null = "B") => ({
		signal: s,
		send,
		graded: { score: 3, grade, factors: [] },
	});
	const ctx = {
		journal: [],
		now: at + 60_000,
		shockUntil: 0,
		spread: 0.3,
		events: [],
		live: ALL_TIERS,
	};

	it("sends a good signal of each family, and holds each for the same reasons", () => {
		for (const over of [
			{ tier: "green" as const, strategy: "trend_pullback" as const },
			{ tier: "yellow" as const },
			{ tier: "hot" as const, strategy: "day_setup" as const },
			{ tier: "yellow" as const, strategy: "breakout" as const },
		]) {
			const s = sig(over);
			expect(sendBlock(setup(s), "15m", ctx)).toBeNull();
			expect(sendBlock(setup(s, false), "15m", ctx)).toContain("grade");
			expect(sendBlock(setup(s, true, null), "15m", ctx)).toContain("grade");
			const news = [{ at: at + 10 * 60_000, kind: "cpi" as const, title: "CPI" }];
			expect(sendBlock(setup(s), "15m", { ...ctx, events: news })).toBe("news CPI");
			expect(sendBlock(setup(s), "15m", { ...ctx, shockUntil: at + HOUR })).toBe("shock");
			expect(sendBlock(setup({ ...s, target: 4005 }), "15m", ctx)).toContain("العائد بعد السبريد");
		}
	});

	it("sends only the families allowed live; 🟢 and 🔥 are measured in the shadow", () => {
		const { live: _all, ...byDefault } = ctx;
		expect(LIVE_TIERS).toEqual(["yellow"]);
		expect(sendBlock(setup(sig({ tier: "yellow" })), "15m", byDefault)).toBeNull();
		expect(
			sendBlock(setup(sig({ tier: "green", strategy: "trend_pullback" })), "15m", byDefault),
		).toBe("shadow");
		expect(sendBlock(setup(sig({ tier: "hot", strategy: "day_setup" })), "15m", byDefault)).toBe(
			"shadow",
		);
		// A signal of no family counts as 🟢.
		expect(sendBlock(setup(sig({ tier: undefined })), "15m", byDefault)).toBe("shadow");
		// The other checks come first, so the shadow also records why it would have been held.
		expect(sendBlock(setup(sig({ tier: "green" }), false), "15m", byDefault)).toContain("grade");
	});

	it("holds signals when the market is closed or at its daily break", () => {
		const saturday = Date.UTC(2026, 11, 19, 10);
		expect(sendBlock(setup(sig({ issuedAt: saturday })), "15m", ctx)).toBe(
			"market closing or closed",
		);
		// 17:00 New York is the broker's daily break.
		const brk = Date.UTC(2026, 11, 16, 22);
		expect(sendBlock(setup(sig({ issuedAt: brk })), "15m", ctx)).toBe("market closing or closed");
	});
});

describe("🧪 practice ideas on clear moves", () => {
	it("suggests a trade on a 10$ drop within the hour, then reports its result", async () => {
		const f = dayFixture();
		// After the fixture's day: down 14$ in the last hour, then on down to the target.
		const last = (f.c5.at(-1) as Candle).close;
		const drop = fiveMin(
			[last, ...ramp(last, last - 14, 12)],
			(f.c5.at(-1) as Candle).openTime,
		).slice(1);
		const fall = fiveMin(
			[last - 14, ...ramp(last - 14, last - 40, 24)],
			(drop.at(-1) as Candle).openTime,
		).slice(1);
		const sourceOf = (c5: Candle[]): MarketSource => {
			const byTf: Record<string, Candle[]> = {
				"5m": c5,
				"15m": bucketOf(c5, 15 * 60_000),
				"1h": bucketOf(c5, HOUR),
				"4h": bucketOf(c5, HOUR),
				"1d": f.daily,
			};
			return {
				kind: "broker",
				serverTime: async () => clockNow,
				history: async (tf, n) => (byTf[tf] ?? []).slice(-n),
				latest: async (tf, n) => (byTf[tf] ?? []).slice(-n),
			};
		};
		const messages: string[] = [];
		const deps = (c5: Candle[]) => {
			const t = (c5.at(-1) as Candle).closeTime + 1 + 30_000;
			return {
				source: sourceOf(c5),
				quote: quoteAt(t),
				now: () => (clockNow = t),
				send: async (m: string) => {
					messages.push(m);
					return true;
				},
				timeframes: ["15m"] as const,
			};
		};
		const c1 = [...f.c5, ...drop];
		const t1 = (c1.at(-1) as Candle).closeTime + 1;
		expect(t1 % (15 * 60_000)).toBe(0);
		expect(t1 > DAY_OPEN).toBe(true);
		const r1 = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(t1) },
			{
				...deps(c1),
				// The assistants vote silently: Groq on every timeframe, Gemini fails.
				aiVote: async (ai: "groq" | "gemini") =>
					ai === "groq"
						? { ok: true as const, text: "VOTES 5m:up 15m:down 1h:flat 4h:up 1d:down", model: "m" }
						: { ok: false as const, error: "busy" },
			},
		);
		expect(r1.state.aiVotes.filter((v) => v.ai === "groq")).toHaveLength(5);
		expect(r1.state.aiVotes.every((v) => v.start > t1 - 1)).toBe(true);
		// Gemini votes on the hour only (its free quota is small): not on this 15-minute close.
		expect(r1.log.join(" ")).not.toContain("vote gemini");
		// 👥 At an hour's close the council members vote too, each on its own timeframes.
		const hourEnd = c1.findLastIndex((c) => (c.closeTime + 1) % HOUR === 0);
		const ch = c1.slice(0, hourEnd + 1);
		const tH = (ch.at(-1) as Candle).closeTime + 1;
		const councilRun = (ok: boolean) =>
			runOnce(
				{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(tH) },
				{
					...deps(ch),
					timeframes: ["1h"] as const,
					councilVote: async () =>
						ok
							? { ok: true as const, text: "VOTES 5m:up 15m:down 1h:up", model: "m" }
							: { ok: false as const, error: "slow" },
				},
			);
		// Members whose timeframes lack history (here 4h, 1d, the hour's USD view) stay silent.
		const rc = await councilRun(true);
		expect(rc.state.aiVotes.map((v) => [v.ai, v.tf, v.dir])).toEqual([
			["now", "5m", "up"],
			["now", "15m", "down"],
		]);
		expect((await councilRun(false)).log).toContain("council now: slow");
		// On the hour Gemini is asked too.
		const onHour = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(tH) },
			{
				...deps(ch),
				send: async () => true,
				timeframes: ["15m", "1h"] as const,
				aiVote: async () => ({ ok: false as const, error: "quota" }),
			},
		);
		expect(onHour.log).toContain("vote gemini: quota");
		// The deep day's long hourly history cannot be read: logged, the run goes on.
		const src = deps(c1).source;
		const rd = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(t1) },
			{
				...deps(c1),
				send: async () => true,
				source: {
					...src,
					history: async (tf: Interval, n: number) => {
						if (n === DEEP_HOURS) throw new Error("timeout");
						return src.history(tf, n);
					},
				},
			},
		);
		expect(rd.log).toContain("deep: Error: timeout");
		// 🚪 A member clearly below half after 100 scored votes is expelled, and it is said once.
		const said: string[] = [];
		const bad = Array.from({ length: 120 }, (_, k) => ({
			ai: "liquidity" as const,
			tf: "1h" as const,
			dir: "up" as const,
			at: t1 - 200 * HOUR + k,
			start: t1 - 199 * HOUR,
			hit: k < 40,
		}));
		const re = await runOnce(
			{ ...EMPTY_STATE, aiVotes: bad, sent: ["welcome:4", "keys:7"], lastDaily: damascusDate(t1) },
			{ ...deps(c1), send: async (t: string) => (said.push(t), true) },
		);
		expect(said.filter((t) => t.includes("🚪"))).toHaveLength(1);
		expect(re.state.sent).toContain("expel:liquidity");
		expect(messages.some((m) => m.includes("VOTES"))).toBe(false);
		expect(r1.log).toContain("15m: 🧪 move short");
		expect(r1.state.ideas).toHaveLength(1);
		expect(r1.state.journal).toHaveLength(0);
		expect(messages.filter((m) => m.startsWith("🧪 <b>اقتراح تجريبي: 🔴 بيع</b>"))).toHaveLength(1);
		// The next run on the same candle sends nothing new.
		await runOnce(r1.state, deps(c1));
		expect(messages.filter((m) => m.startsWith("🧪 <b>اقتراح تجريبي"))).toHaveLength(1);
		// Turned off by the user: still recorded, not sent.
		const quietMsgs = messages.length;
		const off = await runOnce(
			{
				...EMPTY_STATE,
				sent: ["welcome:4", "keys:7"],
				lastDaily: damascusDate(t1),
				settings: { balance: null, ideas: false },
			},
			deps(c1),
		);
		expect(off.state.ideas).toHaveLength(1);
		expect(off.log).toContain("15m: 🧪 move short (not sent: off)");
		expect(messages.slice(quietMsgs).some((m) => m.startsWith("🧪 <b>اقتراح تجريبي"))).toBe(false);
		// Nor in a shock pause.
		const shocked = await runOnce(
			{
				...EMPTY_STATE,
				sent: ["welcome:4", "keys:7"],
				lastDaily: damascusDate(t1),
				shockUntil: t1 + HOUR,
			},
			deps(c1),
		);
		expect(shocked.log).toContain("15m: 🧪 move short (not sent: shock)");
		messages.length = quietMsgs;
		const r2 = await runOnce(r1.state, deps([...c1, ...fall]));
		expect(r2.state.ideas[0]?.status).toBe("win");
		expect(messages.some((m) => m.includes("✅ وصل الهدف"))).toBe(true);
		// The fall goes on two hours later, after the first idea ended: a new idea.
		expect(r2.state.ideas).toHaveLength(2);
	});

	it("reads stored ideas back", () => {
		expect(parseState({}).ideas).toEqual([]);
		expect(parseState({}).aiVotes).toEqual([]);
	});
});

describe("the system's decision for the simple analysis", () => {
	it("is the open signal on that timeframe, else the rules' last reading", () => {
		const sig = {
			strategy: "trend_pullback",
			strategyVersion: "1.0.0",
			side: "short",
			index: 0,
			issuedAt: HOUR - 1,
			reference: 100,
			entryZone: [99, 101],
			stop: 110,
			target: 80,
			rr: 2,
			atr: 10,
			regime: "strong_downtrend",
			reasons: [],
			expiresAt: 2 * HOUR,
		} as Signal;
		expect(systemDecision(EMPTY_STATE, "15m")).toEqual({});
		const withReason = {
			...EMPTY_STATE,
			decisions: { "15m": { kind: "no_trade" as const, reason: "لا ارتداد", at: 0, close: 1 } },
		};
		expect(systemDecision(withReason, "15m")).toEqual({ reason: "لا ارتداد" });
		expect(systemDecision(withReason, "4h")).toEqual({});
		const open: JournalEntry = {
			id: "x",
			signal: sig,
			seenAt: 0,
			status: "open",
			r: null,
			note: "",
		};
		const d = systemDecision({ ...withReason, journal: [open] }, "1h");
		expect(d.signal?.side).toBe(sig.side);
		expect(
			systemDecision({ ...withReason, journal: [{ ...open, status: "win", r: 1 }] }, "1h"),
		).toEqual({});
		expect(parseSettings({ balance: "10", lastTf: "4h" })).toEqual({ balance: "10", lastTf: "4h" });
		expect(parseSettings({ lastTf: "2m" })).toEqual({ balance: null });
		expect(parseSettings({ ideas: false })).toEqual({ balance: null, ideas: false });
		expect(parseSettings({ ideas: true })).toEqual({ balance: null });
	});
});
