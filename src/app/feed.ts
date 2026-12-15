import { z } from "zod";

/**
 * Read-only feed of the always-on server (Supabase Edge): its latest decision per timeframe
 * and the signals it sent to Telegram. Holds no secrets; the page only displays it.
 */
export const FEED_URL =
	"https://webcgpwpesoqsngnnwwa.supabase.co/functions/v1/sama-trading-signals";

const decision = z.object({
	kind: z.enum(["signal", "no_trade", "bad_data"]),
	reason: z.string(),
	at: z.number(),
	close: z.number(),
});

const signal = z.object({
	id: z.string(),
	side: z.enum(["long", "short"]),
	strategy: z.string(),
	issuedAt: z.number(),
	expiresAt: z.number(),
	entryZone: z.tuple([z.number(), z.number()]),
	stop: z.number(),
	target: z.number(),
	status: z.enum(["open", "win", "loss", "expired", "cancelled"]),
	r: z.number().nullable(),
	tier: z.enum(["green", "yellow", "hot"]).default("green"),
	grade: z.enum(["A", "B", "C"]).nullable().default(null),
	pattern: z.string().nullable().default(null),
	why: z.array(z.string()).default([]),
});

const patternView = z.object({
	label: z.string(),
	family: z.enum(["candle", "chart"]),
	side: z.enum(["long", "short", "neutral"]),
	stage: z.enum(["forming", "completed"]),
	trigger: z.number().nullable(),
	target: z.number().nullable(),
	invalidation: z.number(),
	prior: z.tuple([z.number(), z.number(), z.number()]).nullable(),
});

const level = z.object({
	price: z.number(),
	strength: z.number(),
	touches: z.number(),
	source: z.enum(["swings", "prev_day_high", "prev_day_low", "round"]),
});

/** The server's market report (see src/analysis/market-report.ts). */
const report = z.object({
	tf: z.enum(["5m", "15m", "1h", "4h", "1d"]),
	at: z.number(),
	price: z.number(),
	atr: z.number(),
	trends: z.array(
		z.object({
			tf: z.enum(["5m", "15m", "1h", "4h", "1d"]),
			trend: z.enum(["up", "down", "range"]),
			strong: z.boolean(),
			adx: z.number(),
		}),
	),
	bias: z.number(),
	structure: z.object({ structure: z.enum(["uptrend", "downtrend", "range"]), label: z.string() }),
	levels: z.object({ above: z.array(level), below: z.array(level) }),
	volatility: z.enum(["calm", "normal", "high"]),
	atrPercentile: z.number(),
	session: z.enum(["asia", "london", "overlap", "newyork", "late"]),
	events: z.array(z.object({ at: z.number(), title: z.string() })),
	patterns: z.array(patternView).default([]),
	notes: z.array(z.string()).default([]),
});

const quote = z.object({
	symbol: z.string(),
	bid: z.number(),
	ask: z.number(),
	digits: z.number(),
	at: z.number(),
});

const feedSchema = z.object({
	version: z.number(),
	updatedAt: z.string(),
	now: z.number(),
	quote: quote.nullable().default(null),
	shockUntil: z.number().default(0),
	decisions: z.record(z.string(), decision),
	reports: z.record(z.string(), report).default({}),
	journal: z.array(signal),
});

export type Feed = z.infer<typeof feedSchema>;
export type FeedSignal = z.infer<typeof signal>;
export type FeedReport = z.infer<typeof report>;
export type FeedPattern = z.infer<typeof patternView>;

export function parseFeed(raw: unknown): Feed | null {
	const p = feedSchema.safeParse(raw);
	return p.success ? p.data : null;
}

/** The server runs every minute; older than 3 minutes means something is wrong. */
export const FEED_STALE_MS = 3 * 60_000;

export function feedHealth(
	feed: Feed,
	now: number,
): { readonly ok: boolean; readonly ageMs: number } {
	const ageMs = Math.max(0, now - Date.parse(feed.updatedAt));
	return { ok: Number.isFinite(ageMs) && ageMs <= FEED_STALE_MS, ageMs };
}

export interface FeedSummary {
	readonly signals: number;
	readonly closed: number;
	readonly wins: number;
	readonly totalR: number;
}

export function summarize(journal: ReadonlyArray<FeedSignal>): FeedSummary {
	const done = journal.filter(
		(s) => s.status === "win" || s.status === "loss" || s.status === "expired",
	);
	return {
		signals: journal.length,
		closed: done.length,
		wins: done.filter((s) => (s.r ?? 0) > 0).length,
		totalR: done.reduce((t, s) => t + (s.r ?? 0), 0),
	};
}

/** Timeframe of a server signal from its length (expiry minus issue). */
export function feedTimeframe(s: FeedSignal): string {
	const minutes = Math.round((s.expiresAt - s.issuedAt - 1) / 60_000);
	return minutes === 60 ? "1h" : `${minutes}m`;
}
