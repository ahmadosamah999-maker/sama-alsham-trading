import Decimal from "decimal.js";
import { upcomingEvents } from "../analysis/news";
import { STRATEGY_STATUS } from "../analysis/params";
import * as fmt from "../app/format";
import { guardState } from "../app/risk-guard";
import type { Timeframe } from "../core/types";
import { type BrokerQuote, freshQuote, isQuoteFresh, spreadOf } from "../data/source";
import { AI_LABEL, type AiName } from "./ai";
import type { AskTf } from "./candle-analysis";
import { councilLine } from "./council";
import { dayText } from "./day-report";
import type { FeedStatus } from "./ingest";
import { boardText, checkText, lotOf, signalsText, whyText } from "./insights";
import { TF_AR } from "./labels";
import type { BotState } from "./runner";

/**
 * Telegram commands. Only the user's own chat is obeyed (checked by the caller).
 * Commands change display settings only: they can never trade or change the rules.
 */

export interface UserSettings {
	/** Account balance in USD as typed (exact decimal string), for lot sizes. */
	readonly balance: string | null;
	/** The last timeframe analysed, for the «🔍 التفاصيل الفنية» button. */
	readonly lastTf?: AskTf | undefined;
	/** false: 🧪 practice ideas are still recorded but not sent (/ideas toggles). */
	readonly ideas?: boolean | undefined;
	/** When the AI buttons were last used (UTC ms, last hour), to keep the keys from abuse. */
	readonly aiAt?: ReadonlyArray<number> | undefined;
}

/** At most this many AI requests (🤖 ✨ 👥) an hour, at least AI_GAP_MS apart. */
export const AI_PER_HOUR = 20;
export const AI_GAP_MS = 20_000;

/** The AI requests of the last hour plus this one, or why it must wait. */
export function aiAllowance(
	s: UserSettings,
	now: number,
): { readonly ok: true; readonly aiAt: number[] } | { readonly ok: false; readonly reply: string } {
	const recent = (s.aiAt ?? []).filter((t) => t <= now && now - t < 3_600_000);
	const last = recent.at(-1);
	if (last !== undefined && now - last < AI_GAP_MS)
		return {
			ok: false,
			reply: `⏳ طلب سابق ما زال قيد التنفيذ. أعد المحاولة بعد ${Math.ceil((AI_GAP_MS - (now - last)) / 1000)} ثانية.`,
		};
	if (recent.length >= AI_PER_HOUR)
		return {
			ok: false,
			reply: `⛔️ بلغت ${AI_PER_HOUR} طلباً للذكاء الاصطناعي في ساعة: حماية لمفتاحيك من الاستهلاك. يعود بعد ${Math.ceil((3_600_000 - (now - (recent[0] as number))) / 60_000)} دقيقة. التحليل العادي يعمل دائماً.`,
		};
	return { ok: true, aiAt: [...recent, now] };
}

export interface CommandContext {
	readonly state: BotState;
	readonly now: number;
	readonly quote: BrokerQuote | null;
	/** SamaFeed's last status report, if any. */
	readonly feed?: FeedStatus | null | undefined;
}

export interface CommandResult {
	readonly settings: UserSettings;
	readonly reply: string;
	/** Set when the reply needs the candles of this timeframe (read by the caller). */
	readonly analyze?: AskTf | undefined;
	/** With analyze: the technical details instead of the simple analysis. */
	readonly detail?: boolean | undefined;
	/** Set when an AI assistant should read all the timeframes (done by the caller). */
	readonly ai?: AiName | undefined;
	/** Set when the council should meet (done by the caller). */
	readonly council?: boolean | undefined;
	/** Which keyboard goes with the reply: the main one unless «☰ المزيد» was tapped. */
	readonly keyboard?: "main" | "more" | undefined;
}

/** The buttons that always stay under the chat (Telegram reply keyboard). */
export const BUTTONS = {
	"5m": "🕯 5 دقائق",
	"15m": "🕯 15 دقيقة",
	"30m": "🕯 30 دقيقة",
	"1h": "🕯 ساعة",
	"4h": "🕯 4 ساعات",
	"1d": "🕯 يوم",
	day: "📊 الذهب اليوم",
	price: "💰 السعر",
	calc: "🧮 الحاسبة",
	why: "🔍 لماذا لا إشارة؟",
	check: "🧭 افحص صفقتي",
	status: "🩺 الحالة",
	detail: "🔍 التفاصيل",
	signals: "🎯 الإشارات",
	market: "📈 حالة السوق",
	groq: "🤖 Groq",
	gemini: "✨ Gemini",
	council: "👥 المجلس",
	more: "☰ المزيد",
	back: "↩️ رجوع",
} as const;

