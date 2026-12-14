import { z } from "zod";
import { type Candle, INTERVALS, type Interval } from "../core/types";
import { type FetchLike, fetchHistory, fetchKlines, fetchServerTime } from "./binance";

/**
 * Where candles come from. Live analysis uses the user's own MT4 broker (sent by the
 * read-only SamaFeed EA to our server); Binance is kept only for offline research.
 */
export interface MarketSource {
	readonly kind: "broker" | "binance";
	/** The source's clock (UTC ms), to judge which candle has closed. */
	serverTime(): Promise<number>;
	/** Up to `total` most recent candles, oldest first. */
	history(
		interval: Interval,
		total: number,
		onProgress?: (loaded: number) => void,
	): Promise<Candle[]>;
	/** The newest few candles, to refresh after a candle closes. */
	latest(interval: Interval, limit: number): Promise<Candle[]>;
}

export function binanceSource(fetchFn: FetchLike): MarketSource {
	return {
		kind: "binance",
		serverTime: () => fetchServerTime(fetchFn),
		history: (interval, total, onProgress) =>
			fetchHistory(fetchFn, { interval, total, ...(onProgress ? { onProgress } : {}) }),
		latest: (interval, limit) => fetchKlines(fetchFn, { interval, limit }),
	};
}

/** One stored broker candle: [openTimeMs, open, high, low, close, tickVolume]. */
const row = z.tuple([z.number().int(), z.number(), z.number(), z.number(), z.number(), z.number()]);

const candlesResponse = z.object({
	now: z.number(),
	candles: z.array(row),
});

export class BrokerDataError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "BrokerDataError";
	}
}

/** Stored rows to candles, sorted, without duplicates. Invalid rows are rejected, not fixed. */
export function rowsToCandles(
	rows: ReadonlyArray<readonly number[]>,
	interval: Interval,
): Candle[] {
	const step = INTERVALS[interval];
	const byTime = new Map<number, Candle>();
	for (const r of rows) {
		const p = row.safeParse(r);
		if (!p.success) throw new BrokerDataError("Unexpected broker candle");
		const [t, open, high, low, close, volume] = p.data;
		byTime.set(t, { openTime: t, closeTime: t + step - 1, open, high, low, close, volume });
	}
	return [...byTime.values()].sort((a, b) => a.openTime - b.openTime);
}

/** The page reads broker candles from our server's public, read-only feed. */
export function brokerSource(fetchFn: FetchLike, baseUrl: string): MarketSource {
	const get = async (interval: Interval, limit: number) => {
		const res = await fetchFn(`${baseUrl}?candles=${interval}&limit=${limit}`);
		if (!res.ok) throw new BrokerDataError(`HTTP ${res.status}`);
		const parsed = candlesResponse.safeParse(await res.json());
		if (!parsed.success) throw new BrokerDataError("Unexpected broker feed");
		return { now: parsed.data.now, candles: rowsToCandles(parsed.data.candles, interval) };
	};
	return {
		kind: "broker",
		serverTime: async () => (await get("5m", 1)).now,
		history: async (interval, total, onProgress) => {
			const { candles } = await get(interval, total);
			onProgress?.(candles.length);
			return candles;
		},
		latest: async (interval, limit) => (await get(interval, limit)).candles,
	};
}

/** Latest broker price, sent by the EA with every heartbeat. */
export interface BrokerQuote {
	readonly symbol: string;
	readonly bid: number;
	readonly ask: number;
	/** Digits after the decimal point on the broker (2 for most gold symbols). */
	readonly digits: number;
	/** UTC ms of the quote. */
	readonly at: number;
}

const quoteSchema = z.object({
	symbol: z.string().min(1).max(32),
	bid: z.number().positive(),
	ask: z.number().positive(),
	digits: z.number().int().min(0).max(8),
	at: z.number().int().positive(),
});

export function parseQuote(raw: unknown): BrokerQuote | null {
	const p = quoteSchema.safeParse(raw);
	return p.success && p.data.ask >= p.data.bid ? p.data : null;
}

/** A quote older than this means the EA (or the user's computer) has stopped. */
export const QUOTE_STALE_MS = 2 * 60_000;

export const spreadOf = (q: BrokerQuote) => q.ask - q.bid;
export const tickSizeOf = (q: BrokerQuote) => (1 / 10 ** q.digits).toFixed(q.digits);
/** The quote, if it is fresh enough to trust; null otherwise. */
export const freshQuote = (q: BrokerQuote | null, now: number): BrokerQuote | null =>
	q !== null && now - q.at <= QUOTE_STALE_MS ? q : null;
export const isQuoteFresh = (q: BrokerQuote | null, now: number): boolean =>
	freshQuote(q, now) !== null;
