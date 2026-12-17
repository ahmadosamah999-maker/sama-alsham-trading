import { z } from "zod";
import type { Signal } from "../analysis/decide";
import { STRATEGY_STATUS } from "../analysis/params";

/**
 * Sends signals to the user's own Telegram bot. The token never leaves the phone except in
 * requests to api.telegram.org; it is not in the code, the repository or any server.
 */

export const TELEGRAM_STORAGE_KEY = "sama.telegram.v1";
const API = "https://api.telegram.org";

export interface TelegramSettings {
	readonly token: string;
	readonly chatId: string;
	readonly enabled: boolean;
	/** Ids of signals already sent, so a signal is never sent twice. */
	readonly sent: ReadonlyArray<string>;
}

export const EMPTY_TELEGRAM: TelegramSettings = { token: "", chatId: "", enabled: false, sent: [] };

/** BotFather tokens look like 123456789:AA... (digits, colon, 35 url-safe characters). */
export function isValidToken(token: string): boolean {
	return /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token.trim());
}

export function isValidChatId(id: string): boolean {
	return /^-?\d{3,}$/.test(id.trim()) || /^@[A-Za-z0-9_]{5,}$/.test(id.trim());
}

const schema = z.object({
	token: z.string(),
	chatId: z.string(),
	enabled: z.boolean(),
	sent: z.array(z.string()),
});

export function parseTelegram(text: string | null): TelegramSettings {
	if (text === null) return EMPTY_TELEGRAM;
	try {
		const p = schema.safeParse(JSON.parse(text));
		return p.success ? p.data : EMPTY_TELEGRAM;
	} catch {
		return EMPTY_TELEGRAM;
	}
}

/** Keeps the dedupe list short. */
export function markSent(s: TelegramSettings, id: string): TelegramSettings {
	return { ...s, sent: [...s.sent.filter((x) => x !== id), id].slice(-200) };
}

const escapeHtml = (t: string) =>
	t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export interface SignalMessageInput {
	readonly signal: Signal;
	readonly timeframe: string;
	readonly strategy: string;
	/** Levels already moved to the user's platform prices and rounded. */
	readonly zone: readonly [string, string];
	readonly stop: string;
	readonly target: string;
	readonly platform: string;
	readonly issued: string;
	readonly expires: string;
	/** Optional position-size line (lots for the user's balance). */
	readonly size?: string;
	/** When the message actually left the server, to the second. */
	readonly sent?: string;
	/** Reward/risk from the worst entry after the spread (analysis/quality). */
	readonly effectiveRR?: number;
	/** Market context at the signal (bias, session, volatility, levels), one line each. */
	readonly context?: ReadonlyArray<string>;
}

const TIER_AR = {
	green: "⭐ القواعد الأصلية",
	yellow: "🔸 نمط فني",
	hot: "🔥 من مستويات اليوم (لم يُختبر)",
} as const;
const GRADE_AR = { A: "A قوية", B: "B جيدة", C: "C ضعيفة" } as const;

/** Win rate needed to break even at this reward/risk (before costs). */
export const breakEven = (rr: number) => 1 / (1 + rr);

/**
 * The signal as a Telegram message (HTML). What to do comes first, in plain words, so the
 * notification preview alone says it: buy or sell, where, stop, target, the estimated chance.
 * The why follows in short lines; the technical details sit in a folded quote.
 */
