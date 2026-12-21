import { candlePatternsAt } from "../analysis/candle-patterns";
import type { UsdStrength } from "../analysis/extras";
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
	context: MarketContext = {},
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
		...summaryBox(tf, candles, live.price ?? c.close, context),
		`🔍 <b>التفاصيل الفنية</b> · ⏱ ${ASK_TF_AR[tf]}`,
		"",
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
		...[
			bigPictureLine(context.daily, c.close),
			...driverLines(context),
			chaseWarning(candles, a),
		].filter((x): x is string => x !== null),
		"",
		`🟥 أقرب مقاومة: ${highAbove ? p2(highAbove.price) : "لا قمة أعلى (السعر عند قمم جديدة)"}`,
		`🟩 أقرب دعم: ${lowBelow ? p2(lowBelow.price) : "لا قاع أدنى (السعر عند قيعان جديدة)"}`,
		`قمة الشمعة السابقة ${p2((candles[n - 2] as Candle).high)} · قاعها ${p2((candles[n - 2] as Candle).low)}`,
		"",
		`💡 <b>الخلاصة:</b> ${fmt.esc(verdict)}`,
	].join("\n");
}

/** What the system itself decided on this timeframe, passed in by the caller. */
export interface SystemDecision {
	/** An open signal of the system on this timeframe, if any. */
	readonly signal?: { readonly side: "long" | "short"; readonly stop: number } | undefined;
	/** The rules' last reading (Arabic), when there is no signal. */
	readonly reason?: string | undefined;
}

export type Vote = "up" | "down" | "flat";

/** The plain reading of one timeframe, from its closed candles (no open candle in it). */
export interface MarketRead {
	readonly close: number;
	readonly atr: number;
	readonly dir: Vote;
	readonly strength: "قوي" | "متوسط" | "ضعيف" | null;
	readonly adx: number | null;
	readonly control: { readonly side: Vote; readonly text: string };
	readonly votes: {
		readonly up: number;
		readonly down: number;
		readonly flat: number;
		readonly total: number;
	};
	readonly agreement: "توافق صعودي" | "توافق هبوطي" | "ميل صعودي" | "ميل هبوطي" | "تعارض المؤشرات";
	readonly reasons: ReadonlyArray<string>;
	readonly resistance: number | null;
	readonly support: number | null;
	/** The next level beyond each (the target once it breaks), or null. */
	readonly resistance2: number | null;
	readonly support2: number | null;
	/** How often a candle stayed within the previous close ± ATR (last 500), and on how many. */
	readonly rangeHit: { readonly pct: number; readonly n: number } | null;
	readonly wide: boolean;
}

/**
 * Six directional votes (price vs EMA21, EMA21 vs EMA50, RSI vs 50, MACD histogram, +DI vs
 * −DI, price vs the Bollinger middle), ADX for strength, ATR for size. Display only: the
 * strength limits (ADX 20 / 25) are the common ones, NOT tested on gold here.
 */