/** Labels of older keyboards, still understood when tapped from an old message. */
const OLD_LABELS: Readonly<Record<string, string>> = { "🔍 التفاصيل الفنية": "/detail" };

const row = (...keys: Array<keyof typeof BUTTONS>) => keys.map((k) => ({ text: BUTTONS[k] }));

/** The main keyboard: six buttons, everything one needs every day. */
export const KEYBOARD = {
	keyboard: [row("5m", "15m", "1h"), row("detail", "council", "more")],
	resize_keyboard: true,
	is_persistent: true,
} as const;

/** «☰ المزيد»: the rest, and a way back. */
export const MORE_KEYBOARD = {
	keyboard: [
		row("4h", "1d", "day"),
		row("price", "signals", "status"),
		row("calc", "check", "groq", "gemini"),
		row("back"),
	],
	resize_keyboard: true,
	is_persistent: true,
} as const;

/** The bot's command menu (the "/" list in Telegram). */
export const MENU = [
	{ command: "scan", description: "الذهب اليوم: المستويات والاتجاه والمؤشرات" },
	{ command: "m5", description: "تحليل آخر شمعة 5 دقائق" },
	{ command: "m15", description: "تحليل آخر شمعة 15 دقيقة" },
	{ command: "m30", description: "تحليل آخر شمعة 30 دقيقة" },
	{ command: "h1", description: "تحليل آخر شمعة ساعة" },
	{ command: "h4", description: "تحليل آخر شمعة 4 ساعات" },
	{ command: "d1", description: "تحليل آخر شمعة يومية" },
	{ command: "price", description: "سعر الذهب الآن عند وسيطك" },
	{ command: "calc", description: "حاسبة اللوت والخسارة" },
	{ command: "signals", description: "إشارات اليوم، والموقوفة وسببها" },
	{ command: "council", description: "👥 مجلس سما: أربعة آراء وقرار واحد" },
	{ command: "groq", description: "🤖 مساعد Groq يحلل كل الفريمات" },
	{ command: "gemini", description: "✨ مساعد Gemini يحلل كل الفريمات" },
	{ command: "ideas", description: "تشغيل أو إيقاف الاقتراحات التجريبية 🧪" },
	{ command: "board", description: "لوحة أداء كل نوع من الإشارات" },
	{ command: "detail", description: "التفاصيل الفنية لآخر فريم طلبته" },
	{ command: "why", description: "لماذا لا توجد إشارة؟ الإشارات الموقوفة اليوم وسببها" },
	{ command: "check", description: "افحص صفقة تنوي دخولها" },
	{ command: "status", description: "حالة النظام" },
	{ command: "help", description: "كل الأوامر" },
] as const;

const SLASH_TF: Record<string, AskTf> = {
	"/m5": "5m",
	"/m15": "15m",
	"/m30": "30m",
	"/h1": "1h",
	"/h4": "4h",
	"/d1": "1d",
};

export const HELP = [
	"<b>أوامر سما الشام</b>",
	"/status — حالة السوق الآن على كل فريم، ولماذا لا توجد إشارة",
	"/price — سعر الذهب الآن عند وسيطك، والسبريد",
	"/scan — تحليل «الذهب اليوم» الآن: المستويات والاتجاه والمؤشرات والخلاصة",
	"/m5 /m15 /m30 /h1 /h4 /d1 — تحليل آخر شمعة مغلقة على الفريم (أو الأزرار أسفل المحادثة)",
	"/calc 3697 3712 10000 1 — حاسبة اللوت والخسارة (الدخول، الوقف، الرصيد، المخاطرة%)",
	"/balance 10000 — احفظ رصيدك لتستخدمه الحاسبة",
	"/signals — إشارات اليوم ونتائجها، والموقوفة وسببها",
	"/groq و /gemini — مساعدا ذكاء اصطناعي يكتبان تحليلاً لكل الفريمات (رأي غير مختبر)",
	"/council — مجلس سما: محلل الاتجاه واللحظة والاقتصاد ومدير المخاطر، والرئيس يكتب القرار",
	"/ideas — تشغيل أو إيقاف رسائل الاقتراحات التجريبية 🧪",
	"/board — لوحة أداء كل نوع: عدد الصفقات، متوسطها، وحكم الإيقاف",
	"/detail — التفاصيل الفنية (المؤشرات وقيمها) لآخر فريم طلبته",
	"/why — الإشارات التي أوقفها البرنامج اليوم، ولماذا",
	"/check شراء 3670 3660 3690 — افحص صفقة تنوي دخولها (الاتجاه، المستويات، الأخبار، العائد)",
	"/help — هذه القائمة",
	"",
	"<i>الأوامر تغيّر طريقة العرض فقط. النظام لا ينفذ صفقات أبداً.</i>",
].join("\n");

