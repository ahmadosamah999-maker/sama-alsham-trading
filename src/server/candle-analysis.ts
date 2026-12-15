import { candlePatternsAt } from "../analysis/candle-patterns";
import { patternsAt, seriesOf } from "../analysis/pattern-stats";
import { knownAt, zigzag } from "../analysis/zigzag";
import * as fmt from "../app/format";
import type { Candle } from "../core/types";
import { bollinger, dmi, macd, rsi } from "../indicators";

/**
 * On-demand analysis of the last CLOSED candle of one timeframe (the Telegram buttons):
 * the candle itself (colour, body, wicks, size), its patterns, the indicators of that
 * timeframe, the nearest swing levels and a plain reading of what the candle says.
 */

export type AskTf = "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

export const ASK_TF_AR: Record<AskTf, string> = {
	"5m": "5 دقائق",
	"15m": "15 دقيقة",
	"30m": "30 دقيقة",
	"1h": "ساعة",
	"4h": "4 ساعات",
	"1d": "يوم",
};

const p2 = (x: number) => x.toFixed(2);

export interface CandleRead {
	readonly side: "buyers" | "sellers" | "balanced";
	readonly text: string;
}

/** What the shape of one candle says, in plain words. */
export function readCandle(c: Candle, atr: number): CandleRead {
	const range = c.high - c.low;
	if (!(range > 0)) return { side: "balanced", text: "شمعة بلا حركة تقريباً." };
	const body = Math.abs(c.close - c.open);
	const upper = c.high - Math.max(c.open, c.close);
	const lower = Math.min(c.open, c.close) - c.low;
	const bull = c.close > c.open;
	if (body <= 0.1 * range)
		return { side: "balanced", text: "تردد: لا المشترون ولا البائعون حسموا الشمعة." };
	if (lower >= 0.5 * range && lower > upper)
		return {
			side: "buyers",
			text: "رفض للأسفل: البائعون دفعوا السعر ثم أعاده المشترون (ذيل سفلي طويل).",
		};
	if (upper >= 0.5 * range && upper > lower)
		return {
			side: "sellers",
			text: "رفض للأعلى: المشترون دفعوا السعر ثم أعاده البائعون (ذيل علوي طويل).",
		};
	const strong = body >= 0.7 * range && range >= atr;
	if (bull)
		return {
			side: "buyers",
			text: strong
				? "شمعة صعود قوية: المشترون مسيطرون من الافتتاح إلى الإغلاق."
				: "شمعة صعود عادية: أفضلية للمشترين.",
		};
	return {
		side: "sellers",
		text: strong
			? "شمعة هبوط قوية: البائعون مسيطرون من الافتتاح إلى الإغلاق."
			: "شمعة هبوط عادية: أفضلية للبائعين.",
	};
}

export interface LiveCandle {
	/** Open time (UTC ms) and open price of the candle open now, from SamaFeed (if sent). */
	readonly forming?: readonly [number, number] | undefined;
	/** The broker's current bid, if fresh. */
	readonly price?: number | undefined;
	/** Now (UTC ms), for the time passed and left in the open candle. */
	readonly now?: number | undefined;
	/** Closed 5-minute candles: the open candle so far is built from those since it opened. */
	readonly sub?: ReadonlyArray<Candle> | undefined;
}

export interface OpenCandle {
	readonly start: number;
	readonly end: number;
	readonly open: number;
	/** True when the open is known exactly (a 5-minute candle or SamaFeed), not ≈ last close. */
	readonly exact: boolean;
	readonly high: number;
	readonly low: number;
	readonly price: number;
}

/**
 * The candle open right now, so far: from the closed 5-minute candles since it opened plus
 * the current price (exact high/low up to the last 5 minutes, and the price now).
 */
export function openCandle(last: Candle, live: LiveCandle): OpenCandle | null {
	if (live.price === undefined) return null;
	const start = last.closeTime + 1;
	const step = last.closeTime + 1 - last.openTime;
	const sub = (live.sub ?? []).filter((c) => c.openTime >= start && c.closeTime < start + step);
	const first = sub[0];
	const fromFeed = live.forming && live.forming[0] === start ? live.forming[1] : null;
	const open = fromFeed ?? (first ? first.open : last.close);
	return {
		start,
		end: start + step,
		open,
		exact: fromFeed !== null || first !== undefined,
		high: Math.max(live.price, open, ...sub.map((c) => c.high)),
		low: Math.min(live.price, open, ...sub.map((c) => c.low)),
		price: live.price,
	};
}

/**
 * The analysis message, or a short reason when there are not enough candles.
 * Colours only: 🟢 up / buyers, 🔴 down / sellers, ⚪ neither.
 */
