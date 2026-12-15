import type { Signal } from "../analysis/decide";
import type { Features } from "../analysis/features";
import type { StrategyParams } from "../analysis/params";
import type { Candle } from "../core/types";
import { type Costs, resolveSignal } from "./outcome";
import { computeStats, quantile } from "./stats";

/** Deterministic PRNG (mulberry32) so robustness results can be reproduced exactly. */
export function seededRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export interface MonteCarloResult {
	/** 95th percentile of max drawdown (%) over resampled trade sequences. */
	readonly drawdownPct95: number;
	/** 95th percentile of the longest losing streak. */
	readonly losingStreak95: number;
}

/**
 * Moving-block bootstrap of the trade results: builds new sequences of the same length from
 * runs of `blockLength` consecutive trades, drawn with replacement.
 *
 * Shuffling single trades (the old method) destroys clusters: losses on gold come in bunches
 * (one bad regime, one news week), so a shuffle under-states streaks and drawdowns. Blocks
 * keep those clusters, and drawing with replacement also varies the total, not only the order.
 * The default block length n^(1/3) is the usual choice for this method.
 */
export function monteCarlo(
	rs: ReadonlyArray<number>,
	runs = 1000,
	seed = 1,
	riskFraction = 0.005,
	blockLength = Math.max(1, Math.round(Math.cbrt(rs.length))),
): MonteCarloResult {
	if (rs.length === 0) return { drawdownPct95: 0, losingStreak95: 0 };
	if (!Number.isInteger(blockLength) || blockLength < 1)
		throw new RangeError("blockLength must be an integer >= 1");
	const n = rs.length;
	const b = Math.min(blockLength, n);
	const rand = seededRandom(seed);
	const dds: number[] = [];
	const streaks: number[] = [];
	const arr: number[] = new Array(n);
	for (let k = 0; k < runs; k++) {
		let filled = 0;
		while (filled < n) {
			const start = Math.floor(rand() * (n - b + 1));
			for (let j = 0; j < b && filled < n; j++) arr[filled++] = rs[start + j] as number;
		}
		const s = computeStats(arr, riskFraction);
		dds.push(s.maxDrawdownPct);
		streaks.push(s.longestLosingStreak);
	}
	dds.sort((a, b2) => a - b2);
	streaks.sort((a, b2) => a - b2);
	return { drawdownPct95: quantile(dds, 0.95), losingStreak95: quantile(streaks, 0.95) };
}

export interface BenchmarkResult {
	/** Expectancy (R) of each random run. */
	readonly expectancies: ReadonlyArray<number>;
	/** Share of random runs whose expectancy is >= the strategy's. Lower is better. */
	readonly pValue: number;
}

/**
 * Random-entry benchmark (constitution, section 7). Same number of trades, same stop
 * distance, same target multiple, same costs and exit rules, but entry bar and side are
 * random. A strategy with a real edge must beat almost all of these runs.
 */
export function randomEntryBenchmark(args: {
	readonly candles: ReadonlyArray<Candle>;
	readonly features: Features;
	readonly params: StrategyParams;
	readonly costs: Costs;
	readonly tradesPerRun: number;
	readonly strategyExpectancy: number;
	readonly fromIndex: number;
	readonly toIndex: number;
	readonly runs?: number;
	readonly seed?: number;
}): BenchmarkResult {
	const { candles, features, params, costs } = args;
	const runs = args.runs ?? 200;
	const rand = seededRandom(args.seed ?? 7);
	const candidates: number[] = [];
	for (let i = args.fromIndex; i <= args.toIndex - 1; i++) {
		if (features.atr14[i] != null) candidates.push(i);
	}
	const visible = candles.slice(0, args.toIndex + 1);
	const expectancies: number[] = [];
	if (candidates.length === 0 || args.tradesPerRun < 1) return { expectancies, pValue: 1 };

	for (let k = 0; k < runs; k++) {
		const rs: number[] = [];
		let guard = 0;
		while (rs.length < args.tradesPerRun && guard < args.tradesPerRun * 20) {
			guard++;
			const i = candidates[Math.floor(rand() * candidates.length)] as number;
			const c = candles[i] as Candle;
			const atr = features.atr14[i] as number;
			const long = rand() < 0.5;
			const risk = params.trendStopAtr * atr;
			const signal: Signal = {
				strategy: "trend_pullback",
				strategyVersion: "random",
				side: long ? "long" : "short",
				index: i,
				issuedAt: c.closeTime,
				reference: c.close,
				entryZone: [c.close - params.entryZoneAtr * atr, c.close + params.entryZoneAtr * atr],
				stop: long ? c.close - risk : c.close + risk,
				target: long ? c.close + params.trendRR * risk : c.close - params.trendRR * risk,
				rr: params.trendRR,
				atr,
				regime: "unclear",
				reasons: [],
				expiresAt: c.closeTime + 1 + features.stepMs,
			};
			const res = resolveSignal(visible, signal, costs, params.maxBarsInTrade);
			if (res.kind === "trade") rs.push(res.trade.r);
		}
		expectancies.push(rs.length ? rs.reduce((s, r) => s + r, 0) / rs.length : 0);
	}
	const atLeast = expectancies.filter((e) => e >= args.strategyExpectancy).length;
	return { expectancies, pValue: atLeast / expectancies.length };
}

export interface SplitRange {
	readonly fromIndex: number;
	readonly toIndex: number;
}

/**
 * Splits bar indices by time into train / validation / final test (60/20/20 by default),
 * leaving `embargo` bars unused between parts so no trade spans two parts.
 */
export function splitByTime(
	n: number,
	embargo: number,
	fractions: readonly [number, number, number] = [0.6, 0.2, 0.2],
): { train: SplitRange; validation: SplitRange; test: SplitRange } {
	const sum = fractions[0] + fractions[1] + fractions[2];
	if (Math.abs(sum - 1) > 1e-9 || fractions.some((x) => x <= 0)) {
		throw new RangeError("fractions must be positive and sum to 1");
	}
	if (!Number.isInteger(embargo) || embargo < 0) throw new RangeError("embargo must be >= 0");
	const usable = n - 2 * embargo;
	if (usable < 3) throw new RangeError("not enough bars to split");
	const a = Math.floor(usable * fractions[0]);
	const b = Math.floor(usable * fractions[1]);
	const train = { fromIndex: 0, toIndex: a - 1 };
	const validation = { fromIndex: a + embargo, toIndex: a + embargo + b - 1 };
	const test = { fromIndex: validation.toIndex + 1 + embargo, toIndex: n - 1 };
	return { train, validation, test };
}
