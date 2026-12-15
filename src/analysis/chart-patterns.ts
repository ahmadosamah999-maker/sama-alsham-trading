import type { Candle } from "../core/types";
import type { Pivot } from "./zigzag";

/**
 * Classic chart patterns, built from the causal ZigZag swings (only swings a trader could
 * know at bar i) and measured in ATR, so the same rules hold on 5m and on 1h.
 *
 * Each pattern has two stages:
 * - forming: the shape is there, the breakout line has not been closed through yet;
 * - completed: a candle has CLOSED through the line (the classic confirmation), recently.
 * The target is the classic measured move (pattern height projected from the breakout) and
 * the invalidation is the price that proves the pattern wrong.
 */

export type ChartPatternKind =
	| "double_top"
	| "double_bottom"
	| "head_shoulders"
	| "inverse_head_shoulders"
	| "ascending_triangle"
	| "descending_triangle"
	| "symmetric_triangle"
	| "bull_flag"
	| "bear_flag"
	| "trend_resume"
	| "trend_breakout";

export interface ChartPattern {
	readonly family: "chart";
	readonly kind: ChartPatternKind;
	readonly side: "long" | "short";
	readonly stage: "forming" | "completed";
	/** Bar at which this reading is made. */
	readonly index: number;
	/** First bar of the pattern. */
	readonly startIndex: number;
	/** Breakout line value at bar `index` (neckline, triangle side, flag edge). */
	readonly trigger: number;
	readonly target: number;
	readonly invalidation: number;
	readonly label: string;
}

/** A breakout counts as "completed" for this many bars after the closing break. */
export const BREAKOUT_FRESH_BARS = 3;
/** Two swing prices within this many ATR are "equal" (double tops, flat triangle sides). */
const EQUAL_ATR = 0.6;

const ARABIC: Record<ChartPatternKind, string> = {
	double_top: "قمة مزدوجة",
	double_bottom: "قاع مزدوج",
	head_shoulders: "رأس وكتفان",
	inverse_head_shoulders: "رأس وكتفان مقلوب",
	ascending_triangle: "مثلث صاعد",
	descending_triangle: "مثلث هابط",
	symmetric_triangle: "مثلث متماثل",
	bull_flag: "علم صاعد",
	bear_flag: "علم هابط",
	trend_resume: "استمرار الاتجاه",
	trend_breakout: "اختراق في اتجاه",
};

export const chartLabel = (k: ChartPatternKind) => ARABIC[k];

/** Value at bar x of the line through (x1, y1) and (x2, y2). Swings never share a bar. */
const lineAt = (x1: number, y1: number, x2: number, y2: number, x: number) =>
	y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);

/**
 * Bars since the first close beyond `line(x)` after bar `from`, or -1 if none.
 * `above` = a close above the line breaks it.
 */
function breakoutAge(
	candles: ReadonlyArray<Candle>,
	from: number,
	i: number,
	line: (x: number) => number,
	above: boolean,
): number {
	for (let x = from + 1; x <= i; x++) {
		const c = (candles[x] as Candle).close;
		if (above ? c > line(x) : c < line(x)) return i - x;
	}
	return -1;
}

/**
 * Chart patterns readable at bar i. `pivots` must already be limited to swings known at i
 * (see knownAt). Pure function of candles 0..i.
 */
