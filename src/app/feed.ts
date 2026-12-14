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
});

const feedSchema = z.object({
	version: z.number(),
	updatedAt: z.string(),
	now: z.number(),
	decisions: z.record(z.string(), decision),
	journal: z.array(signal),
});

export type Feed = z.infer<typeof feedSchema>;
export type FeedSignal = z.infer<typeof signal>;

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
