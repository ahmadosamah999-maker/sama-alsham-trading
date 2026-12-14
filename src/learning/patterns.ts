import type { Signal } from "../analysis/decide";
import type { Regime } from "../analysis/regime";
import { wilson } from "../backtest/stats";

/**
 * Learning from results (constitution, section 8, layers 2 and 3).
 * Groups finished signals by their circumstances and asks two questions:
 * - How often does each kind of signal win, with honest uncertainty (Bayesian estimate and
 *   Wilson interval)?
 * - Is there a circumstance where signals lose reliably (a loss pattern)?
 * It only SUGGESTS. A suggested filter must be tested on data it was not found on, and the
 * user approves it; the system never changes its own rules.
 */

export interface Outcome {
	readonly signal: Signal;
	/** Result in R after costs. */
	readonly r: number;
}

export type Dimension = "strategy" | "side" | "regime" | "session";

export const DIMENSION_AR: Record<Dimension, string> = {
	strategy: "الاستراتيجية",
	side: "الاتجاه",
	regime: "حالة السوق",
	session: "جلسة التداول",
};

/** Minimum results in a group before any conclusion (constitution: never learn from few cases). */
export const MIN_SAMPLES = 30;

export type Session = "asia" | "london" | "newyork" | "late";

/** Trading session of the signal's close time (UTC hours). */
export function sessionOf(utcMs: number): Session {
	const h = new Date(utcMs).getUTCHours();
	if (h < 7) return "asia";
	if (h < 13) return "london";
	if (h < 21) return "newyork";
	return "late";
}

const LABELS: Record<string, string> = {
	trend_pullback: "ارتداد في اتجاه قوي",
	mean_reversion: "ارتداد من Bollinger",
	long: "شراء",
	short: "بيع",
	strong_uptrend: "اتجاه صاعد",
	strong_downtrend: "اتجاه هابط",
	ranging: "عرضي",
	asia: "آسيا (00–07 UTC)",
	london: "لندن (07–13 UTC)",
	newyork: "نيويورك (13–21 UTC)",
	late: "آخر الليل (21–24 UTC)",
};

function keyOf(o: Outcome, d: Dimension): string {
	switch (d) {
		case "strategy":
			return o.signal.strategy;
		case "side":
			return o.signal.side;
		case "regime":
			return o.signal.regime satisfies Regime;
		case "session":
			return sessionOf(o.signal.issuedAt + 1);
	}
}

export type Verdict = "too_few" | "losing" | "weak" | "fine";

export interface Group {
	readonly dimension: Dimension;
	readonly key: string;
	readonly label: string;
	readonly n: number;
	readonly wins: number;
	/** Bayesian estimate of the win rate with a uniform prior: (wins + 1) / (n + 2). */
	readonly winRateEstimate: number;
	readonly winRateCI: readonly [number, number];
	readonly meanR: number;
	/** 95% interval of the mean result. */
	readonly meanRCI: readonly [number, number];
	/**
	 * losing: the whole 95% interval of the mean is below zero (a reliable loss pattern).
	 * weak: the mean is negative but could still be luck. too_few: under MIN_SAMPLES.
	 */
	readonly verdict: Verdict;
}

function summarize(dimension: Dimension, key: string, rs: ReadonlyArray<number>): Group {
	const n = rs.length;
	const wins = rs.filter((r) => r > 0).length;
	// A group always has at least one result (groupBy only creates non-empty buckets).
	const mean = rs.reduce((s, r) => s + r, 0) / n;
	const sd = n > 1 ? Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1)) : 0;
	const half = n > 1 ? (1.96 * sd) / Math.sqrt(n) : Number.POSITIVE_INFINITY;
	const ci: readonly [number, number] = [mean - half, mean + half];
	let verdict: Verdict = "fine";
	if (n < MIN_SAMPLES) verdict = "too_few";
	else if (ci[1] < 0) verdict = "losing";
	else if (mean < 0) verdict = "weak";
	return {
		dimension,
		key,
		label: LABELS[key] ?? key,
		n,
		wins,
		winRateEstimate: (wins + 1) / (n + 2),
		winRateCI: wilson(wins, n),
		meanR: mean,
		meanRCI: ci,
		verdict,
	};
}

export function groupBy(outcomes: ReadonlyArray<Outcome>, dimension: Dimension): Group[] {
	const buckets = new Map<string, number[]>();
	for (const o of outcomes) {
		const k = keyOf(o, dimension);
		const list = buckets.get(k) ?? [];
		list.push(o.r);
		buckets.set(k, list);
	}
	return [...buckets.entries()]
		.map(([k, rs]) => summarize(dimension, k, rs))
		.sort((a, b) => b.n - a.n);
}

export interface Suggestion {
	readonly group: Group;
	/** Plain-language proposal; it is never applied automatically. */
	readonly text: string;
}

export interface Lessons {
	readonly total: number;
	readonly groups: ReadonlyArray<Group>;
	readonly suggestions: ReadonlyArray<Suggestion>;
}

/** Every dimension, plus proposals for reliable loss patterns. */
export function learn(outcomes: ReadonlyArray<Outcome>): Lessons {
	const dims: Dimension[] = ["strategy", "side", "regime", "session"];
	const groups = dims.flatMap((d) => groupBy(outcomes, d));
	const suggestions = groups
		.filter((g) => g.verdict === "losing")
		.map((g) => ({
			group: g,
			text: `اقتراح: تجنّب الإشارات حين يكون ${DIMENSION_AR[g.dimension]} "${g.label}". خسرت بشكل ثابت (${g.n} صفقة، متوسط ${g.meanR.toFixed(2)}R). قبل اعتماده يجب أن يثبت تحسناً على بيانات لم يُكتشف عليها، وبموافقتك.`,
		}));
	return { total: outcomes.length, groups, suggestions };
}