const TFS: ReadonlyArray<Timeframe> = ["5m", "15m", "1h"];

/** The broker's spread now, or a typical 0.35$ when no fresh quote has arrived. */
const spreadNow = (ctx: CommandContext) =>
	ctx.quote && isQuoteFresh(ctx.quote, ctx.now) ? Number(spreadOf(ctx.quote).toFixed(2)) : 0.35;

export function handleCommand(text: string, ctx: CommandContext): CommandResult {
	const s = ctx.state.settings;
	// The buttons send their label as text.
	text = OLD_LABELS[text.trim()] ?? text;
	const button = (Object.keys(BUTTONS) as Array<keyof typeof BUTTONS>).find(
		(k) => BUTTONS[k] === text.trim(),
	);
	// Older labels (a keyboard sent before) still work.
	if (button === "day" || button === "market") text = "/scan";
	else if (button === "signals") text = "/signals";
	else if (button === "detail") text = "/detail";
	else if (button === "groq") text = "/groq";
	else if (button === "gemini") text = "/gemini";
	else if (button === "council") text = "/council";
	else if (button === "price") text = "/price";
	else if (button === "calc") text = "/calc";
	else if (button === "why") text = "/why";
	else if (button === "check") text = "/check";
	else if (button === "status") text = "/status";
	else if (button === "more")
		return {
			settings: s,
			reply: "☰ <b>المزيد</b>: فريمات أكبر، السعر، الإشارات، الحالة، الحاسبة، والمساعدان.",
			keyboard: "more",
		};
	else if (button === "back")
		return { settings: s, reply: "↩️ القائمة الرئيسية.", keyboard: "main" };
	else if (button) return { settings: { ...s, lastTf: button }, reply: "", analyze: button };
	const [rawCmd = "", arg = ""] = text.trim().split(/\s+/);
	const cmd = rawCmd.toLowerCase().replace(/@.*$/, "");
	const keep = (reply: string): CommandResult => ({ settings: s, reply });

	const tf = SLASH_TF[cmd];
	if (tf) return { settings: { ...s, lastTf: tf }, reply: "", analyze: tf };
	switch (cmd) {
		case "/balance": {
			const v = arg.replace(",", ".");
			if (!/^\d+(\.\d+)?$/.test(v) || Number(v) <= 0 || Number(v) > 10_000_000) {
				return keep("اكتب رصيدك بالدولار هكذا: <code>/balance 1000</code>");
			}
			return {
				settings: { ...s, balance: v },
				reply: `✅ حُفظ الرصيد: <b>${v}$</b>\nتستخدمه الحاسبة: <code>/calc الدخول الوقف</code>`,
			};
		}
		case "/scan":
			return keep(
				ctx.state.day
					? dayText(ctx.state.day.report, ctx.state.day.notes, [
							...(ctx.state.day.deep ?? []),
							...(() => {
								const c = councilLine(ctx.state.aiVotes, ctx.now);
								return c.length ? ["", ...c] : [];
							})(),
						])
					: "لا يوجد تحليل لليوم بعد: يظهر بعد أول نصف ساعة من بيانات وسيطك.",
			);
		case "/calc":
			return keep(calcText(text.trim().split(/\s+/).slice(1), s.balance, spreadNow(ctx)));
		case "/why":
			return keep(whyText(ctx.state, ctx.now));
		case "/ideas": {
			const on = s.ideas === false;
			const { ideas: _old, ...rest } = s;
			return {
				settings: on ? rest : { ...rest, ideas: false },
				reply: on
					? "🧪 الاقتراحات التجريبية <b>تعمل</b>: ستصلك عند الحركات الواضحة، إلا قبل خبر قوي أو بعد صدمة. للإيقاف: /ideas"
					: "🧪 الاقتراحات التجريبية <b>موقوفة</b>: لن تصلك، لكنها تُسجَّل وتُقاس في التقرير الأسبوعي. للتشغيل: /ideas",
			};
		}
		case "/signals":
			return keep(signalsText(ctx.state, ctx.now));
		case "/council": {
			const allow = aiAllowance(s, ctx.now);
			if (!allow.ok) return keep(allow.reply);
			return {
				settings: { ...s, aiAt: allow.aiAt },
				reply:
					"⏳ 👥 مجلس سما يجتمع: محلل الاتجاه ومحلل اللحظة ومحلل الاقتصاد ومدير المخاطر، ثم الرئيس… يصلك قراره خلال نصف دقيقة.",
				council: true,
			};
		}
		case "/groq":
		case "/gemini": {
			const ai: AiName = cmd === "/groq" ? "groq" : "gemini";
			const allow = aiAllowance(s, ctx.now);
			if (!allow.ok) return keep(allow.reply);
			return {
				settings: { ...s, aiAt: allow.aiAt },
				reply: `⏳ ${AI_LABEL[ai]} يقرأ كل الفريمات من 5 دقائق إلى اليوم… يصلك تحليله خلال دقيقة.`,
				ai,
			};
		}
		case "/board":
			return keep(boardText(ctx.state));
		case "/detail":
			return { settings: s, reply: "", analyze: s.lastTf ?? "15m", detail: true };
		case "/check":
			return keep(checkText(text.trim().split(/\s+/).slice(1), ctx.state, ctx.now, spreadNow(ctx)));
		case "/offset":
			return keep("لم يعد هذا مطلوباً: الأسعار تأتي من وسيطك في MT4 مباشرة، بلا فرق.");
		case "/price":
			return keep(priceText(ctx.quote, ctx.now));
		case "/status":
			return keep(statusText(ctx.state, ctx.now, ctx.quote, ctx.feed ?? null));
		default:
			return keep(HELP);
	}
}

