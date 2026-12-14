import type { Decision } from "../analysis/decide";
import { decideAt } from "../analysis/decide";
import { computeFeatures, type Features } from "../analysis/features";
import type { StrategyParams } from "../analysis/params";
import { type CandleQualityReport, checkCandles, closedCandles } from "../core/candles";
import type { Candle } from "../core/types";
import { type FetchLike, fetchHistory, fetchKlines, fetchServerTime } from "../data/binance";

const HOUR = 3_600_000;
/** Data problems inside this many recent bars block signals (the indicators would be wrong). */
export const RECENT_BARS = 300;
/** Bars to load: everything Binance has for XAUUSDT (it started in January 2026). */
export const HISTORY_BARS = 12_000;

export type DataStatus = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface Snapshot {
	/** serverTime - localTime, measured at load. Add to Date.now() to get exchange time. */
	readonly clockOffsetMs: number;
	/** Closed H1 candles only, oldest first. */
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
): DataStatus {
	const last = candles.at(-1);
	if (last === undefined) return { ok: false, reason: "لا توجد شموع مغلقة" };
	// The newest closed candle must be the one that closed most recently.
	if (serverNow - last.closeTime > HOUR + 60_000) {
		return { ok: false, reason: "البيانات قديمة: آخر شمعة مغلقة متأخرة عن الوقت الحالي" };
	}
	const firstRecent = candles.length - RECENT_BARS;
	const recent = quality.issues.filter((i) => i.index >= firstRecent);
	const first = recent[0];
	if (first !== undefined) {
		return { ok: false, reason: `خلل في البيانات الحديثة (${first.kind}): ${first.detail}` };
	}
	return { ok: true };
}

export function buildSnapshot(
	rawCandles: ReadonlyArray<Candle>,
	params: StrategyParams,
	clockOffsetMs: number,
	localNow: number,
): Snapshot {
	const serverNow = localNow + clockOffsetMs;
	const candles = closedCandles(rawCandles, serverNow);
	const quality = checkCandles(candles, "1h");
	const dataStatus = judgeData(candles, quality, serverNow);
	const features = computeFeatures(candles, params);
	let decision: Decision;
	if (!dataStatus.ok) {
		decision = { kind: "no_trade", regime: "warming_up", reason: dataStatus.reason };
	} else {
		decision = decideAt(features, candles.length - 1, params);
	}
	return { clockOffsetMs, candles, quality, dataStatus, features, decision, loadedAt: localNow };
}

/** Full load: exchange clock, then the whole available history. */
export async function loadSnapshot(
	fetchFn: FetchLike,
	clock: Clock,
	params: StrategyParams,
	total = HISTORY_BARS,
): Promise<Snapshot> {
	const offset = await measureClockOffset(fetchFn, clock);
	const raw = await fetchHistory(fetchFn, { interval: "1h", total });
	return buildSnapshot(raw, params, offset, clock.now());
}

/**
 * Hourly refresh: fetches only the newest candles and merges them into the history,
 * replacing any candle with the same open time.
 */
export async function refreshSnapshot(
	prev: Snapshot,
	fetchFn: FetchLike,
	clock: Clock,
	params: StrategyParams,
): Promise<Snapshot> {
	const latest = await fetchKlines(fetchFn, { interval: "1h", limit: 10 });
	const byTime = new Map<number, Candle>();
	for (const c of prev.candles) byTime.set(c.openTime, c);
	for (const c of latest) byTime.set(c.openTime, c);
	const merged = [...byTime.values()].sort((a, b) => a.openTime - b.openTime);
	return buildSnapshot(merged, params, prev.clockOffsetMs, clock.now());
}
