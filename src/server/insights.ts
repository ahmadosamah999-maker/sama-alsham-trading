import Decimal from "decimal.js";
import { upcomingEvents } from "../analysis/news";
import { PRACTICE_AR, type PracticeKind } from "../analysis/practice";
import * as fmt from "../app/format";
import type { JournalEntry } from "../app/journal";
import { guardState } from "../app/risk-guard";
import type { Timeframe } from "../core/types";
import { FAILURE_AR, topFailures } from "../learning/failure";
import { voteBoardLines } from "./ai";
import { filterBoardLines } from "./filters";
import { TF_AR } from "./labels";
import type { BotState } from "./runner";

/**
 * Three windows into the system for the user (all analysis only, never a trade):
 * why no signal was sent, a check of a trade they are planning, and the weekly record.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Syria keeps UTC+3 all year. */
const DAMASCUS = 3 * HOUR;

/** A signal the send gate held back: kept for a week, for /why and the weekly report. */
export interface HeldSignal {
	/** When the signal's candle closed (UTC ms). */
	readonly at: number;
	readonly tf: Timeframe;
	readonly side: "long" | "short";
	readonly tier: "green" | "yellow" | "hot";
	readonly price: number;
	/** The gate's reason, as logged. */
	readonly why: string;
}

export const HELD_KEEP_MS = 7 * DAY;
export const MAX_HELD = 300;

export function parseHeld(raw: unknown): HeldSignal[] {
	if (!Array.isArray(raw)) return [];
	const tfs = new Set(["5m", "15m", "30m", "1h", "4h", "1d"]);
	return raw.filter(
		(h): h is HeldSignal =>
			typeof h === "object" &&
			h !== null &&
			typeof h.at === "number" &&
			tfs.has(h.tf) &&
			(h.side === "long" || h.side === "short") &&
			(h.tier === "green" || h.tier === "yellow" || h.tier === "hot") &&
			typeof h.price === "number" &&
			typeof h.why === "string",
	);
}

/** Adds held signals, drops those older than a week, and keeps the list bounded. */
export function keepHeld(
	held: ReadonlyArray<HeldSignal>,
	added: ReadonlyArray<HeldSignal>,
	now: number,
): HeldSignal[] {
	return [...held, ...added].filter((h) => h.at >= now - HELD_KEEP_MS).slice(-MAX_HELD);
}

/** The gate's reason in plain Arabic. */
export function heldReasonAr(why: string): string {
	if (why.startsWith("grade")) return "الأدلة لصالحها غير كافية (درجة ضعيفة)";
	if (why === "market closing or closed") return "السوق يغلق أو في استراحته اليومية";
	if (why.startsWith("news ")) return `خبر قوي قريب: ${why.slice(5)}`;
	if (why === "shock") return "حركة مفاجئة قبل قليل: توقف مؤقت";
	if (why === "shadow") return "تُقاس في الظل: هذا النوع لم يثبت ربحه بعد";
	if (why === "daily" || why === "weekly" || why === "drawdown") return "حماية الحساب من الخسائر";
	return why;
}

const SIDE_AR = { long: "🟢 شراء", short: "🔴 بيع" } as const;
const TIER_AR = { green: "القواعد الأصلية", yellow: "نمط", hot: "مستويات اليوم" } as const;

/** Start of today in Damascus, as UTC ms. */
const damascusDayStart = (now: number) => now - ((now + DAMASCUS) % DAY);

