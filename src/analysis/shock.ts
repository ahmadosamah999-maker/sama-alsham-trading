import type { Candle } from "../core/types";

/**
 * Sudden-move detector: the answer to "blind to sudden news". Classic tools only see a news
 * spike after their indicators catch up; this reads the candle itself the moment it closes.
 *
 * A shock is any of:
 * - gap: the candle opens at least 2 ATR away from the previous close;
 * - spike: one candle spans at least 3 ATR;
 * - burst: three candles move at least 4 ATR in one direction.
 * ATR is taken BEFORE the shock (bar i-1 or earlier), so the shock does not hide itself by
 * inflating its own yardstick.
 *
 * After a shock, no new signal for SHOCK_PAUSE_MS: spreads widen and moves are erratic.
 */

export type ShockKind = "gap" | "spike" | "burst";

export interface Shock {
	readonly kind: ShockKind;
	readonly index: number;
	/** Close time of the shock candle (UTC ms). */
	readonly at: number;
	readonly direction: "up" | "down";
	/** Size of the move in price units. */
	readonly move: number;
	/** Size of the move in ATR (of before the shock). */
	readonly atrMultiple: number;
}

export const SHOCK = { gapAtr: 2, spikeAtr: 3, burstAtr: 4, burstBars: 3 } as const;
export const SHOCK_PAUSE_MS = 30 * 60_000;

export function shockAt(
	candles: ReadonlyArray<Candle>,
	atr: ReadonlyArray<number | null>,
	i: number,
): Shock | null {
	const c = candles[i];
	const p = candles[i - 1];
	const before = atr[i - 1];
	if (c === undefined || p === undefined || before == null || before <= 0) return null;
	const make = (kind: ShockKind, signedMove: number, base: number): Shock => ({
		kind,
		index: i,
		at: c.closeTime,
		direction: signedMove >= 0 ? "up" : "down",
		move: Math.abs(signedMove),
		atrMultiple: Math.abs(signedMove) / base,
	});
	const gap = c.open - p.close;
	if (Math.abs(gap) >= SHOCK.gapAtr * before) return make("gap", gap, before);
	const span = c.high - c.low;
	if (span >= SHOCK.spikeAtr * before) {
		// Direction of a spike: where it closed within its range.
		const dir = c.close - (c.high + c.low) / 2;
		return { ...make("spike", dir >= 0 ? span : -span, before) };
	}
	const k = i - SHOCK.burstBars;
	const start = candles[k];
	const base = atr[k];
	if (start !== undefined && base != null && base > 0) {
		const move = c.close - start.close;
		if (Math.abs(move) >= SHOCK.burstAtr * base) return make("burst", move, base);
	}
	return null;
}

export const SHOCK_AR: Record<ShockKind, string> = {
	gap: "فجوة سعرية",
	spike: "شمعة عنيفة",
	burst: "اندفاع سريع",
};
