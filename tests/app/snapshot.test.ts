import { describe, expect, it } from "vitest";
import { PARAMS_V1 } from "../../src/analysis/params";
import { buildSnapshot, judgeData, loadSnapshot, refreshSnapshot } from "../../src/app/snapshot";
import { checkCandles } from "../../src/core/candles";
import type { Candle } from "../../src/core/types";
import type { FetchLike } from "../../src/data/binance";
import { syntheticCandles } from "../fixtures/synthetic";

const HOUR = 3_600_000;
const candles = syntheticCandles(1200, 5, Date.UTC(2026, 10, 2));
const last = candles.at(-1) as Candle;
/** Exchange "now": 10 minutes into the candle after the last one. */
const NOW = last.closeTime + 1 + 10 * 60_000;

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

/** Fake Binance: serves `all` with limit/endTime like the real API, plus server time. */
function fakeBinance(all: Candle[], serverTime: number): FetchLike {
	return async (url) => {
		const u = new URL(url);
		if (u.pathname === "/fapi/v1/time")
			return { ok: true, status: 200, json: async () => ({ serverTime }) };
		const limit = Number(u.searchParams.get("limit"));
		const end = u.searchParams.get("endTime");
		const rows = all.filter((c) => end === null || c.openTime <= Number(end)).slice(-limit);
		return { ok: true, status: 200, json: async () => rows.map(toRow) };
	};
}

describe("buildSnapshot", () => {
	it("decides on the last closed candle and drops the forming one", () => {
		const forming: Candle = {
			...last,
			openTime: last.openTime + HOUR,
			closeTime: last.closeTime + HOUR,
		};
		const s = buildSnapshot([...candles, forming], "1h", PARAMS_V1, 0, NOW);
		expect(s.candles).toHaveLength(candles.length);
		expect(s.dataStatus.ok).toBe(true);
		expect(s.features.candles).toBe(s.candles);
		expect(["signal", "no_trade"]).toContain(s.decision.kind);
	});

	it("applies the clock offset", () => {
		// Local clock 2 hours behind the exchange: the last candle must still count as fresh.
		const s = buildSnapshot(candles, "1h", PARAMS_V1, 2 * HOUR, NOW - 2 * HOUR);
		expect(s.dataStatus.ok).toBe(true);
	});

	it("refuses to decide on stale or broken data", () => {
		const stale = buildSnapshot(candles, "1h", PARAMS_V1, 0, NOW + 3 * HOUR);
		expect(stale.dataStatus.ok).toBe(false);
		expect(stale.decision).toMatchObject({
			kind: "no_trade",
			reason: expect.stringMatching(/قديمة/),
		});

		const gap = candles.filter((_, k) => k !== candles.length - 20);
		const broken = buildSnapshot(gap, "1h", PARAMS_V1, 0, NOW);
		expect(broken.decision).toMatchObject({
			kind: "no_trade",
			reason: expect.stringMatching(/gap/),
		});
	});

	it("accepts old gaps outside the recent window", () => {
		const oldGap = candles.filter((_, k) => k !== 100);
		expect(buildSnapshot(oldGap, "1h", PARAMS_V1, 0, NOW).dataStatus.ok).toBe(true);
	});
});

describe("news filter in the live decision", () => {
	it("turns a signal into no-trade when a major release is near", async () => {
		const { EVENTS } = await import("../../src/analysis/news");
		// Find a seed whose last candle gives a signal, then move the history so that the
		// signal is issued 20 minutes before a real CPI release.
		const cpi = EVENTS.find((e) => e.kind === "cpi" && e.at > Date.UTC(2027, 0, 1))?.at ?? 0;
		for (let seed = 1; seed < 400; seed++) {
			const end = cpi - 20 * 60_000;
			const lastClose = end - (end % HOUR); // signal issued at a whole hour before the release
			const start = lastClose - 1200 * HOUR;
			const series = syntheticCandles(1200, seed, start);
			const plain = buildSnapshot(series, "1h", PARAMS_V1, 0, lastClose + 60_000);
			if (
				plain.dataStatus.ok &&
				plain.decision.kind === "no_trade" &&
				plain.decision.reason.includes("خبراً")
			) {
				expect(plain.decision.reason).toContain("CPI");
				return;
			}
		}
		throw new Error("no seed produced a signal near the release");
	});
});

