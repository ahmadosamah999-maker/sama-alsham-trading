import type { Factor, Grade, Signal, Tier } from "./decide";
import type { MarketReport } from "./market-report";
import type { PriorRow } from "./pattern-prior";
import { MIN_PRIOR_EXPECTANCY, MIN_PRIOR_TRADES } from "./pattern-prior";

/**
 * Where 🟡 signals are sent, by setup family (out-of-sample 2022, docs/RESEARCH.md):
 * - candle and chart patterns: 15m and 1h (5m: every pattern loses to the spread);
 * - riding the trend (resume, breakout): 15m only, where graded A/B trades made about
 *   +0.10R each (320 trades); on 1h the same rules lost.
 */
export const YELLOW_TFS: ReadonlyArray<string> = ["15m", "1h"];
export const TREND_TFS: ReadonlyArray<string> = ["15m"];
export const isTrendKind = (kind: string) => kind === "trend_resume" || kind === "trend_breakout";

import type { PatternStat } from "./pattern-stats";

/**
 * Grades a setup by its context, like a professional trader's checklist: every reason for
 * and against is written down with a weight, and the sum gives the grade.
 *
 * A (strong): score >= 4 · B (good): >= 2 · C (weak): >= 0 · below 0: no signal.
 * 🟢 signals (the tested rule set) are shown at any grade; one whose context scores below 0
 * is held back (recorded in the log, not sent). 🟡 pattern signals are
 * shown only at grade A or B (the long-run record of the pattern on gold is one of the
 * weighted reasons) and only if the pattern is not losing on the user's own recent candles,
 * so "more signals" never means "any signal". Out-of-sample check (record from 2019-2021,
 * trades in 2022, every reason as here): grade C pattern trades lost -0.08 to -0.15R each;
 * grade A/B ones broke even on 15m (121 trades, -0.01R) and made +0.25R on 1h (43 trades,
 * a small sample). Not proof of an edge. See docs/RESEARCH.md, "Patterns".
 *
 * `learned` adds the lessons of past losses (see learning/failure): a reason that has
 * really hurt on this account weighs more against.
 */

export const GRADE_MIN = { A: 4, B: 2, C: 0 } as const;
/** A pattern needs at least this many past trades before its record counts for it. */
export const MIN_PATTERN_TRADES = 10;
/** Reward/risk below this is never worth sending. */
export const MIN_SIGNAL_RR = 1.2;

export interface GradeInput {
	readonly side: "long" | "short";
	readonly entry: number;
	readonly stop: number;
	readonly target: number;
	readonly report: MarketReport | null;
	/** The pattern's record on the user's recent broker candles. */
	readonly stat?: PatternStat | undefined;
	/** The pattern's long-run record on gold (2019-2022). */
	readonly prior?: PriorRow | null | undefined;
	/** Extra weight per factor key, learned from past losses (negative = worse). */
	readonly learned?: Readonly<Record<string, number>> | undefined;
	/** Upcoming high-impact event within this window (UTC ms), if any. */
	readonly eventSoon?: string | null | undefined;
}

export interface Graded {
	readonly score: number;
	readonly grade: Grade | null;
	readonly factors: ReadonlyArray<Factor>;
}

const f = (key: string, text: string, weight: number): Factor => ({ key, text, weight });

