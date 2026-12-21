import { wilson } from "../backtest/stats";
import type { Candle } from "../core/types";

/**
 * The deep day (docs/DECISIONS.md 4.20): today's map (yesterday's high and low, today's
 * open, the Asian range), how much of its usual range gold has used, the sessions so far,
 * and how often things went a given way on past days of the broker's own hourly candles.
 * It describes and counts; it predicts nothing and sends no signal.
 */

const H = 3_600_000;
/** Session edges in New York hours (the broker's day starts at 17:00 New York). */
export const LONDON_NY = 3;
export const NEWYORK_NY = 8;
export const LATE_NY = 16;

const nyDate = new Intl.DateTimeFormat("en-CA", {
	timeZone: "America/New_York",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});
const nyHourFmt = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/New_York",
	hourCycle: "h23",
	hour: "2-digit",
});
/** The broker's trading day of a moment: it starts at 17:00 New York (summer and winter). */
export const dayKey = (t: number): string => nyDate.format(new Date(t + 7 * H));
export const nyHour = (t: number): number => Number(nyHourFmt.format(new Date(t)));
/** In the Asian session: from the day's start (17:00 New York) until London opens. */
const inAsia = (t: number) => {
	const h = nyHour(t);
	return h >= 17 || h < LONDON_NY;
};

export interface DayFacts {
	readonly key: string;
	readonly open: number;
	readonly high: number;
	readonly low: number;
	readonly close: number;
	readonly asiaHigh: number;
	readonly asiaLow: number;
	/** After Asia: did the day trade above the Asian high / below the Asian low? */
	readonly brokeAsiaUp: boolean;
	readonly brokeAsiaDown: boolean;
}

/** One day's facts; with 18+ hours of a 24-hour day, both Asia and the rest have bars. */
function factsOf(key: string, bars: ReadonlyArray<Candle>): DayFacts {
	const asia = bars.filter((c) => inAsia(c.openTime));
	const after = bars.filter((c) => !inAsia(c.openTime));
	const asiaHigh = Math.max(...asia.map((c) => c.high));
	const asiaLow = Math.min(...asia.map((c) => c.low));
	return {
		key,
		open: (bars[0] as Candle).open,
		high: Math.max(...bars.map((c) => c.high)),
		low: Math.min(...bars.map((c) => c.low)),
		close: (bars.at(-1) as Candle).close,
		asiaHigh,
		asiaLow,
		brokeAsiaUp: after.some((c) => c.high > asiaHigh),
		brokeAsiaDown: after.some((c) => c.low < asiaLow),
	};
}

/** Past complete days from hourly candles (at least 18 hours each), oldest first. */
export function pastDays(c1h: ReadonlyArray<Candle>, today: string): DayFacts[] {
	const groups = new Map<string, Candle[]>();
	for (const c of c1h) {
		const k = dayKey(c.openTime);
		if (k >= today) continue;
		const g = groups.get(k);
		if (g) g.push(c);
		else groups.set(k, [c]);
	}
	const out: DayFacts[] = [];
	for (const [k, bars] of groups) {
		if (bars.length >= 18) out.push(factsOf(k, bars));
	}
	return out.sort((a, b) => (a.key < b.key ? -1 : 1));
}

export interface Rate {
	readonly hits: number;
	readonly n: number;
}
const rate = (xs: ReadonlyArray<boolean>): Rate => ({
	hits: xs.filter(Boolean).length,
	n: xs.length,
});

/**
 * "58% من 140 يوماً", and what the 95% interval allows us to say: `yes` when it is clearly
 * above half, `no` when clearly below, otherwise no edge. Without `yes`/`no`, the count only.
 */
export function rateText(r: Rate, yes?: string, no?: string): string {
	if (r.n === 0) return "لا أيام مشابهة بعد";
	const pct = Math.round((100 * r.hits) / r.n);
	const base = `${pct}% من ${r.n} يوماً`;
	if (r.n < 30) return `${base} (عينة صغيرة: لا حكم)`;
	if (yes === undefined || no === undefined) return base;
	const [lo, hi] = wilson(r.hits, r.n);
	return lo > 0.5 ? `${base}: ${yes}` : hi < 0.5 ? `${base}: ${no}` : `${base}: لا أفضلية واضحة`;
}

