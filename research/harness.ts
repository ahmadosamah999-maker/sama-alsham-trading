/**
 * Research harness. Reuses the app's outcome rules (resolveSignal) and statistics so a
 * research result means exactly what the app's backtest means. Offline only.
 */

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Signal } from "../src/analysis/decide";
import { isWeekendWindow } from "../src/analysis/session";
import { type Costs, resolveSignal } from "../src/backtest/outcome";
import { monteCarlo, seededRandom } from "../src/backtest/robustness";
import { computeStats, type Stats, wilson } from "../src/backtest/stats";
import type { Candle } from "../src/core/types";
import { atr } from "../src/indicators";

export function loadCsv(path: string, stepMs: number): Candle[] {
	const text = gunzipSync(readFileSync(path)).toString("utf8");
	const out: Candle[] = [];
	for (const line of text.split("\n")) {
		const [t, o, h, l, c, v] = line.split(",").map(Number);
		if (t === undefined || !Number.isFinite(t) || c === undefined || !Number.isFinite(c)) continue;
		out.push({
			openTime: t,
			closeTime: t + stepMs - 1,
			open: o as number,
			high: h as number,
			low: l as number,
			close: c,
			volume: v ?? 0,
		});
	}
	out.sort((a, b) => a.openTime - b.openTime);
	return out.filter((c, i) => i === 0 || c.openTime !== (out[i - 1] as Candle).openTime);
}

/** Lenient aggregation by fixed UTC buckets; partial buckets (market breaks) are kept. */
export function bucket(candles: ReadonlyArray<Candle>, bucketMs: number): Candle[] {
	const out: Candle[] = [];
	let cur: Candle | null = null;
	for (const c of candles) {
		const start = c.openTime - (c.openTime % bucketMs);
		if (cur === null || cur.openTime !== start) {
			if (cur) out.push(cur);
			cur = { ...c, openTime: start, closeTime: start + bucketMs - 1 };
		} else {
			const prev: Candle = cur;
			cur = {
				...prev,
				high: Math.max(prev.high, c.high),
				low: Math.min(prev.low, c.low),
				close: c.close,
				volume: prev.volume + c.volume,
			};
		}
	}
	if (cur) out.push(cur);
	return out;
}

/** Index of the latest bucket candle closed at or before each candle's close (-1 if none). */
export function closedIndex(lower: ReadonlyArray<Candle>, higher: ReadonlyArray<Candle>): number[] {
	const out: number[] = [];
	let j = -1;
	for (const c of lower) {
		while (j + 1 < higher.length && (higher[j + 1] as Candle).closeTime <= c.closeTime) j++;
		out.push(j);
	}
	return out;
}

export type Decide = (i: number) => Signal | null;

export interface Strategy {
	readonly name: string;
	readonly maxBars: number;
	readonly decide: Decide;
	/** Trade management shared by every signal (and by the random benchmark, for fairness). */
	readonly manage?: Signal["manage"];
	/**
	 * Partial exit (batch 5): half the position closes at `firstR` with no management, the
	 * other half runs as the signal says. The trade's R is the average of the two halves.
	 */
	readonly partial?: { readonly firstR: number };
}

type Leg =
	{ kind: "trade"; r: number; exitIndex: number } | { kind: "cancelled" } | { kind: "open" };

/** Settles one signal, with the strategy's partial exit if it has one. */
export function settle(
	visible: ReadonlyArray<Candle>,
	sig: Signal,
	costs: Costs,
	maxBars: number,
	partial?: Strategy["partial"],
): Leg {
	const one = (s: Signal): Leg => {
		const res = resolveSignal(visible, s, costs, maxBars);
		if (res.kind === "trade")
			return { kind: "trade", r: res.trade.r, exitIndex: res.trade.exitIndex };
		return res.kind === "cancelled" ? { kind: "cancelled" } : { kind: "open" };
	};
	const main = one(sig);
	if (!partial || main.kind !== "trade") return main;
	const risk = Math.abs(sig.reference - sig.stop);
	const t1 =
		sig.side === "long"
			? sig.reference + partial.firstR * risk
			: sig.reference - partial.firstR * risk;
	const { manage: _m, ...plain } = sig;
	const first = one({ ...plain, target: t1, rr: partial.firstR });
	if (first.kind !== "trade") return main;
	return {
		kind: "trade",
		r: (main.r + first.r) / 2,
		exitIndex: Math.max(main.exitIndex, first.exitIndex),
	};
}

export interface Trade {
	readonly r: number;
	readonly index: number;
	readonly side: "long" | "short";
	readonly stopAtr: number;
	readonly rr: number;
}

