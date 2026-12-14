import type { Decision } from "../analysis/decide";
import { decideAt } from "../analysis/decide";
import { computeFeatures, type Features } from "../analysis/features";
import { blockingEvent } from "../analysis/news";
import type { StrategyParams } from "../analysis/params";
import { gapDuringClosedMarket, isBrokerBreak } from "../analysis/session";
import { type CandleQualityReport, checkCandles, closedCandles } from "../core/candles";
import { type Candle, INTERVALS, type Timeframe } from "../core/types";
import type { MarketSource } from "../data/source";

/** Data problems inside this many recent bars block signals (the indicators would be wrong). */
export const RECENT_BARS = 300;

/**
 * Candles loaded per timeframe. All timeframes are native broker timeframes (M5, M15, H1),
 * read from the user's own MT4 through our server; nothing is built or estimated.
 */
export const SOURCES: Record<Timeframe, { readonly total: number }> = {
	"5m": { total: 5000 }, // about 17 trading days
	"15m": { total: 5000 }, // about 52 trading days
	"1h": { total: 5000 }, // about 10 months
};

/** History requested for a full backtest: everything the EA has sent. */
export const FULL_HISTORY: Record<Timeframe, number> = {
	"5m": 20_000,
	"15m": 20_000,
	"1h": 20_000,
};

export type DataStatus = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface Snapshot {
	readonly timeframe: Timeframe;
	/** serverTime - localTime, measured at load. Add to Date.now() to get exchange time. */
	readonly clockOffsetMs: number;
	/** Candles as received (closed and forming), oldest first. */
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

/** Measures the source clock against the local clock (midpoint of the round trip). */
export async function measureClockOffset(source: MarketSource, clock: Clock): Promise<number> {
	const t0 = clock.now();
	const server = await source.serverTime();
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
	const first = quality.issues.find(
		(i) =>
			i.index >= firstRecent &&
			// Weekend and daily-break gaps are normal on broker data.
			!(
				i.kind === "gap" &&
				gapDuringClosedMarket((candles[i.index - 1] as Candle).openTime, i.openTime, stepMs)
			),
	);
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
	const step = INTERVALS[timeframe];
	const candles = closedCandles(source, serverNow);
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

/** Full load: the source's clock, then the history of the chosen timeframe. */
export async function loadSnapshot(
	source: MarketSource,
	clock: Clock,
	params: StrategyParams,
	timeframe: Timeframe = "1h",
	total?: number,
	onProgress?: (loaded: number) => void,
): Promise<Snapshot> {
	const offset = await measureClockOffset(source, clock);
	const raw = await source.history(timeframe, total ?? SOURCES[timeframe].total, onProgress);
	return buildSnapshot(raw, timeframe, params, offset, clock.now());
}

/**
 * Refresh after a candle closes: fetches only the newest candles and merges them into the
 * history, replacing any candle with the same open time.
 */
export async function refreshSnapshot(
	prev: Snapshot,
	source: MarketSource,
	clock: Clock,
	params: StrategyParams,
): Promise<Snapshot> {
	const latest = await source.latest(prev.timeframe, 10);
	const byTime = new Map<number, Candle>();
	for (const c of prev.source) byTime.set(c.openTime, c);
	for (const c of latest) byTime.set(c.openTime, c);
	const merged = [...byTime.values()].sort((a, b) => a.openTime - b.openTime);
	return buildSnapshot(merged, prev.timeframe, params, prev.clockOffsetMs, clock.now());
}
