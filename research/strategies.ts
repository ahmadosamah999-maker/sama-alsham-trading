/** The pre-registered candidates of docs/RESEARCH.md. Numbers must match that file. */
import { decideAt } from "../src/analysis/decide";
import { computeFeatures } from "../src/analysis/features";
import { PARAMS_V1, type StrategyParams } from "../src/analysis/params";
import type { Candle } from "../src/core/types";
import { atr, ema } from "../src/indicators";
import { bucket, closedIndex, makeSignal, type Strategy } from "./harness";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const V1_KEYS = [
	"adxTrend",
	"adxRange",
	"trendPullbackAtr",
	"trendStopAtr",
	"trendRR",
	"mrStopBufferAtr",
	"mrMinRR",
	"entryZoneAtr",
] as const;
export const v1Params = (): Record<string, number> =>
	Object.fromEntries(V1_KEYS.map((k) => [k, PARAMS_V1[k]]));
const toV1 = (p: Record<string, number>): StrategyParams => ({ ...PARAMS_V1, ...p });

/** T6: the current rules, unchanged. */
export function t6(h1: ReadonlyArray<Candle>) {
	return (p: Record<string, number>): Strategy => {
		const params = toV1(p);
		if (params.adxRange >= params.adxTrend)
			return { name: "T6", maxBars: params.maxBarsInTrade, decide: () => null };
		const f = computeFeatures(h1, params, HOUR);
		return {
			name: "T6 V1 (1h)",
			maxBars: params.maxBarsInTrade,
			decide: (i) => {
				const d = decideAt(f, i, params);
				return d.kind === "signal" ? d.signal : null;
			},
		};
	};
}

/** T7: V1 plus the daily EMA50 trend filter (from the last closed day). */
export function t7(h1: ReadonlyArray<Candle>) {
	const daily = bucket(h1, DAY);
	const idx = closedIndex(h1, daily);
	return (p: Record<string, number>): Strategy => {
		const { dailyEma = 50, ...rest } = p;
		const params = toV1(rest);
		if (params.adxRange >= params.adxTrend)
			return { name: "T7", maxBars: params.maxBarsInTrade, decide: () => null };
		const f = computeFeatures(h1, params, HOUR);
		const e = ema(
			daily.map((c) => c.close),
			Math.round(dailyEma),
		);
		return {
			name: "T7 V1 + daily EMA50 filter (1h)",
			maxBars: params.maxBarsInTrade,
			decide: (i) => {
				const d = decideAt(f, i, params);
				if (d.kind !== "signal") return null;
				const j = idx[i] as number;
				const ev = j >= 0 ? e[j] : null;
				if (ev == null) return null;
				const up = (daily[j] as Candle).close > ev;
				return (d.signal.side === "long") === up ? d.signal : null;
			},
		};
	};
}

/** T8: Donchian 20 breakout on 4h candles. */
export function t8(h4: ReadonlyArray<Candle>) {
	const a = atr(h4, 14);
	return (p: Record<string, number>): Strategy => {
		const n = Math.round(p["n"] ?? 20);
		const stopAtr = p["stopAtr"] ?? 2;
		const targetAtr = p["targetAtr"] ?? 4;
		return {
			name: "T8 Donchian breakout (4h)",
			maxBars: Math.round(p["maxBars"] ?? 30),
			decide: (i) => {
				const at = a[i];
				if (at == null || i < n) return null;
				let hh = Number.NEGATIVE_INFINITY;
				let ll = Number.POSITIVE_INFINITY;
				for (let k = i - n; k < i; k++) {
					const c = h4[k] as Candle;
					hh = Math.max(hh, c.high);
					ll = Math.min(ll, c.low);
				}
				const c = h4[i] as Candle;
				if (c.close > hh)
					return makeSignal(
						h4,
						i,
						"long",
						c.close - stopAtr * at,
						c.close + targetAtr * at,
						at,
						4 * HOUR,
						"T8",
					);
				if (c.close < ll)
					return makeSignal(
						h4,
						i,
						"short",
						c.close + stopAtr * at,
						c.close - targetAtr * at,
						at,
						4 * HOUR,
						"T8",
					);
				return null;
			},
		};
	};
}

