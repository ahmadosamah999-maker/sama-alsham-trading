import type { Candle } from "../core/types";
import type { Pivot } from "./zigzag";

/**
 * Support and resistance levels.
 *
 * Swing prices are spread with a Gaussian kernel (kernel density estimation); each local
 * maximum of the density is a level. A level's strength grows with the number of swings at
 * that price and with how recent they are (exponential decay), so an old, once-touched price
 * counts less than one tested three times this week. Bandwidth follows ATR, so levels are as
 * wide as the market's normal noise. Only pivots known at the time are passed in (causal).
 */

export interface Level {
	readonly price: number;
	/** 0..1, relative to the strongest level found. */
	readonly strength: number;
	/** Swings within one bandwidth of the level. */
	readonly touches: number;
	readonly source: "swings" | "prev_day_high" | "prev_day_low" | "round";
}

export interface LevelOptions {
	/** Kernel width as a multiple of ATR. */
	readonly bandwidthAtr?: number;
	/** Age (ms) at which a swing's weight halves. */
	readonly halfLifeMs?: number;
	/** Levels weaker than this share of the strongest are dropped. */
	readonly minStrength?: number;
}

export function swingLevels(
	pivots: ReadonlyArray<Pivot>,
	atrValue: number,
	now: number,
	opts: LevelOptions = {},
): Level[] {
	if (pivots.length === 0 || !(atrValue > 0)) return [];
	const h = (opts.bandwidthAtr ?? 0.5) * atrValue;
	const halfLife = opts.halfLifeMs ?? 7 * 86_400_000;
	const minStrength = opts.minStrength ?? 0.2;
	const weighted = pivots.map((p) => ({
		price: p.price,
		w: 0.5 ** (Math.max(0, now - p.time) / halfLife),
	}));
	const prices = weighted.map((x) => x.price);
	const lo = Math.min(...prices) - 2 * h;
	const hi = Math.max(...prices) + 2 * h;
	const step = h / 10;
	const density = (x: number) =>
		weighted.reduce((s, p) => s + p.w * Math.exp(-((x - p.price) ** 2) / (2 * h * h)), 0);

	const grid: Array<[number, number]> = [];
	for (let x = lo; x <= hi; x += step) grid.push([x, density(x)]);
	const peaks: Array<[number, number]> = [];
	for (let i = 1; i < grid.length - 1; i++) {
		const [x, d] = grid[i] as [number, number];
		if (d > (grid[i - 1] as [number, number])[1] && d >= (grid[i + 1] as [number, number])[1])
			peaks.push([x, d]);
	}
	const max = Math.max(...peaks.map(([, d]) => d));
	return peaks
		.map(([x, d]) => ({
			price: x,
			strength: d / max,
			touches: prices.filter((p) => Math.abs(p - x) <= h).length,
			source: "swings" as const,
		}))
		.filter((l) => l.strength >= minStrength)
		.sort((a, b) => a.price - b.price);
}

/** Previous UTC day's high and low from daily candles (the last fully closed day). */
export function previousDayLevels(daily: ReadonlyArray<Candle>, now: number): Level[] {
	const closed = daily.filter((c) => c.closeTime < now);
	const d = closed.at(-1);
	if (!d) return [];
	return [
		{ price: d.high, strength: 0.8, touches: 1, source: "prev_day_high" },
		{ price: d.low, strength: 0.8, touches: 1, source: "prev_day_low" },
	];
}

/** Round numbers near the price ($50 steps for gold), which traders watch. */
export function roundLevels(price: number, step = 50): Level[] {
	const below = Math.floor(price / step) * step;
	return [below, below + step].map((p) => ({
		price: p,
		strength: 0.5,
		touches: 0,
		source: "round",
	}));
}

export const LEVEL_SOURCE_AR: Record<Level["source"], string> = {
	swings: "قمم وقيعان",
	prev_day_high: "قمة أمس",
	prev_day_low: "قاع أمس",
	round: "رقم مستدير",
};

export interface NearestLevels {
	readonly above: ReadonlyArray<Level>;
	readonly below: ReadonlyArray<Level>;
}

/** The closest `n` levels above and below the price, merging levels closer than `mergeWithin`. */
export function nearestLevels(
	levels: ReadonlyArray<Level>,
	price: number,
	mergeWithin: number,
	n = 2,
): NearestLevels {
	const sorted = [...levels].sort((a, b) => a.price - b.price);
	const merged: Level[] = [];
	for (const l of sorted) {
		const prev = merged.at(-1);
		if (prev && l.price - prev.price <= mergeWithin) {
			// Keep the stronger one; agreement of sources makes it stronger.
			const keep = l.strength > prev.strength ? l : prev;
			merged[merged.length - 1] = {
				...keep,
				strength: Math.min(1, Math.max(l.strength, prev.strength) + 0.1),
				touches: l.touches + prev.touches,
			};
		} else merged.push(l);
	}
	return {
		above: merged.filter((l) => l.price > price).slice(0, n),
		below: merged
			.filter((l) => l.price <= price)
			.reverse()
			.slice(0, n),
	};
}

/** ★ to ★★★ for display. */
export const stars = (strength: number) =>
	strength >= 0.75 ? "★★★" : strength >= 0.45 ? "★★" : "★";