export function chartPatternsAt(
	candles: ReadonlyArray<Candle>,
	pivots: ReadonlyArray<Pivot>,
	atrNow: number,
	i: number,
): ChartPattern[] {
	if (!(atrNow > 0) || candles[i] === undefined) return [];
	const out: ChartPattern[] = [];
	const eq = EQUAL_ATR * atrNow;
	const last = pivots.slice(-5);

	const emit = (
		kind: ChartPatternKind,
		side: "long" | "short",
		startIndex: number,
		from: number,
		line: (x: number) => number,
		height: number,
		invalidation: number,
	) => {
		const age = breakoutAge(candles, from, i, line, side === "long");
		// Broken long ago: old news. Never broken: still forming (unless already invalidated).
		if (age > BREAKOUT_FRESH_BARS) return;
		const close = (candles[i] as Candle).close;
		if (age < 0 && (side === "long" ? close < invalidation : close > invalidation)) return;
		const trigger = line(i);
		out.push({
			family: "chart",
			kind,
			side,
			stage: age >= 0 ? "completed" : "forming",
			index: i,
			startIndex,
			trigger,
			target: side === "long" ? trigger + height : trigger - height,
			invalidation,
			label: ARABIC[kind],
		});
	};

	// A reversal shape (double, head and shoulders) is read in place of a triangle on the
	// same swings: the two readings would point opposite ways.
	let reversal = false;
	// Double top / bottom: high, low, high (or low, high, low) with equal extremes.
	const [a, b, c] = last.slice(-3);
	if (a && b && c) {
		const flat = (y: number) => () => y;
		if (a.kind === "high" && c.kind === "high" && Math.abs(a.price - c.price) <= eq) {
			const top = Math.max(a.price, c.price);
			const height = top - b.price;
			reversal = height >= 1.5 * atrNow;
			if (reversal)
				emit("double_top", "short", a.index, c.index, flat(b.price), height, top + 0.2 * atrNow);
		}
		if (a.kind === "low" && c.kind === "low" && Math.abs(a.price - c.price) <= eq) {
			const bottom = Math.min(a.price, c.price);
			const height = b.price - bottom;
			reversal = height >= 1.5 * atrNow;
			if (reversal)
				emit(
					"double_bottom",
					"long",
					a.index,
					c.index,
					flat(b.price),
					height,
					bottom - 0.2 * atrNow,
				);
		}
	}

	// Head and shoulders: shoulder, trough, head, trough, shoulder; neckline through troughs.
	if (last.length === 5) {
		const [s1, t1, h, t2, s2] = last as [Pivot, Pivot, Pivot, Pivot, Pivot];
		const neck = (x: number) => lineAt(t1.index, t1.price, t2.index, t2.price, x);
		if (
			s1.kind === "high" &&
			h.kind === "high" &&
			s2.kind === "high" &&
			h.price - Math.max(s1.price, s2.price) >= 0.5 * atrNow &&
			Math.abs(s1.price - s2.price) <= 1.5 * eq
		) {
			const height = h.price - neck(h.index);
			reversal ||= height >= 1.5 * atrNow;
			if (height >= 1.5 * atrNow)
				emit("head_shoulders", "short", s1.index, s2.index, neck, height, s2.price + 0.2 * atrNow);
		}
		if (
			s1.kind === "low" &&
			h.kind === "low" &&
			s2.kind === "low" &&
			Math.min(s1.price, s2.price) - h.price >= 0.5 * atrNow &&
			Math.abs(s1.price - s2.price) <= 1.5 * eq
		) {
			const height = neck(h.index) - h.price;
			reversal ||= height >= 1.5 * atrNow;
			if (height >= 1.5 * atrNow)
				emit(
					"inverse_head_shoulders",
					"long",
					s1.index,
					s2.index,
					neck,
					height,
					s2.price - 0.2 * atrNow,
				);
		}
	}

	// Triangles: the last two swing highs and two swing lows converge.
	const highs = last.filter((p) => p.kind === "high").slice(-2);
	const lows = last.filter((p) => p.kind === "low").slice(-2);
	const [h1, h2] = highs;
	const [l1, l2] = lows;
	if (h1 && h2 && l1 && l2 && !reversal) {
		const upper = (x: number) => lineAt(h1.index, h1.price, h2.index, h2.price, x);
		const lower = (x: number) => lineAt(l1.index, l1.price, l2.index, l2.price, x);
		const start = Math.min(h1.index, l1.index);
		const from = Math.max(h2.index, l2.index);
		const height = h1.price - l1.price;
		const flatTop = Math.abs(h2.price - h1.price) <= eq;
		const flatBottom = Math.abs(l2.price - l1.price) <= eq;
		const fallingTop = h1.price - h2.price > eq;
		const risingBottom = l2.price - l1.price > eq;
		// Still converging at bar i (the lines have not crossed).
		const open = upper(i) - lower(i) > 0;
		if (open && height >= 2 * atrNow) {
			let kind: ChartPatternKind | null = null;
			if (flatTop && risingBottom) kind = "ascending_triangle";
			else if (fallingTop && flatBottom) kind = "descending_triangle";
			else if (fallingTop && risingBottom) kind = "symmetric_triangle";
			if (kind !== null) {
				// Ascending favours an upside break, descending a downside one; a symmetric
				// triangle is read in the direction it actually breaks.
				const close = (candles[i] as Candle).close;
				const sides: Array<"long" | "short"> =
					kind === "ascending_triangle"
						? ["long"]
						: kind === "descending_triangle"
							? ["short"]
							: [close >= (upper(i) + lower(i)) / 2 ? "long" : "short"];
				for (const side of sides)
					emit(
						kind,
						side,
						start,
						from,
						side === "long" ? upper : lower,
						height,
						side === "long" ? l2.price - 0.2 * atrNow : h2.price + 0.2 * atrNow,
					);
			}
		}
	}

	out.push(...flagsAt(candles, atrNow, i));
	return out;
}

