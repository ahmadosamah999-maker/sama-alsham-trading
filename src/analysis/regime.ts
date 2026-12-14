import type { Features } from "./features";
import { slopeDirection } from "./features";
import type { StrategyParams } from "./params";

export type Regime =
	"strong_uptrend" | "strong_downtrend" | "ranging" | "high_volatility" | "unclear" | "warming_up";

export const REGIME_AR: Record<Regime, string> = {
	strong_uptrend: "اتجاه صاعد قوي",
	strong_downtrend: "اتجاه هابط قوي",
	ranging: "سوق عرضي",
	high_volatility: "تذبذب غير طبيعي",
	unclear: "غير واضح",
	warming_up: "بيانات غير كافية بعد",
};

/** Market regime at bar i, from closed data only. Anything not clearly defined is "unclear". */
export function regimeAt(f: Features, i: number, p: StrategyParams): Regime {
	const c = f.candles[i];
	const adx = f.adx[i];
	const pdi = f.plusDI[i];
	const mdi = f.minusDI[i];
	const e50 = f.ema50[i];
	const e200 = f.ema200[i];
	const pct = f.atrPercentile[i];
	const slope = slopeDirection(f.ema50, i, p.slopeBars);
	if (c == null || adx == null || pdi == null || mdi == null || e50 == null || e200 == null) {
		return "warming_up";
	}
	if (pct == null || slope === null) return "warming_up";

	if (pct > p.atrPctMax) return "high_volatility";
	if (adx >= p.adxTrend) {
		if (pdi > mdi && c.close > e50 && e50 > e200 && slope === "up") return "strong_uptrend";
		if (mdi > pdi && c.close < e50 && e50 < e200 && slope === "down") return "strong_downtrend";
		return "unclear";
	}
	if (adx < p.adxRange) return "ranging";
	return "unclear";
}