export function readMarket(candles: ReadonlyArray<Candle>): MarketRead | null {
	const n = candles.length;
	const c = candles[n - 1];
	if (!c || n < 60) return null;
	const closes = candles.map((x) => x.close);
	const series = seriesOf(candles);
	const a = series.atr[n - 1] as number;
	const e21 = series.e21[n - 1] as number;
	const e50 = series.e50[n - 1] as number;
	const r = rsi(closes, 14)[n - 1] ?? null;
	const hist = macd(closes).histogram[n - 1] ?? null;
	const d = dmi(candles, 14, 14);
	const adx = d.adx[n - 1] ?? null;
	const pdi = d.plusDI[n - 1] ?? null;
	const mdi = d.minusDI[n - 1] ?? null;
	const mid = bollinger(closes, 20, 2).middle[n - 1] ?? null;
	const reasons: string[] = [];
	const votes: Vote[] = [];
	const vote = (v: Vote, up: string, down: string) => {
		votes.push(v);
		if (v !== "flat") reasons.push(v === "up" ? up : down);
	};
	vote(
		c.close > e21 ? "up" : c.close < e21 ? "down" : "flat",
		"السعر فوق متوسط 21",
		"السعر تحت متوسط 21",
	);
	vote(
		e21 > e50 ? "up" : e21 < e50 ? "down" : "flat",
		"المتوسط القصير فوق الطويل (21 فوق 50)",
		"المتوسط القصير تحت الطويل (21 تحت 50)",
	);
	if (r !== null)
		vote(r > 55 ? "up" : r < 45 ? "down" : "flat", "RSI يميل للصعود", "RSI يميل للهبوط");
	if (hist !== null)
		vote(hist > 0 ? "up" : hist < 0 ? "down" : "flat", "MACD زخمه صاعد", "MACD زخمه هابط");
	if (pdi !== null && mdi !== null)
		vote(
			pdi - mdi > 2 ? "up" : mdi - pdi > 2 ? "down" : "flat",
			"ضغط الشراء أقوى من البيع (DI)",
			"ضغط البيع أقوى من الشراء (DI)",
		);
	if (mid !== null)
		vote(
			c.close > mid ? "up" : c.close < mid ? "down" : "flat",
			"السعر فوق منتصف Bollinger",
			"السعر تحت منتصف Bollinger",
		);
	const up = votes.filter((v) => v === "up").length;
	const down = votes.filter((v) => v === "down").length;
	const total = votes.length;
	const agreement =
		up >= total - 1 && down === 0
			? "توافق صعودي"
			: down >= total - 1 && up === 0
				? "توافق هبوطي"
				: up >= 4 && down <= 1
					? "ميل صعودي"
					: down >= 4 && up <= 1
						? "ميل هبوطي"
						: "تعارض المؤشرات";
	const strength = adx === null ? null : adx >= 25 ? "قوي" : adx >= 20 ? "متوسط" : "ضعيف";
	if (adx !== null) reasons.push(`ADX ${adx.toFixed(0)}: الاتجاه ${strength}`);
	const read = readCandle(c, a);
	const diGap = pdi !== null && mdi !== null ? pdi - mdi : 0;
	const control: MarketRead["control"] =
		diGap > 5 || (diGap > 0 && read.side === "buyers")
			? { side: "up", text: diGap > 12 ? "المشترون أقوى بوضوح" : "المشترون لديهم أفضلية بسيطة" }
			: diGap < -5 || (diGap < 0 && read.side === "sellers")
				? {
						side: "down",
						text: diGap < -12 ? "البائعون أقوى بوضوح" : "البائعون لديهم أفضلية بسيطة",
					}
				: { side: "flat", text: "توازن بين المشترين والبائعين" };
	const pivots = knownAt(zigzag(candles), n - 1);
	const highAbove = [...pivots].reverse().find((p) => p.kind === "high" && p.price > c.close);
	const lowBelow = [...pivots].reverse().find((p) => p.kind === "low" && p.price < c.close);
	const beyondHigh = highAbove
		? pivots
				.filter((p) => p.kind === "high" && p.price > highAbove.price)
				.sort((x, y) => x.price - y.price)[0]
		: undefined;
	const beyondLow = lowBelow
		? pivots
				.filter((p) => p.kind === "low" && p.price < lowBelow.price)
				.sort((x, y) => y.price - x.price)[0]
		: undefined;
	// Measured on these very candles: did the next candle stay within close ± ATR?
	let inside = 0;
	let tested = 0;
	// ATR(14) exists from candle 15 on, so every step from there has a width.
	for (let k = Math.max(15, n - 500); k < n; k++) {
		const prev = candles[k - 1] as Candle;
		const cur = candles[k] as Candle;
		const w = series.atr[k - 1] as number;
		tested++;
		if (cur.high <= prev.close + w && cur.low >= prev.close - w) inside++;
	}
	return {
		close: c.close,
		atr: a,
		dir: c.close > e21 && e21 > e50 ? "up" : c.close < e21 && e21 < e50 ? "down" : "flat",
		strength,
		adx,
		control,
		votes: { up, down, flat: total - up - down, total },
		agreement,
		reasons,
		resistance: highAbove?.price ?? null,
		support: lowBelow?.price ?? null,
		resistance2: beyondHigh?.price ?? null,
		support2: beyondLow?.price ?? null,
		rangeHit: tested ? { pct: Math.round((100 * inside) / tested), n: tested } : null,
		wide: c.high - c.low >= 2 * a,
	};
}

const DIR_AR = { up: "🟢 صاعد", down: "🔴 هابط", flat: "⚪ عرضي" } as const;

/**
 * The simple analysis (the timeframe buttons): price and time, direction, strength, who
 * controls, the nearest levels, why, the system's decision and why, two scenarios with the
 * level that cancels each, and until when the analysis holds. The indicator values are
 * behind the «🔍 التفاصيل الفنية» button (candleAnalysis).
 */
