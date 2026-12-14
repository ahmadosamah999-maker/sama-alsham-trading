import type { Decision } from "../analysis/decide";
import { decideAt } from "../analysis/decide";
import { computeFeatures, type Features } from "../analysis/features";
import { blockingEvent } from "../analysis/news";
import type { StrategyParams } from "../analysis/params";
import { isBrokerBreak } from "../analysis/session";
import { aggregate } from "../analysis/timeframes";
import { type CandleQualityReport, checkCandles, closedCandles } from "../core/candles";
import { type Candle, INTERVALS, type Interval, type Timeframe } from "../core/types";
import { type FetchLike, fetchHistory, fetchKlines, fetchServerTime } from "../data/binance";

/** Data problems inside this many recent bars block signals (the indicators would be wrong). */
export const RECENT_BARS = 300;

interface Source {
	/** Interval requested from Binance. */
	readonly fetch: Interval;
	/** Candles of `fetch` per analysed candle (10m = two 5m candles). */
	readonly factor: number;
	/** How many `fetch` candles to load. */
	readonly total: number;
}

/**
 * Where each timeframe's candles come from, and how much history is loaded.
 * Short timeframes load fewer days so a phone can process them quickly.
 */
export const SOURCES: Record<Timeframe, Source> = {
	"1m": { fetch: "1m", factor: 1, total: 10_000 }, // about 7 days
	"5m": { fetch: "5m", factor: 1, total: 12_000 }, // about 42 days
	"10m": { fetch: "5m", factor: 2, total: 20_000 }, // about 69 days
	"15m": { fetch: "15m", factor: 1, total: 12_000 }, // about 125 days
	"1h": { fetch: "1h", factor: 1, total: 12_000 }, // all of XAUUSDT (since January 2026)
};

/**
 * History requested for a full backtest: everything Binance has for XAUUSDT (it started in
 * January 2026), except 1m, capped at about 6 weeks so a phone can process it.
 */
export const FULL_HISTORY: Record<Timeframe, number> = {
	"1m": 60_000,
	"5m": 120_000,
	"10m": 120_000,
	"15m": 40_000,
	"1h": 12_000,
};

export type DataStatus = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface Snapshot {
	readonly timeframe: Timeframe;
	/** serverTime - localTime, measured at load. Add to Date.now() to get exchange time. */
	readonly clockOffsetMs: number;
	/** Candles as fetched from Binance (closed and forming), oldest first. */
	readonly source: ReadonlyArray<Candle>;
	/** Closed candles of the analysed timeframe, oldest first. */
	readonly candles: ReadonlyArray<Candle>;
	readonly quality: CandleQualityReport;
	readonly dataStatus: DataStatus;
	readonly features: Features;
	/** Decision at the last closed candle. Forced to no-trade if the data is not trustworthy. */
	readonly decision: Decision;
	readonly loadedAt: number;
}

export interface Clock {
	now(): number;
}

/** Measures the exchange clock against the local clock (midpoint of the round trip). */
export async function measureClockOffset(fetchFn: FetchLike, clock: Clock): Promise<number> {
	const t0 = clock.now();
	const server = await fetchServerTime(fetchFn);
	const t1 = clock.now();
	return server - Math.round((t0 + t1) / 2);
}

export function judgeData(
	candles: ReadonlyArray<Candle>,
	quality: CandleQualityReport,
	serverNow: number,
	stepMs: number,
): DataStatus {
	const last = candles.at(-1);
	if (last === undefined) return { ok: false, reason: "لا توجد شموع مغلقة" };
	// The newest closed candle must be the one that closed most recently.
	if (serverNow - last.closeTime > stepMs + 60_000) {
		return { ok: false, reason: "البيانات قديمة: آخر شمعة مغلقة متأخرة عن الوقت الحالي" };
	}
	const firstRecent = candles.length - RECENT_BARS;
	const first = quality.issues.find((i) => i.index >= firstRecent);
	if (first !== undefined) {
		return { ok: false, reason: `خلل في البيانات الحديثة (${first.kind}): ${first.detail}` };
	}
	return { ok: true };
}

export function buildSnapshot(
	source: ReadonlyArray<Candle>,
	timeframe: Timeframe,
	params: StrategyParams,
	clockOffsetMs: number,
	localNow: number,
): Snapshot {
	const serverNow = localNow + clockOffsetMs;
	const src = SOURCES[timeframe];
	const step = INTERVALS[timeframe];
	const closedSource = closedCandles(source, serverNow);
	const candles =
		src.factor === 1 ? closedSource : aggregate(closedSource, INTERVALS[src.fetch], src.factor);
	const quality = checkCandles(candles, timeframe);
	const dataStatus = judgeData(candles, quality, serverNow, step);
	const features = computeFeatures(candles, params, step);
	let decision: Decision = dataStatus.ok
		? decideAt(features, candles.length - 1, params)
		: { kind: "no_trade", regime: "warming_up", reason: dataStatus.reason };
	// Broker daily break: live only, like the news filter.
	if (decision.kind === "signal" && isBrokerBreak(decision.signal.issuedAt + 1)) {
		decision = {
			kind: "no_trade",
			regime: decision.signal.regime,
			reason:
				"ظهرت إشارة وقت توقف الذهب اليومي عند الوسطاء (17:00–18:00 نيويورك)، والسبريد فيه مرتفع. لا دخول.",
		};
	}
	// News filter: live only. The backtest does not apply it (no history of event dates).
	if (decision.kind === "signal") {
		const ev = blockingEvent(decision.signal.issuedAt + 1, step);
		if (ev !== null) {
			decision = {
				kind: "no_trade",
				regime: decision.signal.regime,
				reason: `ظهرت إشارة، لكن خبراً قوياً قريب: ${ev.title}. لا إشارات قبل الخبر بـ 30 دقيقة وحتى ساعة بعده.`,
			};
		}
	}
	return {
		timeframe,
		clockOffsetMs,
		source,
		candles,
		quality,
		dataStatus,
		features,
		decision,
		loadedAt: localNow,
	};
}

/** Full load: exchange clock, then the history of the chosen timeframe. */
export async function loadSnapshot(
	fetchFn: FetchLike,
	clock: Clock,
	params: StrategyParams,
	timeframe: Timeframe = "1h",
	total?: number,
	onProgress?: (loaded: number) => void,
): Promise<Snapshot> {
	const src = SOURCES[timeframe];
	const offset = await measureClockOffset(fetchFn, clock);
	const raw = await fetchHistory(fetchFn, {
		interval: src.fetch,
		total: total ?? src.total,
		...(onProgress ? { onProgress } : {}),
	});
	return buildSnapshot(raw, timeframe, params, offset, clock.now());
}

/**
 * Refresh after a candle closes: fetches only the newest candles and merges them into the
 * history, replacing any candle with the same open time.
 */
export async function refreshSnapshot(
	prev: Snapshot,
	fetchFn: FetchLike,
	clock: Clock,
	params: StrategyParams,
): Promise<Snapshot> {
	const src = SOURCES[prev.timeframe];
	const latest = await fetchKlines(fetchFn, { interval: src.fetch, limit: 10 });
	const byTime = new Map<number, Candle>();
	for (const c of prev.source) byTime.set(c.openTime, c);
	for (const c of latest) byTime.set(c.openTime, c);
	const merged = [...byTime.values()].sort((a, b) => a.openTime - b.openTime);
	return buildSnapshot(merged, prev.timeframe, params, prev.clockOffsetMs, clock.now());
}
