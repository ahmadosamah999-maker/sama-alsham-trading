import type { Candle } from "../core/types";
import type { Signal } from "./decide";

/**
 * Practice ideas (🧪): simple, UNTESTED trade ideas on clear moves, asked for by the user so
 * the system "tries" trades often. Each one becomes a virtual trade whose result is reported;
 * they never enter the official journal and never trade.
 *
 * - move: gold moved PRACTICE.moveUsd or more within the last hour (four 15m candles), and the
 *   last candle closed with the move: an idea WITH the move.
 * - extreme: the candle touched today's high (or low) and closed back with a long rejection
 *   wick: an idea AGAINST the touch (a reversal from the top or bottom of the day).
 */
export const PRACTICE = {
	/** Move in USD within the window that counts as a clear move. */
	moveUsd: 10,
	/** Window of the move, in 15m candles (one hour). */
	windowBars: 4,
	/** Stop distance limits, USD. */
	minStop: 4,
	maxStop: 15,
	/** Extra room beyond the candle extreme for the stop, USD. */
	stopPad: 1,
	/** Target in multiples of the stop distance. */
	targetR: 1.5,
	/** Time limit, 15m candles (two hours). */
	maxBars: 8,
	/** Entry must happen on the next open within this many USD of the close. */
	entryRoom: 2,
	/** Rejection wick: at least this share of the candle's range. */
	wickShare: 0.5,
	/** "Touched today's high/low": within this many USD of it. */
	touchUsd: 1,
} as const;

export type PracticeKind = "move" | "extreme";

export interface PracticeIdea {
	readonly kind: PracticeKind;
	readonly signal: Signal;
	/** For a move: where it started (the window's high or low); for an extreme: the level. */
	readonly from: number;
	readonly move: number;
}

export const PRACTICE_AR: Record<PracticeKind, string> = {
	move: "حركة قوية",
	extreme: "ارتداد من طرف اليوم",
};

function ideaSignal(
	c: ReadonlyArray<Candle>,
	i: number,
	side: "long" | "short",
	rawStop: number,
	kind: PracticeKind,
	stepMs: number,
): Signal | null {
	const k = c[i] as Candle;
	const dist = Math.abs(k.close - rawStop);
	if (dist > PRACTICE.maxStop) return null;
	const risk = Math.max(dist, PRACTICE.minStop);
	const long = side === "long";
	const stop = long ? k.close - risk : k.close + risk;
	const target = long ? k.close + PRACTICE.targetR * risk : k.close - PRACTICE.targetR * risk;
	return {
		strategy: "pattern",
		strategyVersion: `practice-${kind}`,
		side,
		index: i,
		issuedAt: k.closeTime,
		reference: k.close,
		entryZone: [k.close - PRACTICE.entryRoom, k.close + PRACTICE.entryRoom],
		stop,
		target,
		rr: PRACTICE.targetR,
		atr: risk,
		regime: "unclear",
		reasons: [],
		expiresAt: k.closeTime + 1 + stepMs,
		pattern: PRACTICE_AR[kind],
		maxBars: PRACTICE.maxBars,
	};
}

/** A clear move within the last hour, with the last candle closing the same way. */
export function moveIdea(c: ReadonlyArray<Candle>, i: number, stepMs: number): PracticeIdea | null {
	if (i < PRACTICE.windowBars - 1) return null;
	const k = c[i] as Candle;
	const win = c.slice(i - PRACTICE.windowBars + 1, i + 1);
	const hi = Math.max(...win.map((x) => x.high));
	const lo = Math.min(...win.map((x) => x.low));
	const prev = c[i - 1];
	const down = hi - k.close;
	const up = k.close - lo;
	// The bigger of the two moves decides; the candle must close with it.
	if (down >= PRACTICE.moveUsd && down >= up && k.close < k.open) {
		const stopAt = Math.max(k.high, prev?.high ?? k.high) + PRACTICE.stopPad;
		const s = ideaSignal(c, i, "short", stopAt, "move", stepMs);
		return s ? { kind: "move", signal: s, from: hi, move: down } : null;
	}
	if (up >= PRACTICE.moveUsd && up > down && k.close > k.open) {
		const stopAt = Math.min(k.low, prev?.low ?? k.low) - PRACTICE.stopPad;
		const s = ideaSignal(c, i, "long", stopAt, "move", stepMs);
		return s ? { kind: "move", signal: s, from: lo, move: up } : null;
	}
	return null;
}

/** A touch of today's high (low) rejected by a long upper (lower) wick. */
export function extremeIdea(
	c: ReadonlyArray<Candle>,
	i: number,
	dayHigh: number,
	dayLow: number,
	stepMs: number,
): PracticeIdea | null {
	const k = c[i] as Candle;
	const range = k.high - k.low;
	if (range <= 0) return null;
	const upper = k.high - Math.max(k.open, k.close);
	const lower = Math.min(k.open, k.close) - k.low;
	if (
		k.high >= dayHigh - PRACTICE.touchUsd &&
		upper / range >= PRACTICE.wickShare &&
		k.close < k.high
	) {
		const s = ideaSignal(c, i, "short", k.high + PRACTICE.stopPad, "extreme", stepMs);
		return s ? { kind: "extreme", signal: s, from: k.high, move: k.high - k.close } : null;
	}
	if (
		k.low <= dayLow + PRACTICE.touchUsd &&
		lower / range >= PRACTICE.wickShare &&
		k.close > k.low
	) {
		const s = ideaSignal(c, i, "long", k.low - PRACTICE.stopPad, "extreme", stepMs);
		return s ? { kind: "extreme", signal: s, from: k.low, move: k.close - k.low } : null;
	}
	return null;
}
