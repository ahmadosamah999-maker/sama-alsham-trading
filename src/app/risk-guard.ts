import type { JournalEntry } from "./journal";

/**
 * Trader protection (constitution, section 10). Computed from the signal journal on a
 * virtual account that risks `riskFraction` per signal. When a limit is hit, new signals are
 * held back: the analysis is still shown, but nothing is presented as a trade to take.
 *
 * Why: research on retail traders finds that losses push people to take more risk to "get
 * back to even", and that over-trading and leverage are the main ways accounts are lost.
 */
export const GUARD = {
	riskFraction: 0.005,
	/** Stop for the rest of the UTC day after losing this share of the account in one day. */
	dailyLossLimit: 0.03,
	/** Stop until next Monday (UTC) after losing this share in one week. */
	weeklyLossLimit: 0.06,
	/** Stop until the user reviews and resumes, after this fall from the account's peak. */
	maxDrawdown: 0.1,
	/** Mandatory break after this many losses in a row. */
	lossStreak: 3,
	breakMs: 4 * 3_600_000,
} as const;

export type GuardState =
	| { readonly active: false }
	| {
			readonly active: true;
			readonly rule: "daily" | "weekly" | "drawdown" | "streak";
			readonly reason: string;
			/** When signals resume (UTC ms), or null if the user must resume by hand. */
			readonly until: number | null;
	  };

export interface GuardStats {
	readonly todayPct: number;
	readonly weekPct: number;
	readonly drawdownPct: number;
	readonly lossStreak: number;
}

const DAY = 86_400_000;

function startOfUtcDay(t: number): number {
	return t - (((t % DAY) + DAY) % DAY);
}

/** Monday 00:00 UTC of the week containing t. */
export function startOfUtcWeek(t: number): number {
	const day = startOfUtcDay(t);
	const weekday = (new Date(day).getUTCDay() + 6) % 7; // Monday = 0
	return day - weekday * DAY;
}

interface Closed {
	readonly at: number;
	readonly r: number;
}

/**
 * Finished signals with a result, in the order they closed. A result counts on the day the
 * trade CLOSED (that is when the money is lost): a trade issued on Monday evening and stopped
 * on Tuesday morning belongs to Tuesday's daily limit. Entries settled before exits were
 * recorded fall back to the signal's expiry.
 */
function closedResults(journal: ReadonlyArray<JournalEntry>): Closed[] {
	return journal
		.filter(
			(e) => e.r !== null && (e.status === "win" || e.status === "loss" || e.status === "expired"),
		)
		.map((e) => ({ at: e.fill ? e.fill.exitTime + 1 : e.signal.expiresAt, r: e.r as number }))
		.sort((a, b) => a.at - b.at);
}

export function guardStats(journal: ReadonlyArray<JournalEntry>, now: number): GuardStats {
	const results = closedResults(journal);
	const day = startOfUtcDay(now);
	const week = startOfUtcWeek(now);
	let equity = 1;
	let peak = 1;
	let today = 0;
	let thisWeek = 0;
	let streak = 0;
	for (const x of results) {
		const change = GUARD.riskFraction * x.r;
		if (x.at >= day) today += change;
		if (x.at >= week) thisWeek += change;
		equity *= 1 + change;
		peak = Math.max(peak, equity);
		streak = x.r <= 0 ? streak + 1 : 0;
	}
	return {
		todayPct: today,
		weekPct: thisWeek,
		drawdownPct: (peak - equity) / peak,
		lossStreak: streak,
	};
}

/**
 * The strictest limit that applies now. `resumedAt` is when the user last resumed by hand
 * after a drawdown stop; results before it no longer count toward the drawdown.
 */
