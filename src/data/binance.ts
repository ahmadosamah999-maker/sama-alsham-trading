import { z } from "zod";
import type { Candle, Interval } from "../core/types";

/**
 * Binance USDⓈ-M Futures public market data. No API key is used or accepted here:
 * this app only reads prices and never places orders.
 */
export const BINANCE_FUTURES_BASE = "https://fapi.binance.com";
export const GOLD_SYMBOL = "XAUUSDT";
/** Binance allows up to 1500 klines per request on /fapi/v1/klines. */
export const MAX_KLINES_PER_REQUEST = 1500;

export type FetchLike = (
	url: string,
	init?: { signal?: AbortSignal },
) => Promise<{
	ok: boolean;
	status: number;
	json(): Promise<unknown>;
}>;

export class BinanceDataError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = "BinanceDataError";
	}
}

/** Decimal string from Binance, e.g. "4182.50". Converted to number only after validation. */
const decimalString = z
	.string()
	.regex(/^-?\d+(\.\d+)?$/, "expected a decimal string")
	.transform(Number);

const timestamp = z.number().int().nonnegative();

/** One kline row: [openTime, open, high, low, close, volume, closeTime, ...rest]. */
const klineRow = z.tuple(
	[timestamp, decimalString, decimalString, decimalString, decimalString, decimalString, timestamp],
	z.unknown(),
);

const klinesResponse = z.array(klineRow);
const serverTimeResponse = z.object({ serverTime: timestamp });

export function parseKlines(raw: unknown): Candle[] {
	const parsed = klinesResponse.safeParse(raw);
	if (!parsed.success) {
		throw new BinanceDataError(`Unexpected klines response:\n${z.prettifyError(parsed.error)}`);
	}
	return parsed.data.map(([openTime, open, high, low, close, volume, closeTime]) => ({
		openTime,
		closeTime,
		open,
		high,
		low,
		close,
		volume,
	}));
}

async function getJson(fetchFn: FetchLike, url: string, signal?: AbortSignal): Promise<unknown> {
	let res: Awaited<ReturnType<FetchLike>>;
	try {
		res = await fetchFn(url, signal ? { signal } : undefined);
	} catch (err) {
		throw new BinanceDataError(
			`Network error: ${err instanceof Error ? err.message : String(err)}`,
		);
	}
	if (!res.ok) {
		const hint =
			res.status === 418 || res.status === 429
				? " (rate limit: wait before retrying)"
				: res.status === 451
					? " (not available from this location)"
					: "";
		throw new BinanceDataError(`Binance HTTP ${res.status}${hint}`, res.status);
	}
	return res.json();
}

export async function fetchServerTime(
	fetchFn: FetchLike,
	base = BINANCE_FUTURES_BASE,
	signal?: AbortSignal,
): Promise<number> {
	const raw = await getJson(fetchFn, `${base}/fapi/v1/time`, signal);
	const parsed = serverTimeResponse.safeParse(raw);
	if (!parsed.success) throw new BinanceDataError("Unexpected server time response");
	return parsed.data.serverTime;
}

export interface KlinesRequest {
	readonly symbol?: string;
	readonly interval: Interval;
	readonly limit?: number;
	/** Return candles whose openTime is at or before this time. */
	readonly endTime?: number;
	readonly base?: string;
	readonly signal?: AbortSignal;
}

export async function fetchKlines(fetchFn: FetchLike, req: KlinesRequest): Promise<Candle[]> {
	const limit = req.limit ?? 500;
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_KLINES_PER_REQUEST) {
		throw new RangeError(`limit must be 1..${MAX_KLINES_PER_REQUEST}`);
	}
	const params = new URLSearchParams({
		symbol: req.symbol ?? GOLD_SYMBOL,
		interval: req.interval,
		limit: String(limit),
	});
	if (req.endTime !== undefined) params.set("endTime", String(req.endTime));
	const url = `${req.base ?? BINANCE_FUTURES_BASE}/fapi/v1/klines?${params.toString()}`;
	return parseKlines(await getJson(fetchFn, url, req.signal));
}

/** Requests sent at the same time when paging history (well inside Binance's limits). */
export const HISTORY_CONCURRENCY = 4;

/**
 * Fetches up to `total` most recent candles by paging backwards in time.
 * The first page anchors the time; older pages are requested several at a time by time
 * window (the contract trades 24/7), which makes long histories load much faster.
 * Result is sorted by openTime with no duplicates. Stops early when history runs out.
 */
