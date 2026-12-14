import type { Features } from "./features";
import type { EconEvent } from "./news";
import type { StrategyParams } from "./params";
import { type Regime, regimeAt } from "./regime";
import { isBrokerBreak, isWeekendWindow } from "./session";

export interface Condition {
	readonly label: string;
	readonly ok: boolean;
	/** The current value, and the value or price the rule needs. */
	readonly detail: string;
}

export interface ConditionGroup {
	readonly title: string;
	readonly items: ReadonlyArray<Condition>;
}

export interface Checklist {
	readonly regime: Regime;
	readonly groups: ReadonlyArray<ConditionGroup>;
}

const f2 = (x: number) => x.toFixed(2);
const f1 = (x: number) => x.toFixed(1);

/**
 * Every condition the rules check at bar i, with what is met and what is still missing.
 * It explains the decision; it never changes it (decideAt is the only source of signals).
 */
export function checklistAt(
	f: Features,
	i: number,
	p: StrategyParams,
	news?: { readonly event: EconEvent | null },
): Checklist | null {
	const c = f.candles[i];
	const adx = f.adx[i];
	const atr = f.atr14[i];
	const rsi = f.rsi14[i];
	const pct = f.atrPercentile[i];
	const hist = f.macdHist[i];
	const e21 = f.ema21[i];
	const e50 = f.ema50[i];
	const e200 = f.ema200[i];
	const pdi = f.plusDI[i];
	const mdi = f.minusDI[i];
	const lo = f.bbLower[i];
	const mid = f.bbMiddle[i];
	const up = f.bbUpper[i];
	if (c == null || adx == null || atr == null || rsi == null || pct == null || hist == null)
		return null;
	if (e21 == null || e50 == null || e200 == null || pdi == null || mdi == null) return null;
	if (lo == null || mid == null || up == null) return null;

	const regime = regimeAt(f, i, p);
	const groups: ConditionGroup[] = [];

	groups.push({
		title: "حالة السوق",
		items: [
			{
				label: "السوق مفتوح (ليس عطلة الذهب)",
				ok: !isWeekendWindow(c.closeTime + 1),
				detail: "لا إشارات من مساء الجمعة إلى ليل الأحد",
			},
			{
				label: "ليست ساعة توقف الوسيط اليومية",
				ok: !isBrokerBreak(c.closeTime + 1),
				detail: "الذهب يتوقف يومياً 17:00–18:00 بتوقيت نيويورك (01:00–02:00 بتوقيت دمشق شتاءً)",
			},
			...(news === undefined
				? []
				: [
						{
							label: "لا خبر اقتصادي قوي قريب",
							ok: news.event === null,
							detail:
								news.event === null
									? "لا قرار فائدة ولا تضخم ولا وظائف أمريكية في النافذة"
									: `قريب: ${news.event.title}`,
						},
					]),
			{
				label: "التذبذب طبيعي",
				ok: pct <= p.atrPctMax,
				detail: `ATR أعلى من ${Math.round(pct * 100)}% من آخر ${p.atrPctLookback} شمعة (الحد ${Math.round(p.atrPctMax * 100)}%)`,
			},
			{
				label: "الاتجاه واضح أو السوق عرضي بوضوح",
				ok: adx >= p.adxTrend || adx < p.adxRange,
				detail: `ADX ${f1(adx)}: اتجاه عند ${p.adxTrend} فأكثر، عرضي تحت ${p.adxRange}`,
			},
		],
	});

	const h4 = f.h4Trend[i];
	const trendItems = (long: boolean): Condition[] => {
		const touchLevel = long ? e21 + p.trendPullbackAtr * atr : e21 - p.trendPullbackAtr * atr;
		const [rMin, rMax] = long ? p.trendRsiLong : p.trendRsiShort;
		return [
			{
				label: long
					? "ترتيب صاعد: السعر فوق EMA50 فوق EMA200"
					: "ترتيب هابط: السعر تحت EMA50 تحت EMA200",
				ok: long ? c.close > e50 && e50 > e200 : c.close < e50 && e50 < e200,
				detail: `السعر ${f2(c.close)} · EMA50 ${f2(e50)} · EMA200 ${f2(e200)}`,
			},
			{
				label: long ? "المشترون أقوى (DI+ > DI−)" : "البائعون أقوى (DI− > DI+)",
				ok: long ? pdi > mdi : mdi > pdi,
				detail: `DI+ ${f1(pdi)} · DI− ${f1(mdi)}`,
			},
			{
				label: `الإطار الأكبر ${long ? "صاعد" : "هابط"}`,
				ok: h4 === (long ? "up" : "down"),
				detail:
					h4 === null
						? "غير متاح بعد"
						: `الإطار الأكبر: ${h4 === "up" ? "صاعد" : h4 === "down" ? "هابط" : "مستوٍ"}`,
			},
			{
				label: `ارتداد إلى EMA21 وإغلاق ${long ? "فوقه" : "تحته"}`,
				ok: long ? c.low <= touchLevel && c.close > e21 : c.high >= touchLevel && c.close < e21,
				detail: `ننتظر ${long ? "نزول" : "صعود"} السعر إلى ${f2(touchLevel)} ثم إغلاقاً ${long ? "فوق" : "تحت"} ${f2(e21)}`,
			},
			{
				label: `RSI بين ${rMin} و${rMax}`,
				ok: rsi >= rMin && rsi <= rMax,
				detail: `RSI الآن ${f1(rsi)}`,
			},
			{
				label: `زخم MACD ${long ? "موجب" : "سالب"}`,
				ok: long ? hist > 0 : hist < 0,
				detail: `الهستوغرام ${f2(hist)}`,
			},
		];
	};

	const rangeItems = (long: boolean): Condition[] => [
		{
			label: long
				? "لمس حد Bollinger السفلي والإغلاق فوقه"
				: "لمس حد Bollinger العلوي والإغلاق تحته",
			ok: long ? c.low <= lo && c.close > lo : c.high >= up && c.close < up,
			detail: long ? `ننتظر نزول السعر إلى ${f2(lo)}` : `ننتظر صعود السعر إلى ${f2(up)}`,
		},
		{
			label: long ? "شمعة صاعدة (رفض للهبوط)" : "شمعة هابطة (رفض للصعود)",
			ok: long ? c.close > c.open : c.close < c.open,
			detail: `فتح ${f2(c.open)} · إغلاق ${f2(c.close)}`,
		},
		{
			label: long ? `RSI ${p.mrRsiLong} أو أقل` : `RSI ${p.mrRsiShort} أو أكثر`,
			ok: long ? rsi <= p.mrRsiLong : rsi >= p.mrRsiShort,
			detail: `RSI الآن ${f1(rsi)}`,
		},
		{
			label: `الهدف (منتصف Bollinger) يعطي ${p.mrMinRR}R على الأقل`,
			ok: true,
			detail: `المنتصف ${f2(mid)}، ويُحسب عند ظهور الإعداد`,
		},
	];

	if (adx >= p.adxTrend || regime === "strong_uptrend" || regime === "strong_downtrend") {
		const long = pdi >= mdi;
		groups.push({ title: long ? "شراء مع الاتجاه" : "بيع مع الاتجاه", items: trendItems(long) });
	} else if (adx < p.adxRange) {
		groups.push({ title: "شراء من القاع (سوق عرضي)", items: rangeItems(true) });
		groups.push({ title: "بيع من القمة (سوق عرضي)", items: rangeItems(false) });
	} else {
		groups.push({
			title: "ما نحتاجه",
			items: [
				{
					label: "ADX يصعد فوق الحد (اتجاه) أو ينزل تحته (عرضي)",
					ok: false,
					detail: `ADX ${f1(adx)} بين ${p.adxRange} و${p.adxTrend}: منطقة غير واضحة`,
				},
			],
		});
	}
	return { regime, groups };
}