/** One position at a time, outcome by the app's rules, weekend window excluded. */
export function backtest(
	candles: ReadonlyArray<Candle>,
	s: Strategy,
	costs: Costs,
	from: number,
	to: number,
): Trade[] {
	const visible = candles.slice(0, to + 1);
	const trades: Trade[] = [];
	let i = from;
	while (i <= to) {
		const c = candles[i] as Candle;
		const sig = isWeekendWindow(c.closeTime + 1) ? null : s.decide(i);
		if (!sig) {
			i++;
			continue;
		}
		const res = settle(
			visible,
			s.manage ? { ...sig, manage: s.manage } : sig,
			costs,
			s.maxBars,
			s.partial,
		);
		if (res.kind === "trade") {
			trades.push({
				r: res.r,
				index: i,
				side: sig.side,
				stopAtr: Math.abs(sig.reference - sig.stop) / sig.atr,
				rr: sig.rr,
			});
			i = res.exitIndex;
		} else if (res.kind === "cancelled") i++;
		else break;
	}
	return trades;
}

export function makeSignal(
	candles: ReadonlyArray<Candle>,
	i: number,
	side: "long" | "short",
	stop: number,
	target: number,
	atrValue: number,
	stepMs: number,
	label: string,
	entryZoneAtr = 0.5,
): Signal {
	const c = candles[i] as Candle;
	const risk = Math.abs(c.close - stop);
	return {
		strategy: "trend_pullback",
		strategyVersion: label,
		side,
		index: i,
		issuedAt: c.closeTime,
		reference: c.close,
		entryZone: [c.close - entryZoneAtr * atrValue, c.close + entryZoneAtr * atrValue],
		stop,
		target,
		rr: risk > 0 ? Math.abs(target - c.close) / risk : 0,
		atr: atrValue,
		regime: "unclear",
		reasons: [],
		expiresAt: c.closeTime + 1 + stepMs,
	};
}

/** Random entries with the strategy's side mix, typical stop (in ATR) and reward/risk. */
export function randomBenchmark(
	candles: ReadonlyArray<Candle>,
	trades: ReadonlyArray<Trade>,
	costs: Costs,
	maxBars: number,
	stepMs: number,
	from: number,
	to: number,
	runs = 200,
	manage: Signal["manage"] = undefined,
	partial: Strategy["partial"] = undefined,
): number {
	if (trades.length === 0) return 1;
	const median = (xs: number[]) => {
		const s = [...xs].sort((a, b) => a - b);
		return s[Math.floor(s.length / 2)] as number;
	};
	const stopAtr = median(trades.map((t) => t.stopAtr));
	const rr = median(trades.map((t) => t.rr));
	const longShare = trades.filter((t) => t.side === "long").length / trades.length;
	const exp = trades.reduce((s, t) => s + t.r, 0) / trades.length;
	const a = atr(candles, 14);
	const visible = candles.slice(0, to + 1);
	const rand = seededRandom(7);
	const cand: number[] = [];
	for (let i = from; i < to; i++)
		if (a[i] != null && !isWeekendWindow((candles[i] as Candle).closeTime + 1)) cand.push(i);
	let atLeast = 0;
	for (let k = 0; k < runs; k++) {
		const rs: number[] = [];
		let guard = 0;
		while (rs.length < trades.length && guard++ < trades.length * 20) {
			const i = cand[Math.floor(rand() * cand.length)] as number;
			const c = candles[i] as Candle;
			const at = a[i] as number;
			const long = rand() < longShare;
			const risk = stopAtr * at;
			const sig = makeSignal(
				candles,
				i,
				long ? "long" : "short",
				long ? c.close - risk : c.close + risk,
				long ? c.close + rr * risk : c.close - rr * risk,
				at,
				stepMs,
				"random",
			);
			const res = settle(visible, manage ? { ...sig, manage } : sig, costs, maxBars, partial);
			if (res.kind === "trade") rs.push(res.r);
		}
		const e = rs.length ? rs.reduce((s, r) => s + r, 0) / rs.length : 0;
		if (e >= exp) atLeast++;
	}
	return atLeast / runs;
}

export interface Evaluation {
	readonly name: string;
	readonly all: Stats;
	readonly oos: Stats;
	readonly validation: Stats;
	readonly test: Stats;
	readonly pValue: number;
	readonly adjP: number;
	readonly wfPositive: number;
	readonly wfCounted: number;
	readonly sensitivityWorst: number | null;
	readonly doubleSpreadExp: number;
	readonly mcDd95: number;
	readonly checks: ReadonlyArray<readonly [string, boolean, string]>;
	readonly passed: boolean;
	readonly perYear: Record<string, readonly [number, number]>;
}