const CALC_HELP = [
	"🧮 <b>حاسبة اللوت والخسارة</b>",
	"اكتب: <code>/calc الدخول الوقف الرصيد المخاطرة%</code>",
	"مثال: <code>/calc 3697 3712 10000 1</code>",
	"الرصيد اختياري إذا حفظته بـ /balance. المخاطرة 1% إذا لم تكتبها، ولا تتجاوز 1%.",
].join("\n");

/** The calculator never sizes a trade above this share of the balance. */
export const CALC_MAX_RISK_PCT = 1;
/** Ounces per MT4 gold lot. */
const OZ_PER_LOT = 100;

/**
 * Lot size and money at risk for a trade the user plans, in exact decimals: the loss per
 * ounce is the stop distance PLUS the broker's spread (paid on the way in and out) and any
 * commission per lot, × 100 ounces per lot; the lot is rounded DOWN to 0.01 so the risk is
 * never more than asked, and the risk is capped at 1% of the balance.
 */
export function calcText(
	args: ReadonlyArray<string>,
	savedBalance: string | null,
	spread = 0.35,
	commissionPerLot = 0,
): string {
	const dec = (x: string | undefined) => {
		if (x === undefined) return null;
		try {
			const d = new Decimal(x.replace(",", "."));
			return d.isFinite() && d.gt(0) ? d : null;
		} catch {
			return null;
		}
	};
	const entry = dec(args[0]);
	const stop = dec(args[1]);
	const balance = dec(args[2] ?? savedBalance ?? undefined);
	const riskPct = args[3] === undefined ? new Decimal(CALC_MAX_RISK_PCT) : dec(args[3]);
	if (!entry || !stop || !balance || !riskPct || entry.eq(stop)) return CALC_HELP;
	if (riskPct.gt(CALC_MAX_RISK_PCT))
		return `⚠️ الحاسبة لا تتجاوز ${CALC_MAX_RISK_PCT}% من الرصيد في الصفقة الواحدة: صفقات متتالية بمخاطرة أكبر تمحو الحساب. اكتب مخاطرة بين 0.25 و${CALC_MAX_RISK_PCT}.`;
	const dist = entry.minus(stop).abs();
	const riskUsd = balance.times(riskPct).div(100);
	const { lots, perLot } = lotOf(entry, stop, riskUsd, spread, commissionPerLot);
	const long = stop.lt(entry);
	const at = (r: number) =>
		(long ? entry.plus(dist.times(r)) : entry.minus(dist.times(r))).toFixed(2);
	if (lots.lt(0.01))
		return `⚠️ الرصيد ${balance.toString()}$ بمخاطرة ${riskPct.toString()}% (${riskUsd.toFixed(2)}$) لا يكفي لأصغر حجم 0.01 لوت مع وقف يبعد ${dist.toFixed(2)}$ والسبريد. قرّب الوقف أو لا تدخل.`;
	const loss = lots.times(perLot);
	const gain = (r: number) =>
		lots.times(dist.times(r).minus(spread).times(OZ_PER_LOT)).minus(lots.times(commissionPerLot));
	return [
		`🧮 <b>${long ? "🟢 شراء" : "🔴 بيع"} · الدخول ${entry.toFixed(2)} · الوقف ${stop.toFixed(2)}</b>`,
		`الحجم: <b>${lots.toFixed(2)} لوت</b> (مخاطرة ${riskPct.toString()}% من ${balance.toString()}$)`,
		`الخسارة عند الوقف: <b>${loss.toFixed(2)}$</b> (مع السبريد ${spread.toFixed(2)}$)`,
		`الربح عند 1R (${at(1)}): +${gain(1).toFixed(2)}$`,
		`الربح عند 2R (${at(2)}): +${gain(2).toFixed(2)}$`,
		`<i>السبريد من وسيطك الآن${commissionPerLot ? ` والعمولة ${commissionPerLot}$ للوت` : ""}. الحد الأقصى للمخاطرة ${CALC_MAX_RISK_PCT}%.</i>`,
	].join("\n");
}