/** /why: the signals held back today and why, or what each timeframe is waiting for. */
export function whyText(state: BotState, now: number): string {
	const today = state.held.filter((h) => h.at >= damascusDayStart(now)).reverse();
	const lines = ["🔍 <b>لماذا لا توجد إشارة؟</b>", ""];
	if (today.length) {
		lines.push(`وجد البرنامج اليوم ${today.length} إشارة مرشحة وأوقفها:`);
		for (const h of today.slice(0, 10))
			lines.push(
				`• ${fmt.esc(fmt.clock(h.at))} · ${TF_AR[h.tf]} · ${SIDE_AR[h.side]} عند ${h.price.toFixed(2)} (${TIER_AR[h.tier]})`,
				`  ↳ ${fmt.esc(heldReasonAr(h.why))}`,
			);
		if (today.length > 10) lines.push(`… و${today.length - 10} غيرها.`);
	} else {
		lines.push("لم يجد البرنامج اليوم أي إشارة مرشحة: السوق لم يعطِ إعداداً مناسباً بعد.");
	}
	const waiting = (["15m", "1h"] as const)
		.map((tf) =>
			state.decisions[tf] ? `• ${TF_AR[tf]}: ${fmt.esc(state.decisions[tf].reason)}` : "",
		)
		.filter(Boolean);
	if (waiting.length) lines.push("", "<b>آخر قراءة للقواعد</b>", ...waiting);
	lines.push(
		"",
		"<i>البرنامج يوقف أي إشارة لا يغطي ربحها السبريد من أسوأ سعر دخول، أو وقفها قريب جداً، أو قبل خبر قوي. هذا مقصود: إشارة أقل أفضل من إشارة خاسرة.</i>",
	);
	return lines.join("\n");
}

/** Lot size for a risk in USD: rounded DOWN to 0.01, with the spread and commission per lot. */
export function lotOf(
	entry: Decimal,
	stop: Decimal,
	riskUsd: Decimal,
	spread: number,
	commissionPerLot = 0,
): { lots: Decimal; perLot: Decimal } {
	const perLot = entry.minus(stop).abs().plus(spread).times(100).plus(commissionPerLot);
	return { lots: riskUsd.div(perLot).times(100).floor().div(100), perLot };
}

export const CHECK_HELP = [
	"🧭 <b>افحص صفقتك قبل الدخول</b>",
	"اكتب: <code>/check شراء الدخول الوقف الهدف</code>",
	"مثال: <code>/check شراء 3670 3660 3690</code>",
	"أو: <code>/check بيع 3670 3680</code> (الهدف اختياري)",
	"<i>تحليل فقط: البرنامج لا ينفذ صفقات.</i>",
].join("\n");

/**
 * /check: the planned trade against today's analysis: the day's direction, the nearest level
 * in the way, news, the account guard, the stop's distance and reward/risk after the spread.
 */