const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : String(x));

export function evaluate(args: {
	readonly candles: ReadonlyArray<Candle>;
	readonly build: (p: Record<string, number>) => Strategy;
	readonly params: Record<string, number>;
	readonly intParams?: ReadonlyArray<string>;
	readonly costs: Costs;
	readonly doubleCosts: Costs;
	readonly stepMs: number;
	readonly from: number;
	readonly to: number;
	readonly trials: number;
}): Evaluation {
	const { candles, costs, from, to } = args;
	const s = args.build(args.params);
	const trades = backtest(candles, s, costs, from, to);
	const n = to - from + 1;
	const vFrom = from + Math.floor(n * 0.6);
	const tFrom = from + Math.floor(n * 0.8);
	const part = (a: number, b: number) =>
		computeStats(trades.filter((t) => t.index >= a && t.index <= b).map((t) => t.r));
	const all = computeStats(trades.map((t) => t.r));
	const validation = part(vFrom, tFrom - 1);
	const test = part(tFrom, to);
	const oosTrades = trades.filter((t) => t.index >= vFrom);
	const oos = computeStats(oosTrades.map((t) => t.r));
	const pValue = randomBenchmark(
		candles,
		oosTrades,
		costs,
		s.maxBars,
		args.stepMs,
		vFrom,
		to,
		200,
		s.manage,
		s.partial,
	);
	const adjP = Math.min(1, pValue * args.trials);

	const folds = 6;
	let counted = 0;
	let positive = 0;
	for (let k = 0; k < folds; k++) {
		const a = from + Math.floor((n * k) / folds);
		const b = from + Math.floor((n * (k + 1)) / folds) - 1;
		const st = part(a, b);
		if (st.trades >= 5) {
			counted++;
			if (st.expectancyR > 0) positive++;
		}
	}

	let worst: number | null = null;
	for (const [key, value] of Object.entries(args.params)) {
		for (const f of [0.8, 1.2]) {
			let v = value * f;
			if (args.intParams?.includes(key)) v = Math.max(1, Math.round(v));
			if (v === value) continue;
			const t2 = backtest(candles, args.build({ ...args.params, [key]: v }), costs, vFrom, to);
			const e = computeStats(t2.map((t) => t.r)).expectancyR;
			if (t2.length > 0 && (worst === null || e < worst)) worst = e;
		}
	}
	const dbl = computeStats(
		backtest(candles, s, args.doubleCosts, from, to).map((t) => t.r),
	).expectancyR;
	const mc = monteCarlo(oosTrades.map((t) => t.r));
	const wl = wilson(oos.wins, oos.trades)[0];
	const be = oos.breakevenWinRate;

	const perYear: Record<string, [number, number]> = {};
	for (const t of trades) {
		const y = new Date((candles[t.index] as Candle).openTime).getUTCFullYear().toString();
		const cur = perYear[y] ?? [0, 0];
		perYear[y] = [cur[0] + 1, cur[1] + t.r];
	}

	const checks: Array<readonly [string, boolean, string]> = [
		["trades>=300", all.trades >= 300, `${all.trades}`],
		["OOS expectancy>0", oos.expectancyR > 0, `${fmt(oos.expectancyR)}R (n=${oos.trades})`],
		["OOS PF>=1.3", oos.profitFactor >= 1.3, fmt(oos.profitFactor, 2)],
		["MC DD95<=15%", mc.drawdownPct95 <= 15, fmt(mc.drawdownPct95, 1)],
		[
			"winrate CI low > breakeven",
			be !== null && wl > be,
			`${fmt(wl)} vs ${be === null ? "-" : fmt(be)}`,
		],
		["beats random (adj p<0.05)", adjP < 0.05, `p=${fmt(pValue)} adj=${fmt(adjP)}`],
		[
			"validation & test >0",
			validation.expectancyR > 0 && test.expectancyR > 0,
			`${fmt(validation.expectancyR)} / ${fmt(test.expectancyR)}`,
		],
		["walk-forward 70%", counted >= 4 && positive / counted >= 0.7, `${positive}/${counted}`],
		["±20% all >0", worst !== null && worst > 0, worst === null ? "-" : fmt(worst)],
		["double spread >0", dbl > 0, fmt(dbl)],
	];
	return {
		name: s.name,
		all,
		oos,
		validation,
		test,
		pValue,
		adjP,
		wfPositive: positive,
		wfCounted: counted,
		sensitivityWorst: worst,
		doubleSpreadExp: dbl,
		mcDd95: mc.drawdownPct95,
		checks,
		passed: checks.every((c) => c[1]),
		perYear,
	};
}
