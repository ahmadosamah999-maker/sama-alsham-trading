import { describe, expect, it } from "vitest";
import {
	BinanceDataError,
	type FetchLike,
	fetchContractRules,
	fetchHistory,
	fetchKlines,
	fetchLastPrice,
	fetchServerTime,
	parseContractRules,
	parseKlines,
} from "../../src/data/binance";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 14, 0);

/** A row exactly as Binance returns it: prices and volumes are strings. */
function row(openTime: number, close = "4180.50"): unknown[] {
	return [
		openTime,
		"4178.10",
		"4185.00",
		"4175.20",
		close,
		"1532.418",
		openTime + HOUR - 1,
		"6405123.11",
		2311,
		"801.2",
		"3349000.1",
		"0",
	];
}

function okJson(body: unknown) {
	return { ok: true, status: 200, json: async () => body };
}

describe("parseKlines", () => {
	it("converts string decimals to numbers", () => {
		const [c] = parseKlines([row(T0)]);
		expect(c).toEqual({
			openTime: T0,
			closeTime: T0 + HOUR - 1,
			open: 4178.1,
			high: 4185,
			low: 4175.2,
			close: 4180.5,
			volume: 1532.418,
		});
	});

	it("rejects malformed responses instead of guessing", () => {
		expect(() => parseKlines({ code: -1121, msg: "Invalid symbol." })).toThrow(BinanceDataError);
		expect(() => parseKlines([[T0, "abc", "1", "1", "1", "1", T0 + HOUR - 1]])).toThrow(
			BinanceDataError,
		);
		expect(() => parseKlines([[T0, "1", "1", "1"]])).toThrow(BinanceDataError);
		expect(() => parseKlines([["x", "1", "1", "1", "1", "1", 2]])).toThrow(BinanceDataError);
	});
});

describe("fetchKlines", () => {
	it("builds the documented URL", async () => {
		let seen = "";
		const fetchFn: FetchLike = async (url) => {
			seen = url;
			return okJson([row(T0)]);
		};
		await fetchKlines(fetchFn, { interval: "1h", limit: 3, endTime: T0 + 5 });
		expect(seen).toBe(
			"https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=1h&limit=3&endTime=" +
				String(T0 + 5),
		);
	});

	it("rejects an out-of-range limit before calling the network", async () => {
		const fetchFn: FetchLike = async () => {
			throw new Error("should not be called");
		};
		await expect(fetchKlines(fetchFn, { interval: "1h", limit: 1501 })).rejects.toThrow(RangeError);
		await expect(fetchKlines(fetchFn, { interval: "1h", limit: 0 })).rejects.toThrow(RangeError);
	});

	it("explains HTTP errors", async () => {
		const status =
			(s: number): FetchLike =>
			async () => ({ ok: false, status: s, json: async () => ({}) });
		await expect(fetchKlines(status(429), { interval: "1h" })).rejects.toThrow(/rate limit/);
		await expect(fetchKlines(status(451), { interval: "1h" })).rejects.toThrow(/location/);
		await expect(fetchKlines(status(500), { interval: "1h" })).rejects.toThrow(/HTTP 500/);
	});

	it("wraps network failures", async () => {
		const down: FetchLike = async () => {
			throw new TypeError("Failed to fetch");
		};
		await expect(fetchKlines(down, { interval: "1h" })).rejects.toThrow(/Network error: Failed/);
		const weird: FetchLike = async () => {
			throw "offline";
		};
		await expect(fetchKlines(weird, { interval: "1h" })).rejects.toThrow(/offline/);
	});

	it("passes the abort signal through", async () => {
		const controller = new AbortController();
		let got: AbortSignal | undefined;
		const fetchFn: FetchLike = async (_url, init) => {
			got = init?.signal;
			return okJson([]);
		};
		await fetchKlines(fetchFn, { interval: "1h", signal: controller.signal });
		expect(got).toBe(controller.signal);
	});
});

describe("fetchServerTime", () => {
	it("reads serverTime", async () => {
		const fetchFn: FetchLike = async () => okJson({ serverTime: T0 });
		await expect(fetchServerTime(fetchFn)).resolves.toBe(T0);
	});
	it("rejects a bad body", async () => {
		const fetchFn: FetchLike = async () => okJson({ time: "now" });
		await expect(fetchServerTime(fetchFn)).rejects.toThrow(BinanceDataError);
	});
});

