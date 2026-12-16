/** The pre-registered candidates of docs/RESEARCH.md. Numbers must match that file. */

import { BREAKOUT, breakoutAt } from "../src/analysis/breakout";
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
 * T16/T17 (batch 4): the breakout portfolio of src/analysis/breakout.ts (the live code) on 1h
 * candles. T16 manages the trade (break-even at +1R, then a 2 ATR trailing stop, target 6R);
 * T17 has the same entries with a fixed 2R target. See docs/RESEARCH.md.
 */
export function breakoutPortfolio(
	h1: ReadonlyArray<Candle>,
	d1: ReadonlyArray<Candle>,
	managed: boolean,
) {
	const a = atr(h1, 14);
	const idx = closedIndex(h1, d1);
	return (p: Record<string, number>): Strategy => {
		const stopAtr = p["stopAtr"] ?? BREAKOUT.stopAtr;
		const trailAtr = p["trailAtr"] ?? BREAKOUT.manage.trailAtr;
		const dailyE = ema(
			d1.map((c) => c.close),
			Math.round(p["dailyEma"] ?? 50),
		);
		const decide = (i: number) => {
			const j = idx[i] as number;
			const ev = j >= 0 ? dailyE[j] : null;
			const day = j >= 0 ? (d1[j] as Candle) : null;
			const setup = breakoutAt(h1, a, i, ev == null || !day ? null : day.close > ev, day);
			if (!setup) return null;
			const c = h1[i] as Candle;
			const at = a[i] as number;
			const long = setup.side === "long";
			const risk = stopAtr * at;
			const r = managed ? BREAKOUT.targetR : 2;
			return makeSignal(
				h1,
				i,
				setup.side,
				long ? c.close - risk : c.close + risk,
				long ? c.close + r * risk : c.close - r * risk,
				at,
				HOUR,
				managed ? "T16" : "T17",
			);
		};
		return {
			name: managed
				? "T16 breakout portfolio, managed (BE +1R, 2 ATR trail)"
				: "T17 breakout portfolio, fixed 2R",
			maxBars: BREAKOUT.maxBars,
			decide,
			...(managed ? { manage: { breakevenR: BREAKOUT.manage.breakevenR, trailAtr } } : {}),
		};
	};
}

const M15 = 15 * 60_000;

/**
 * Per 15m candle, from today's (UTC) closed candles only: the day's open, high, low and how
 * many candles have closed today.
 */
function dayState(m15: ReadonlyArray<Candle>) {
	const open: number[] = [];
	const hi: number[] = [];
	const lo: number[] = [];
	const count: number[] = [];
	let day = -1;
	let o = 0;
	let h = 0;
	let l = 0;
	let n = 0;
	for (const c of m15) {
		const d = c.openTime - (c.openTime % DAY);
		if (d !== day) {
			day = d;
			o = c.open;
			h = c.high;
			l = c.low;
			n = 0;
		}
		h = Math.max(h, c.high);
		l = Math.min(l, c.low);
		n++;
		open.push(o);
		hi.push(h);
		lo.push(l);
		count.push(n);
	}
	return { open, hi, lo, count };
}

/**
 * T18 (batch 5): trend-day mode on the 🟢 V1 rules, 15m. A signal is taken only on a trend
 * day and in its direction; target 4R, break-even at +1R then a 2 ATR trailing stop.
 */
export function t18(m15: ReadonlyArray<Candle>, d1: ReadonlyArray<Candle>) {
	const ds = dayState(m15);
	const idx = closedIndex(m15, d1);
	const dAtr = atr(d1, 14);
	return (p: Record<string, number>): Strategy => {
		const trendAtr = p["trendAtr"] ?? 0.6;
		const minBars = Math.round(p["minBars"] ?? 8);
		const trailAtr = p["trailAtr"] ?? 2;
		const params = toV1({});
		const f = computeFeatures(m15, params, M15);
		const trendOf = (i: number): "long" | "short" | null => {
			const j = idx[i] as number;
			const da = j >= 0 ? dAtr[j] : null;
			if (da == null || (ds.count[i] as number) < minBars) return null;
			const c = (m15[i] as Candle).close;
			const o = ds.open[i] as number;
			const h = ds.hi[i] as number;
			const l = ds.lo[i] as number;
			const span = h - l;
			if (span <= 0) return null;
			if (c - o >= trendAtr * da && c >= h - 0.25 * span) return "long";
			if (o - c >= trendAtr * da && c <= l + 0.25 * span) return "short";
			return null;
		};
		return {
			name: "T18 trend-day mode on V1 (15m), managed",
			maxBars: 48,
			manage: { breakevenR: 1, trailAtr },
			decide: (i) => {
				const d = decideAt(f, i, params);
				if (d.kind !== "signal" || d.signal.side !== trendOf(i)) return null;
				const s = d.signal;
				const risk = Math.abs(s.reference - s.stop);
				const target = s.side === "long" ? s.reference + 4 * risk : s.reference - 4 * risk;
				return { ...s, target, rr: 4 };
			},
		};
	};
}

/**
 * T19 (batch 5): Asian range (00-07 UTC) breakout between 07 and 16 UTC, entered on a retest
 * of the broken edge within 8 candles, with the daily EMA50 filter; half out at 1R, the rest
 * managed (break-even at +1R, 2 ATR trail, target 4R). One trade a day.
 */