export function simpleAnalysis(
	tf: AskTf,
	candles: ReadonlyArray<Candle>,
	live: LiveCandle = {},
	system: SystemDecision = {},
	context: MarketContext = {},
): string {
	const m = readMarket(candles);
	const c = candles.at(-1);
	if (!m || !c) return `لا توجد شموع ${ASK_TF_AR[tf]} كافية بعد للتحليل.`;
	const oc = openCandle(c, live);
	const price = oc ? oc.price : m.close;
	const at = oc ? (live.now ?? oc.start) : c.closeTime + 1;
	const step = c.closeTime + 1 - c.openTime;
	const nextClose = c.closeTime + 1 + step;
	const weak = m.strength === "ضعيف";
	const trend =
		m.dir === "flat"
			? "⚪ عرضي: السعر بين المتوسطات، بلا اتجاه واضح."
			: `${DIR_AR[m.dir]}${weak ? " مبدئياً" : ""}.`;

	// The decision is the system's own: buy or sell only with a real signal on this timeframe.
	const sig = system.signal;
	const decision = sig
		? `${sig.side === "long" ? "🟢 شراء" : "🔴 بيع"} (إشارة النظام التجريبية على هذا الفريم)`
		: "⏳ انتظار";
	const chase = chaseWarning(candles, m.atr);
	const big = bigPictureLine(context.daily, price);
	const drivers = driverLines(context);
	const why: string[] = [];
	if (!sig) {
		if (m.agreement === "تعارض المؤشرات") why.push("المؤشرات متعارضة.");
		if (m.dir === "flat") why.push("السعر يتحرك بشكل عرضي.");
		else if (weak) why.push("الاتجاه ضعيف.");
		if (m.wide) why.push("التقلبات مرتفعة: آخر شمعة أكبر من ضعف المعتاد.");
		if (oc) why.push("الشمعة الحالية لم تُغلق بعد، فحركتها غير مؤكدة.");
		if (chase) why.push("الحركة ممتدة: الدخول الآن مطاردة متأخرة.");
		if (system.reason) why.push(`قواعد النظام: ${system.reason}`);
		if (!why.length) why.push("لا توجد فرصة تستوفي شروط النظام الآن.");
	}

	const R = m.resistance;
	const S = m.support;
	const lv = (x: number | null, word: string) =>
		x === null ? `${word} جديدة (لا مستوى أقرب)` : p2(x);
	const scenarios =
		m.dir === "down"
			? [
					`1️⃣ <b>استمرار الهبوط</b>: إذا أغلقت شمعة تحت ${lv(S, "قيعان")}، فالهبوط مرجّح أن يستمر. يُلغى إذا أغلق السعر فوق ${lv(R, "قمم")}.`,
					`2️⃣ <b>انعكاس للصعود</b>: إذا أغلقت شمعة فوق ${lv(R, "قمم")}، فقد ينعكس الاتجاه. يُلغى إذا عاد تحت ${lv(S, "قيعان")}.`,
				]
			: m.dir === "up"
				? [
						`1️⃣ <b>استمرار الصعود</b>: إذا أغلقت شمعة فوق ${lv(R, "قمم")}، فالصعود مرجّح أن يستمر. يُلغى إذا أغلق السعر تحت ${lv(S, "قيعان")}.`,
						`2️⃣ <b>انعكاس للهبوط</b>: إذا أغلقت شمعة تحت ${lv(S, "قيعان")}، فقد ينعكس الاتجاه. يُلغى إذا عاد فوق ${lv(R, "قمم")}.`,
					]
				: [
						`1️⃣ <b>كسر للأعلى</b>: إغلاق فوق ${lv(R, "قمم")} يفتح الطريق للصعود. يُلغى إذا عاد تحت ${lv(S, "قيعان")}.`,
						`2️⃣ <b>كسر للأسفل</b>: إغلاق تحت ${lv(S, "قيعان")} يفتح الطريق للهبوط. يُلغى إذا عاد فوق ${lv(R, "قمم")}.`,
					];
	const dist = (x: number | null) =>
		x === null
			? ""
			: ` (على بُعد ${p2(Math.abs(x - price))}$، ${(Math.abs(x - price) / m.atr).toFixed(1)} ATR)`;
	const v = m.votes;
	return [
		...summaryBox(tf, candles, price, context),
		`🥇 <b>تحليل الذهب GOLD</b> · ⏱ ${ASK_TF_AR[tf]}`,
		"",
		`💰 السعر ${oc ? "الآن" : "عند الإغلاق"}: <code>${p2(price)}</code> · ${fmt.esc(fmt.clock(at))}`,
		`📊 الاتجاه: ${trend}`,
		`📉 القوة: ${m.strength ?? "غير محسوبة بعد"}${m.adx === null ? "" : ` (ADX ${m.adx.toFixed(0)})`}`,
		`⚖️ السيطرة: ${m.control.side === "up" ? "🟢" : m.control.side === "down" ? "🔴" : "⚪"} ${m.control.text}`,
		...(big || drivers.length ? ["", ...(big ? [big] : []), ...drivers] : []),
		...(chase ? ["", chase] : []),
		"",
		"🎯 <b>أهم المستويات</b>",
		`• المقاومة: ${R === null ? "لا قمة أعلى، السعر عند قمم جديدة" : p2(R)}${dist(R)}`,
		`• الدعم: ${S === null ? "لا قاع أدنى، السعر عند قيعان جديدة" : p2(S)}${dist(S)}`,
		"",
		`🔍 <b>لماذا؟</b> ${m.agreement}: ${v.up} صاعدة · ${v.down} هابطة · ${v.flat} محايدة من ${v.total} مؤشرات`,
		...m.reasons.map((x) => `• ${fmt.esc(x)}`),
		"<i>عدد المؤشرات المتفقة وحده لا يكفي دليلاً على صفقة.</i>",
		"",
		`🤖 <b>قرار النظام: ${decision}</b>`,
		...(sig
			? [`📌 الوقف ${p2(sig.stop)}: تفاصيل الصفقة في رسالة الإشارة.`]
			: why.map((x, k) => `${k === 0 ? "📌 السبب: " : "• "}${fmt.esc(x)}`)),
		"",
		"🔀 <b>السيناريوهان</b>",
		...scenarios,
		"",
		oc
			? `⏳ الشمعة الحالية مفتوحة: حركتها غير مؤكدة. التحليل صالح حتى إغلاقها ${fmt.esc(fmt.clock(nextClose))}.`
			: `⏳ صالح حتى إغلاق الشمعة التالية ${fmt.esc(fmt.clock(nextClose))}.`,
		"<i>للأرقام والمؤشرات: زر «🔍 التفاصيل الفنية». تحليل فقط، ليس توصية.</i>",
	].join("\n");
}

