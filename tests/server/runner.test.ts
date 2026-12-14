import { describe, expect, it } from "vitest";
import { PARAMS_V1 } from "../../src/analysis/params";
import type { JournalEntry } from "../../src/app/journal";
import { buildSnapshot } from "../../src/app/snapshot";
import type { Candle } from "../../src/core/types";
import type { FetchLike } from "../../src/data/binance";
import {
	type BotState,
	dailyReport,
	damascusDate,
	EMPTY_STATE,
	lastClosedOpen,
	parseState,
	resultText,
	runOnce,
	signalText,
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

function toRow(c: Candle): unknown[] {
	return [
		c.openTime,
		String(c.open),
		String(c.high),
		String(c.low),
		String(c.close),
		String(c.volume),
		c.closeTime,
	];
}

function fakeBinance(
	candles: () => Candle[],
	serverTime: () => number,
	opts: { rulesFail?: boolean } = {},
): FetchLike {
	return async (url) => {
		const u = new URL(url);
		if (u.pathname === "/fapi/v1/time")
			return { ok: true, status: 200, json: async () => ({ serverTime: serverTime() }) };
		if (u.pathname === "/fapi/v1/exchangeInfo") {
			if (opts.rulesFail) throw new Error("offline");
			return {
				ok: true,
				status: 200,
				json: async () => ({
					symbols: [
						{
							symbol: "XAUUSDT",
							status: "TRADING",
							filters: [
								{ filterType: "PRICE_FILTER", tickSize: "0.01" },
								{ filterType: "LOT_SIZE", stepSize: "0.001", minQty: "0.001" },
								{ filterType: "MIN_NOTIONAL", notional: "5" },
							],
						},
					],
				}),
			};
		}
		const limit = Number(u.searchParams.get("limit"));
		const end = u.searchParams.get("endTime");
		const rows = candles()
			.filter((c) => end === null || c.openTime <= Number(end))
			.slice(-limit);
		return { ok: true, status: 200, json: async () => rows.map(toRow) };
	};
}

describe("helpers", () => {
	it("knows which candle has closed, with a grace period", () => {
		const t = Date.UTC(2026, 0, 1, 10);
		expect(lastClosedOpen(t + 3_000, HOUR)).toBe(t - 2 * HOUR);
		expect(lastClosedOpen(t + 6_000, HOUR)).toBe(t - HOUR);
	});

	it("formats the Damascus date", () => {
		expect(damascusDate(Date.UTC(2026, 0, 1, 22))).toBe("2026-01-02");
	});

	it("parses stored state defensively", () => {
		expect(parseState(null)).toEqual(EMPTY_STATE);
		expect(
			parseState({
				lastBar: { "1h": 5, bad: "x" },
				sent: ["a", 3],
				lastDaily: "d",
				tickSize: "0.01",
			}),
		).toEqual({
			journal: [],
			lastBar: { "1h": 5 },
			sent: ["a"],
			lastDaily: "d",
			tickSize: "0.01",
			settings: EMPTY_STATE.settings,
			updateId: 0,
			decisions: {},
		});
		expect(parseState({ lastBar: null }).lastBar).toEqual({});
	});
});

describe("runOnce", () => {
	const n = findSignalEnd();
	const history = all.slice(0, n);
	const last = history.at(-1) as Candle;
	// 2 minutes after the signal candle closed, at 05:00 UTC-ish so no daily report.
	const now = last.closeTime + 1 + 2 * 60_000;

	it("sends a welcome once, then the signal, then its result", async () => {
		const messages: string[] = [];
		let candles = history;
		let t = now;
		const deps = {
			fetchFn: fakeBinance(
				() => candles,
				() => t,
			),
			now: () => t,
			send: async (m: string) => {
				messages.push(m);
				return true;
			},
			timeframes: ["1h"] as const,
		};
		const r1 = await runOnce(EMPTY_STATE, deps);
		expect(messages[0]).toBe(WELCOME);
		expect(messages.some((m) => m.includes("سما الشام · ذهب"))).toBe(true);
		expect(r1.state.journal).toHaveLength(1);
		expect(r1.state.tickSize).toBe("0.01");
		expect(r1.state.lastBar["1h"]).toBe(last.openTime);

		// Same minute again: nothing new is sent.
		const count = messages.length;
		const r2 = await runOnce(r1.state, deps);
		expect(messages.length).toBe(count);

		// Time moves on 30 hours: the signal resolves and its result is sent once.
		candles = all.slice(0, n + 30);
		t = (candles.at(-1) as Candle).closeTime + 1 + 2 * 60_000;
		const r3 = await runOnce(r2.state, deps);
		const entry = r3.state.journal[0];
		expect(entry?.status).not.toBe("open");
		const resKey = `res:${entry?.id}`;
		expect(r3.state.sent).toContain(resKey);
		expect(messages.at(-1)).toMatch(/نتيجة|أُلغيت|تقرير/);
	});

	it("retries a message that failed, and never sends a result for an unseen signal", async () => {
		const messages: string[] = [];
		let ok = false;
		const deps = {
			fetchFn: fakeBinance(
				() => history,
				() => now,
				{ rulesFail: true },
			),
			now: () => now,
			send: async (m: string) => {
				if (ok) messages.push(m);
				return ok;
			},
			timeframes: ["1h"] as const,
		};
		const r1 = await runOnce(EMPTY_STATE, deps);
		expect(r1.state.sent).toEqual([]);
		expect(r1.state.tickSize).toBeNull();
		expect(r1.log.some((l) => l.startsWith("send failed"))).toBe(true);
		expect(r1.log.some((l) => l.startsWith("contract rules"))).toBe(true);
		ok = true;
		const r2 = await runOnce(r1.state, deps);
		expect(messages.some((m) => m.includes("سما الشام · ذهب"))).toBe(true);
		expect(r2.state.sent.some((k) => k.startsWith("sig:"))).toBe(true);
	});

	it("does not mark stale data as processed, and logs fetch errors", async () => {
		const later = now + 5 * HOUR;
		const r = await runOnce(EMPTY_STATE, {
			fetchFn: fakeBinance(
				() => history,
				() => later,
			),
			now: () => later,
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(r.state.lastBar["1h"]).toBeUndefined();
		expect(r.log.some((l) => l.startsWith("1h:"))).toBe(true);
		const broken = await runOnce(EMPTY_STATE, {
			fetchFn: async () => {
				throw new Error("down");
			},
			now: () => now,
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(broken.log.some((l) => l.includes("down"))).toBe(true);
	});

	it("sends the daily report once a day after 09:00 Damascus", async () => {
		const morning = Date.UTC(2026, 11, 15, 7);
		const messages: string[] = [];
		const state: BotState = { ...EMPTY_STATE, sent: ["welcome"] };
		const deps = {
			fetchFn: fakeBinance(
				() => [],
				() => morning,
			),
			now: () => morning,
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
			{ ...EMPTY_STATE, sent: ["welcome", ...sent], lastDaily: damascusDate(now) },
			{
				fetchFn: fakeBinance(
					() => [],
					() => now,
				),
				now: () => now,
				send: async () => true,
				timeframes: [],
			},
		);
		expect(r.state.sent).toHaveLength(1000);
	});
});

describe("dailyReport", () => {
	it("mentions news, results and the guard", () => {
		const t = Date.UTC(2027, 0, 8, 6);
		const text = dailyReport(EMPTY_STATE, t);
		expect(text).toContain("النظام يعمل");
		expect(text).toContain("الوظائف");
		expect(dailyReport(EMPTY_STATE, Date.UTC(2027, 0, 20, 6))).toContain("لا أخبار قوية");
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

	it("writes results, cancellations and unknown timeframes", () => {
		expect(resultText(entry({ status: "cancelled" }))).toContain(
			"أُلغيت إشارة الشراء · فريم 15 دقيقة",
		);
		expect(resultText(entry({ status: "cancelled" }, { side: "short" }))).toContain("البيع");
		expect(resultText(entry({ status: "win", r: 2 }))).toContain("+2.00R");
		expect(resultText(entry({ status: "loss", r: null }, { expiresAt: t + 7 }))).toContain(
			"فريم \n",
		);
		expect(signalText(entry({}, { expiresAt: t + 7 }), null)).toContain("3679.00");
	});

	it("reports results and the guard, and sends a guard stop once", async () => {
		const losses = Array.from({ length: 8 }, (_, k) =>
			entry(
				{ status: "loss", r: -1.05 },
				{ issuedAt: t - (k + 1) * 60_000 - 1, expiresAt: t - 1000 },
			),
		);
		const state: BotState = {
			...EMPTY_STATE,
			journal: losses,
			sent: ["welcome"],
			lastDaily: damascusDate(t),
		};
		const report = dailyReport(state, t);
		expect(report).toContain("نتائج مغلقة: 8");
		expect(report).toContain("⛔️");
		const messages: string[] = [];
		const deps = {
			fetchFn: (async () => {
				throw new Error("x");
			}) as FetchLike,
			now: () => t,
			send: async (m: string) => {
				messages.push(m);
				return true;
			},
			timeframes: [] as const,
		};
		const r = await runOnce({ ...state, tickSize: "0.01" }, deps);
		expect(messages.filter((m) => m.includes("توقف الحماية"))).toHaveLength(1);
		await runOnce(r.state, deps);
		expect(messages.filter((m) => m.includes("توقف الحماية"))).toHaveLength(1);
	});
});

describe("commands and decisions inside a run", () => {
	it("obeys only the user's chat, remembers settings and moves the update offset", async () => {
		const t = Date.UTC(2026, 11, 15, 12);
		const replies: string[] = [];
		const r = await runOnce(
			{ ...EMPTY_STATE, sent: ["welcome"], lastDaily: damascusDate(t), tickSize: "0.01" },
			{
				fetchFn: async () => {
					throw new Error("offline");
				},
				now: () => t,
				send: async (m) => {
					replies.push(m);
					return !m.includes("رصيد");
				},
				timeframes: [],
				chatId: "42",
				getUpdates: async (offset) => {
					expect(offset).toBe(0);
					return [
						{ updateId: 10, chatId: "42", text: "/offset -1.5" },
						{ updateId: 11, chatId: "999", text: "/offset 50" },
						{ updateId: 12, chatId: "42", text: "/balance 2000" },
					];
				},
			},
		);
		expect(r.state.settings).toEqual({ offset: -1.5, offsetAt: t, balance: "2000" });
		expect(r.state.updateId).toBe(13);
		expect(replies).toHaveLength(2);
		expect(r.log).toContain("send failed: command reply");
		const broken = await runOnce(r.state, {
			fetchFn: async () => ({ ok: true, status: 200, json: async () => ({}) }),
			now: () => t,
			send: async () => true,
			timeframes: [],
			chatId: "42",
			getUpdates: async () => {
				throw new Error("telegram down");
			},
		});
		expect(broken.log.some((l) => l.includes("telegram down"))).toBe(true);
		expect(broken.state.settings).toEqual(r.state.settings);
	});

	it("records the latest decision per timeframe and reads it back", async () => {
		const n = findSignalEnd();
		const history = all.slice(0, n + 3);
		const now = (history.at(-1) as Candle).closeTime + 1 + 2 * 60_000;
		const r = await runOnce(EMPTY_STATE, {
			fetchFn: fakeBinance(
				() => history,
				() => now,
			),
			now: () => now,
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(r.state.decisions["1h"]?.at).toBe((history.at(-1) as Candle).closeTime);
		const back = parseState(JSON.parse(JSON.stringify(r.state)));
		expect(back.decisions).toEqual(r.state.decisions);
		const stale = await runOnce(EMPTY_STATE, {
			fetchFn: fakeBinance(
				() => history,
				() => now + 9 * 3_600_000,
			),
			now: () => now + 9 * 3_600_000,
			send: async () => true,
			timeframes: ["1h"],
		});
		expect(stale.state.decisions["1h"]?.kind).toBe("bad_data");
		expect(
			parseState({ decisions: { "1h": { kind: "weird" }, "5m": null }, settings: { offset: "x" } }),
		).toMatchObject({
			decisions: {},
			settings: { offset: null, offsetAt: 0, balance: null },
		});
	});
});