/** T9: Asian range (00:00-07:00 UTC) breakout in the London window, 15m candles. */
export function t9(m15: ReadonlyArray<Candle>) {
	const a = atr(m15, 14);
	return (p: Record<string, number>): Strategy => {
		const rangeEnd = Math.round(p["rangeEndHour"] ?? 7);
		const windowH = Math.round(p["windowHours"] ?? 3);
		const rr = p["rr"] ?? 1.5;
		// Per bar: the day's range (if complete) and whether an earlier bar already closed outside it.
		const hi: (number | null)[] = [];
		const lo: (number | null)[] = [];
		const first: boolean[] = [];
		let day = -1;
		let h = Number.NEGATIVE_INFINITY;
		let l = Number.POSITIVE_INFINITY;
		let broken = false;
		for (const c of m15) {
			const d = c.openTime - (c.openTime % DAY);
			if (d !== day) {
				day = d;
				h = Number.NEGATIVE_INFINITY;
				l = Number.POSITIVE_INFINITY;
				broken = false;
			}
			const hour = (c.openTime - d) / HOUR;
			if (hour < rangeEnd) {
				h = Math.max(h, c.high);
				l = Math.min(l, c.low);
				hi.push(null);
				lo.push(null);
				first.push(false);
				continue;
			}
			const ok = Number.isFinite(h) && hour < rangeEnd + windowH;
			hi.push(ok ? h : null);
			lo.push(ok ? l : null);
			const outside = ok && (c.close > h || c.close < l);
			first.push(outside && !broken);
			if (outside) broken = true;
		}
		return {
			name: "T9 Asian range breakout (15m)",
			maxBars: Math.round(p["maxBars"] ?? 40),
			decide: (i) => {
				if (!first[i]) return null;
				const at = a[i];
				const H = hi[i];
				const L = lo[i];
				if (at == null || H == null || L == null) return null;
				const c = m15[i] as Candle;
				const mid = (H + L) / 2;
				const long = c.close > H;
				const risk = Math.abs(c.close - mid);
				if (risk <= 0) return null;
				return makeSignal(
					m15,
					i,
					long ? "long" : "short",
					mid,
					long ? c.close + rr * risk : c.close - rr * risk,
					at,
					15 * 60_000,
					"T9",
				);
			},
		};
	};
}

/** T10: 20-day time-series momentum on daily candles. */
export function t10(d1: ReadonlyArray<Candle>) {
	const a = atr(d1, 14);
	return (p: Record<string, number>): Strategy => {
		const look = Math.round(p["lookback"] ?? 20);
		const stopAtr = p["stopAtr"] ?? 2;
		const targetAtr = p["targetAtr"] ?? 4;
		return {
			name: "T10 daily momentum",
			maxBars: Math.round(p["maxBars"] ?? 20),
			decide: (i) => {
				const at = a[i];
				const prev = d1[i - look];
				if (at == null || prev === undefined) return null;
				const c = d1[i] as Candle;
				const up = c.close > prev.close;
				return makeSignal(
					d1,
					i,
					up ? "long" : "short",
					up ? c.close - stopAtr * at : c.close + stopAtr * at,
					up ? c.close + targetAtr * at : c.close - targetAtr * at,
					at,
					DAY,
					"T10",
				);
			},
		};
	};
}

/** T11: T8 breakout, only in the direction of the daily EMA50 (last closed day). */
export function t11(h4: ReadonlyArray<Candle>, d1: ReadonlyArray<Candle>) {
	const base = t8(h4);
	const idx = closedIndex(h4, d1);
	return (p: Record<string, number>): Strategy => {
		const { dailyEma = 50, ...rest } = p;
		const s = base(rest);
		const e = ema(
			d1.map((c) => c.close),
			Math.round(dailyEma),
		);
		return {
			name: "T11 Donchian 4h + daily EMA50 filter",
			maxBars: s.maxBars,
			decide: (i) => {
				const sig = s.decide(i);
				if (!sig) return null;
				const j = idx[i] as number;
				const ev = j >= 0 ? e[j] : null;
				if (ev == null) return null;
				return (sig.side === "long") === (d1[j] as Candle).close > ev ? sig : null;
			},
		};
	};
}

/** T13: EMA20/EMA50 cross on 4h candles. */
export function t13(h4: ReadonlyArray<Candle>) {
	const a = atr(h4, 14);
	const closes = h4.map((c) => c.close);
	return (p: Record<string, number>): Strategy => {
		const fast = ema(closes, Math.round(p["fast"] ?? 20));
		const slow = ema(closes, Math.round(p["slow"] ?? 50));
		const stopAtr = p["stopAtr"] ?? 2;
		const targetAtr = p["targetAtr"] ?? 4;
		return {
			name: "T13 EMA20/50 cross (4h)",
			maxBars: Math.round(p["maxBars"] ?? 60),
			decide: (i) => {
				const at = a[i];
				const f0 = fast[i - 1];
				const s0 = slow[i - 1];
				const f1 = fast[i];
				const s1 = slow[i];
				if (at == null || f0 == null || s0 == null || f1 == null || s1 == null) return null;
				const c = h4[i] as Candle;
				if (f0 <= s0 && f1 > s1)
					return makeSignal(
						h4,
						i,
						"long",
						c.close - stopAtr * at,
						c.close + targetAtr * at,
						at,
						4 * HOUR,
						"T13",
					);
				if (f0 >= s0 && f1 < s1)
					return makeSignal(
						h4,
						i,
						"short",
						c.close + stopAtr * at,
						c.close - targetAtr * at,
						at,
						4 * HOUR,
						"T13",
					);
				return null;
			},
		};
	};
}

