import { z } from "zod";
import type { Signal } from "../analysis/decide";
import type { StrategyParams } from "../analysis/params";
import { type Costs, resolveSignal } from "../backtest/outcome";
import type { Candle } from "../core/types";

/**
 * Journal of every signal the app has shown, with its outcome once known.
 * Entries are never deleted or edited by hand (constitution: the record is complete).
 */

export type JournalStatus = "open" | "win" | "loss" | "expired" | "cancelled";

export interface JournalEntry {
	readonly id: string;
	readonly signal: Signal;
	/** Local time the app first showed the signal (UTC ms). */
	readonly seenAt: number;
	readonly status: JournalStatus;
	readonly r: number | null;
	readonly note: string;
	/** Simulated fill once the trade has closed: prices include half the spread each way. */
	readonly fill?: Fill | undefined;
	/** Costs at the moment of the signal (the broker's real spread then); settles with these. */
	readonly costs?: Costs | undefined;
	/** Last managed stop sent to the user (trade management messages). */
	readonly lastStop?: number | undefined;
	/** Why a losing trade lost (learning/failure), filled in when it settles. */
	readonly why?: ReadonlyArray<{ readonly key: string; readonly text: string }> | undefined;
	/** Filters under measurement that marked this signal (server/filters.ts); none block. */
	readonly flags?: ReadonlyArray<string> | undefined;
}

export interface Fill {
	/** Open time of the entry candle (UTC ms): the moment of entry. */
	readonly entryTime: number;
	readonly entryPrice: number;
	/** Open and close time of the candle in which the trade ended. */
	readonly exitBarOpen: number;
	readonly exitTime: number;
	readonly exitPrice: number;
}

export const JOURNAL_STORAGE_KEY = "sama.journal.v1";

/** Candle length of a signal: the time from its close to its expiry. */
export function signalStep(s: Signal): number {
	return s.expiresAt - s.issuedAt - 1;
}

export function entryId(s: Signal): string {
	const step = signalStep(s);
	// Hourly ids keep their original form so journals saved before timeframes still match.
	const tf = step === 3_600_000 ? "" : `:${step / 60_000}m`;
	// Families that can fire twice on one candle (two patterns the same way) also carry their
	// setup and stop, so neither is silently lost.
	const setup =
		s.strategy === "pattern" || s.strategy === "day_setup" || s.strategy === "breakout"
			? `:${s.pattern ?? ""}@${s.stop.toFixed(2)}`
			: "";
	return `${s.issuedAt}:${s.strategy}:${s.side}${tf}${setup}`;
}

export function addSignal(
	journal: ReadonlyArray<JournalEntry>,
	signal: Signal,
	seenAt: number,
	costs?: Costs,
): JournalEntry[] {
	const id = entryId(signal);
	if (journal.some((e) => e.id === id)) return [...journal];
	const entry: JournalEntry = { id, signal, seenAt, status: "open", r: null, note: "" };
	return [...journal, costs ? { ...entry, costs } : entry];
}

/**
 * Settles open entries whose outcome can now be read from closed candles.
 * Only entries of the same timeframe as `candles` (stepMs) are touched.
 */
export function settle(
	journal: ReadonlyArray<JournalEntry>,
	candles: ReadonlyArray<Candle>,
	params: StrategyParams,
	costs: Costs,
	stepMs = 3_600_000,
): JournalEntry[] {
	const indexByOpen = new Map<number, number>();
	for (const [i, c] of candles.entries()) indexByOpen.set(c.openTime, i);
	return journal.map((e) => {
		if (e.status !== "open" || signalStep(e.signal) !== stepMs) return e;
		const idx = indexByOpen.get(e.signal.issuedAt + 1 - stepMs);
		if (idx === undefined) return e;
		// Re-anchor the signal on the current candle array (indices shift as history grows).
		const res = resolveSignal(
			candles,
			{ ...e.signal, index: idx },
			e.costs ?? costs,
			e.signal.maxBars ?? params.maxBarsInTrade,
		);
		if (res.kind === "unresolved") return e;
		if (res.kind === "cancelled") return { ...e, status: "cancelled", note: res.reason };
		const t = res.trade;
		return {
			...e,
			status: t.outcome,
			r: t.r,
			fill: {
				entryTime: t.entryTime,
				entryPrice: t.entryPrice,
				exitBarOpen: t.exitTime + 1 - stepMs,
				exitTime: t.exitTime,
				exitPrice: t.exitPrice,
			},
		};
	});
}