/** Flag: a fast pole (at least 3 ATR in at most 8 bars), then a tight, shallow pause. */
const POLE_MAX_BARS = 8;
const POLE_MIN_ATR = 3;
const FLAG_MIN_BARS = 3;
const FLAG_MAX_BARS = 15;

function flagsAt(candles: ReadonlyArray<Candle>, atrNow: number, i: number): ChartPattern[] {
	const out: ChartPattern[] = [];
	// The flag is the bars before i (i itself is the possible breakout candle).
	for (let len = FLAG_MIN_BARS; len <= FLAG_MAX_BARS; len++) {
		const fStart = i - len;
		const poleEnd = fStart - 1;
		if (poleEnd - POLE_MAX_BARS < 0) break;
		let fHigh = Number.NEGATIVE_INFINITY;
		let fLow = Number.POSITIVE_INFINITY;
		for (let x = fStart; x < i; x++) {
			const c = candles[x] as Candle;
			fHigh = Math.max(fHigh, c.high);
			fLow = Math.min(fLow, c.low);
		}
		const end = candles[poleEnd] as Candle;
		for (let poleLen = 2; poleLen <= POLE_MAX_BARS; poleLen++) {
			const begin = candles[poleEnd - poleLen + 1] as Candle;
			const up = end.high - begin.low;
			const down = begin.high - end.low;
			const c = candles[i] as Candle;
			// The pause stays below the pole's top, pulls back a little, and less than half.
			if (
				up >= POLE_MIN_ATR * atrNow &&
				fHigh <= end.high + 0.2 * atrNow &&
				fLow <= end.high - 0.5 * atrNow &&
				fLow >= end.high - 0.5 * up
			) {
				const stage = c.close > fHigh ? "completed" : c.close >= fLow ? "forming" : null;
				if (stage)
					out.push({
						family: "chart",
						kind: "bull_flag",
						side: "long",
						stage,
						index: i,
						startIndex: poleEnd - poleLen + 1,
						trigger: fHigh,
						target: fHigh + up,
						invalidation: fLow - 0.2 * atrNow,
						label: ARABIC.bull_flag,
					});
				return out;
			}
			if (
				down >= POLE_MIN_ATR * atrNow &&
				fLow >= end.low - 0.2 * atrNow &&
				fHigh >= end.low + 0.5 * atrNow &&
				fHigh <= end.low + 0.5 * down
			) {
				const stage = c.close < fLow ? "completed" : c.close <= fHigh ? "forming" : null;
				if (stage)
					out.push({
						family: "chart",
						kind: "bear_flag",
						side: "short",
						stage,
						index: i,
						startIndex: poleEnd - poleLen + 1,
						trigger: fLow,
						target: fLow - down,
						invalidation: fHigh + 0.2 * atrNow,
						label: ARABIC.bear_flag,
					});
				return out;
			}
		}
	}
	return out;
}
