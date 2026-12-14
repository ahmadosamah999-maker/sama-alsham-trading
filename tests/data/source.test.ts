import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/data/binance";
import {
	BrokerDataError,
	binanceSource,
	brokerSource,
	isQuoteFresh,
	parseQuote,
	rowsToCandles,
	spreadOf,
	tickSizeOf,
} from "../../src/data/source";

const M5 = 300_000;
const T = Date.UTC(2026, 11, 15, 10);

describe("rowsToCandles", () => {
	it("builds sorted unique candles and rejects malformed rows", () => {
		const c = rowsToCandles(
			[
				[T + M5, 2, 3, 1, 2, 5],
				[T, 1, 2, 0.5, 1.5, 4],
				[T + M5, 2, 4, 1, 3, 6],
			],
			"5m",
		);
		expect(c.map((x) => x.openTime)).toEqual([T, T + M5]);
		expect(c[1]).toMatchObject({ close: 3, closeTime: T + 2 * M5 - 1 });
		expect(() => rowsToCandles([[T, 1, 2]], "5m")).toThrow(BrokerDataError);
	});
});

describe("brokerSource", () => {
	const feed: FetchLike = async (url) => {
		const u = new URL(url);
		const limit = Number(u.searchParams.get("limit"));
		const rows = Array.from({ length: limit }, (_, i) => [T + i * M5, 1, 2, 0.5, 1.5, 1]);
		return { ok: true, status: 200, json: async () => ({ now: T + 99, candles: rows }) };
	};
	it("reads time, history and the latest candles from the server feed", async () => {
		const s = brokerSource(feed, "https://x.test/f");
		expect(s.kind).toBe("broker");
		expect(await s.serverTime()).toBe(T + 99);
		const seen: number[] = [];
		expect(await s.history("5m", 3, (n) => seen.push(n))).toHaveLength(3);
		expect(seen).toEqual([3]);
		expect(await s.history("5m", 2)).toHaveLength(2);
		expect(await s.latest("5m", 4)).toHaveLength(4);
	});

	it("fails loudly on HTTP errors and unexpected bodies", async () => {
		const bad = brokerSource(async () => ({ ok: false, status: 503, json: async () => ({}) }), "u");
		await expect(bad.latest("5m", 1)).rejects.toThrow("HTTP 503");
		const odd = brokerSource(
			async () => ({ ok: true, status: 200, json: async () => ({ now: "x" }) }),
			"u",
		);
		await expect(odd.latest("5m", 1)).rejects.toThrow(BrokerDataError);
	});
});

describe("binanceSource", () => {
	it("wraps the Binance REST helpers", async () => {
		const calls: string[] = [];
		const fetchFn: FetchLike = async (url) => {
			calls.push(url);
			if (url.includes("/time"))
				return { ok: true, status: 200, json: async () => ({ serverTime: 42 }) };
			return { ok: true, status: 200, json: async () => [] };
		};
		const s = binanceSource(fetchFn);
		expect(await s.serverTime()).toBe(42);
		expect(await s.latest("5m", 2)).toEqual([]);
		expect(await s.history("5m", 2, () => {})).toEqual([]);
		expect(await s.history("5m", 2)).toEqual([]);
		expect(calls.some((u) => u.includes("interval=5m"))).toBe(true);
	});
});

describe("quotes", () => {
	it("validates quotes and derives spread, tick size and freshness", () => {
		const q = parseQuote({ symbol: "XAUUSD", bid: 3667.22, ask: 3667.5, digits: 2, at: T });
		expect(q).not.toBeNull();
		if (!q) return;
		expect(spreadOf(q)).toBeCloseTo(0.28, 10);
		expect(tickSizeOf(q)).toBe("0.01");
		expect(isQuoteFresh(q, T + 60_000)).toBe(true);
		expect(isQuoteFresh(q, T + 10 * 60_000)).toBe(false);
		expect(isQuoteFresh(null, T)).toBe(false);
		expect(parseQuote({ ...q, ask: 1 })).toBeNull();
		expect(parseQuote({ symbol: "" })).toBeNull();
	});
});
