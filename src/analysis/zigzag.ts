import type { Candle } from "../core/types";
import { atr } from "../indicators";

/**
 * Swing highs and lows (market structure), found causally.
 *
 * A swing is only known once price has moved away from it by `k` × ATR(14); `confirmedAt`
 * is that bar. Code that runs at bar i may use only pivots with confirmedAt <= i, so a
 * backtest never sees a swing earlier than a live trader could have (no repainting).
 * The threshold follows volatility, so the same rule works on 5m and on 1d candles.
 */

export interface Pivot {
	readonly kind: "high" | "low";
	/** Bar of the swing extreme. */
	readonly index: number;
	readonly price: number;
	readonly time: number;
	/** First bar at which the swing is known. */
	readonly confirmedAt: number;
}

export const ZIGZAG_K = 2;

export function zigzag(candles: ReadonlyArray<Candle>, k = ZIGZAG_K): Pivot[] {
	if (!(k > 0)) throw new RangeError("k must be > 0");
	const a = atr(candles, 14);
	const pivots: Pivot[] = [];
	let dir: "up" | "down" | null = null;
	let extIndex = -1;
	let ext = 0;
	let anchor = Number.NaN; // close where tracking started, before the first swing

	for (let i = 0; i < candles.length; i++) {
		const c = candles[i] as Candle;
		const t = a[i];
		if (t == null) continue;
		const threshold = k * t;
		if (dir === null) {
			if (Number.isNaN(anchor)) {
				anchor = c.close;
				continue;
			}
			if (c.high - anchor >= threshold) {
				dir = "up";
				ext = c.high;
				extIndex = i;
			} else if (anchor - c.low >= threshold) {
				dir = "down";
				ext = c.low;
				extIndex = i;
			}
			continue;
		}
		if (dir === "up") {
			if (c.high > ext) {
				ext = c.high;
				extIndex = i;
			} else if (ext - c.low >= threshold) {
				pivots.push(pivot("high", extIndex, ext, candles, i));
				dir = "down";
				ext = c.low;
				extIndex = i;
			}
		} else if (c.low < ext) {
			ext = c.low;
			extIndex = i;
		} else if (c.high - ext >= threshold) {
			pivots.push(pivot("low", extIndex, ext, candles, i));
			dir = "up";
			ext = c.high;
			extIndex = i;
		}
	}
	return pivots;
}

function pivot(
	kind: Pivot["kind"],
	index: number,
	price: number,
	candles: ReadonlyArray<Candle>,
	confirmedAt: number,
): Pivot {
	return { kind, index, price, time: (candles[index] as Candle).openTime, confirmedAt };
}

/** Pivots a trader could know at bar `i`. */
export const knownAt = (pivots: ReadonlyArray<Pivot>, i: number) =>
	pivots.filter((p) => p.confirmedAt <= i);

export type Structure = "uptrend" | "downtrend" | "range";

export interface StructureView {
	readonly structure: Structure;
	readonly lastHigh: Pivot | null;
	readonly lastLow: Pivot | null;
	/** Plain description: "قمم وقيعان أعلى" ... */
	readonly label: string;
}

/**
 * Dow-style structure from the last two swing highs and lows: higher highs and higher lows
 * is an uptrend, lower highs and lower lows a downtrend, anything else a range.
 */
export function structureOf(pivots: ReadonlyArray<Pivot>): StructureView {
	const highs = pivots.filter((p) => p.kind === "high").slice(-2);
	const lows = pivots.filter((p) => p.kind === "low").slice(-2);
	const lastHigh = highs.at(-1) ?? null;
	const lastLow = lows.at(-1) ?? null;
	const [h1, h2] = highs;
	const [l1, l2] = lows;
	if (!h1 || !h2 || !l1 || !l2) {
		return { structure: "range", lastHigh, lastLow, label: "لا يوجد هيكل واضح بعد" };
	}
	const hh = h2.price > h1.price;
	const hl = l2.price > l1.price;
	if (hh && hl) return { structure: "uptrend", lastHigh, lastLow, label: "قمم وقيعان أعلى (صاعد)" };
	if (!hh && !hl)
		return { structure: "downtrend", lastHigh, lastLow, label: "قمم وقيعان أدنى (هابط)" };
	return {
		structure: "range",
		lastHigh,
		lastLow,
		label: hh ? "قمة أعلى وقاع أدنى (توسع)" : "قمة أدنى وقاع أعلى (انضغاط)",
	};
}