export async function fetchHistory(
	fetchFn: FetchLike,
	req: Omit<KlinesRequest, "limit" | "endTime"> & {
		readonly total: number;
		/** Called after each page with the number of candles loaded so far. */
		readonly onProgress?: (loaded: number) => void;
	},
): Promise<Candle[]> {
	if (!Number.isInteger(req.total) || req.total < 1) throw new RangeError("total must be >= 1");
	const byOpenTime = new Map<number, Candle>();
	const firstLimit = Math.min(MAX_KLINES_PER_REQUEST, req.total);
	const first = await fetchKlines(fetchFn, { ...req, limit: firstLimit });
	for (const c of first) byOpenTime.set(c.openTime, c);
	const oldest = first[0];
	if (oldest !== undefined) req.onProgress?.(byOpenTime.size);
	if (oldest === undefined || first.length < firstLimit) return finish(byOpenTime, req.total);

	const step = (first[1]?.openTime ?? oldest.openTime + 60_000) - oldest.openTime;
	const window = MAX_KLINES_PER_REQUEST * step;
	let nextEnd = oldest.openTime - 1;
	while (byOpenTime.size < req.total) {
		const pages = Math.min(
			HISTORY_CONCURRENCY,
			Math.ceil((req.total - byOpenTime.size) / MAX_KLINES_PER_REQUEST),
		);
		const ends = Array.from({ length: pages }, (_, k) => nextEnd - k * window);
		nextEnd -= pages * window;
		const results = await Promise.all(
			ends.map((endTime) =>
				fetchKlines(fetchFn, { ...req, limit: MAX_KLINES_PER_REQUEST, endTime }),
			),
		);
		const before = byOpenTime.size;
		let exhausted = false;
		for (const page of results) {
			for (const c of page) byOpenTime.set(c.openTime, c);
			req.onProgress?.(Math.min(byOpenTime.size, req.total));
			if (page.length < MAX_KLINES_PER_REQUEST) exhausted = true;
		}
		if (exhausted || byOpenTime.size === before) break;
	}
	return finish(byOpenTime, req.total);
}

function finish(byOpenTime: Map<number, Candle>, total: number): Candle[] {
	return [...byOpenTime.values()].sort((a, b) => a.openTime - b.openTime).slice(-total);
}

const tickerResponse = z.object({ symbol: z.string(), price: decimalString, time: timestamp });

export interface LivePrice {
	readonly price: number;
	/** Exchange time of the price (UTC ms). */
	readonly time: number;
}

/** Latest traded price. Display only: decisions use closed candles, never this. */
export async function fetchLastPrice(
	fetchFn: FetchLike,
	symbol = GOLD_SYMBOL,
	base = BINANCE_FUTURES_BASE,
): Promise<LivePrice> {
	const raw = await getJson(
		fetchFn,
		`${base}/fapi/v1/ticker/price?symbol=${encodeURIComponent(symbol)}`,
	);
	const parsed = tickerResponse.safeParse(raw);
	if (!parsed.success || parsed.data.symbol !== symbol) {
		throw new BinanceDataError("Unexpected ticker response");
	}
	return { price: parsed.data.price, time: parsed.data.time };
}

export interface ContractRules {
	readonly symbol: string;
	/** Smallest price step, as the exchange writes it (e.g. "0.01"). */
	readonly tickSize: string;
	/** Smallest quantity step for orders (e.g. "0.001"). */
	readonly stepSize: string;
	readonly minQty: string;
	/** Smallest order value in USDT, if the exchange states one. */
	readonly minNotional: string | null;
}

const filter = z.looseObject({ filterType: z.string() });
const exchangeInfoResponse = z.object({
	symbols: z.array(
		z.looseObject({
			symbol: z.string(),
			status: z.string(),
			filters: z.array(filter),
		}),
	),
});
const decimalText = z.string().regex(/^\d+(\.\d+)?$/);

/** Price and quantity rules of one contract, read from the exchange (never assumed). */
export function parseContractRules(raw: unknown, symbol = GOLD_SYMBOL): ContractRules {
	const parsed = exchangeInfoResponse.safeParse(raw);
	if (!parsed.success) throw new BinanceDataError("Unexpected exchangeInfo response");
	const s = parsed.data.symbols.find((x) => x.symbol === symbol);
	if (s === undefined) throw new BinanceDataError(`${symbol} is not listed on this market`);
	const get = (type: string, key: string): string | null => {
		const f = s.filters.find((x) => x.filterType === type);
		const v = f?.[key];
		const ok = decimalText.safeParse(v);
		return ok.success ? ok.data : null;
	};
	const tickSize = get("PRICE_FILTER", "tickSize");
	const stepSize = get("LOT_SIZE", "stepSize");
	const minQty = get("LOT_SIZE", "minQty");
	if (tickSize === null || stepSize === null || minQty === null) {
		throw new BinanceDataError(`${symbol}: price or quantity rules missing`);
	}
	return { symbol, tickSize, stepSize, minQty, minNotional: get("MIN_NOTIONAL", "notional") };
}

export async function fetchContractRules(
	fetchFn: FetchLike,
	symbol = GOLD_SYMBOL,
	base = BINANCE_FUTURES_BASE,
): Promise<ContractRules> {
	return parseContractRules(await getJson(fetchFn, `${base}/fapi/v1/exchangeInfo`), symbol);
}
