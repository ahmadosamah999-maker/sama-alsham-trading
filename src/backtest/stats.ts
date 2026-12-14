/**
 * Performance statistics on results expressed in R (multiples of risk).
 */

export interface Stats {
	readonly trades: number;
	readonly wins: number;
	/** Share of trades with r > 0. */
	readonly winRate: number;
	/** Wilson 95% interval for the win rate. */
	readonly winRateCI: readonly [low: number, high: number];
	readonly avgWinR: number;
	readonly avgLossR: number;
	/** Average R per trade, after costs. The number that decides if a strategy has an edge. */
	readonly expectancyR: number;
	/** Sum of winning R / |sum of losing R|. Infinity if there are no losses. */
	readonly profitFactor: number;
	readonly totalR: number;
	/** Largest peak-to-trough fall of cumulative R. */
	readonly maxDrawdownR: number;
	/** Largest fall in % with fixed fractional risk per trade (compounded). */
	readonly maxDrawdownPct: number;
	readonly longestLosingStreak: number;
	/** Win rate needed to break even given the average win and loss sizes. */
	readonly breakevenWinRate: number | null;
}

/** Wilson score interval. z = 1.96 for 95%. */
export function wilson(successes: number, n: number, z = 1.96): readonly [number, number] {
	if (!Number.isInteger(n) || n < 0 || successes < 0 || successes > n) {
		throw new RangeError("wilson: need 0 <= successes <= n");
	}
	if (n === 0) return [0, 1];
	const p = successes / n;
	const z2 = z * z;
	const denom = 1 + z2 / n;
	const centre = (p + z2 / (2 * n)) / denom;
	const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
	return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export function computeStats(rs: ReadonlyArray<number>, riskFraction = 0.005): Stats {
	const n = rs.length;
	const wins = rs.filter((r) => r > 0);
	const losses = rs.filter((r) => r <= 0);
	const sumWin = wins.reduce((s, r) => s + r, 0);
	const sumLoss = losses.reduce((s, r) => s + r, 0);
	const totalR = sumWin + sumLoss;

	let peakR = 0;
	let cumR = 0;
	let maxDdR = 0;
	let equity = 1;
	let peakEq = 1;
	let maxDdPct = 0;
	let streak = 0;
	let longest = 0;
	for (const r of rs) {
		cumR += r;
		peakR = Math.max(peakR, cumR);
		maxDdR = Math.max(maxDdR, peakR - cumR);
		equity *= 1 + riskFraction * r;
		peakEq = Math.max(peakEq, equity);
		maxDdPct = Math.max(maxDdPct, (peakEq - equity) / peakEq);
		streak = r <= 0 ? streak + 1 : 0;
		longest = Math.max(longest, streak);
	}

	const avgWin = wins.length ? sumWin / wins.length : 0;
	const avgLoss = losses.length ? sumLoss / losses.length : 0;
	return {
		trades: n,
		wins: wins.length,
		winRate: n ? wins.length / n : 0,
		winRateCI: wilson(wins.length, n),
		avgWinR: avgWin,
		avgLossR: avgLoss,
		expectancyR: n ? totalR / n : 0,
		profitFactor: sumLoss === 0 ? (sumWin > 0 ? Number.POSITIVE_INFINITY : 0) : sumWin / -sumLoss,
		totalR,
		maxDrawdownR: maxDdR,
		maxDrawdownPct: maxDdPct * 100,
		longestLosingStreak: longest,
		breakevenWinRate: avgWin > 0 && avgLoss < 0 ? -avgLoss / (avgWin - avgLoss) : null,
	};
}

/** Value below which a share q of the sorted sample lies (nearest-rank). */
export function quantile(sorted: ReadonlyArray<number>, q: number): number {
	if (sorted.length === 0) throw new RangeError("quantile of empty sample");
	if (!(q >= 0 && q <= 1)) throw new RangeError("q must be in [0, 1]");
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
	return sorted[idx] as number;
}