export function checkText(
	args: ReadonlyArray<string>,
	state: BotState,
	now: number,
	spread: number,
): string {
	const sideWord = (args[0] ?? "").toLowerCase();
	const side = ["شراء", "buy", "long"].includes(sideWord)
		? "long"
		: ["بيع", "sell", "short"].includes(sideWord)
			? "short"
			: null;
	const num = (x: string | undefined) => {
		const v = Number((x ?? "").replace(",", "."));
		return Number.isFinite(v) && v > 0 ? v : null;
	};
	const entry = num(args[1]);
	const stop = num(args[2]);
	const target = args[3] === undefined ? null : num(args[3]);
	if (!side || entry === null || stop === null || (args[3] !== undefined && target === null))
		return CHECK_HELP;
	const long = side === "long";
	if (long ? stop >= entry : stop <= entry)
		return `⚠️ الوقف في الجهة الخطأ: في ${long ? "الشراء يكون الوقف تحت الدخول" : "البيع يكون الوقف فوق الدخول"}.`;
	if (target !== null && (long ? target <= entry : target >= entry))
		return `⚠️ الهدف في الجهة الخطأ: في ${long ? "الشراء يكون الهدف فوق الدخول" : "البيع يكون الهدف تحت الدخول"}.`;

	const risk = Math.abs(entry - stop);
	const lines = [
		`🧭 <b>فحص صفقتك: ${SIDE_AR[side]} ${entry.toFixed(2)} · الوقف ${stop.toFixed(2)}${target === null ? "" : ` · الهدف ${target.toFixed(2)}`}</b>`,
		"",
	];
	const good: string[] = [];
	const bad: string[] = [];
	const day = state.day && now - state.day.report.at < 2 * HOUR ? state.day.report : null;
	if (!day) {
		bad.push("لا يوجد تحليل حديث لليوم: تأكد أن MT4 يعمل.");
	} else {
		const p = day.price;
		const away = Math.abs(entry - p);
		if (away > 2 * risk)
			lines.push(
				`ℹ️ الدخول يبعد ${away.toFixed(2)}$ عن السعر الآن (${p.toFixed(2)}): هذا أمر معلّق.`,
			);
		const want = long ? "up" : "down";
		if (day.bias === want) good.push(`مع اتجاه اليوم (${long ? "صاعد" : "هابط"}).`);
		else if (day.bias === "flat") lines.push("⚪ اتجاه اليوم غير واضح.");
		else bad.push(`ضد اتجاه اليوم (${day.bias === "up" ? "صاعد" : "هابط"}).`);
		const agree = day.readings.filter((r) => r.dir === want).length;
		lines.push(`الفريمات معك: ${agree} من ${day.readings.length}.`);
		const levels = (long ? day.resistances : day.supports).filter((l) =>
			long ? l > entry : l < entry,
		);
		const next = levels[0];
		if (next === undefined) good.push("لا مستوى قريب من مستويات اليوم يعيق الصفقة.");
		else {
			const inR = Math.abs(next - entry) / risk;
			const msg = `أقرب ${long ? "مقاومة" : "دعم"} ${next.toFixed(2)}، على بُعد ${inR.toFixed(1)}R.`;
			if (inR < 1) bad.push(`${msg} قريب جداً: قد يرتد السعر قبل أن تربح ما تخاطر به.`);
			else if (target !== null && (long ? next < target : next > target))
				lines.push(`⚪ ${msg} يقع قبل هدفك.`);
			else good.push(msg);
		}
	}
	if (risk < 3 * spread)
		bad.push(`الوقف قريب جداً: ${risk.toFixed(2)}$ أقل من 3 أضعاف السبريد (${spread.toFixed(2)}$).`);
	if (target !== null) {
		const rr = (Math.abs(target - entry) - spread) / (risk + spread);
		const be = rr > 0 ? 1 / (1 + rr) : 1;
		const msg = `العائد إلى المخاطرة بعد السبريد ${rr.toFixed(2)}:1، وتحتاج أن تنجح ${Math.round(be * 100)}% من مثلها لتتعادل.`;
		if (rr < 1) bad.push(msg);
		else good.push(msg);
	}
	const soon = upcomingEvents(now, 1).filter((e) => e.at - now <= 2 * HOUR);
	if (soon.length)
		bad.push(
			`خبر قوي خلال ساعتين: ${soon.map((e) => `${e.title} (${fmt.clock(e.at)})`).join("، ")}.`,
		);
	const guard = guardState(state.journal, now);
	if (guard.active) bad.push(`حماية الحساب: ${guard.reason}`);

	lines.push(...good.map((g) => `✅ ${fmt.esc(g)}`), ...bad.map((b) => `❌ ${fmt.esc(b)}`));
	const balance = state.settings.balance;
	if (balance !== null) {
		const riskUsd = new Decimal(balance).times(0.01);
		const { lots, perLot } = lotOf(new Decimal(entry), new Decimal(stop), riskUsd, spread);
		lines.push(
			"",
			lots.lt(0.01)
				? `🧮 رصيدك ${balance}$ لا يكفي لأصغر حجم 0.01 لوت بمخاطرة 1% مع هذا الوقف.`
				: `🧮 الحجم لمخاطرة 1% من ${balance}$: <b>${lots.toFixed(2)} لوت</b> (الخسارة عند الوقف ${lots.times(perLot).toFixed(2)}$)`,
		);
	} else lines.push("", "🧮 احفظ رصيدك بـ <code>/balance 1000</code> ليظهر حجم اللوت.");
	const verdict =
		bad.length === 0
			? "🟢 لا موانع واضحة في التحليل."
			: bad.length === 1
				? "⚪ صفقة ممكنة مع تحفّظ: انتبه للنقطة المعلّمة ❌."
				: "🔴 صفقة ضعيفة: أكثر من سبب ضدها.";
	lines.push("", `<b>الخلاصة: ${verdict}</b>`, "<i>تحليل فقط، ليس توصية. القرار لك.</i>");
	return lines.join("\n");
}

