import { computeFeatures } from "../analysis/features";
import { type StrategyParams, TRIALS_SO_FAR } from "../analysis/params";
import type { Candle } from "../core/types";
import { type BacktestResult, runBacktest } from "./engine";
import type { Costs } from "./outcome";
import {
	bonferroni,
	buyAndHoldPct,
	type SensitivityResult,
	sensitivity,
	WALK_FORWARD,
	type WalkForwardResult,
	walkForward,
} from "./rigor";
import { monteCarlo, randomEntryBenchmark, type SplitRange, splitByTime } from "./robustness";
import { computeStats, type Stats } from "./stats";

export interface Check {
	readonly name: string;
	readonly passed: boolean;
	readonly detail: string;
}

export interface PartReport {
	readonly range: SplitRange;
	readonly result: BacktestResult;
	readonly stats: Stats;
}

export interface StrategyReport {
	readonly paramsVersion: string;
	readonly train: PartReport;
	readonly validation: PartReport;
	/** Final test part. Looked at once; never used to tune parameters. */
	readonly test: PartReport;
	readonly monteCarloDrawdownPct95: number;
	readonly benchmarkPValue: number;
	/** Benchmark p-value after the multiple-testing correction. */
	readonly adjustedPValue: number;
	readonly trials: number;
	readonly walkForward: WalkForwardResult;
	readonly sensitivity: SensitivityResult | null;
	/** Out-of-sample period: holding gold (%) vs the rules at 0.5% risk per trade (%). */
	readonly buyAndHoldPct: number;
	readonly strategyPct: number;
	readonly candles: number;
	readonly checks: ReadonlyArray<Check>;
	/** True only if every check passed. */
	readonly accepted: boolean;
}

/** Acceptance thresholds from the constitution, section 7. */
export const ACCEPTANCE = {
	minTrades: 300,
	minProfitFactor: 1.3,
	maxDrawdownPct: 15,
	maxBenchmarkPValue: 0.05,
} as const;

/**
 * Full evaluation of the rules on a candle history: time split with embargo, backtest of
 * each part, statistics, Monte Carlo, random-entry benchmark, and the acceptance checks.
 */
export interface EvaluateOptions {
	readonly riskFraction?: number;
	readonly stepMs?: number;
	/** How many rule sets x timeframes have been tried (multiple-testing correction). */
	readonly trials?: number;
	/** Run the +-20% parameter test (slower). */
	readonly sensitivity?: boolean;
}

