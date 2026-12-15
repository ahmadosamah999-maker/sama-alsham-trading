import type { Costs } from "../backtest/outcome";
import type { Candle, Timeframe } from "../core/types";
import { BREAKOUT, BREAKOUT_AR, type BreakoutSetup } from "./breakout";
import type { GoldenSetup } from "./day";
import type { Signal } from "./decide";
import {
	type Graded,
	gradeSetup,
	isTrendKind,
	shouldSend,
	TREND_TFS,
	withGrade,
	YELLOW_TFS,
} from "./grade";
import type { MarketReport } from "./market-report";
import { greenPriorOf, type PriorRow, priorOf, successOdds } from "./pattern-prior";
import {
	type AnyPattern,
	patternKey,
	patternSignal,
	patternStats,
	patternsAt,
	seriesOf,
} from "./pattern-stats";
import { zigzag } from "./zigzag";

/**
 * The patterns on the newest closed candle of one timeframe: what is forming, what has just
 * completed, and which completed ones make a 🟡 setup worth sending.
 */

export interface PatternView {
	readonly label: string;
	readonly family: AnyPattern["family"];
	readonly side: AnyPattern["side"];
	readonly stage: AnyPattern["stage"];
	/** Breakout line (chart patterns). */
	readonly trigger: number | null;
	readonly target: number | null;
	readonly invalidation: number;
	/** Long-run record on gold, when the pattern is in the table. */
	readonly prior: PriorRow | null;
}

export interface Setup {
	readonly signal: Signal;
	readonly graded: Graded;
	readonly send: boolean;
}

export interface PatternReading {
	readonly views: ReadonlyArray<PatternView>;
	readonly setups: ReadonlyArray<Setup>;
}

export interface ReadingInput {
	readonly candles: ReadonlyArray<Candle>;
	readonly tf: Timeframe;
	readonly stepMs: number;
	readonly costs: Costs;
	readonly maxBars: number;
	readonly report: MarketReport | null;
	readonly learned?: Readonly<Record<string, number>> | undefined;
	readonly eventSoon?: string | null | undefined;
}

export function readPatterns(x: ReadingInput): PatternReading {
	const n = x.candles.length;
	const series = seriesOf(x.candles);
	const atrNow = series.atr[n - 1];
	if (atrNow == null) return { views: [], setups: [] };
	const found = patternsAt(x.candles, series, zigzag(x.candles), n - 1);

	const views: PatternView[] = [];
	for (const p of found) {
		views.push({
			label: p.label,
			family: p.family,
			side: p.side,
			stage: p.stage,
			trigger: p.family === "chart" ? p.trigger : null,
			target: p.family === "chart" ? p.target : null,
			invalidation: p.invalidation,
			prior: priorOf(x.tf, patternKey(p)),
		});
	}

	const completed = found.filter((p) => p.stage === "completed" && p.side !== "neutral");
	if (completed.length === 0) return { views, setups: [] };
	// The record on the user's own recent candles, measured only when there is a setup.
	const live = patternStats(x.candles, x.stepMs, x.costs, x.maxBars);
	const setups: Setup[] = [];
	for (const p of completed) {
		const s = patternSignal(p, x.candles, atrNow, x.stepMs);
		if (s === null) continue;
		const key = patternKey(p);
		const prior = priorOf(x.tf, key);
		const stat = live.get(key);
		const graded = gradeSetup({
			side: s.side,
			entry: s.reference,
			stop: s.stop,
			target: s.target,
			report: x.report,
			stat,
			prior,
			learned: x.learned,
			eventSoon: x.eventSoon,
		});
		const where = isTrendKind(p.kind) ? TREND_TFS : YELLOW_TFS;
		setups.push({
			signal: { ...withGrade(s, "yellow", graded), odds: successOdds(prior, stat) ?? undefined },
			graded,
			send: where.includes(x.tf) && shouldSend("yellow", graded, s.rr, stat),
		});
	}
	return { views, setups };
}