/** The weekly report goes out on Saturday from 10:00 Damascus, once per week. */
export function weeklyDue(now: number): string | null {
	const local = new Date(now + DAMASCUS);
	if (local.getUTCDay() !== 6 || local.getUTCHours() < 10) return null;
	return `week:${local.toISOString().slice(0, 10)}`;
}

const settled = (e: JournalEntry) =>
	e.status === "win" || e.status === "loss" || e.status === "expired";

/** The week's record: what was sent, how it ended, and what the gate held back. */
export function weeklyReport(state: BotState, now: number): string {
	const from = now - 7 * DAY;
	const week = state.journal.filter((e) => e.signal.issuedAt + 1 >= from);
	const done = week.filter(settled);
	const line = (label: string, list: ReadonlyArray<JournalEntry>) => {
		const d = list.filter(settled);
		if (!list.length) return `${label}: لا إشارات`;
		const wins = d.filter((e) => (e.r ?? 0) > 0).length;
		const total = d.reduce((s, e) => s + (e.r ?? 0), 0);
		const open = list.filter((e) => e.status === "open").length;
		return `${label}: ${list.length} إشارة · أُغلقت ${d.length}${d.length ? ` · ربحت ${wins} · المجموع ${fmt.r(total)}` : ""}${open ? ` · مفتوحة ${open}` : ""}`;
	};
	const tier = (t: "green" | "yellow" | "hot") =>
		week.filter((e) => (e.signal.tier ?? "green") === t);
	const sum = done.reduce((s, e) => s + (e.r ?? 0), 0);
	const held = state.held.filter((h) => h.at >= from);
	const reasons = new Map<string, number>();
	for (const h of held) {
		const k = heldReasonAr(h.why).replace(/:.*$/, "");
		reasons.set(k, (reasons.get(k) ?? 0) + 1);
	}
	const top = topFailures(week, 2);
	const shadowDone = state.shadow.filter((e) => e.signal.issuedAt + 1 >= from && settled(e));
	const shadowSum = shadowDone.reduce((s, e) => s + (e.r ?? 0), 0);
	const shadowWins = shadowDone.filter((e) => (e.r ?? 0) > 0).length;
	const all = state.journal.filter(settled);
	const allSum = all.reduce((s, e) => s + (e.r ?? 0), 0);
	return [
		"📒 <b>تقرير الأسبوع</b>",
		"",
		`أرسل البرنامج ${week.length} إشارة، وأُغلقت ${done.length}.`,
		done.length
			? `النتيجة: <b>${fmt.r(sum)}</b> (≈ ${(sum * 0.5).toFixed(2)}% من الحساب بمخاطرة 0.5% للصفقة).`
			: "لا نتائج مغلقة هذا الأسبوع.",
		"",
		line("⭐ القواعد الأصلية", tier("green")),
		line("🔸 الأنماط", tier("yellow")),
		line("🔥 مستويات اليوم", tier("hot")),
		...(top.length
			? [
					"",
					"<b>أكثر أسباب الخسارة</b>",
					...top.map(
						(t) => `• ${FAILURE_AR[t.key as keyof typeof FAILURE_AR] ?? t.key} (${t.count})`,
					),
				]
			: []),
		"",
		held.length
			? `أوقفت البوابة ${held.length} إشارة مرشحة: ${[...reasons].map(([k, n]) => `${fmt.esc(k)} (${n})`).join("، ")}.`
			: "لم توقف البوابة أي إشارة هذا الأسبوع.",
		shadowDone.length
			? `👻 لو أُرسلت الموقوفة: ${shadowDone.length} صفقة أُغلقت · ربحت ${shadowWins} · المجموع ${fmt.r(shadowSum)} (${shadowSum < 0 ? "البوابة حمتك" : "البوابة فوّتت ربحاً"}).`
			: "👻 لا نتائج بعد للإشارات الموقوفة.",
		"",
		"<b>الاقتراحات التجريبية</b>",
		...ideaLines(state.ideas, from),
		"",
		all.length
			? `منذ البداية: ${all.length} صفقة مغلقة · المجموع ${fmt.r(allSum)}.`
			: "منذ البداية: لا صفقات مغلقة بعد.",
		"",
		boardText(state),
		"<i>نحتاج عشرات الصفقات قبل أي حكم: أسبوع واحد لا يثبت شيئاً.</i>",
	].join("\n");
}