export function guardState(
	journal: ReadonlyArray<JournalEntry>,
	now: number,
	resumedAt = 0,
): GuardState {
	const s = guardStats(journal, now);
	const sinceResume = guardStats(
		journal.filter((e) => e.signal.issuedAt + 1 >= resumedAt),
		now,
	);
	if (sinceResume.drawdownPct >= GUARD.maxDrawdown) {
		return {
			active: true,
			rule: "drawdown",
			reason: `تراجع الحساب ${(sinceResume.drawdownPct * 100).toFixed(1)}% من أعلى قيمة. توقف كامل حتى تراجع الأداء وتستأنف يدوياً.`,
			until: null,
		};
	}
	if (-s.weekPct >= GUARD.weeklyLossLimit) {
		return {
			active: true,
			rule: "weekly",
			reason: `خسارة هذا الأسبوع ${(-s.weekPct * 100).toFixed(1)}% (الحد ${GUARD.weeklyLossLimit * 100}%). لا إشارات حتى الأسبوع القادم.`,
			until: startOfUtcWeek(now) + 7 * DAY,
		};
	}
	if (-s.todayPct >= GUARD.dailyLossLimit) {
		return {
			active: true,
			rule: "daily",
			reason: `خسارة اليوم ${(-s.todayPct * 100).toFixed(1)}% (الحد ${GUARD.dailyLossLimit * 100}%). لا إشارات حتى الغد.`,
			until: startOfUtcDay(now) + DAY,
		};
	}
	if (s.lossStreak >= GUARD.lossStreak) {
		const results = closedResults(journal);
		const lastLoss = results.at(-1)?.at ?? now;
		const until = lastLoss + GUARD.breakMs;
		if (now < until) {
			return {
				active: true,
				rule: "streak",
				reason: `${s.lossStreak} خسائر متتالية. استراحة إلزامية ${GUARD.breakMs / 3_600_000} ساعات: بعد الخسائر يميل المتداول إلى المخاطرة لاسترداد ما خسره.`,
				until,
			};
		}
	}
	return { active: false };
}

/**
 * Total risk across timeframes and families. Each signal carries its own risk (0.5%, the
 * experimental breakout 0.25%); the analysts work independently, so without a cap they
 * could stack several trades on the same gold move. The open risk plus the new signal's may
 * not exceed 1%, and never two trades against each other.
 *
 * "Open" means open in fact: not settled and still inside its time limit (maxBars candles
 * after the signal), however old the signal is.
 */
export const EXPOSURE = {
	maxRisk: 0.01,
	defaultRisk: 0.005,
	breakoutRisk: 0.0025,
	/** Candles in a trade when a signal does not say (the strategy parameters' limit). */
	defaultMaxBars: 24,
} as const;

export const riskOfSignal = (s: JournalEntry["signal"]) =>
	s.strategy === "breakout" ? EXPOSURE.breakoutRisk : EXPOSURE.defaultRisk;

/** Whether an entry can still be a live trade at `now`. */
export function stillOpen(e: JournalEntry, now: number): boolean {
	if (e.status !== "open") return false;
	const step = e.signal.expiresAt - (e.signal.issuedAt + 1);
	const life = ((e.signal.maxBars ?? EXPOSURE.defaultMaxBars) + 1) * step;
	return now < e.signal.issuedAt + 1 + life;
}

export function exposureBlock(
	journal: ReadonlyArray<JournalEntry>,
	signal: JournalEntry["signal"],
	now: number,
): string | null {
	const open = journal.filter((e) => stillOpen(e, now));
	if (open.some((e) => e.signal.side !== signal.side))
		return "توجد إشارة مفتوحة في الاتجاه المعاكس: لا تُفتح صفقتان متعاكستان";
	const used = open.reduce((s, e) => s + riskOfSignal(e.signal), 0);
	if (used + riskOfSignal(signal) > EXPOSURE.maxRisk + 1e-9)
		return `المخاطرة المفتوحة ${(used * 100).toFixed(2)}% + ${(riskOfSignal(signal) * 100).toFixed(2)}% تتجاوز الحد 1%`;
	return null;
}
