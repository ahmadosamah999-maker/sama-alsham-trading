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
		const s = buildSnapshot([...candles, forming], PARAMS_V1, 0, NOW);
		expect(s.candles).toHaveLength(candles.length);
		expect(s.dataStatus.ok).toBe(true);
		expect(s.features.candles).toBe(s.candles);
		expect(["signal", "no_trade"]).toContain(s.decision.kind);
	});

	it("applies the clock offset", () => {
		// Local clock 2 hours behind the exchange: the last candle must still count as fresh.
		const s = buildSnapshot(candles, PARAMS_V1, 2 * HOUR, NOW - 2 * HOUR);
		expect(s.dataStatus.ok).toBe(true);
	});

	it("refuses to decide on stale or broken data", () => {
		const stale = buildSnapshot(candles, PARAMS_V1, 0, NOW + 3 * HOUR);
		expect(stale.dataStatus.ok).toBe(false);
		expect(stale.decision).toMatchObject({
			kind: "no_trade",
			reason: expect.stringMatching(/قديمة/),
		});

		const gap = candles.filter((_, k) => k !== candles.length - 20);
		const broken = buildSnapshot(gap, PARAMS_V1, 0, NOW);
		expect(broken.decision).toMatchObject({
			kind: "no_trade",
			reason: expect.stringMatching(/gap/),
		});
	});

	it("accepts old gaps outside the recent window", () => {
		const oldGap = candles.filter((_, k) => k !== 100);
		expect(buildSnapshot(oldGap, PARAMS_V1, 0, NOW).dataStatus.ok).toBe(true);
	});
});

describe("judgeData", () => {
	it("reports an empty history", () => {
		expect(judgeData([], checkCandles([], "1h"), NOW)).toEqual({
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