/** A duration in plain Arabic: seconds, minutes or hours. */
export function ago(ms: number): string {
	const s = Math.round(ms / 1000);
	if (s < 60) return `${s} ثانية`;
	const m = Math.round(s / 60);
	if (m < 60) return `${m} دقيقة`;
	return `${Math.floor(m / 60)} ساعة و${m % 60} دقيقة`;
}

/** A status from SamaFeed counts while it is less than 3 minutes old (it comes every minute). */
const STATUS_FRESH_MS = 3 * 60_000;

/** 🔒 The market has closed: the last price and when it opens again (Damascus time). */
export function marketClosedText(
	close: { readonly weekend: boolean; readonly reopensAt: number },
	price: number | null,
): string {
	const opens = new Intl.DateTimeFormat("ar-SY-u-nu-latn", {
		timeZone: "Asia/Damascus",
		weekday: "long",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).format(new Date(close.reopensAt));
	return [
		close.weekend
			? "🔒 <b>أغلق سوق الذهب لعطلة نهاية الأسبوع</b>"
			: "🔒 <b>أغلق سوق الذهب</b> (استراحة يومية لمدة ساعة)",
		...(price === null ? [] : [`آخر سعر: ${price.toFixed(2)}`]),
		`يفتح: ${opens} بتوقيت دمشق.`,
		"لا تحليل ولا إشارات حتى يفتح.",
	].join("\n");
}

/**
 * Why no price arrives, said plainly: from SamaFeed's own status when it still reports (MT4
 * open but not connected to the broker, or connected without new prices), else the three
 * usual causes of total silence.
 */
export function feedDownText(since: number, status: FeedStatus | null, now: number): string {
	const at = fmt.esc(fmt.clock(since));
	if (status && now - status.seenAt < STATUS_FRESH_MS)
		return status.connected
			? `⚪ <b>MT4 متصل لكن لا تصل أسعار جديدة</b> منذ ${at}\nSamaFeed يعمل. قد يكون الذهب متوقفاً عند وسيطك الآن، أو الرسم ليس رسم الذهب.`
			: `🔴 <b>MT4 مفتوح لكنه غير متصل بسيرفر الوسيط</b> منذ ${at}\nSamaFeed يعمل وينتظر. اضغط مؤشر الاتصال أسفل يمين MT4 واختر سيرفر الوسيط، أو أعد تسجيل الدخول من File ثم Login.`;
	return `🔴 <b>MT4 لا يرسل شيئاً</b> منذ ${at}\nالسبب أحد ثلاثة: MT4 مغلق، أو SamaFeed ليس على رسم الذهب، أو زر AutoTrading مطفأ (يجب أن يكون أخضر).\n📡 أزرار التحليل تعمل من مصدر احتياطي، والإشارات الحية متوقفة حتى يعود MT4.`;
}

export function feedLine(
	quote: BrokerQuote | null,
	now: number,
	status: FeedStatus | null = null,
): string {
	if (quote === null) return "🔴 لم تصل أي بيانات من وسيطك بعد: ثبّت برنامج SamaFeed في MT4.";
	const age = Math.max(0, now - quote.at);
	if (!isQuoteFresh(quote, now))
		return `${feedDownText(quote.at, status, now)}\n(آخر سعر قبل ${ago(age)})`;
	return `🟢 <b>MT4 متصل</b>: آخر سعر قبل ${ago(age)} (${fmt.esc(quote.symbol)})`;
}

export function priceText(quote: BrokerQuote | null, now: number): string {
	const q = freshQuote(quote, now);
	if (!q) return feedLine(quote, now);
	return [
		`<b>${fmt.esc(q.symbol)}</b> عند وسيطك`,
		`بيع (Bid): <code>${q.bid.toFixed(q.digits)}</code>`,
		`شراء (Ask): <code>${q.ask.toFixed(q.digits)}</code>`,
		`السبريد: ${spreadOf(q).toFixed(q.digits)}$`,
		`الوقت: ${fmt.esc(fmt.dateTimeSec(q.at))}`,
	].join("\n");
}

export function statusText(
	state: BotState,
	now: number,
	quote: BrokerQuote | null,
	feed: FeedStatus | null = null,
): string {
	const lines = ["<b>📊 حالة سما الشام الآن</b>", feedLine(quote, now, feed), ""];
	for (const tf of TFS) {
		const d = state.decisions[tf];
		if (!d) {
			lines.push(`• ${TF_AR[tf]}: لم يُحلَّل بعد`);
			continue;
		}
		const icon = d.kind === "signal" ? "🟢" : d.kind === "bad_data" ? "⚠️" : "⏳";
		lines.push(
			`${icon} <b>${TF_AR[tf]}</b> (${fmt.esc(fmt.dateTime(d.at + 1))}): ${fmt.esc(d.reason)}`,
		);
	}
	const open = state.journal.filter((e) => e.status === "open").length;
	const guard = guardState(state.journal, now);
	const events = upcomingEvents(now, 1);
	lines.push(
		"",
		`صفقات مفتوحة: ${open} · إشارات مسجلة: ${state.journal.length}`,
		guard.active ? `⛔️ الحماية: ${fmt.esc(guard.reason)}` : "الحماية: لا قيود.",
		events.length
			? `خبر قوي خلال 24 ساعة: ${events.map((e) => fmt.esc(e.title)).join("، ")}`
			: "لا أخبار قوية خلال 24 ساعة.",
		state.settings.balance === null
			? "الرصيد: غير مضبوط (/balance)"
			: `الرصيد: ${state.settings.balance}$`,
		state.settings.ideas === false
			? "🧪 الاقتراحات التجريبية: موقوفة (/ideas للتشغيل)"
			: "🧪 الاقتراحات التجريبية: تعمل (/ideas للإيقاف)",
		"⭐ 🟢 و🔥 تُقاس في الظل ولا تُرسل حتى تثبت؛ تصلك 🟡 فقط.",
	);
	if (!STRATEGY_STATUS.accepted)
		lines.push("", "<i>الإشارات تجريبية حتى تجتاز القواعد اختبارات الدستور.</i>");
	return lines.join("\n");
}

/** What the page may see: market data, signals and reports. No token, chat id or balance. */
export function publicView(
	state: BotState,
	now: number,
	updatedAt: string,
	quote: BrokerQuote | null,
) {
	return {
		version: 4,
		shockUntil: state.shockUntil,
		updatedAt,
		now,
		quote,
		decisions: state.decisions,
		reports: state.reports,
		lastBar: state.lastBar,
		journal: state.journal.slice(-100).map((e) => ({
			id: e.id,
			side: e.signal.side,
			strategy: e.signal.strategy,
			issuedAt: e.signal.issuedAt,
			expiresAt: e.signal.expiresAt,
			entryZone: e.signal.entryZone,
			stop: e.signal.stop,
			target: e.signal.target,
			status: e.status,
			r: e.r,
			tier: e.signal.tier ?? "green",
			grade: e.signal.grade ?? null,
			pattern: e.signal.pattern ?? null,
			why: (e.why ?? []).map((w) => w.text),
		})),
	};
}