const signalSchema = z.object({
	strategy: z.enum(["trend_pullback", "mean_reversion", "pattern", "breakout", "day_setup"]),
	strategyVersion: z.string(),
	side: z.enum(["long", "short"]),
	index: z.number().int(),
	issuedAt: z.number().int(),
	reference: z.number(),
	entryZone: z.tuple([z.number(), z.number()]),
	stop: z.number(),
	target: z.number(),
	rr: z.number(),
	atr: z.number(),
	regime: z.enum([
		"strong_uptrend",
		"strong_downtrend",
		"ranging",
		"high_volatility",
		"unclear",
		"warming_up",
	]),
	reasons: z.array(z.string()),
	expiresAt: z.number().int(),
	pattern: z.string().optional(),
	tier: z.enum(["green", "yellow", "hot"]).optional(),
	grade: z.enum(["A", "B", "C"]).optional(),
	factors: z.array(z.object({ key: z.string(), text: z.string(), weight: z.number() })).optional(),
	odds: z.object({ p: z.number(), n: z.number(), r: z.number().optional() }).optional(),
	manage: z.object({ breakevenR: z.number(), trailAtr: z.number() }).optional(),
	maxBars: z.number().int().positive().optional(),
});

const entrySchema = z.object({
	id: z.string(),
	signal: signalSchema,
	seenAt: z.number(),
	status: z.enum(["open", "win", "loss", "expired", "cancelled"]),
	r: z.number().nullable(),
	note: z.string(),
	costs: z.object({ feeRate: z.number(), slippage: z.number() }).optional(),
	why: z.array(z.object({ key: z.string(), text: z.string() })).optional(),
	flags: z.array(z.string()).optional(),
	lastStop: z.number().optional(),
	fill: z
		.object({
			entryTime: z.number(),
			entryPrice: z.number(),
			exitBarOpen: z.number(),
			exitTime: z.number(),
			exitPrice: z.number(),
		})
		.optional(),
});

/**
 * Reads a stored journal entry by entry: one damaged entry is set aside (and counted), never
 * the whole history. Unreadable text gives an empty journal, never a crash.
 */
export function parseJournalReport(text: string | null): {
	readonly entries: JournalEntry[];
	readonly dropped: number;
} {
	if (text === null) return { entries: [], dropped: 0 };
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { entries: [], dropped: 1 };
	}
	if (!Array.isArray(raw)) return { entries: [], dropped: 1 };
	const entries: JournalEntry[] = [];
	let dropped = 0;
	for (const item of raw) {
		const r = entrySchema.safeParse(item);
		if (r.success) entries.push(r.data as JournalEntry);
		else dropped++;
	}
	return { entries, dropped };
}

export function parseJournal(text: string | null): JournalEntry[] {
	return parseJournalReport(text).entries;
}

/** The page keeps at most this many entries: all open ones, then the newest settled ones. */
export const PAGE_JOURNAL_MAX = 500;

/** Trims a journal to `max` entries without ever dropping an open one. */
export function capJournal(
	journal: ReadonlyArray<JournalEntry>,
	max: number,
): { readonly kept: JournalEntry[]; readonly removed: JournalEntry[] } {
	const over = journal.length - max;
	if (over <= 0) return { kept: [...journal], removed: [] };
	const removed: JournalEntry[] = [];
	const kept: JournalEntry[] = [];
	for (const e of journal) {
		if (removed.length < over && e.status !== "open") removed.push(e);
		else kept.push(e);
	}
	return { kept, removed };
}

const HEADER = [
	"id",
	"issued_utc",
	"strategy",
	"version",
	"side",
	"reference",
	"stop",
	"target",
	"rr",
	"status",
	"r",
	"note",
];

function csvCell(v: string | number | null): string {
	const s = v === null ? "" : String(v);
	return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function journalToCsv(journal: ReadonlyArray<JournalEntry>): string {
	const rows = journal.map((e) =>
		[
			e.id,
			new Date(e.signal.issuedAt + 1).toISOString(),
			e.signal.strategy,
			e.signal.strategyVersion,
			e.signal.side,
			e.signal.reference,
			e.signal.stop,
			e.signal.target,
			e.signal.rr.toFixed(2),
			e.status,
			e.r,
			e.note,
		]
			.map(csvCell)
			.join(","),
	);
	return [HEADER.join(","), ...rows].join("\n");
}