export function t19(m15: ReadonlyArray<Candle>, d1: ReadonlyArray<Candle>) {
	const a = atr(m15, 14);
	const idx = closedIndex(m15, d1);
	return (p: Record<string, number>): Strategy => {
		const rangeEnd = Math.round(p["rangeEndHour"] ?? 7);
		const retestBars = Math.round(p["retestBars"] ?? 8);
		const trailAtr = p["trailAtr"] ?? 2;
		const dailyE = ema(
			d1.map((c) => c.close),
			Math.round(p["dailyEma"] ?? 50),
		);
		// Walk the candles once: a signal index → side and the broken edge.
		const sig = new Map<number, { side: "long" | "short"; edge: number }>();
		let day = -1;
		let h = Number.NEGATIVE_INFINITY;
		let l = Number.POSITIVE_INFINITY;
		let state: "range" | "wait" | "armed" | "done" = "range";
		let side: "long" | "short" = "long";
		let since = 0;
		for (let i = 0; i < m15.length; i++) {
			const c = m15[i] as Candle;
			const d = c.openTime - (c.openTime % DAY);
			if (d !== day) {
				day = d;
				h = Number.NEGATIVE_INFINITY;
				l = Number.POSITIVE_INFINITY;
				state = "range";
			}
			const hour = (c.openTime - d) / HOUR;
			if (hour < rangeEnd) {
				h = Math.max(h, c.high);
				l = Math.min(l, c.low);
				continue;
			}
			if (state === "range") {
				const at = a[i];
				const w = h - l;
				state = at == null || !(w >= 2 * at && w <= 8 * at) ? "done" : "wait";
			}
			if (state === "done" || hour >= 16) {
				if (state === "wait") state = "done";
				if (state !== "armed" || hour >= 16 + retestBars / 4) continue;
			}
			const at = a[i] as number;
			if (state === "wait") {
				if (c.close > h || c.close < l) {
					side = c.close > h ? "long" : "short";
					state = "armed";
					since = 0;
				}
				continue;
			}
			// armed: waiting for the retest
			since++;
			const edge = side === "long" ? h : l;
			const back = side === "long" ? c.close < h : c.close > l;
			if (back) {
				state = "done";
				continue;
			}
			const touched = side === "long" ? c.low <= edge + 0.25 * at : c.high >= edge - 0.25 * at;
			if (touched) {
				sig.set(i, { side, edge });
				state = "done";
			} else if (since >= retestBars) state = "done";
		}
		return {
			name: "T19 Asian range breakout + retest, half out at 1R (15m)",
			maxBars: 64,
			manage: { breakevenR: 1, trailAtr },
			partial: { firstR: 1 },
			decide: (i) => {
				const s = sig.get(i);
				const at = a[i];
				if (!s || at == null) return null;
				const j = idx[i] as number;
				const ev = j >= 0 ? dailyE[j] : null;
				if (ev == null || (d1[j] as Candle).close > ev !== (s.side === "long")) return null;
				const c = m15[i] as Candle;
				const long = s.side === "long";
				const stop = long ? Math.min(c.low, s.edge) - at : Math.max(c.high, s.edge) + at;
				const risk = Math.abs(c.close - stop);
				return makeSignal(
					m15,
					i,
					s.side,
					stop,
					long ? c.close + 4 * risk : c.close - 4 * risk,
					at,
					M15,
					"T19",
				);
			},
		};
	};
}

/** Minutes since midnight New York time, and the New York date, of a UTC instant. */
const nyFmt = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/New_York",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
	weekday: "short",
});
function nyClock(ms: number): { date: string; minute: number; weekday: string } {
	const p = Object.fromEntries(nyFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
	return {
		date: `${p["year"]}-${p["month"]}-${p["day"]}`,
		minute: Number(p["hour"]) * 60 + Number(p["minute"]),
		weekday: p["weekday"] as string,
	};
}

/**
 * T20 (batch 6, the last trial): intraday momentum as published (Gao, Han, Li and Zhou). The
 * return from yesterday's 16:00 New York close to today's 10:00 decides the side of a trade
 * held over the last half-hour, 15:30 to 16:00. Exit by time; a 1.5 ATR protective stop.
 */
export function t20(m15: ReadonlyArray<Candle>) {
	const a = atr(m15, 14);
	// Per New York date: index of the candles opening at 9:45, 15:15 and 15:45.
	const at = new Map<string, { c0945?: number; c1515?: number; c1545?: number }>();
	const days: string[] = [];
	for (let i = 0; i < m15.length; i++) {
		const k = nyClock((m15[i] as Candle).openTime);
		if (k.weekday === "Sat" || k.weekday === "Sun") continue;
		let d = at.get(k.date);
		if (!d) {
			d = {};
			at.set(k.date, d);
			days.push(k.date);
		}
		if (k.minute === 9 * 60 + 45) d.c0945 = i;
		else if (k.minute === 15 * 60 + 15) d.c1515 = i;
		else if (k.minute === 15 * 60 + 45) d.c1545 = i;
	}
	const sideAt = new Map<number, "long" | "short">();
	for (let n = 1; n < days.length; n++) {
		const prev = at.get(days[n - 1] as string);
		const cur = at.get(days[n] as string);
		if (prev?.c1545 === undefined || cur?.c0945 === undefined || cur.c1515 === undefined) continue;
		if (cur.c1545 === undefined || cur.c1545 !== cur.c1515 + 2) continue;
		const r = (m15[cur.c0945] as Candle).close - (m15[prev.c1545] as Candle).close;
		if (r !== 0) sideAt.set(cur.c1515, r > 0 ? "long" : "short");
	}
	return (_p: Record<string, number>): Strategy => ({
		name: "T20 intraday momentum (first half-hour -> last half-hour, NY session)",
		maxBars: 2,
		decide: (i) => {
			const side = sideAt.get(i);
			const v = a[i];
			if (!side || v == null) return null;
			const c = (m15[i] as Candle).close;
			const stop = side === "long" ? c - 1.5 * v : c + 1.5 * v;
			const target = side === "long" ? c + 15 * v : c - 15 * v;
			return makeSignal(m15, i, side, stop, target, v, M15, "T20");
		},
	});
}
