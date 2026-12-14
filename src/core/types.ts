/**
 * Core market data types. All timestamps are UTC milliseconds since epoch.
 */

/** Candle intervals used by the system. Values are Binance interval codes. */
export const INTERVALS = {
	"1m": 60_000,
	"5m": 5 * 60_000,
	"10m": 10 * 60_000,
	"15m": 15 * 60_000,
	"1h": 60 * 60_000,
	"4h": 4 * 60 * 60_000,
	"1d": 24 * 60 * 60_000,
} as const;

export type Interval = keyof typeof INTERVALS;

/**
 * Timeframes the app trades on: native MT4 timeframes from the user's broker. Shorter ones
 * were dropped: on gold the spread is too large a share of a 1-minute move.
 */
export const TIMEFRAMES = ["5m", "15m", "1h"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export interface Candle {
	/** Start of the candle, UTC ms. Unique key of a candle. */
	readonly openTime: number;
	/** Last millisecond of the candle, UTC ms (openTime + interval - 1). */
	readonly closeTime: number;
	readonly open: number;
	readonly high: number;
	readonly low: number;
	readonly close: number;
	/** Base-asset volume. For gold this is contract volume on the source exchange. */
	readonly volume: number;
}

/** Input shape for indicators that need the full bar. */
export type Bar = Pick<Candle, "high" | "low" | "close">;