/** What lies beyond the timeframe: the 200-day average, the dollar, and big news. */
export interface MarketContext {
	/** Closed daily candles (oldest first), for the 200-day average. */
	readonly daily?: ReadonlyArray<Candle> | undefined;
	readonly usd?: UsdStrength | null | undefined;
	/** High-impact events still to come (title, time). */
	readonly events?: ReadonlyArray<{ readonly title: string; readonly at: number }> | undefined;
	readonly now?: number | undefined;
	/** The council's latest votes (councilLine), shown in the summary box. */
	readonly council?: ReadonlyArray<string> | undefined;
}

/** 🧭 The big picture (Paul Tudor Jones): price against its 200-day average. */
export function bigPictureLine(
	daily: ReadonlyArray<Candle> | undefined,
	price: number,
): string | null {
	if (!daily || daily.length < 200) return null;
	const avg = daily.slice(-200).reduce((s, c) => s + c.close, 0) / 200;
	const pct = ((price - avg) / avg) * 100;
	return price >= avg
		? `🧭 الصورة الكبيرة: 🟢 السعر فوق متوسط 200 يوم (${p2(avg)}، +${pct.toFixed(1)}%): السوق الكبير صاعد.`
		: `🧭 الصورة الكبيرة: 🔴 السعر تحت متوسط 200 يوم (${p2(avg)}، ${pct.toFixed(1)}%): السوق الكبير هابط.`;
}

/** 💵 What drives gold today (Soros, Druckenmiller): the dollar and the big news ahead. */
export function driverLines(ctx: MarketContext): string[] {
	const lines: string[] = [];
	const u = ctx.usd;
	if (u) {
		const c = u.changePct;
		const sign = `${c >= 0 ? "+" : ""}${c.toFixed(2)}% في ${u.hours} ساعة`;
		lines.push(
			c >= 0.15
				? `💵 محرّك اليوم: الدولار يقوى (${sign}): ضغط على الذهب عادةً.`
				: c <= -0.15
					? `💵 محرّك اليوم: الدولار يضعف (${sign}): دعم للذهب عادةً.`
					: `💵 محرّك اليوم: الدولار مستقر (${sign}).`,
		);
	}
	const next =
		ctx.now === undefined ? undefined : ctx.events?.find((e) => e.at > (ctx.now as number));
	if (next && ctx.now !== undefined) {
		const h = (next.at - ctx.now) / 3_600_000;
		lines.push(
			`📅 خبر قوي ${h < 1 ? `بعد ${Math.max(1, Math.round(h * 60))} دقيقة` : `بعد ${Math.round(h)} ساعة`}: ${fmt.esc(next.title)} (${fmt.esc(fmt.clock(next.at))}).`,
		);
	}
	return lines;
}