/** T14/T15: session timing. Enter at the open of `entryHour` UTC, leave by time after `bars`. */
export function sessionTiming(h1: ReadonlyArray<Candle>, side: "long" | "short", label: string) {
	const a = atr(h1, 14);
	return (p: Record<string, number>): Strategy => {
		const entryHour = Math.round(p["entryHour"] ?? 0);
		const stopAtr = p["stopAtr"] ?? 3;
		const targetAtr = p["targetAtr"] ?? 10;
		return {
			name: label,
			maxBars: Math.round(p["bars"] ?? 8),
			decide: (i) => {
				const c = h1[i] as Candle;
				const next = h1[i + 1];
				const at = a[i];
				if (at == null || next === undefined) return null;
				// Signal at the close of the bar before entryHour; entry at the next bar's open.
				if (new Date(c.closeTime + 1).getUTCHours() !== entryHour) return null;
				const long = side === "long";
				return makeSignal(
					h1,
					i,
					side,
					long ? c.close - stopAtr * at : c.close + stopAtr * at,
					long ? c.close + targetAtr * at : c.close - targetAtr * at,
					at,
					HOUR,
					label,
				);
			},
		};
	};
}

/**
 * T16/T17 (batch 4): a portfolio of three breakout rules on 1h candles, in the direction of
 * the daily EMA50. T16 manages the trade (break-even at +1R, then a 2 ATR trailing stop,
 * target 6R); T17 has the same entries with a fixed 2R target. See docs/RESEARCH.md.
 */
export function breakoutPortfolio(
	h1: ReadonlyArray<Candle>,
	d1: ReadonlyArray<Candle>,
	managed: boolean,
) {
	const a = atr(h1, 14);
	const idx = closedIndex(h1, d1);
	return (p: Record<string, number>): Strategy => {
		const n = Math.round(p["n"] ?? 20);
		const stopAtr = p["stopAtr"] ?? 1.5;
		const trailAtr = p["trailAtr"] ?? 2;
		const dailyE = ema(
			d1.map((c) => c.close),
			Math.round(p["dailyEma"] ?? 50),
		);
		const decide = (i: number) => {
			const c = h1[i] as Candle;
			const prev = h1[i - 1];
			const at = a[i];
			const j = idx[i] as number;
			const ev = j >= 0 ? dailyE[j] : null;
			if (!prev || at == null || ev == null || i < n) return null;
			const upOnly = (d1[j] as Candle).close > ev;
			const sideOk = (long: boolean) => long === upOnly;
			const make = (long: boolean) => {
				const risk = stopAtr * at;
				const stop = long ? c.close - risk : c.close + risk;
				const target = long
					? c.close + (managed ? 6 : 2) * risk
					: c.close - (managed ? 6 : 2) * risk;
				return makeSignal(
					h1,
					i,
					long ? "long" : "short",
					stop,
					target,
					at,
					HOUR,
					managed ? "T16" : "T17",
				);
			};
			// A: 20-bar Donchian close.
			let hi = Number.NEGATIVE_INFINITY;
			let lo = Number.POSITIVE_INFINITY;
			for (let k = i - n; k < i; k++) {
				hi = Math.max(hi, (h1[k] as Candle).high);
				lo = Math.min(lo, (h1[k] as Candle).low);
			}
			if (c.close > hi && sideOk(true)) return make(true);
			if (c.close < lo && sideOk(false)) return make(false);
			// B: London breakout of the Asia range (bars opening 00:00-06:00 UTC today).
			const closeHour = new Date(c.closeTime + 1).getUTCHours();
			if (closeHour >= 7 && closeHour <= 12) {
				const dayStart = c.openTime - (c.openTime % DAY);
				let rh = Number.NEGATIVE_INFINITY;
				let rl = Number.POSITIVE_INFINITY;
				let count = 0;
				for (let k = i; k >= 0 && (h1[k] as Candle).openTime >= dayStart; k--) {
					const b = h1[k] as Candle;
					const h = new Date(b.openTime).getUTCHours();
					if (h <= 6) {
						rh = Math.max(rh, b.high);
						rl = Math.min(rl, b.low);
						count++;
					}
				}
				const width = rh - rl;
				if (count >= 5 && width >= 0.5 * at && width <= 3 * at) {
					if (c.close > rh && prev.close <= rh && sideOk(true)) return make(true);
					if (c.close < rl && prev.close >= rl && sideOk(false)) return make(false);
				}
			}
			// C: previous day's high / low.
			const pd = j >= 0 ? (d1[j] as Candle) : null;
			if (pd) {
				if (c.close > pd.high && prev.close <= pd.high && sideOk(true)) return make(true);
				if (c.close < pd.low && prev.close >= pd.low && sideOk(false)) return make(false);
			}
			return null;
		};
		return {
			name: managed
				? "T16 breakout portfolio, managed (BE +1R, 2 ATR trail)"
				: "T17 breakout portfolio, fixed 2R",
			maxBars: 48,
			decide,
			...(managed ? { manage: { breakevenR: 1, trailAtr } } : {}),
		};
	};
}
