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

/**
 * Fetches up to `total` most recent candles by paging backwards in time.
 * Result is sorted by openTime with no duplicates. Stops early when history runs out.
 */
export async function fetchHistory(
	fetchFn: FetchLike,
	req: Omit<KlinesRequest, "limit" | "endTime"> & { readonly total: number },
): Promise<Candle[]> {
	if (!Number.isInteger(req.total) || req.total < 1) throw new RangeError("total must be >= 1");
	const byOpenTime = new Map<number, Candle>();
	let endTime: number | undefined;
	while (byOpenTime.size < req.total) {
		const limit = Math.min(MAX_KLINES_PER_REQUEST, req.total - byOpenTime.size);
		const page = await fetchKlines(fetchFn, {
			...req,
			limit,
			...(endTime === undefined ? {} : { endTime }),
		});
		const first = page[0];
		if (first === undefined) break;
		const before = byOpenTime.size;
		for (const c of page) byOpenTime.set(c.openTime, c);
		if (byOpenTime.size === before) break;
		endTime = first.openTime - 1;
		if (page.length < limit) break;
	}
	return [...byOpenTime.values()].sort((a, b) => a.openTime - b.openTime).slice(-req.total);
}
