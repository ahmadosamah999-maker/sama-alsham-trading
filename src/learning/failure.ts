import { type EconEvent, EVENTS } from "../analysis/news";
import type { JournalEntry } from "../app/journal";
import type { Candle } from "../core/types";

/**
 * Why did this trade lose? Each losing signal is examined against what actually happened
 * while it was open, and against what was known when it was sent. The reasons are concrete
 * and checkable (a news release at 15:30, a gap through the stop, a reason against it that
 * was already listed), never a vague "the market was unpredictable" when there is a cause.
 *
 * Then the lessons are counted over all losses: a reason against that shows up in losing
 * trades much more than in winning ones gets extra weight against future setups (see
 * analysis/grade, `learned`). This is how the system learns from its failures: by measured
 * evidence on this account, with a minimum sample, and never by rewriting its own rules.
 */

export type FailureKey =
	| "gap_stop"
	| "shock"
	| "news"
	| "instant_reversal"
	| "tight_stop"
	| "weak_grade"
	| "factor"
	| "normal";

export interface FailureReason {
	readonly key: FailureKey;
	readonly text: string;
}

/** A bar this many ATR tall while the trade was open counts as a shock. */
const SHOCK_ATR = 2.5;

export function failureReasons(
	e: JournalEntry,
	candles: ReadonlyArray<Candle>,
	stepMs: number,
	maxBars: number,
	events: ReadonlyArray<EconEvent> = EVENTS,
): FailureReason[] {
	const f = e.fill;
	if (e.status !== "loss" || !f) return [];
	const s = e.signal;
	const long = s.side === "long";
	const out: FailureReason[] = [];
	const atr = s.atr;

	// 1. The stop was jumped: the exit is clearly worse than the stop price.
	const slip = long ? s.stop - f.exitPrice : f.exitPrice - s.stop;
	if (slip > 0.25 * atr)
		out.push({
			key: "gap_stop",
			text: `فجوة سعرية تجاوزت الوقف: خرجت على ${f.exitPrice.toFixed(2)} بدل ${s.stop.toFixed(2)}`,
		});

	// 2. A violent candle while the trade was open.
	const during = candles.filter((c) => c.openTime >= f.entryTime && c.openTime <= f.exitBarOpen);
	const biggest = during.reduce<Candle | null>(
		(m, c) => (m === null || c.high - c.low > m.high - m.low ? c : m),
		null,
	);
	if (biggest && biggest.high - biggest.low >= SHOCK_ATR * atr)
		out.push({
			key: "shock",
			text: `حركة مفاجئة عنيفة أثناء الصفقة: شمعة بطول ${(biggest.high - biggest.low).toFixed(2)}$ (${((biggest.high - biggest.low) / atr).toFixed(1)} ATR)`,
		});

	// 3. A high-impact release between the entry and the exit.
	const ev = events.find((x) => x.at >= f.entryTime - 30 * 60_000 && x.at <= f.exitTime + 1);
	if (ev) out.push({ key: "news", text: `خبر قوي أثناء الصفقة: ${ev.title}` });

	// 4. Stopped within two candles: the entry timing was poor.
	if (f.exitBarOpen - f.entryTime < 2 * stepMs)
		out.push({
			key: "instant_reversal",
			text: "انعكس السعر فور الدخول (خلال شمعتين): توقيت الدخول ضعيف",
		});

	// 5. The target was reached after the stop: the idea was right, the stop too close.
	const after = candles.filter(
		(c) => c.openTime > f.exitBarOpen && c.openTime <= f.exitBarOpen + maxBars * stepMs,
	);
	if (after.some((c) => (long ? c.high >= s.target : c.low <= s.target)))
		out.push({
			key: "tight_stop",
			text: "الفكرة كانت صحيحة: بلغ السعر الهدف بعد ضرب الوقف. الوقف كان قريباً من الضجيج",
		});

	// 6. What was already against it when it was sent.
	if (s.grade === "C") out.push({ key: "weak_grade", text: "الإشارة كانت بدرجة C (ضعيفة)" });
	for (const x of (s.factors ?? []).filter((x) => x.weight < 0).slice(0, 2))
		out.push({ key: "factor", text: `كان ضدها عند الإرسال: ${x.text}` });

	if (out.length === 0)
		out.push({
			key: "normal",
			text: "خسارة طبيعية ضمن الاحتمال: لا خبر ولا فجوة ولا سبب واضح ضدها عند الإرسال",
		});
	return out;
}

export interface LessonStat {
	readonly key: string;
	/** Share of losing trades that had this reason against them when sent. */
	readonly inLosses: number;
	/** Share of winning trades that had it. */
	readonly inWins: number;
	readonly losses: number;
	readonly wins: number;
}

/** Results needed on each side before a lesson is drawn (never learn from a handful). */
export const MIN_LESSON_TRADES = 8;
/** A reason must be this much more common in losses than in wins to weigh extra. */
const LESSON_GAP = 0.2;

/**
 * Extra weight against each reason that has really hurt: -1 when a "reason against" key
 * appears in at least 20 percentage points more of the losses than of the wins.
 */
export function learnedWeights(journal: ReadonlyArray<JournalEntry>): {
	readonly weights: Record<string, number>;
	readonly stats: ReadonlyArray<LessonStat>;
} {
	const done = journal.filter((e) => e.status === "win" || e.status === "loss");
	const losses = done.filter((e) => e.status === "loss");
	const wins = done.filter((e) => e.status === "win");
	const keys = new Set(
		done.flatMap((e) => (e.signal.factors ?? []).filter((x) => x.weight < 0).map((x) => x.key)),
	);
	const has = (e: JournalEntry, k: string) =>
		(e.signal.factors ?? []).some((x) => x.key === k && x.weight < 0);
	const stats: LessonStat[] = [];
	const weights: Record<string, number> = {};
	for (const k of keys) {
		const inLosses = losses.length ? losses.filter((e) => has(e, k)).length / losses.length : 0;
		const inWins = wins.length ? wins.filter((e) => has(e, k)).length / wins.length : 0;
		stats.push({ key: k, inLosses, inWins, losses: losses.length, wins: wins.length });
		if (
			losses.length >= MIN_LESSON_TRADES &&
			wins.length >= MIN_LESSON_TRADES &&
			inLosses - inWins >= LESSON_GAP
		)
			weights[k] = -1;
	}
	return { weights, stats };
}

/** The most frequent failure reasons over the journal's losses, most common first. */
export function topFailures(
	journal: ReadonlyArray<JournalEntry>,
	limit = 3,
): Array<{ readonly key: string; readonly count: number }> {
	const counts = new Map<string, number>();
	for (const e of journal.filter((x) => x.status === "loss"))
		for (const w of e.why ?? []) counts.set(w.key, (counts.get(w.key) ?? 0) + 1);
	return [...counts.entries()]
		.map(([key, count]) => ({ key, count }))
		.sort((a, b) => b.count - a.count)
		.slice(0, limit);
}

export const FAILURE_AR: Record<FailureKey, string> = {
	gap_stop: "فجوة تجاوزت الوقف",
	shock: "حركة مفاجئة",
	news: "خبر اقتصادي",
	instant_reversal: "انعكاس فوري",
	tight_stop: "وقف قريب",
	weak_grade: "إشارة ضعيفة (C)",
	factor: "عامل ضد عند الإرسال",
	normal: "خسارة طبيعية",
};