/** The title of the next high-impact event within `ms`, or null. */
export function newsWithin(now: number, ms: number): string | null {
	return upcomingEvents(now, 1).find((v) => v.at - now <= ms)?.title ?? null;
}

const ideaKind = (e: JournalEntry): PracticeKind =>
	e.signal.strategyVersion === "practice-extreme" ? "extreme" : "move";

/** 🧪 A practice idea: an untested suggestion, said plainly, with the loss per 0.01 lot. */
export function ideaText(e: JournalEntry, newsSoon: string | null): string {
	const s = e.signal;
	const long = s.side === "long";
	const [from = "", move = ""] = e.note.split("|");
	const kind = ideaKind(e);
	const why =
		kind === "move"
			? `الذهب ${long ? "صعد" : "نزل"} ${move}$ خلال ساعة (${from} ← ${s.reference.toFixed(2)})، والشمعة أغلقت مع الحركة.`
			: `لمس ${long ? "قاع" : "قمة"} اليوم (${from}) ثم ارتد بذيل واضح.`;
	const risk = Math.abs(s.reference - s.stop);
	const spread = e.costs ? 2 * e.costs.slippage : 0.35;
	return [
		`🧪 <b>اقتراح تجريبي: ${long ? "🟢 شراء" : "🔴 بيع"}</b> · ${PRACTICE_AR[kind]}`,
		why,
		"",
		`الدخول قرب <code>${s.reference.toFixed(2)}</code>`,
		`الوقف <code>${s.stop.toFixed(2)}</code> (${risk.toFixed(2)}$) · الهدف <code>${s.target.toFixed(2)}</code>`,
		`لكل 0.01 لوت: خسارة ≈ ${(risk + spread).toFixed(2)}$ عند الوقف، وربح ≈ ${(Math.abs(s.target - s.reference) - spread).toFixed(2)}$ عند الهدف.`,
		`⏳ صالح للدخول حتى ${fmt.esc(fmt.clock(s.expiresAt))}، والمدة القصوى ساعتان.`,
		`🚫 يُلغى إذا فتحت الشمعة التالية بعيداً عن الدخول، والفكرة خاطئة إذا لمس السعر ${s.stop.toFixed(2)}.`,
		...(newsSoon ? [`⚠️ خبر قوي قريب: ${fmt.esc(newsSoon)}`] : []),
		"",
		"<i>للتجربة فقط: فكرة بسيطة غير مختبرة، وليست توصية. سأخبرك بنتيجتها.</i>",
	].join("\n");
}

/** The result of a practice idea, in USD per 0.01 lot (fill prices include the spread). */
export function ideaResultText(e: JournalEntry): string {
	const s = e.signal;
	const head = `🧪 نتيجة الاقتراح التجريبي (${s.side === "long" ? "شراء" : "بيع"} ${s.reference.toFixed(2)})`;
	if (e.status === "cancelled" || !e.fill)
		return `${head}\n⚪ لم يُدخل: افتتح السعر بعيداً عن منطقة الدخول.`;
	const usd = (e.fill.exitPrice - e.fill.entryPrice) * (s.side === "long" ? 1 : -1);
	const icon =
		e.status === "win" ? "✅ وصل الهدف" : e.status === "loss" ? "❌ ضرب الوقف" : "⏱ انتهت المدة";
	return [
		head,
		`${icon}: ${usd >= 0 ? "+" : ""}${usd.toFixed(2)}$ لكل 0.01 لوت (${fmt.r(e.r ?? 0)})`,
		`الدخول ${e.fill.entryPrice.toFixed(2)} · الخروج ${e.fill.exitPrice.toFixed(2)}`,
	].join("\n");
}

