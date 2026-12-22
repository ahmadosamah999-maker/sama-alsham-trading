import { describe, expect, it } from "vitest";
import { MAX_BARS_PER_BATCH, parseIngest, parseStatus, readStatus } from "../../src/server/ingest";

const NOW = Date.UTC(2026, 11, 15, 10, 7, 3);
const T = Date.UTC(2026, 11, 15, 10, 0) / 1000; // the 10:00 5m bar closed at 10:05
const base = {
	symbol: "XAUUSD",
	digits: 2,
	bid: 3667.22,
	ask: 3667.5,
	time: Math.floor(NOW / 1000),
	tf: "5m",
	bars: [[T, 3666, 3668, 3665, 3667, 120]],
};

describe("parseIngest", () => {
	it("accepts a clean batch and converts times to milliseconds", () => {
		const r = parseIngest(base, NOW);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.batch.quote).toEqual({
			symbol: "XAUUSD",
			bid: 3667.22,
			ask: 3667.5,
			digits: 2,
			at: base.time * 1000,
		});
		expect(r.batch.rows[0]).toEqual({
			tf: "5m",
			open_time: T * 1000,
			open: 3666,
			high: 3668,
			low: 3665,
			close: 3667,
			volume: 120,
		});
		// 4h and daily bars follow the broker's day: no UTC alignment required.
		const h4 = parseIngest(
			{ ...base, tf: "4h", bars: [[T - 2 * 3600 - 14400, 3666, 3668, 3665, 3667, 1]] },
			NOW,
		);
		expect(h4.ok).toBe(true);
		// Months-old history far from today's price is still gold: accepted.
		expect(parseIngest({ ...base, bars: [[T, 2600, 2610, 2590, 2605, 1]] }, NOW).ok).toBe(true);
		expect(parseIngest({ ...base, symbol: "GOLD#" }, NOW).ok).toBe(true);
		// Dollar pairs: hourly candles, stored apart.
		const H = Date.UTC(2026, 11, 15, 9) / 1000;
		const fx = parseIngest(
			{
				...base,
				symbol: "eurusd.m",
				bid: 1.1,
				ask: 1.1001,
				tf: "1h",
				bars: [[H, 1.1, 1.101, 1.099, 1.1005, 5]],
			},
			NOW,
		);
		expect(fx.ok && fx.batch.fx).toBe("EURUSD");
		expect(r.ok && r.batch.fx).toBeNull();
		expect(r.ok && r.batch.forming).toBeNull();
		const live = parseIngest(
			{ ...base, bars: [], forming: { "5m": [T + 300, 3667.1], "1d": [T - 36000, 3650] } },
			NOW,
		);
		expect(live.ok && live.batch.forming).toEqual({
			"5m": [(T + 300) * 1000, 3667.1],
			"1d": [(T - 36000) * 1000, 3650],
		});
	});

	it("refuses anything doubtful, with a reason", () => {
		const bad = (patch: object) => {
			const r = parseIngest({ ...base, ...patch }, NOW);
			return r.ok ? "accepted" : r.error;
		};
		expect(bad({ tf: "1m" })).toContain("bad payload");
		expect(bad({ ask: 3000 })).toBe("ask below bid");
		expect(bad({ time: base.time - 3600 })).toContain("clock");
		expect(bad({ bars: [[T + 60, 3666, 3668, 3665, 3667, 1]] })).toContain("UTC boundary");
		// A bar on Saturday (gold is closed): MT4's clock offset was read wrong, all refused.
		const sat = Date.UTC(2026, 11, 12, 8, 0) / 1000;
		expect(
			bad({
				bars: [
					[T - 86_400, 3666, 3668, 3665, 3667, 1],
					[sat, 3666, 3668, 3665, 3667, 1],
				],
			}),
		).toContain("Saturday");
		// An old Saturday bar (the broker's Sunday session in past years) is skipped, not refused.
		const oldSat = Date.UTC(2021, 7, 21, 22, 0) / 1000;
		const sun = Date.UTC(2026, 11, 13, 22, 0) / 1000;
		const daily = parseIngest(
			{
				...base,
				tf: "1d",
				bars: [
					[oldSat, 3666, 3668, 3665, 3667, 1],
					[sun, 3666, 3668, 3665, 3667, 1],
				],
			},
			NOW,
		);
		expect(daily.ok).toBe(true);
		if (daily.ok) expect(daily.batch.rows.map((r) => r.open_time)).toEqual([sun * 1000]);
		expect(bad({ bars: [[T, 3666, 3665, 3664, 3667, 1]] })).toContain("invalid OHLC");
		expect(bad({ bars: [[T, 3666, 3668, 3669, 3667, 1]] })).toContain("invalid OHLC");
		expect(bad({ bars: [[T + 600, 3666, 3668, 3665, 3667, 1]] })).toContain("not closed");
		expect(bad({ bars: [[T, 1, 1.2, 0.9, 1, 1]] })).toContain("far from");
		expect(bad({ bars: [[T, 20000, 20001, 19999, 20000, 1]] })).toContain("far from");
		expect(bad({ symbol: "GBPUSD" })).toContain("not gold");
		expect(bad({ symbol: "EURUSD", bid: 1.1, ask: 1.1001 })).toContain("only 1h");
		expect(
			bad({ bars: Array.from({ length: MAX_BARS_PER_BATCH + 1 }, () => base.bars[0]) }),
		).toContain("bad payload");
		expect(parseIngest(null, NOW).ok).toBe(false);
	});
});

describe("silver (XAGUSD) for the council", () => {
	it("is stored apart like the dollar pairs, hourly only", () => {
		const H = Date.UTC(2026, 11, 15, 9, 0) / 1000;
		const r = parseIngest(
			{
				...base,
				symbol: "XAGUSD.m",
				bid: 42.1,
				ask: 42.2,
				tf: "1h",
				bars: [[H, 42, 42.3, 41.9, 42.1, 5]],
			},
			NOW,
		);
		expect(r.ok && r.batch.fx).toBe("XAGUSD");
	});
});

describe("SamaFeed's status report (4.6)", () => {
	it("reads whether MT4 is connected and how long without a price", () => {
		const now = Date.UTC(2026, 11, 17, 15);
		expect(
			parseStatus({ symbol: "XAUUSD", status: { connected: false, idleSec: 300 } }, now),
		).toEqual({
			connected: false,
			idleSec: 300,
			seenAt: now,
		});
		expect(
			parseStatus({ symbol: "EURUSD", status: { connected: true, idleSec: 1 } }, now),
		).toBeNull();
		expect(parseStatus({ symbol: "XAUUSD", bid: 1 }, now)).toBeNull();
		expect(parseStatus(null, now)).toBeNull();
		expect(readStatus({ bid: 1, status: { connected: true, idleSec: 5, seenAt: now } })).toEqual({
			connected: true,
			idleSec: 5,
			seenAt: now,
		});
		expect(readStatus({ status: { connected: "yes" } })).toBeNull();
		expect(readStatus(null)).toBeNull();
	});
});