/**
 * 🏃 Don't chase (Livermore): six candles moved 3 ATR or more one way and the last three all
 * went with it, without a pause. Returns the warning, or null.
 */
export function chaseWarning(candles: ReadonlyArray<Candle>, atr: number): string | null {
	const n = candles.length;
	if (n < 7 || !(atr > 0)) return null;
	const move = (candles[n - 1] as Candle).close - (candles[n - 7] as Candle).close;
	const last3 = candles.slice(-3);
	const allWith = last3.every((c) => (move > 0 ? c.close > c.open : c.close < c.open));
	if (Math.abs(move) < 3 * atr || !allWith) return null;
	return `🏃 الحركة ممتدة: ${move > 0 ? "صعد" : "نزل"} ${p2(Math.abs(move))}$ (${(Math.abs(move) / atr).toFixed(1)} ATR) في 6 شموع بلا استراحة. لا تطارد: انتظر استراحة أو ارتداداً.`;
}

/**
 * 🧭 The summary box at the top of an analysis: the market now (up, down or sideways, and
 * how strong), the price that turns it up or down and the next level after it, the range the
 * next candle usually stays in (with how often it really did, measured on these candles), and
 * a warning for big news or a stretched move. It describes the market now; it does not
 * predict the next candle (on the broker's own candles its colour is a coin toss).
 */
export function summaryBox(
	tf: AskTf,
	candles: ReadonlyArray<Candle>,
	price: number,
	context: MarketContext = {},
): string[] {
	const m = readMarket(candles);
	if (!m) return [];
	const head =
		m.dir === "up"
			? "🟢 <b>السوق الآن: صاعد</b>"
			: m.dir === "down"
				? "🔴 <b>السوق الآن: نازل</b>"
				: `⚪ <b>السوق الآن: عرضي</b>${m.agreement.startsWith("ميل") ? ` · ${m.agreement === "ميل صعودي" ? "يميل للصعود" : "يميل للنزول"}` : ""}`;
	const strength = m.strength
		? ` · قوة ${m.strength === "قوي" ? "قوية" : m.strength === "متوسط" ? "متوسطة" : "ضعيفة"}`
		: "";
	const up =
		m.resistance === null
			? `📈 السعر عند قمم جديدة: الصعود مستمر ما دام فوق ${p2(price - m.atr)}`
			: `📈 فوق ${p2(m.resistance)} ← صعود نحو ${p2(m.resistance2 ?? m.resistance + m.atr)}`;
	const down =
		m.support === null
			? `📉 السعر عند قيعان جديدة: النزول مستمر ما دام تحت ${p2(price + m.atr)}`
			: `📉 تحت ${p2(m.support)} ← نزول نحو ${p2(m.support2 ?? m.support - m.atr)}`;
	const warn: string[] = [];
	const next =
		context.now === undefined
			? undefined
			: context.events?.find((e) => e.at > (context.now as number));
	if (next && context.now !== undefined && next.at - context.now <= 4 * 3_600_000) {
		const h = (next.at - context.now) / 3_600_000;
		warn.push(
			`⚠️ خبر قوي ${h < 1 ? `بعد ${Math.max(1, Math.round(h * 60))} دقيقة` : `بعد ${Math.round(h)} ساعة`}: ${fmt.esc(next.title)}`,
		);
	}
	if (chaseWarning(candles, m.atr)) warn.push("⚠️ الحركة ممتدة: لا تطارد");
	return [
		`🧭 <b>الخلاصة · ${ASK_TF_AR[tf]}</b>`,
		"━━━━━━━━━━━━",
		`${head}${strength}`,
		m.dir === "down" ? down : up,
		m.dir === "down" ? up : down,
		`📏 الشمعة القادمة غالباً بين ${p2(price - m.atr)} و${p2(price + m.atr)} (الحركة المعتادة ±${p2(m.atr)}$)${m.rangeHit ? `\n   بقيت داخل هذا النطاق في ${m.rangeHit.pct}% من آخر ${m.rangeHit.n} شمعة` : ""}`,
		...warn,
		...(context.council ?? []),
		"━━━━━━━━━━━━",
		"<i>الميل يصف السوق الآن، ولا يضمن الشمعة القادمة.</i>",
		"",
	];
}