/** Weekly lines for the practice ideas, per kind. */
export function ideaLines(ideas: ReadonlyArray<JournalEntry>, from: number): string[] {
	const week = ideas.filter((e) => e.signal.issuedAt + 1 >= from);
	if (!week.length) return ["🧪 لا اقتراحات تجريبية هذا الأسبوع."];
	return (["move", "extreme"] as const).map((k) => {
		const list = week.filter((e) => ideaKind(e) === k);
		const done = list.filter(settled);
		const wins = done.filter((e) => (e.r ?? 0) > 0).length;
		const usd = done.reduce(
			(sum, e) =>
				sum +
				(e.fill ? (e.fill.exitPrice - e.fill.entryPrice) * (e.signal.side === "long" ? 1 : -1) : 0),
			0,
		);
		return done.length
			? `🧪 ${PRACTICE_AR[k]}: ${done.length} صفقة · ربحت ${wins} (${Math.round((100 * wins) / done.length)}%) · ${usd >= 0 ? "+" : ""}${usd.toFixed(2)}$ لكل 0.01 لوت`
			: `🧪 ${PRACTICE_AR[k]}: لا نتائج بعد`;
	});
}

const STATUS_ICON = {
	open: "⏳ مفتوحة",
	win: "✅ ربحت",
	loss: "❌ خسرت",
	expired: "⏱ انتهت المدة",
	cancelled: "⚪ لم تُدخل",
} as const;

/** 🎯 Today's signals and practice ideas with their outcome, then what the gate held. */
export function signalsText(state: BotState, now: number): string {
	const start = damascusDayStart(now);
	const row = (e: JournalEntry, tag: string) =>
		`• ${fmt.esc(fmt.clock(e.signal.issuedAt + 1))} · ${tag} ${SIDE_AR[e.signal.side]} ${e.signal.reference.toFixed(2)} → ${STATUS_ICON[e.status]}${e.r === null || e.status === "open" ? "" : ` (${fmt.r(e.r)})`}`;
	const sent = state.journal.filter((e) => e.signal.issuedAt + 1 >= start);
	const ideas = state.ideas.filter((e) => e.signal.issuedAt + 1 >= start);
	return [
		"🎯 <b>إشارات اليوم</b>",
		...(sent.length ? sent.map((e) => row(e, "")) : ["لا إشارات رسمية اليوم."]),
		"",
		"🧪 <b>الاقتراحات التجريبية اليوم</b>",
		...(ideas.length ? ideas.map((e) => row(e, "🧪")) : ["لا اقتراحات تجريبية اليوم."]),
		"",
		whyText(state, now),
		"",
		"📋 أداء كل نوع على المدى الطويل: /board",
	].join("\n");
}

/** The numbers of one family of signals, from its settled trades (R after costs). */
export interface FamilyStats {
	readonly n: number;
	readonly mean: number;
	/** 95% interval of the mean (normal approximation), null below 2 trades. */
	readonly ci: readonly [number, number] | null;
	readonly pf: number | null;
	/** Deepest fall of the running sum, in R. */
	readonly maxDD: number;
}