describe("fetchHistory", () => {
	/** Fake exchange holding `n` hourly candles; honours limit and endTime like Binance. */
	function fakeExchange(n: number): { fetchFn: FetchLike; calls: string[] } {
		const all = Array.from({ length: n }, (_, i) => row(T0 + i * HOUR));
		const calls: string[] = [];
		const fetchFn: FetchLike = async (url) => {
			calls.push(url);
			const p = new URL(url).searchParams;
			const limit = Number(p.get("limit"));
			const end = p.get("endTime");
			const eligible = end === null ? all : all.filter((r) => (r[0] as number) <= Number(end));
			return okJson(eligible.slice(-limit));
		};
		return { fetchFn, calls };
	}

	it("pages backwards and returns sorted unique candles", async () => {
		const { fetchFn, calls } = fakeExchange(4000);
		const out = await fetchHistory(fetchFn, { interval: "1h", total: 3200 });
		expect(out).toHaveLength(3200);
		expect(calls).toHaveLength(3);
		expect(out[0]?.openTime).toBe(T0 + 800 * HOUR);
		expect(out.at(-1)?.openTime).toBe(T0 + 3999 * HOUR);
		for (let i = 1; i < out.length; i++) {
			expect((out[i]?.openTime ?? 0) - (out[i - 1]?.openTime ?? 0)).toBe(HOUR);
		}
	});

	it("reports progress after each page", async () => {
		const { fetchFn } = fakeExchange(4000);
		const seen: number[] = [];
		await fetchHistory(fetchFn, { interval: "1h", total: 3200, onProgress: (n) => seen.push(n) });
		expect(seen).toEqual([1500, 3000, 3200]);
	});

	it("stops when history runs out", async () => {
		const { fetchFn } = fakeExchange(700);
		const out = await fetchHistory(fetchFn, { interval: "1h", total: 5000 });
		expect(out).toHaveLength(700);
	});

	it("stops on an empty first page", async () => {
		const { fetchFn } = fakeExchange(0);
		await expect(fetchHistory(fetchFn, { interval: "1h", total: 10 })).resolves.toEqual([]);
	});

	it("stops if the exchange keeps returning the same page", async () => {
		const fetchFn: FetchLike = async () =>
			okJson(Array.from({ length: 1500 }, (_, i) => row(T0 + i * HOUR)));
		const out = await fetchHistory(fetchFn, { interval: "1h", total: 4000 });
		expect(out).toHaveLength(1500);
	});

	it("validates total", async () => {
		const { fetchFn } = fakeExchange(10);
		await expect(fetchHistory(fetchFn, { interval: "1h", total: 0 })).rejects.toThrow(RangeError);
	});
});

describe("fetchLastPrice", () => {
	it("reads the ticker", async () => {
		const fetchFn: FetchLike = async (url) => {
			expect(url).toBe("https://fapi.binance.com/fapi/v1/ticker/price?symbol=XAUUSDT");
			return okJson({ symbol: "XAUUSDT", price: "4182.35", time: T0 });
		};
		await expect(fetchLastPrice(fetchFn)).resolves.toEqual({ price: 4182.35, time: T0 });
	});
	it("rejects a ticker for another symbol or a bad body", async () => {
		const other: FetchLike = async () => okJson({ symbol: "BTCUSDT", price: "1", time: T0 });
		await expect(fetchLastPrice(other)).rejects.toThrow(BinanceDataError);
		const bad: FetchLike = async () => okJson({ price: 1 });
		await expect(fetchLastPrice(bad)).rejects.toThrow(BinanceDataError);
	});
});

describe("contract rules", () => {
	const info = {
		symbols: [
			{ symbol: "BTCUSDT", status: "TRADING", filters: [] },
			{
				symbol: "XAUUSDT",
				status: "TRADING",
				filters: [
					{ filterType: "PRICE_FILTER", tickSize: "0.01", minPrice: "1" },
					{ filterType: "LOT_SIZE", stepSize: "0.001", minQty: "0.001", maxQty: "100" },
					{ filterType: "MIN_NOTIONAL", notional: "5" },
				],
			},
		],
	};
	it("reads tick size, step size, minimum quantity and notional", async () => {
		const fetchFn: FetchLike = async () => okJson(info);
		await expect(fetchContractRules(fetchFn)).resolves.toEqual({
			symbol: "XAUUSDT",
			tickSize: "0.01",
			stepSize: "0.001",
			minQty: "0.001",
			minNotional: "5",
		});
	});
	it("refuses to guess when rules are missing", () => {
		expect(() => parseContractRules({ nope: 1 })).toThrow(BinanceDataError);
		expect(() => parseContractRules(info, "PAXGUSDT")).toThrow(/not listed/);
		const noLot = {
			symbols: [
				{
					symbol: "XAUUSDT",
					status: "TRADING",
					filters: [{ filterType: "PRICE_FILTER", tickSize: "0.01" }],
				},
			],
		};
		expect(() => parseContractRules(noLot)).toThrow(/rules missing/);
	});
	it("treats a missing notional filter as unknown, not zero", () => {
		const noNotional = {
			symbols: [
				{
					symbol: "XAUUSDT",
					status: "TRADING",
					filters: [
						{ filterType: "PRICE_FILTER", tickSize: "0.01" },
						{ filterType: "LOT_SIZE", stepSize: "0.001", minQty: "0.001" },
					],
				},
			],
		};
		expect(parseContractRules(noNotional).minNotional).toBeNull();
	});
});
