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
	/** Market context at the signal (bias, session, volatility, levels), one line each. */
	readonly context?: ReadonlyArray<string>;
}

const TIER_AR = {
	green: "🟢 إشارة رئيسية",
	yellow: "🟡 إشارة متوسطة الثقة (نمط فني)",
} as const;
const GRADE_AR = { A: "A · قوية", B: "B · جيدة", C: "C · ضعيفة" } as const;

/** The signal as a Telegram message (HTML parse mode). */
export function signalMessage(m: SignalMessageInput): string {
	const s = m.signal;
	const side = s.side === "long" ? "📈 شراء" : "📉 بيع";
	const pros = (s.factors ?? []).filter((f) => f.weight > 0);
	const cons = (s.factors ?? []).filter((f) => f.weight < 0);
	const notes = (s.factors ?? []).filter((f) => f.weight === 0);
	return [
		`<b>سما الشام · ذهب XAUUSD</b>`,
		...(s.tier ? [`<b>${TIER_AR[s.tier]}</b>`] : []),
		`<b>${side}</b> · فريم ${escapeHtml(m.timeframe)}${s.grade ? ` · الدرجة <b>${GRADE_AR[s.grade]}</b>` : ""}`,
		...(STRATEGY_STATUS.accepted ? [] : [`<b>${escapeHtml(STRATEGY_STATUS.warning)}</b>`]),
		`${escapeHtml(s.pattern ?? m.strategy)}`,
		"",
		`منطقة الدخول: <code>${escapeHtml(m.zone[0])} – ${escapeHtml(m.zone[1])}</code>`,
		`وقف الخسارة: <code>${escapeHtml(m.stop)}</code>`,
		`الهدف: <code>${escapeHtml(m.target)}</code>`,
		`العائد/المخاطرة: <code>1:${s.rr.toFixed(2)}</code>`,
		`الأسعار: ${escapeHtml(m.platform)}`,
		...(m.size ? [`حجم الصفقة: ${escapeHtml(m.size)}`] : []),
		"",
		"<b>الأسباب</b>",
		...s.reasons.map((r) => `• ${escapeHtml(r)}`),
		...(pros.length ? ["", "<b>✅ معها</b>", ...pros.map((f) => `• ${escapeHtml(f.text)}`)] : []),
		...(cons.length ? ["", "<b>⚠️ ضدها</b>", ...cons.map((f) => `• ${escapeHtml(f.text)}`)] : []),
		...notes.map((f) => `<i>${escapeHtml(f.text)}</i>`),
		...(m.context?.length ? ["", "<b>السياق</b>", ...m.context.map((c) => escapeHtml(c))] : []),
		"",
		`أُغلقت شمعة الإشارة: ${escapeHtml(m.issued)}`,
		...(m.sent ? [`أُرسلت الرسالة: ${escapeHtml(m.sent)}`] : []),
		`ادخل الآن بسعر السوق، صالحة حتى: ${escapeHtml(m.expires)}`,
		`تُلغى إذا فتحت الشمعة التالية خارج منطقة الدخول.`,
		"",
		"<i>تحليل احتمالي وليس ضماناً للربح. خاطر بـ 0.5% إلى 1% من رصيدك كحد أقصى.</i>",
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
