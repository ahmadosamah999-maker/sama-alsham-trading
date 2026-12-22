import { z } from "zod";
import { CONTEXT_TFS, type ContextTf } from "../analysis/market-report";
import { INTERVALS } from "../core/types";
import type { BrokerQuote } from "../data/source";

/**
 * Validation of what the SamaFeed EA sends. Nothing is repaired: a batch with one bad candle
 * is refused whole, with a reason the EA prints in MT4's Experts log.
 */

export const MAX_BARS_PER_BATCH = 1000;
/** Saturday bars newer than this refuse the batch (a shifted clock); older ones are skipped. */
const SATURDAY_GUARD_MS = 14 * 86_400_000;

/** Gold under the names brokers use: XAUUSD, XAUUSD.m, XAUUSDm, GOLD, GOLD#. */
const GOLD_SYMBOL = /^(XAU|GOLD)/i;
/** Dollar pairs and silver, hourly only (EURUSD, EURUSD.m, USDJPYm, XAGUSD...). */
const FX_SYMBOL = /^(EURUSD|USDJPY|XAGUSD)/i;

/** A historical close may be at most 5x away from today's price (gold was ~$1,050 in 2015). */
const MIN_HISTORY_RATIO = 0.2;

const bar = z.tuple([
	z.number().int().positive(), // open time, UTC seconds
	z.number().positive(),
	z.number().positive(),
	z.number().positive(),
	z.number().positive(),
	z.number().nonnegative(), // tick volume
]);

const payload = z.object({
	symbol: z.string().min(1).max(32),
	digits: z.number().int().min(0).max(8),
	bid: z.number().positive(),
	ask: z.number().positive(),
	/** Quote time, UTC seconds. */
	time: z.number().int().positive(),
	tf: z.enum(CONTEXT_TFS),
	bars: z.array(bar).max(MAX_BARS_PER_BATCH),
	/** The candles open right now: [open time UTC seconds, open price] per timeframe. */
	forming: z
		.partialRecord(
			z.enum(["5m", "15m", "30m", "1h", "4h", "1d"]),
			z.tuple([z.number().int().positive(), z.number().positive()]),
		)
		.optional(),
});

/** The open candles: open time (UTC ms) and open price, per timeframe. */
export type Forming = Partial<
	Record<"5m" | "15m" | "30m" | "1h" | "4h" | "1d", readonly [number, number]>
>;

export interface CandleRow {
	readonly tf: ContextTf;
	readonly open_time: number;
	readonly open: number;
	readonly high: number;
	readonly low: number;
	readonly close: number;
	readonly volume: number;
}

export interface IngestBatch {
	readonly quote: BrokerQuote;
	readonly tf: ContextTf;
	readonly rows: ReadonlyArray<CandleRow>;
	/** Set for a dollar pair: its candles are stored apart and never analysed as gold. */
	readonly fx: "EURUSD" | "USDJPY" | "XAGUSD" | null;
	readonly forming: Forming | null;
}

export type IngestResult =
	| { readonly ok: true; readonly batch: IngestBatch }
	| { readonly ok: false; readonly error: string };

/**
 * Intraday bars must sit on UTC boundaries (true when the broker's clock is a whole number of
 * hours from UTC, which the EA ensures). 4h and daily bars follow the broker's own day, so
 * only their spacing is checked by the analysis, not their alignment.
 */
const ALIGNED: ReadonlyArray<ContextTf> = ["5m", "15m", "1h"];

