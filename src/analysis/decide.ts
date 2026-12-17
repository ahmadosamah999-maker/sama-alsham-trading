import type { Side } from "../core/money";
import type { Features } from "./features";
import type { StrategyParams } from "./params";
import { type Regime, regimeAt } from "./regime";
import { isWeekendWindow } from "./session";

export type StrategyName =
	"trend_pullback" | "mean_reversion" | "pattern" | "breakout" | "day_setup";

/** 🟢 the tested rule set · 🟡 a pattern setup (medium confidence, recorded separately). */
export type Tier = "green" | "yellow" | "hot";
export type Grade = "A" | "B" | "C";

/** One reason for or against a setup. `weight` > 0 is for, < 0 against, 0 a note. */
export interface Factor {
	readonly key: string;
	readonly text: string;
	readonly weight: number;
}

export interface Signal {
	readonly strategy: StrategyName;
	readonly strategyVersion: string;
	readonly side: Side;
	/** Index of the closed H1 candle that produced the signal. */
	readonly index: number;
	/** Close time of that candle (UTC ms): the moment the signal is issued. */
	readonly issuedAt: number;
	/** Signal candle close. Levels below are absolute prices. */
	readonly reference: number;
	readonly entryZone: readonly [low: number, high: number];
	readonly stop: number;
	readonly target: number;
	/** Reward/risk measured from the reference price. */
	readonly rr: number;
	readonly atr: number;
	readonly regime: Regime;
	/** One line per independent confirmation group (trend, momentum, level). */
	readonly reasons: ReadonlyArray<string>;
	/** A new H1 bar opens; the signal expires if not entered by then (UTC ms). */
	readonly expiresAt: number;
	/** Pattern behind a 🟡 signal (Arabic name). */
	readonly pattern?: string | undefined;
	readonly tier?: Tier | undefined;
	readonly grade?: Grade | undefined;
	/** Reasons for and against, with their weights (see analysis/grade). */
	readonly factors?: ReadonlyArray<Factor> | undefined;
	/**
	 * Trade management after entry: at +breakevenR the stop moves to the entry price, then it
	 * trails the best price since entry by trailAtr × ATR (ATR at the signal).
	 */
	readonly manage?: { readonly breakevenR: number; readonly trailAtr: number } | undefined;
	/** Time limit in candles, when it differs from the strategy parameters' maxBarsInTrade. */
	readonly maxBars?: number | undefined;
	/** Estimated chance of reaching the target first, and how many past trades it rests on. */
	readonly odds?:
		| { readonly p: number; readonly n: number; readonly r?: number | undefined }
		| undefined;
}

export type Decision =
	| { readonly kind: "signal"; readonly signal: Signal }
	| { readonly kind: "no_trade"; readonly regime: Regime; readonly reason: string };

const noTrade = (regime: Regime, reason: string): Decision => ({
	kind: "no_trade",
	regime,
	reason,
});

function fmt(x: number): string {
	return x.toFixed(2);
}

/**
 * The full decision at bar i. Pure function of closed data 0..i.
 * Returns a signal only if three independent groups agree: trend, momentum, price level.
 */