export function candleAnalysis(
	tf: AskTf,
	candles: ReadonlyArray<Candle>,
	live: LiveCandle = {},
): string {
	const n = candles.length;
	const c = candles[n - 1];
	if (!c || n < 60) return `لا توجد شموع ${ASK_TF_AR[tf]} كافية بعد للتحليل.`;
	const closes = candles.map((x) => x.close);
	const series = seriesOf(candles);
	const a = series.atr[n - 1] as number;
	const e21 = series.e21[n - 1] as number;
	const e50 = series.e50[n - 1] as number;
	const r = rsi(closes, 14)[n - 1] ?? null;
	const hist = macd(closes).histogram[n - 1] ?? null;
	const adx = dmi(candles, 14, 14).adx[n - 1] ?? null;
	const bb = bollinger(closes, 20, 2);
	const up = bb.upper[n - 1] ?? null;
	const lo = bb.lower[n - 1] ?? null;
	const read = readCandle(c, a);
	const range = c.high - c.low;
	const size = range >= 1.5 * a ? "كبيرة" : range <= 0.5 * a ? "صغيرة" : "عادية";
	const pivots = knownAt(zigzag(candles), n - 1);
	const highAbove = [...pivots].reverse().find((p) => p.kind === "high" && p.price > c.close);
	const lowBelow = [...pivots].reverse().find((p) => p.kind === "low" && p.price < c.close);
	const patterns = [
		...candlePatternsAt(candles, series.atr, n - 1).map((p) => p.label),
		...patternsAt(candles, series, zigzag(candles), n - 1)
			.filter((p) => p.family === "chart")
			.map((p) => `${p.label} (${p.stage === "completed" ? "مكتمل" : "يتكوّن"})`),
	];
	const dir = c.close > e21 && e21 > e50 ? "up" : c.close < e21 && e21 < e50 ? "down" : "flat";
	const trend =
		dir === "up"
			? "🟢 صاعد: السعر فوق EMA21 وEMA50"
			: dir === "down"
				? "🔴 هابط: السعر تحت EMA21 وEMA50"
				: "⚪ عرضي: السعر بين المتوسطات";
	const withTrend =
		(read.side === "buyers" && dir === "up") || (read.side === "sellers" && dir === "down");
	const against =
		(read.side === "buyers" && dir === "down") || (read.side === "sellers" && dir === "up");
	const verdict = withTrend
		? "الشمعة مع الاتجاه: استمرار الحركة أرجح."
		: against
			? "الشمعة ضد الاتجاه: إشارة انعكاس محتملة، تحتاج تأكيداً من الشمعة التالية."
			: "لا أفضلية واضحة: انتظر الشمعة التالية.";
	// The candle open right now comes FIRST: that is what the user asks about mid-candle.
	const oc = openCandle(c, live);
	const nowLines: string[] = [];
	if (oc) {
		const delta = oc.price - oc.open;
		const minutes = (ms: number) => Math.max(0, Math.round(ms / 60_000));
		const t = live.now ?? oc.start;
		nowLines.push(
			`⏳ <b>شمعة ${ASK_TF_AR[tf]} الحالية</b> · بدأت ${fmt.esc(fmt.clock(oc.start).slice(0, 5))} · مضى ${minutes(t - oc.start)} د وبقي ${minutes(oc.end - t)} د`,
			`الافتتاح ${oc.exact ? "" : "≈ "}${p2(oc.open)} · السعر الآن <code>${p2(oc.price)}</code>`,
			`الأعلى حتى الآن ${p2(oc.high)} · الأقل حتى الآن ${p2(oc.low)}`,
			`${delta > 0 ? "🟢 صاعدة" : delta < 0 ? "🔴 هابطة" : "⚪ بلا تغيير"} حتى الآن (${delta >= 0 ? "+" : "−"}${p2(Math.abs(delta))}$)`,
			"",
		);
	}
	const bbText =
		up === null || lo === null
			? null
			: c.close >= up
				? "فوق الحد العلوي (اندفاع قوي أو تشبع)"
				: c.close <= lo
					? "تحت الحد السفلي (اندفاع قوي أو تشبع)"
					: "داخل النطاق";
	return [
		...nowLines,
		`🕯 <b>آخر شمعة ${ASK_TF_AR[tf]} مغلقة</b> · ${fmt.esc(fmt.dateTimeSec(c.closeTime + 1))}`,
		`الافتتاح ${p2(c.open)} · الأعلى ${p2(c.high)} · الأقل ${p2(c.low)} · الإغلاق <code>${p2(c.close)}</code>`,
		`${c.close >= c.open ? "🟢 خضراء" : "🔴 حمراء"} · ${size} (${p2(range)}$، ${(range / a).toFixed(1)} ATR)`,
		"",
		`🔍 <b>قراءة الشمعة:</b> ${read.side === "buyers" ? "🟢" : read.side === "sellers" ? "🔴" : "⚪"} ${fmt.esc(read.text)}`,
		...(patterns.length ? [`الأنماط: ${fmt.esc(patterns.join("، "))}`] : []),
		"",
		"📈 <b>المؤشرات</b>",
		`الاتجاه ${fmt.esc(trend)}`,
		...(r === null
			? []
			: [`RSI ${r.toFixed(0)}${r >= 70 ? " (تشبع شراء)" : r <= 30 ? " (تشبع بيع)" : ""}`]),
		...(hist === null ? [] : [`MACD ${hist > 0 ? "🟢 زخم صاعد" : "🔴 زخم هابط"}`]),
		...(adx === null ? [] : [`ADX ${adx.toFixed(0)}: ${adx >= 25 ? "اتجاه قوي" : "اتجاه ضعيف"}`]),
		...(bbText ? [`Bollinger: ${bbText}`] : []),
		"",
		`🟥 أقرب مقاومة: ${highAbove ? p2(highAbove.price) : "لا قمة أعلى (السعر عند قمم جديدة)"}`,
		`🟩 أقرب دعم: ${lowBelow ? p2(lowBelow.price) : "لا قاع أدنى (السعر عند قيعان جديدة)"}`,
		`قمة الشمعة السابقة ${p2((candles[n - 2] as Candle).high)} · قاعها ${p2((candles[n - 2] as Candle).low)}`,
		"",
		`💡 <b>الخلاصة:</b> ${fmt.esc(verdict)}`,
	].join("\n");
}