describe("judgeData", () => {
	it("reports an empty history", () => {
		expect(judgeData([], checkCandles([], "1h"), NOW, HOUR)).toEqual({
			ok: false,
			reason: "لا توجد شموع مغلقة",
		});
	});
});

describe("loadSnapshot / refreshSnapshot", () => {
	it("loads history, measures the clock, then merges new candles on refresh", async () => {
		const clock = { now: () => NOW - 1500 }; // phone 1.5 s behind the exchange
		const older = candles.slice(0, -1);
		const s1 = await loadSnapshot(
			fakeBinance(older, NOW - HOUR),
			{ now: () => NOW - HOUR - 1500 },
			PARAMS_V1,
			"1h",
			5000,
		);
		expect(s1.clockOffsetMs).toBe(1500);
		expect(s1.candles).toHaveLength(older.length);

		const s2 = await refreshSnapshot(s1, fakeBinance(candles, NOW), clock, PARAMS_V1);
		expect(s2.candles).toHaveLength(candles.length);
		expect(s2.candles.at(-1)).toEqual(last);
		expect(s2.clockOffsetMs).toBe(1500);
	});
});

describe("short timeframes", () => {
	const MIN5 = 5 * 60_000;
	const five = syntheticCandles(2400, 9, Date.UTC(2026, 11, 7)).map((c, k) => {
		const openTime = Date.UTC(2026, 11, 7) + k * MIN5;
		return { ...c, openTime, closeTime: openTime + MIN5 - 1 };
	});
	const lastFive = five.at(-1) as Candle;

	it("builds 10-minute candles from pairs of closed 5-minute candles", () => {
		const now = lastFive.closeTime + 1 + 30_000;
		const s = buildSnapshot(five, "10m", PARAMS_V1, 0, now);
		expect(s.candles).toHaveLength(1200);
		expect(s.candles[0]?.closeTime).toBe(Date.UTC(2026, 11, 7) + 10 * 60_000 - 1);
		expect(s.features.stepMs).toBe(10 * 60_000);
		expect(s.dataStatus.ok).toBe(true);
		if (s.decision.kind === "signal") {
			expect(s.decision.signal.expiresAt - s.decision.signal.issuedAt).toBe(10 * 60_000 + 1);
		}
	});

	it("drops a half-formed 10-minute candle", () => {
		// Only the first 5 minutes of the last 10-minute block have closed.
		const s = buildSnapshot(five.slice(0, -1), "10m", PARAMS_V1, 0, lastFive.openTime + 1000);
		expect(s.candles).toHaveLength(1199);
	});

	it("marks 5-minute data stale after 6 minutes without a new candle", () => {
		const s = buildSnapshot(five, "5m", PARAMS_V1, 0, lastFive.closeTime + 7 * 60_000);
		expect(s.dataStatus.ok).toBe(false);
	});

	it("loads the right Binance interval for each timeframe", async () => {
		const seen: string[] = [];
		const fetchFn: FetchLike = async (url) => {
			seen.push(url);
			const u = new URL(url);
			if (u.pathname === "/fapi/v1/time")
				return { ok: true, status: 200, json: async () => ({ serverTime: 0 }) };
			return { ok: true, status: 200, json: async () => [] };
		};
		await loadSnapshot(fetchFn, { now: () => 0 }, PARAMS_V1, "10m");
		expect(seen.some((u) => u.includes("interval=5m"))).toBe(true);
		const progress: number[] = [];
		await loadSnapshot(fetchFn, { now: () => 0 }, PARAMS_V1, "1m", 10, (n) => progress.push(n));
		expect(seen.some((u) => u.includes("interval=1m"))).toBe(true);
		expect(progress).toEqual([]); // the fake exchange is empty: no page, no progress
	});
});