export function gradeSetup(g: GradeInput): Graded {
	const long = g.side === "long";
	const risk = Math.abs(g.entry - g.stop);
	const reward = Math.abs(g.target - g.entry);
	const rr = risk > 0 ? reward / risk : 0;
	const factors: Factor[] = [];

	if (rr >= 2) factors.push(f("rr", `العائد إلى المخاطرة ${rr.toFixed(1)} (ممتاز)`, 1));
	else if (rr < 1.5) factors.push(f("rr", `العائد إلى المخاطرة ${rr.toFixed(1)} فقط`, -1));

	const r = g.report;
	if (r) {
		const b = long ? r.bias : -r.bias;
		if (b >= 60) factors.push(f("bias", `الفريمات الأكبر معك بقوة (${signed(r.bias)})`, 2));
		else if (b >= 20) factors.push(f("bias", `الفريمات الأكبر معك (${signed(r.bias)})`, 1));
		else if (b <= -60) factors.push(f("bias", `ضد الفريمات الأكبر بقوة (${signed(r.bias)})`, -2));
		else if (b <= -20) factors.push(f("bias", `ضد اتجاه الفريمات الأكبر (${signed(r.bias)})`, -1));

		const s = r.structure.structure;
		if (s === (long ? "uptrend" : "downtrend"))
			factors.push(f("structure", `الهيكل معك: ${r.structure.label}`, 1));
		else if (s === (long ? "downtrend" : "uptrend"))
			factors.push(f("structure", `الهيكل ضدك: ${r.structure.label}`, -1));

		// A level behind the entry protects the stop; a strong level before the target blocks it.
		const behind = long ? r.levels.below[0] : r.levels.above[0];
		if (behind && Math.abs(g.entry - behind.price) <= r.atr && behind.strength >= 0.5)
			factors.push(
				f(
					"level_behind",
					`${long ? "دعم" : "مقاومة"} قوي قريب خلف الدخول (${behind.price.toFixed(2)})`,
					1,
				),
			);
		const ahead = (long ? r.levels.above : r.levels.below).find(
			(l) =>
				l.strength >= 0.5 &&
				(long ? l.price > g.entry && l.price < g.target : l.price < g.entry && l.price > g.target),
		);
		if (ahead)
			factors.push(
				f(
					"level_ahead",
					`${long ? "مقاومة" : "دعم"} قوي قبل الهدف (${ahead.price.toFixed(2)})`,
					-1,
				),
			);

		if (r.volatility === "high")
			factors.push(f("volatility", "تذبذب مرتفع: حركة عشوائية أكبر", -1));
		if (r.session === "overlap") factors.push(f("session", "تداخل لندن ونيويورك: أعلى سيولة", 1));
		else if (r.session === "asia" || r.session === "late")
			factors.push(f("session", "جلسة سيولة ضعيفة", -1));
	}

	if (g.eventSoon) factors.push(f("news", `خبر قوي قريب: ${g.eventSoon}`, -2));

	const pr = g.prior;
	if (pr) {
		const [n, w, e] = pr;
		const line = `سجل النمط على الذهب 2019–2022: ${Math.round((100 * w) / n)}% نجاح من ${n} صفقة، ${signed(e, 2)}R للصفقة بعد التكاليف`;
		if (n >= MIN_PRIOR_TRADES && e >= MIN_PRIOR_EXPECTANCY) factors.push(f("prior", line, 1));
		else if (e < 0) factors.push(f("prior", `${line}: خاسر على المدى الطويل`, -2));
		else factors.push(f("prior", line, 0));
	}
	const st = g.stat;
	if (st) {
		const line = `على شموع وسيطك الأخيرة: ${Math.round(st.winRate * 100)}% نجاح من ${st.trades} صفقة، ${signed(st.expectancyR, 2)}R للصفقة`;
		if (st.trades < MIN_PATTERN_TRADES) factors.push(f("history", `${line} (عينة صغيرة)`, 0));
		else if (st.expectancyR > 0.1) factors.push(f("history", line, 1));
		else if (st.expectancyR < 0) factors.push(f("history", line, -1));
		else factors.push(f("history", line, 0));
	}

	for (const [key, extra] of Object.entries(g.learned ?? {})) {
		const hit = factors.find((x) => x.key === key && x.weight < 0);
		if (hit && extra < 0)
			factors.push(
				f(`learned:${key}`, `درس من خسائرك السابقة: «${hit.text}» تكرّر في الصفقات الخاسرة`, extra),
			);
	}

	const score = factors.reduce((s, x) => s + x.weight, 0);
	const grade: Grade | null =
		score >= GRADE_MIN.A ? "A" : score >= GRADE_MIN.B ? "B" : score >= GRADE_MIN.C ? "C" : null;
	return { score, grade, factors };
}

function signed(x: number, digits = 0): string {
	return `${x >= 0 ? "+" : ""}${x.toFixed(digits)}`;
}

/** Whether a graded setup is sent to the user. */
export function shouldSend(
	tier: Tier,
	graded: Graded,
	rr: number,
	stat: PatternStat | undefined = undefined,
): boolean {
	if (graded.grade === null || rr < MIN_SIGNAL_RR) return false;
	if (tier === "green") return true;
	const liveOk = stat === undefined || stat.trades < MIN_PATTERN_TRADES || stat.expectancyR >= 0;
	return (graded.grade === "A" || graded.grade === "B") && liveOk;
}

/** The signal with its tier, grade and reasons attached. */
export function withGrade(s: Signal, tier: Tier, graded: Graded): Signal {
	return { ...s, tier, grade: graded.grade ?? "C", factors: graded.factors };
}
