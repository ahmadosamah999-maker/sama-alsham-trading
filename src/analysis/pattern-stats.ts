import { type Costs, resolveSignal } from "../backtest/outcome";
import { wilson } from "../backtest/stats";
import type { Candle } from "../core/types";
import { atr, ema } from "../indicators";
import { type CandlePattern, candlePatternsAt } from "./candle-patterns";
import { type ChartPattern, chartPatternsAt } from "./chart-patterns";
import type { Signal } from "./decide";
import { momentumAt } from "./momentum";
import { knownAt, type Pivot, zigzag } from "./zigzag";

/**
 * How each pattern has really done on the user's own broker candles.
 *
 * Every completed pattern in the history is traded by fixed rules, exactly as a live
 * signal would be: entry at the next candle's open (cancelled if it opens outside the entry
 * zone), stop at the pattern's invalidation, target at its measured move (chart patterns)
 * or 1.5 times the risk (candle patterns), the broker's spread, and the same time limit.
 * All causal: at each bar only the swings known then are used.
 *
 * These are descriptive statistics of the past, with their uncertainty (Wilson interval);
 * they are not a promise. Small samples are shown as small.
 */

export type AnyPattern = CandlePattern | ChartPattern;

export const patternKey = (p: Pick<AnyPattern, "kind" | "side">) => `${p.kind}:${p.side}`;

/** Candle patterns: target at this multiple of the risk. */
export const CANDLE_RR = 1.5;
/** Chart pattern targets closer than this multiple of the risk are not worth the trade. */
export const MIN_RR = 1;
const ENTRY_ZONE_ATR = 0.5;

/** The trade a completed, directional pattern implies at bar i, or null. */
export function patternSignal(
	p: AnyPattern,
	candles: ReadonlyArray<Candle>,
	atrNow: number,
	stepMs: number,
): Signal | null {
	if (p.stage !== "completed" || p.side === "neutral") return null;
	const c = candles[p.index];
	if (c === undefined || !(atrNow > 0)) return null;
	const long = p.side === "long";
	const stop =
		p.family === "candle" ? p.invalidation + (long ? -0.1 : 0.1) * atrNow : p.invalidation;
	const risk = long ? c.close - stop : stop - c.close;
	if (!(risk > 0)) return null;
	const target = p.family === "candle" ? c.close + (long ? 1 : -1) * CANDLE_RR * risk : p.target;
	const reward = long ? target - c.close : c.close - target;
	const rr = reward / risk;
	if (!(rr >= MIN_RR)) return null;
	return {
		strategy: "pattern",
		strategyVersion: "patterns-1",
		side: p.side,
		index: p.index,
		issuedAt: c.closeTime,
		reference: c.close,
		entryZone: [c.close - ENTRY_ZONE_ATR * atrNow, c.close + ENTRY_ZONE_ATR * atrNow],
		stop,
		target,
		rr,
		atr: atrNow,
		regime: "unclear",
		reasons: [p.label],
		expiresAt: c.closeTime + 1 + stepMs,
		pattern: p.label,
	};
}

export interface PatternStat {
	readonly key: string;
	readonly label: string;
	/** Trades actually taken (cancelled entries are not counted). */
	readonly trades: number;
	readonly wins: number;
	readonly winRate: number;
	readonly winRateCI: readonly [number, number];
	/** Average result in R after costs. */
	readonly expectancyR: number;
}

/** Series computed once per history and shared by every bar's reading. */
export interface Series {
	readonly atr: ReadonlyArray<number | null>;
	readonly e21: ReadonlyArray<number | null>;
	readonly e50: ReadonlyArray<number | null>;
}

export function seriesOf(candles: ReadonlyArray<Candle>): Series {
	const closes = candles.map((c) => c.close);
	return { atr: atr(candles, 14), e21: ema(closes, 21), e50: ema(closes, 50) };
}

/** Every pattern readable at each bar, with swings known at that bar. */
export function patternsAt(
	candles: ReadonlyArray<Candle>,
	series: Series,
	pivots: ReadonlyArray<Pivot>,
	i: number,
): AnyPattern[] {
	const a = series.atr[i];
	if (a == null) return [];
	const known = knownAt(pivots, i);
	return [
		...candlePatternsAt(candles, series.atr, i),
		...chartPatternsAt(candles, known, a, i),
		...momentumAt(candles, series.atr, series.e21, series.e50, known, i),
	];
}

/** Per-pattern results over the whole history. */
export function patternStats(
	candles: ReadonlyArray<Candle>,
	stepMs: number,
	costs: Costs,
	maxBars: number,
): Map<string, PatternStat> {
	const series = seriesOf(candles);
	const a = series.atr;
	const pivots = zigzag(candles);
	const results = new Map<string, { label: string; rs: number[] }>();
	const seen = new Set<string>();
	for (let i = 0; i < candles.length; i++) {
		for (const p of patternsAt(candles, series, pivots, i)) {
			// A chart pattern stays "completed" for a few bars: trade its first completion only.
			const id =
				p.family === "chart" ? `${patternKey(p)}:${p.startIndex}` : `${patternKey(p)}:${i}`;
			if (p.stage !== "completed" || seen.has(id)) continue;
			seen.add(id);
			const s = patternSignal(p, candles, a[i] as number, stepMs);
			if (s === null) continue;
			const res = resolveSignal(candles, s, costs, maxBars);
			if (res.kind !== "trade") continue;
			const key = patternKey(p);
			const bucket = results.get(key) ?? { label: p.label, rs: [] };
			bucket.rs.push(res.trade.r);
			results.set(key, bucket);
		}
	}
	const out = new Map<string, PatternStat>();
	for (const [key, { label, rs }] of results) {
		const wins = rs.filter((r) => r > 0).length;
		out.set(key, {
			key,
			label,
			trades: rs.length,
			wins,
			winRate: wins / rs.length,
			winRateCI: wilson(wins, rs.length),
			expectancyR: rs.reduce((s, r) => s + r, 0) / rs.length,
		});
	}
	return out;
}