export function parseIngest(raw: unknown, now: number): IngestResult {
	const p = payload.safeParse(raw);
	if (!p.success)
		return { ok: false, error: `bad payload: ${p.error.issues[0]?.message ?? "invalid"}` };
	const d = p.data;
	const fxMatch = FX_SYMBOL.exec(d.symbol);
	const fx = fxMatch
		? ((fxMatch[1] as string).toUpperCase() as "EURUSD" | "USDJPY" | "XAGUSD")
		: null;
	if (!GOLD_SYMBOL.test(d.symbol) && fx === null)
		return {
			ok: false,
			error: `symbol ${d.symbol} is not gold: attach SamaFeed to the XAUUSD chart`,
		};
	if (fx !== null && d.tf !== "1h") return { ok: false, error: `${d.symbol}: only 1h candles` };
	if (d.ask < d.bid) return { ok: false, error: "ask below bid" };
	const quoteAt = d.time * 1000;
	if (Math.abs(quoteAt - now) > 10 * 60_000)
		return {
			ok: false,
			error: "quote time is more than 10 minutes from the server clock: check the computer's clock",
		};
	const step = INTERVALS[d.tf];
	const rows: CandleRow[] = [];
	for (const [t, open, high, low, close, volume] of d.bars) {
		const ms = t * 1000;
		if (ALIGNED.includes(d.tf) && ms % step !== 0)
			return {
				ok: false,
				error: `${d.tf} bar at ${t} is not on a UTC boundary: broker time offset not whole hours?`,
			};
		if (high < Math.max(open, close) || low > Math.min(open, close) || high < low)
			return { ok: false, error: `invalid OHLC at ${t}` };
		// Gold never trades on Saturday (UTC): a bar there means MT4's clock offset was read
		// wrong (a stale broker clock while the market was closed shifted old bars by 34 hours,
		// docs/DECISIONS.md 4.22). The whole batch is refused, so nothing shifted is stored.
		// A shifted copy is always recent; older Saturday bars are the broker's genuine Sunday
		// sessions of past years (TNFX daily history 2019-2022): skipped, never stored, so a
		// history upload is not refused forever (decision 4.24).
		if (new Date(ms).getUTCDay() === 6) {
			if (ms < now - SATURDAY_GUARD_MS) continue;
			return {
				ok: false,
				error: `bar at ${t} falls on Saturday: MT4's clock offset is wrong (market closed?)`,
			};
		}
		// A closed bar cannot end in the future.
		if (ms + step > now + 60_000) return { ok: false, error: `bar at ${t} has not closed yet` };
		// History can span years (3000 daily bars), so this is only a sanity range around the
		// quote: it catches a wrong instrument or a broken price, not ordinary gold moves.
		const ratio = close / d.bid;
		if (ratio < MIN_HISTORY_RATIO || ratio > 1 / MIN_HISTORY_RATIO)
			return { ok: false, error: `bar at ${t} is far from the current price` };
		rows.push({ tf: d.tf, open_time: ms, open, high, low, close, volume });
	}
	return {
		ok: true,
		batch: {
			quote: { symbol: d.symbol, bid: d.bid, ask: d.ask, digits: d.digits, at: quoteAt },
			tf: d.tf,
			rows,
			fx,
			forming: d.forming
				? (Object.fromEntries(
						Object.entries(d.forming).map(([k, v]) => [k, [v[0] * 1000, v[1]] as const]),
					) as Forming)
				: null,
		},
	};
}

/**
 * SamaFeed 4.6 reports its own state when no price has arrived for two minutes: whether MT4
 * is connected to the broker's server and how long it has gone without a price. It tells
 * "MT4 is open but not connected" apart from "MT4 sends nothing at all" (closed, SamaFeed
 * removed, AutoTrading off).
 */
export interface FeedStatus {
	readonly connected: boolean;
	/** Seconds since the last price reached MT4 (a large number when none since the start). */
	readonly idleSec: number;
	/** When the server received it (UTC ms). */
	readonly seenAt: number;
}

const statusPayload = z.object({
	symbol: z.string().min(1).max(32),
	status: z.object({ connected: z.boolean(), idleSec: z.number().int().nonnegative() }),
});

/** A status report from the EA, or null when the body is not one. */
export function parseStatus(raw: unknown, now: number): FeedStatus | null {
	const p = statusPayload.safeParse(raw);
	if (!p.success || !GOLD_SYMBOL.test(p.data.symbol)) return null;
	return { ...p.data.status, seenAt: now };
}

/** A stored status (from the broker column), or null. */
export function readStatus(raw: unknown): FeedStatus | null {
	const s = (raw as { status?: unknown } | null)?.status as Partial<FeedStatus> | undefined;
	return s &&
		typeof s.connected === "boolean" &&
		typeof s.idleSec === "number" &&
		typeof s.seenAt === "number"
		? { connected: s.connected, idleSec: s.idleSec, seenAt: s.seenAt }
		: null;
}