/** Grades a 🟢 signal of the tested rule set in its market context. */
export function gradeGreen(
	s: Signal,
	tf: Timeframe,
	report: MarketReport | null,
	learned?: Readonly<Record<string, number>>,
	eventSoon?: string | null,
): Setup {
	const graded = gradeSetup({
		side: s.side,
		entry: s.reference,
		stop: s.stop,
		target: s.target,
		report,
		learned,
		eventSoon,
	});
	const odds = successOdds(greenPriorOf(tf, s.strategy)) ?? undefined;
	return {
		signal: { ...withGrade(s, "green", graded), odds },
		graded,
		send: shouldSend("green", graded, s.rr),
	};
}

/**
 * The 🟡 signal of a breakout (analysis/breakout.ts): fixed stop, 6R target, managed stop,
 * 48-candle limit. Sent whatever its context grade (the tested rules had no grade filter);
 * the grade and reasons are shown for information.
 */
export function breakoutSetup(
	candles: ReadonlyArray<Candle>,
	i: number,
	b: BreakoutSetup,
	atrNow: number,
	stepMs: number,
	report: MarketReport | null,
	learned?: Readonly<Record<string, number>>,
	eventSoon?: string | null,
): Setup {
	const c = candles[i] as Candle;
	const long = b.side === "long";
	const risk = BREAKOUT.stopAtr * atrNow;
	const stop = long ? c.close - risk : c.close + risk;
	const target = long ? c.close + BREAKOUT.targetR * risk : c.close - BREAKOUT.targetR * risk;
	const graded = gradeSetup({
		side: b.side,
		entry: c.close,
		stop,
		target,
		report,
		learned,
		eventSoon,
	});
	const signal: Signal = {
		strategy: "breakout",
		strategyVersion: "T16",
		side: b.side,
		index: i,
		issuedAt: c.closeTime,
		reference: c.close,
		entryZone: [c.close - 0.5 * atrNow, c.close + 0.5 * atrNow],
		stop,
		target,
		rr: BREAKOUT.targetR,
		atr: atrNow,
		regime: "unclear",
		reasons: [
			BREAKOUT_AR[b.rule],
			`في اتجاه الفريم اليومي (${long ? "فوق" : "تحت"} متوسط 50 يوماً)`,
		],
		expiresAt: c.closeTime + 1 + stepMs,
		pattern: "اختراق مع وقف متحرك",
		tier: "yellow",
		grade: graded.grade ?? "C",
		factors: graded.factors,
		manage: BREAKOUT.manage,
		maxBars: BREAKOUT.maxBars,
		odds: successOdds([BREAKOUT.record[0], BREAKOUT.record[1], BREAKOUT.record[2]]) ?? undefined,
	};
	return { signal, graded, send: true };
}

/** The 🔥 signal of a golden setup on today's levels: stop beyond the level, target 2R, 2 hours. */
export function goldenSetup(
	candles: ReadonlyArray<Candle>,
	g: GoldenSetup,
	atrNow: number,
	stepMs: number,
	report: MarketReport | null,
	learned?: Readonly<Record<string, number>>,
	eventSoon?: string | null,
): Setup | null {
	const i = candles.length - 1;
	const c = candles[i] as Candle;
	const long = g.side === "long";
	const risk = long ? c.close - g.stop : g.stop - c.close;
	if (!(risk > 0)) return null;
	const target = c.close + (long ? 2 : -2) * risk;
	const graded = gradeSetup({
		side: g.side,
		entry: c.close,
		stop: g.stop,
		target,
		report,
		learned,
		eventSoon,
	});
	return {
		signal: {
			strategy: "day_setup",
			strategyVersion: "day-1",
			side: g.side,
			index: i,
			issuedAt: c.closeTime,
			reference: c.close,
			entryZone: [c.close - 0.5 * atrNow, c.close + 0.5 * atrNow],
			stop: g.stop,
			target,
			rr: 2,
			atr: atrNow,
			regime: "unclear",
			reasons: [g.label],
			expiresAt: c.closeTime + 1 + stepMs,
			pattern: g.label,
			tier: "hot",
			grade: graded.grade ?? "C",
			factors: graded.factors,
			maxBars: 24,
		},
		graded,
		send: true,
	};
}