export function decideAt(f: Features, i: number, p: StrategyParams): Decision {
	const regime = regimeAt(f, i, p);
	const bar = f.candles[i];
	if (bar !== undefined && isWeekendWindow(bar.closeTime + 1)) {
		return noTrade(regime, "عطلة سوق الذهب: لا إشارات");
	}
	if (regime === "warming_up") return noTrade(regime, "المؤشرات لم تكتمل بعد");
	if (regime === "high_volatility") return noTrade(regime, "تذبذب أعلى من الطبيعي: لا تداول");
	if (regime === "unclear") return noTrade(regime, "حالة السوق غير واضحة: لا تداول");

	// regimeAt guarantees these are present once it returns a tradable regime.
	const c = f.candles[i];
	const atr = f.atr14[i];
	const rsi = f.rsi14[i];
	const hist = f.macdHist[i];
	const adx = f.adx[i];
	if (c == null || atr == null || rsi == null || hist == null || adx == null || atr <= 0) {
		return noTrade("warming_up", "المؤشرات لم تكتمل بعد");
	}

	const base = {
		strategyVersion: p.version,
		index: i,
		issuedAt: c.closeTime,
		reference: c.close,
		entryZone: [c.close - p.entryZoneAtr * atr, c.close + p.entryZoneAtr * atr] as const,
		atr,
		regime,
		expiresAt: c.closeTime + 1 + f.stepMs,
	};

	if (regime === "strong_uptrend" || regime === "strong_downtrend") {
		const long = regime === "strong_uptrend";
		const h4 = f.h4Trend[i];
		if (h4 !== (long ? "up" : "down")) {
			return noTrade(regime, "اتجاه H4 لا يؤكد اتجاه H1");
		}
		const e21 = f.ema21[i];
		if (e21 == null) return noTrade("warming_up", "المؤشرات لم تكتمل بعد");
		const touch = long
			? c.low <= e21 + p.trendPullbackAtr * atr && c.close > e21
			: c.high >= e21 - p.trendPullbackAtr * atr && c.close < e21;
		if (!touch) return noTrade(regime, "لا يوجد ارتداد إلى EMA21 بعد");
		const [rMin, rMax] = long ? p.trendRsiLong : p.trendRsiShort;
		if (rsi < rMin || rsi > rMax) return noTrade(regime, `RSI ${fmt(rsi)} خارج النطاق المناسب`);
		if (long ? hist <= 0 : hist >= 0) return noTrade(regime, "زخم MACD لا يؤكد الاتجاه");

		const risk = p.trendStopAtr * atr;
		const stop = long ? c.close - risk : c.close + risk;
		const target = long ? c.close + p.trendRR * risk : c.close - p.trendRR * risk;
		return {
			kind: "signal",
			signal: {
				...base,
				strategy: "trend_pullback",
				side: long ? "long" : "short",
				stop,
				target,
				rr: p.trendRR,
				reasons: [
					`الاتجاه: ADX ${fmt(adx)}، والسعر ${long ? "فوق" : "تحت"} EMA50 وEMA200، وH4 ${long ? "صاعد" : "هابط"}`,
					`الزخم: RSI ${fmt(rsi)} وMACD ${long ? "موجب" : "سالب"}`,
					`المستوى: ارتداد من EMA21 (${fmt(e21)}) وإغلاق ${long ? "فوقه" : "تحته"}`,
				],
			},
		};
	}

	// ranging
	const lower = f.bbLower[i];
	const upper = f.bbUpper[i];
	const middle = f.bbMiddle[i];
	if (lower == null || upper == null || middle == null) {
		return noTrade("warming_up", "المؤشرات لم تكتمل بعد");
	}
	const longSetup = c.low <= lower && c.close > lower && c.close > c.open && rsi <= p.mrRsiLong;
	const shortSetup = c.high >= upper && c.close < upper && c.close < c.open && rsi >= p.mrRsiShort;
	if (!longSetup && !shortSetup) return noTrade(regime, "لا يوجد رفض سعري عند حدود Bollinger");

	const long = longSetup;
	const stop = long ? c.low - p.mrStopBufferAtr * atr : c.high + p.mrStopBufferAtr * atr;
	const risk = Math.abs(c.close - stop);
	const reward = long ? middle - c.close : c.close - middle;
	const rr = reward / risk;
	if (!(rr >= p.mrMinRR)) {
		return noTrade(regime, `العائد إلى المخاطرة ${fmt(rr)} أقل من ${p.mrMinRR}`);
	}
	return {
		kind: "signal",
		signal: {
			...base,
			strategy: "mean_reversion",
			side: long ? "long" : "short",
			stop,
			target: middle,
			rr,
			reasons: [
				`الاتجاه: سوق عرضي، ADX ${fmt(adx)}`,
				`الزخم: RSI ${fmt(rsi)} في منطقة ${long ? "تشبع بيع" : "تشبع شراء"}`,
				`المستوى: رفض سعري عند حد Bollinger ${long ? "السفلي" : "العلوي"} (${fmt(long ? lower : upper)})`,
			],
		},
	};
}
