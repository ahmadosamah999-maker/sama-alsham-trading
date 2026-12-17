import type { Candle } from "../core/types";
import { atr, dmi, ema } from "../indicators";
import type { Extras } from "./extras";
import { trailingPercentile } from "./features";
import {
	type Level,
	type NearestLevels,
	nearestLevels,
	previousDayLevels,
	roundLevels,
	swingLevels,
} from "./levels";
import { type EconEvent, upcomingEvents } from "./news";
import type { PatternView } from "./setups";
import { knownAt, type StructureView, structureOf, zigzag } from "./zigzag";

/**
 * A professional's read of the market at a candle close, from broker candles only:
 * trend on every timeframe, market structure, support and resistance, volatility, session,
 * news, and one bias number that sums it up. Every value is computed from closed candles.
 */

export const CONTEXT_TFS = ["5m", "15m", "1h", "4h", "1d"] as const;
export type ContextTf = (typeof CONTEXT_TFS)[number];

/** Higher timeframes weigh more in the overall bias. */
const WEIGHT: Record<ContextTf, number> = { "5m": 1, "15m": 2, "1h": 3, "4h": 4, "1d": 5 };

export type Trend = "up" | "down" | "range";

export interface TfTrend {
	readonly tf: ContextTf;
	readonly trend: Trend;
	/** ADX >= 25: a strong trend. */
	readonly strong: boolean;
	readonly adx: number;
}

/**
 * Trend of one timeframe at its last closed candle: price and EMA21 both above a rising
 * EMA50 is up, the mirror is down, anything mixed is a range. "Rising" means the EMA50 moved
 * more than a tenth of an ATR over 5 candles, so noise on a flat market is not a trend.
 */
export function trendOf(tf: ContextTf, candles: ReadonlyArray<Candle>): TfTrend | null {
	const n = candles.length;
	if (n < 60) return null;
	const closes = candles.map((c) => c.close);
	const e21 = ema(closes, 21);
	const e50 = ema(closes, 50);
	// With 60+ candles every series below is defined (the longest warm-up is EMA50 + 5).
	const adx = dmi(candles, 14, 14).adx[n - 1] as number;
	const vol = atr(candles, 14)[n - 1] as number;
	const f = e21[n - 1] as number;
	const s = e50[n - 1] as number;
	const sPrev = e50[n - 6] as number;
	const c = closes[n - 1] as number;
	const minSlope = 0.1 * vol;
	let trend: Trend = "range";
	if (c > s && f > s && s - sPrev > minSlope) trend = "up";
	else if (c < s && f < s && sPrev - s > minSlope) trend = "down";
	return { tf, trend, strong: adx >= 25, adx };
}

export type Volatility = "calm" | "normal" | "high";

export type Session = "asia" | "london" | "overlap" | "newyork" | "late";

const hourIn = (zone: string) => {
	const f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" });
	return (ms: number) => Number(f.format(new Date(ms)));
};
const londonHour = hourIn("Europe/London");
const newYorkHour = hourIn("America/New_York");

/**
 * Gold's trading sessions by the real local time of London and New York, so summer time
 * moves them (review 2026-12-17): each market 08:00-17:00 local, both together = overlap
 * (the most liquid), New York 17:00-20:00 = late, the rest = Asia.
 */
export function sessionAt(utcMs: number): Session {
	const lh = londonHour(utcMs);
	const nh = newYorkHour(utcMs);
	const inLondon = lh >= 8 && lh < 17;
	const inNewYork = nh >= 8 && nh < 17;
	if (inLondon && inNewYork) return "overlap";
	if (inLondon) return "london";
	if (inNewYork) return "newyork";
	if (nh >= 17 && nh < 20) return "late";
	return "asia";
}

export const SESSION_AR: Record<Session, string> = {
	asia: "آسيا (سيولة أقل)",
	london: "لندن",
	overlap: "تداخل لندن ونيويورك (أعلى سيولة)",
	newyork: "نيويورك",
	late: "آخر الليل (سيولة ضعيفة)",
};

export interface MarketReport {
	/** Timeframe the report is written for. */
	readonly tf: ContextTf;
	/** Close time of the analysed candle (UTC ms). */
	readonly at: number;
	readonly price: number;
	readonly atr: number;
	readonly trends: ReadonlyArray<TfTrend>;
	/** -100 (every timeframe strongly down) .. +100 (every timeframe strongly up). */
	readonly bias: number;
	readonly structure: StructureView;
	readonly levels: NearestLevels;
	readonly volatility: Volatility;
	/** ATR percentile over the last 100 candles, 0..1. */
	readonly atrPercentile: number;
	readonly session: Session;
	readonly events: ReadonlyArray<EconEvent>;
	/** Patterns on the newest candle (added by the server, see analysis/setups). */
	readonly patterns?: ReadonlyArray<PatternView> | undefined;
	/** Divergences, Fibonacci, pivots, VWAP, dollar (added by the server, analysis/extras). */
	readonly extras?: Extras | undefined;
	/** The extras as short Arabic lines, for Telegram and the page. */
	readonly notes?: ReadonlyArray<string> | undefined;
}

export type CandleSet = Partial<Record<ContextTf, ReadonlyArray<Candle>>>;

export function marketReport(tf: ContextTf, set: CandleSet, now: number): MarketReport | null {
	const own = set[tf];
	if (!own || own.length < 120) return null;
	const n = own.length;
	const last = own[n - 1] as Candle;
	// With 120+ candles ATR(14) and its 100-candle percentile are defined.
	const a = atr(own, 14);
	const atrNow = a[n - 1] as number;
	const pct = trailingPercentile(a, 100)[n - 1] as number;

	const trends = CONTEXT_TFS.flatMap((t) => {
		const c = set[t];
		const tr = c ? trendOf(t, c) : null;
		return tr ? [tr] : [];
	});
	const totalW = trends.reduce((s, t) => s + WEIGHT[t.tf], 0);
	// The report's own timeframe always has a trend (120+ candles), so the weight is never 0.
	const bias = Math.round(
		(100 *
			trends.reduce(
				(s, t) =>
					s +
					WEIGHT[t.tf] *
						(t.trend === "up" ? 1 : t.trend === "down" ? -1 : 0) *
						(t.strong ? 1 : 0.6),
				0,
			)) /
			totalW,
	);

	const pivots = knownAt(zigzag(own), n - 1);
	// Levels come from the hourly swings when available (they matter more), else own swings.
	const levelBase = set["1h"] ?? own;
	const levelAtrs = atr(levelBase, 14);
	const levelAtr = levelAtrs[levelBase.length - 1] ?? atrNow;
	const levels: Level[] = [
		...swingLevels(knownAt(zigzag(levelBase), levelBase.length - 1), levelAtr, last.closeTime),
		...previousDayLevels(set["1d"] ?? [], now),
		...roundLevels(last.close),
	];

	return {
		tf,
		at: last.closeTime,
		price: last.close,
		atr: atrNow,
		trends,
		bias,
		structure: structureOf(pivots),
		levels: nearestLevels(levels, last.close, levelAtr * 0.3),
		volatility: pct < 0.3 ? "calm" : pct > 0.8 ? "high" : "normal",
		atrPercentile: pct,
		session: sessionAt(last.closeTime + 1),
		events: upcomingEvents(now, 1),
	};
}

export function biasLabel(bias: number): string {
	if (bias >= 60) return "ميل صاعد قوي";
	if (bias >= 20) return "ميل صاعد";
	if (bias > -20) return "محايد";
	if (bias > -60) return "ميل هابط";
	return "ميل هابط قوي";
}