export function familyStats(entries: ReadonlyArray<JournalEntry>): FamilyStats {
	const rs = entries
		.filter((e) => settled(e) && e.r !== null)
		.sort((a, b) => a.signal.issuedAt - b.signal.issuedAt)
		.map((e) => e.r as number);
	const n = rs.length;
	const mean = n ? rs.reduce((s, r) => s + r, 0) / n : 0;
	const sd = n > 1 ? Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1)) : 0;
	const half = n > 1 ? (1.96 * sd) / Math.sqrt(n) : 0;
	const gain = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0);
	const loss = -rs.filter((r) => r < 0).reduce((s, r) => s + r, 0);
	let sum = 0;
	let peak = 0;
	let maxDD = 0;
	for (const r of rs) {
		sum += r;
		peak = Math.max(peak, sum);
		maxDD = Math.max(maxDD, peak - sum);
	}
	return {
		n,
		mean,
		ci: n > 1 ? [mean - half, mean + half] : null,
		pf: loss > 0 ? gain / loss : null,
		maxDD,
	};
}

/**
 * The kill rule, written before any result (review 2026-12-17, docs/DECISIONS.md 4.13):
 * below 30 trades nothing is said; a family whose 95% interval is all below zero, or still
 * negative after 200 trades, is stopped for good (a change of its rules is a NEW family);
 * one with 300 trades and its interval all above zero may be proposed for sending.
 */
export function verdict(s: FamilyStats): string {
	if (s.n < 30) return "⏳ عينة قليلة";
	if ((s.ci !== null && s.ci[1] < 0) || (s.n >= 200 && s.mean < 0)) return "❌ يُقترح إيقافه نهائياً";
	if (s.n >= 300 && s.ci !== null && s.ci[0] > 0) return "✅ مرشّح للإرسال (بقرارك)";
	return "🔄 قيد القياس";
}

const tierOf = (e: JournalEntry) => e.signal.tier ?? "green";

/** Every family of the system: sent, measured in the shadow, and the practice ideas. */
export function families(
	state: BotState,
): ReadonlyArray<readonly [string, ReadonlyArray<JournalEntry>]> {
	const passed = state.shadow.filter((e) => e.note === "shadow");
	const held = state.shadow.filter((e) => e.note !== "shadow");
	return [
		["📨 🟡 الأنماط المرسلة", state.journal.filter((e) => tierOf(e) === "yellow")],
		["📨 🟢🔥 أُرسلت قبل الظل", state.journal.filter((e) => tierOf(e) !== "yellow")],
		["👻 🟢 القواعد الأصلية (ظل)", passed.filter((e) => tierOf(e) === "green")],
		["👻 🔥 مستويات اليوم (ظل)", passed.filter((e) => tierOf(e) === "hot")],
		["🚫 ما أوقفته البوابة", held],
		["🧪 حركة قوية", state.ideas.filter((e) => ideaKind(e) === "move")],
		["🧪 ارتداد من طرف اليوم", state.ideas.filter((e) => ideaKind(e) === "extreme")],
	];
}

const sR = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;

/** 📋 /board: one line per family with its numbers and the kill-rule verdict. */
export function boardText(state: BotState): string {
	const lines = ["📋 <b>لوحة أداء الإشارات</b> (الصفقات المغلقة، بعد السبريد)", ""];
	for (const [name, list] of families(state)) {
		const s = familyStats(list);
		if (s.n === 0) {
			lines.push(`${name}: لا صفقات مغلقة بعد`);
			continue;
		}
		lines.push(
			`<b>${name}</b>: ${s.n} صفقة · متوسط ${sR(s.mean)}${s.ci ? ` (بين ${sR(s.ci[0])} و${sR(s.ci[1])})` : ""} · PF ${s.pf === null ? "—" : s.pf.toFixed(2)} · أسوأ تراجع ${s.maxDD.toFixed(1)}R`,
			`↳ ${verdict(s)}`,
		);
	}
	lines.push(...filterBoardLines([...state.journal, ...state.shadow]));
	lines.push(...voteBoardLines(state.aiVotes));
	lines.push(
		"",
		"<i>القاعدة مكتوبة مسبقاً: أقل من 30 صفقة لا حكم. نوع يبقى خاسراً بعد 200 صفقة، أو مجاله كله تحت الصفر، يتوقف نهائياً. نوع يتجاوز 300 صفقة ومجاله كله فوق الصفر يُقترح للإرسال، والقرار لك.</i>",
	);
	return lines.join("\n");
}
