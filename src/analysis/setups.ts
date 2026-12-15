import type { Costs } from "../backtest/outcome";
import type { Candle, Timeframe } from "../core/types";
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