export interface DeepDay {
	readonly price: number;
	readonly open: number;
	readonly high: number;
	readonly low: number;
	readonly prevHigh: number | null;
	readonly prevLow: number | null;
	readonly asiaHigh: number | null;
	readonly asiaLow: number | null;
	/** Today's range over the mean range of the last 20 days. */
	readonly used: number | null;
	readonly adr: number | null;
	/** Past days whose full range went beyond today's range so far. */
	readonly bigger: Rate;
	readonly session: "asia" | "london" | "newyork" | "late";
	readonly asiaBreak: { readonly up: boolean; readonly down: boolean } | null;
	/** Past days that broke the Asian high (low): how often they closed beyond it. */
	readonly asiaUpHeld: Rate;
	readonly asiaDownHeld: Rate;
	/** Before any break: how often the Asian high, low, both were broken later. */
	readonly asiaUpLater: Rate;
	readonly asiaDownLater: Rate;
	/** Past days that broke yesterday's high (low): how often they closed beyond it. */
	readonly prevUpHeld: Rate;
	readonly prevDownHeld: Rate;
	/** Broke yesterday's high (low) and is back inside now: a possible liquidity sweep. */
	readonly sweep: "up" | "down" | null;
	readonly days: number;
}

/**
 * @param today5 today's closed 5-minute candles (since the broker's day start)
 * @param c1h the broker's hourly history (the longer the better; ~2,600 is four months)
 */
export function deepDay(
	today5: ReadonlyArray<Candle>,
	c1h: ReadonlyArray<Candle>,
	now: number,
): DeepDay | null {
	const last = today5.at(-1);
	const first = today5[0];
	if (!first || !last) return null;
	const key = dayKey(first.openTime);
	const past = pastDays(c1h, key);
	const prev = past.at(-1) ?? null;
	const high = Math.max(...today5.map((c) => c.high));
	const low = Math.min(...today5.map((c) => c.low));
	const price = last.close;
	const range = high - low;
	const recent = past.slice(-20);
	const adr =
		recent.length >= 5 ? recent.reduce((s, d) => s + d.high - d.low, 0) / recent.length : null;
	const asia = today5.filter((c) => inAsia(c.openTime));
	const after = today5.filter((c) => !inAsia(c.openTime));
	const asiaHigh = asia.length ? Math.max(...asia.map((c) => c.high)) : null;
	const asiaLow = asia.length ? Math.min(...asia.map((c) => c.low)) : null;
	const h = nyHour(now);
	const session = inAsia(now)
		? "asia"
		: h < NEWYORK_NY
			? "london"
			: h < LATE_NY
				? "newyork"
				: "late";
	const asiaBreak =
		asiaHigh !== null && asiaLow !== null && session !== "asia"
			? { up: after.some((c) => c.high > asiaHigh), down: after.some((c) => c.low < asiaLow) }
			: null;
	const brokeUp = past.filter((d) => d.brokeAsiaUp);
	const brokeDown = past.filter((d) => d.brokeAsiaDown);
	const pairs = past.slice(1).map((d, k) => ({ d, y: past[k] as DayFacts }));
	const upPrev = pairs.filter(({ d, y }) => d.high > y.high);
	const downPrev = pairs.filter(({ d, y }) => d.low < y.low);
	const sweep =
		prev && high > prev.high && price < prev.high
			? "up"
			: prev && low < prev.low && price > prev.low
				? "down"
				: null;
	return {
		price,
		open: first.open,
		high,
		low,
		prevHigh: prev?.high ?? null,
		prevLow: prev?.low ?? null,
		asiaHigh,
		asiaLow,
		used: adr ? range / adr : null,
		adr,
		bigger: rate(past.map((d) => d.high - d.low > range)),
		session,
		asiaBreak,
		asiaUpHeld: rate(brokeUp.map((d) => d.close > d.asiaHigh)),
		asiaDownHeld: rate(brokeDown.map((d) => d.close < d.asiaLow)),
		asiaUpLater: rate(past.map((d) => d.brokeAsiaUp)),
		asiaDownLater: rate(past.map((d) => d.brokeAsiaDown)),
		prevUpHeld: rate(upPrev.map(({ d, y }) => d.close > y.high)),
		prevDownHeld: rate(downPrev.map(({ d, y }) => d.close < y.low)),
		sweep,
		days: past.length,
	};
}