export function signalMessage(m: SignalMessageInput): string {
	const s = m.signal;
	const buy = s.side === "long";
	// The breakout rules failed 3 of their tests: said plainly where its family is named.
	const family =
		s.strategy === "breakout" ? "🔸 اختراق (سقط في 3 فحوص)" : s.tier ? TIER_AR[s.tier] : "";
	const pros = (s.factors ?? []).filter((f) => f.weight > 0);
	const cons = (s.factors ?? []).filter((f) => f.weight < 0);
	const notes = (s.factors ?? []).filter((f) => f.weight === 0);
	// What the signal is really worth: from the worst entry, after the spread.
	const rr = m.effectiveRR ?? s.rr;
	// The record as the average result per trade and its sample, not a "chance of success":
	// a win rate alone says nothing without the size of wins and losses (review 2026-12-17).
	const odds =
		s.odds?.r !== undefined
			? `📊 سجل هذا النوع: متوسط الصفقة <b>${s.odds.r >= 0 ? "+" : ""}${s.odds.r.toFixed(2)}R</b> على ${s.odds.n} صفقة${s.odds.n < 300 ? " (عينة صغيرة: لا تثبت شيئاً بعد)" : ""}${s.odds.r < 0 ? " · ⚠️ خاسر في الاختبار" : ""}`
			: s.odds
				? `📊 سجل هذا النوع: ${s.odds.n} صفقة سابقة، بلا متوسط محسوب`
				: `📊 سجل هذا النوع: لا يوجد بعد (التعادل يحتاج ${Math.round(breakEven(rr) * 100)}% صفقات رابحة)`;
	const details = [
		`${escapeHtml(s.pattern ?? m.strategy)} · فريم ${escapeHtml(m.timeframe)}`,
		`العائد/المخاطرة 1:${s.rr.toFixed(2)} من سعر الإشارة · 1:${rr.toFixed(2)} من أسوأ دخول بعد السبريد`,
		...s.reasons.map((r) => `• ${escapeHtml(r)}`),
		...notes.map((f) => `• ${escapeHtml(f.text)}`),
		...(m.context ?? []).map((c) => escapeHtml(c)),
		`الأسعار: ${escapeHtml(m.platform)}`,
		`أُغلقت شمعة الإشارة: ${escapeHtml(m.issued)}`,
		...(m.sent ? [`أُرسلت: ${escapeHtml(m.sent)}`] : []),
		"تُلغى إذا فتحت الشمعة التالية خارج منطقة الدخول.",
	];
	return [
		// Calm, honest wording: every family is experimental until it passes the tests.
		`🧪 <b>إشارة تجريبية: ${buy ? "🟢 شراء" : "🔴 بيع"} الذهب</b>`,
		[
			s.tier ? TIER_AR[s.tier] : "",
			s.grade ? `الدرجة ${GRADE_AR[s.grade]}` : "",
			`فريم ${escapeHtml(m.timeframe)}`,
		]
			.filter(Boolean)
			.join(" · "),
		"",
		`منطقة الدخول: <code>${escapeHtml(m.zone[0])}</code> – <code>${escapeHtml(m.zone[1])}</code>`,
		`🛑 وقف الخسارة: <code>${escapeHtml(m.stop)}</code>`,
		`🎯 الهدف: <code>${escapeHtml(m.target)}</code>${s.manage ? " (بعيد: غالباً تُغلق بالوقف المتحرك)" : ""}`,
		...(s.manage
			? [
					`🔁 وقف متحرك: عند ربح ${s.manage.breakevenR}R انقل الوقف إلى سعر الدخول، ثم أرسل لك كل تحريك جديد.`,
				]
			: []),
		odds,
		...(m.size ? [`💰 ${escapeHtml(m.size)}`] : []),
		`⏳ صالحة للدخول حتى ${escapeHtml(m.expires)}`,
		`🚫 تُلغى إذا فتحت الشمعة التالية خارج منطقة الدخول، والفكرة خاطئة إذا لمس السعر ${escapeHtml(m.stop)}.`,
		"",
		"<b>لماذا؟</b>",
		...pros.map((f) => `✅ ${escapeHtml(f.text)}`),
		...cons.map((f) => `⚠️ ${escapeHtml(f.text)}`),
		...(pros.length + cons.length ? [] : [`• ${escapeHtml(s.reasons[0] ?? m.strategy)}`]),
		"",
		`<blockquote expandable>${details.join("\n")}</blockquote>`,
		...(STRATEGY_STATUS.accepted
			? []
			: [
					"<i>تجريبية، ليست توصية: لم تثبت أي من قواعد الإشارات ربحاً بعد. القرار لك، وللحساب التجريبي.</i>",
				]),
	].join("\n");
}

export function resultMessage(m: {
	readonly side: "long" | "short";
	readonly timeframe: string;
	readonly status: string;
	readonly r: number;
}): string {
	const icon = m.r > 0 ? "✅" : "❌";
	return `${icon} نتيجة إشارة ${m.side === "long" ? "الشراء" : "البيع"} · فريم ${escapeHtml(m.timeframe)}\n${escapeHtml(m.status)}: <b>${m.r >= 0 ? "+" : ""}${m.r.toFixed(2)}R</b>`;
}

export type SendFn = (url: string, init?: RequestInit) => Promise<Response>;

export type TelegramResult =
	| { readonly ok: true; readonly confirmed: boolean; readonly result?: unknown }
	| { readonly ok: false; readonly error: string };

/**
 * Calls a Bot API method with a GET request (a "simple" request, so browsers send it without
 * a CORS pre-flight). If the browser blocks reading the answer, the message has usually still
 * been delivered; that case is reported as ok but unconfirmed.
 */
export async function callTelegram(
	send: SendFn,
	token: string,
	method: string,
	params: Record<string, string>,
): Promise<TelegramResult> {
	if (!isValidToken(token)) return { ok: false, error: "رمز البوت غير صحيح" };
	const url = `${API}/bot${token.trim()}/${method}?${new URLSearchParams(params).toString()}`;
	try {
		const res = await send(url);
		const body = (await res.json()) as { ok?: boolean; result?: unknown; description?: string };
		if (body.ok === true) return { ok: true, confirmed: true, result: body.result };
		return { ok: false, error: body.description ?? `HTTP ${res.status}` };
	} catch {
		try {
			await send(url, { mode: "no-cors" });
			return { ok: true, confirmed: false };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	}
}

export function sendText(send: SendFn, s: TelegramSettings, text: string): Promise<TelegramResult> {
	if (!isValidChatId(s.chatId))
		return Promise.resolve({ ok: false, error: "رقم المحادثة غير صحيح" });
	return callTelegram(send, s.token, "sendMessage", {
		chat_id: s.chatId.trim(),
		text,
		parse_mode: "HTML",
		disable_web_page_preview: "true",
	});
}

const updates = z.object({
	ok: z.literal(true),
	result: z.array(
		z.looseObject({ message: z.looseObject({ chat: z.object({ id: z.number() }) }).optional() }),
	),
});

/** The chat id of the latest message sent to the bot, or null if there is none yet. */
export async function detectChatId(send: SendFn, token: string): Promise<string | null> {
	const r = await callTelegram(send, token, "getUpdates", { limit: "20" });
	if (!r.ok || !r.confirmed) return null;
	const parsed = updates.safeParse({ ok: true, result: r.result });
	if (!parsed.success) return null;
	const last = parsed.data.result.filter((u) => u.message !== undefined).at(-1);
	return last?.message ? String(last.message.chat.id) : null;
}
