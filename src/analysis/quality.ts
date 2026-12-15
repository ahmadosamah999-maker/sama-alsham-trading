import type { Signal } from "./decide";

/**
 * What a signal is really worth after the broker's costs, measured from the WORST price the
 * entry zone allows: the numbers shown and the send gate use these, not the signal's ideal
 * price.
 *
 * `halfSpread` is paid on entry and again on a stop exit (a limit target pays nothing).
 */
export function worstEntry(s: Signal): number {
	return s.side === "long" ? s.entryZone[1] : s.entryZone[0];
}

/** Reward/risk from the worst entry, with the spread on entry and on the stop exit. */
export function effectiveRR(s: Signal, halfSpread: number): number {
	const e = worstEntry(s);
	const risk = Math.abs(e - s.stop) + 2 * halfSpread;
	const reward = Math.abs(s.target - e) - halfSpread;
	return risk > 0 ? Math.max(0, reward) / risk : 0;
}

/** Win rate needed to break even at a reward/risk. */
export const breakEvenRate = (rr: number) => 1 / (1 + rr);

/** A stop closer than this (from the worst entry) is inside the noise and the costs. */
export function minStopDistance(spread: number, atr: number): number {
	return Math.max(3 * spread, 0.5 * atr);
}

export const MIN_EFFECTIVE_RR = 1;

/** Why a signal is not worth sending on quality grounds, or null when it is. */
export function qualityBlock(s: Signal, spread: number): string | null {
	const dist = Math.abs(worstEntry(s) - s.stop);
	if (dist < minStopDistance(spread, s.atr))
		return `الوقف قريب جداً (${dist.toFixed(2)}$): أقل من 3 أضعاف السبريد أو نصف ATR`;
	const rr = effectiveRR(s, spread / 2);
	if (rr < MIN_EFFECTIVE_RR) return `العائد بعد السبريد ومن أسوأ دخول 1:${rr.toFixed(2)} فقط`;
	return null;
}