const p2 = (x: number) => x.toFixed(2);
/** "قمة أمس 3719.17 (السعر تحتها بـ 71.27$)"; `f` for a feminine word. */
const vs = (price: number, level: number, word: string, f: boolean) => {
	const d = price - level;
	const where = d >= 0 ? (f ? "فوقها" : "فوقه") : f ? "تحتها" : "تحته";
	return `${word} ${p2(level)} (السعر ${where} بـ ${p2(Math.abs(d))}$)`;
};
const HOLD = "الكسر يصمد غالباً";
const FAIL = "الكسر يفشل غالباً ويعود السعر";
const SESSION_AR = {
	asia: "آسيا (هادئة عادةً)",
	london: "لندن",
	newyork: "نيويورك (الأقوى حركة عادةً)",
	late: "آخر اليوم (تهدأ الحركة عادةً)",
} as const;

/** The deep day as Telegram lines (HTML). */
export function deepDayLines(d: DeepDay): string[] {
	const lines = ["", "🗺 <b>خريطة اليوم</b>"];
	if (d.prevHigh !== null && d.prevLow !== null)
		lines.push(
			`• ${vs(d.price, d.prevHigh, "قمة أمس", true)}`,
			`• ${vs(d.price, d.prevLow, "قاع أمس", false)}`,
		);
	lines.push(`• ${vs(d.price, d.open, "افتتاح اليوم", false)}`);
	if (d.asiaHigh !== null && d.asiaLow !== null)
		lines.push(`• نطاق آسيا ${p2(d.asiaLow)}–${p2(d.asiaHigh)} (${p2(d.asiaHigh - d.asiaLow)}$)`);

	lines.push("", "📏 <b>كم تحرّك اليوم</b>");
	if (d.used !== null && d.adr !== null) {
		const pct = Math.round(d.used * 100);
		lines.push(
			`• ${p2(d.high - d.low)}$ من متوسط ${p2(d.adr)}$ يومياً: <b>${pct}%</b>${pct >= 80 ? " ⚠️ معظم الحركة المعتادة تمّت، فالمطاردة الآن أخطر" : ""}`,
		);
	}
	lines.push(`• أيام تحرّك فيها الذهب أكثر مما تحرّك اليوم حتى الآن: ${rateText(d.bigger)}`);

	lines.push("", `🕐 <b>الجلسة الآن: ${SESSION_AR[d.session]}</b>`);
	if (d.session === "asia")
		lines.push(
			`• بعد آسيا كُسرت قمتها في ${rateText(d.asiaUpLater)}`,
			`• وكُسر قاعها في ${rateText(d.asiaDownLater)}`,
		);
	else if (d.asiaBreak) {
		const b = d.asiaBreak;
		if (!b.up && !b.down) lines.push("• السعر ما زال داخل نطاق آسيا: لا كسر بعد.");
		if (b.up)
			lines.push(
				"• 🟢 كُسرت قمة آسيا اليوم.",
				`  ↳ أغلق اليوم فوقها في ${rateText(d.asiaUpHeld, HOLD, FAIL)}`,
			);
		if (b.down)
			lines.push(
				"• 🔴 كُسر قاع آسيا اليوم.",
				`  ↳ أغلق اليوم تحته في ${rateText(d.asiaDownHeld, HOLD, FAIL)}`,
			);
	}

	if (d.prevHigh !== null && d.prevLow !== null) {
		const prevHigh = d.prevHigh;
		const prevLow = d.prevLow;
		lines.push("", "🪤 <b>قمة أمس وقاعه</b>");
		if (d.high > prevHigh)
			lines.push(`• كُسرت قمة أمس. أغلق اليوم فوقها في ${rateText(d.prevUpHeld, HOLD, FAIL)}`);
		if (d.low < prevLow)
			lines.push(`• كُسر قاع أمس. أغلق اليوم تحته في ${rateText(d.prevDownHeld, HOLD, FAIL)}`);
		if (d.high <= prevHigh && d.low >= prevLow) lines.push("• اليوم داخل نطاق أمس حتى الآن.");
		if (d.sweep === "up")
			lines.push(
				"⚠️ <b>مصيدة سيولة محتملة</b>: كُسرت قمة أمس ثم عاد السعر تحتها. لا تشترِ متأخراً قبل أن يتأكد الاتجاه.",
			);
		if (d.sweep === "down")
			lines.push(
				"⚠️ <b>مصيدة سيولة محتملة</b>: كُسر قاع أمس ثم عاد السعر فوقه. لا تبع متأخراً قبل أن يتأكد الاتجاه.",
			);
	}
	lines.push(
		"",
		`<i>النسب من ${d.days} يوماً من شموع وسيطك، وتصف ما حدث في الماضي ولا تضمن اليوم. أوقات الجلسات تقريبية.</i>`,
	);
	return lines;
}