export function evaluateStrategy(
	candles: ReadonlyArray<Candle>,
	params: StrategyParams,
	costs: Costs,
	options: EvaluateOptions = {},
): StrategyReport {
	const riskFraction = options.riskFraction ?? 0.005;
	const stepMs = options.stepMs ?? 3_600_000;
	const trials = options.trials ?? TRIALS_SO_FAR;
	const f = computeFeatures(candles, params, stepMs);
	const split = splitByTime(candles.length, params.maxBarsInTrade);
	const part = (range: SplitRange): PartReport => {
		const result = runBacktest(candles, params, costs, range, f);
		return {
			range,
			result,
			stats: computeStats(
				result.trades.map((t) => t.r),
				riskFraction,
			),
		};
	};
	const train = part(split.train);
	const validation = part(split.validation);
	const test = part(split.test);

	// Out-of-sample evidence only: validation + final test.
	const oosR = [...validation.result.trades, ...test.result.trades].map((t) => t.r);
	const oos = computeStats(oosR, riskFraction);
	const mc = monteCarlo(oosR, 1000, 1, riskFraction);
	const bench = randomEntryBenchmark({
		candles,
		features: f,
		params,
		costs,
		tradesPerRun: Math.max(1, oos.trades),
		strategyExpectancy: oos.expectancyR,
		fromIndex: split.validation.fromIndex,
		toIndex: split.test.toIndex,
	});

	// Robustness is measured before the final test only: re-running the test part under many
	// variants would turn the held-out data into tuning data (holdout leakage).
	const wf = walkForward(
		candles,
		params,
		costs,
		f,
		WALK_FORWARD.folds,
		split.validation.toIndex + 1,
	);
	const sens =
		options.sensitivity === false
			? null
			: sensitivity(candles, params, costs, f, [split.validation]);
	const adjustedPValue = bonferroni(bench.pValue, trials);
	const oosRange = { fromIndex: split.validation.fromIndex, toIndex: split.test.toIndex };
	const strategyPct = oosR.reduce((eq, r) => eq * (1 + riskFraction * r), 1) * 100 - 100;

	const allTrades = train.stats.trades + oos.trades;
	const be = oos.breakevenWinRate;
	const checks: Check[] = [
		{
			name: "عدد الصفقات",
			passed: allTrades >= ACCEPTANCE.minTrades,
			detail: `${allTrades} صفقة (المطلوب ${ACCEPTANCE.minTrades} على الأقل)`,
		},
		{
			name: "التوقع خارج العينة",
			passed: oos.expectancyR > 0,
			detail: `${oos.expectancyR.toFixed(3)}R لكل صفقة بعد التكاليف`,
		},
		{
			name: "Profit Factor",
			passed: oos.profitFactor >= ACCEPTANCE.minProfitFactor,
			detail: `${oos.profitFactor.toFixed(2)} (المطلوب ${ACCEPTANCE.minProfitFactor} على الأقل)`,
		},
		{
			name: "أقصى تراجع (Monte Carlo 95%)",
			passed: mc.drawdownPct95 <= ACCEPTANCE.maxDrawdownPct,
			detail: `${mc.drawdownPct95.toFixed(1)}% (الحد ${ACCEPTANCE.maxDrawdownPct}%)`,
		},
		{
			name: "نسبة النجاح فوق التعادل",
			passed: be !== null && oos.winRateCI[0] > be,
			detail:
				be === null
					? "غير متاح: لا توجد صفقات رابحة وخاسرة معاً"
					: `الحد الأدنى ${(oos.winRateCI[0] * 100).toFixed(1)}% مقابل تعادل ${(be * 100).toFixed(1)}%`,
		},
		{
			name: "التفوق على الدخول العشوائي (مصحّح لعدد التجارب)",
			passed: adjustedPValue <= ACCEPTANCE.maxBenchmarkPValue,
			detail: `${(bench.pValue * 100).toFixed(1)}% من التجارب العشوائية مثلها أو أفضل، وبعد التصحيح لـ ${trials} تجارب ${(adjustedPValue * 100).toFixed(1)}% (الحد ${ACCEPTANCE.maxBenchmarkPValue * 100}%)`,
		},
		{
			name: "ثبات النتيجة",
			passed: Math.min(validation.stats.expectancyR, test.stats.expectancyR) > 0,
			detail: `التحقق ${validation.stats.expectancyR.toFixed(3)}R، الاختبار النهائي ${test.stats.expectancyR.toFixed(3)}R`,
		},
		{
			name: "الثبات عبر الزمن (Walk-Forward)",
			passed: wf.passed,
			detail: `${wf.folds.length} فترات متتالية: ${Math.round(wf.positiveShare * 100)}% من ${wf.counted} فترة فيها ${WALK_FORWARD.minFoldTrades} صفقات أو أكثر رابحة (المطلوب ${WALK_FORWARD.minPositiveShare * 100}% من ${WALK_FORWARD.minCountedFolds} فترات على الأقل)`,
		},
		...(sens === null
			? []
			: [
					{
						name: "الصمود أمام تغيير الأرقام ±20%",
						passed: sens.passed,
						detail:
							sens.worst === null
								? "غير متاح: لا صفقات"
								: `${sens.variants.length} تجربة؛ الأسوأ ${sens.worst.key} × ${sens.worst.factor}: ${sens.worst.expectancyR.toFixed(3)}R`,
					},
				]),
	];
	return {
		paramsVersion: params.version,
		train,
		validation,
		test,
		monteCarloDrawdownPct95: mc.drawdownPct95,
		benchmarkPValue: bench.pValue,
		adjustedPValue,
		trials,
		walkForward: wf,
		sensitivity: sens,
		buyAndHoldPct: buyAndHoldPct(candles, oosRange),
		strategyPct,
		candles: candles.length,
		checks,
		accepted: checks.every((c) => c.passed),
	};
}
