import { upcomingEvents } from "../analysis/news";
import { STRATEGY_STATUS } from "../analysis/params";
import * as fmt from "../app/format";
import { guardState } from "../app/risk-guard";
import type { Timeframe } from "../core/types";
import { type BrokerQuote, freshQuote, isQuoteFresh, spreadOf } from "../data/source";
import { TF_AR } from "./labels";
import type { BotState } from "./runner";

/**
 * Telegram commands. Only the user's own chat is obeyed (checked by the caller).
 * Commands change display settings only: they can never trade or change the rules.
 */

export interface UserSettings {
	/** Account balance in USD as typed (exact decimal string), for lot sizes. */
	readonly balance: string | null;
}

export interface CommandContext {
	readonly state: BotState;
	readonly now: number;
	readonly quote: BrokerQuote | null;
}

export interface CommandResult {
	readonly settings: UserSettings;
	readonly reply: string;
}

export const HELP = [
	"<b>أوامر سما الشام</b>",
	"/status — حالة السوق الآن على كل فريم، ولماذا لا توجد إشارة",
	"/price — سعر الذهب الآن عند وسيطك، والسبريد",
	"/balance 1000 — رصيدك بالدولار لحساب حجم اللوت (مخاطرة 0.5%)",
	"/help — هذه القائمة",
	"",
	"<i>الأوامر تغيّر طريقة العرض فقط. النظام لا ينفذ صفقات أبداً.</i>",
].join("\n");

const TFS: ReadonlyArray<Timeframe> = ["5m", "15m", "1h"];

export function handleCommand(text: string, ctx: CommandContext): CommandResult {
	const s = ctx.state.settings;
	const [rawCmd = "", arg = ""] = text.trim().split(/\s+/);
	const cmd = rawCmd.toLowerCase().replace(/@.*$/, "");
	const keep = (reply: string): CommandResult => ({ settings: s, reply });

	switch (cmd) {
		case "/balance": {
			const v = arg.replace(",", ".");
			if (!/^\d+(\.\d+)?$/.test(v) || Number(v) <= 0 || Number(v) > 10_000_000) {
				return keep("اكتب رصيدك بالدولار هكذا: <code>/balance 1000</code>");
			}
			return {
				settings: { ...s, balance: v },
				reply: `✅ حُفظ الرصيد: <b>${v}$</b>\nكل إشارة ستحمل حجم اللوت بمخاطرة 0.5% من رصيدك.`,
			};
		}
		case "/offset":
			return keep("لم يعد هذا مطلوباً: الأسعار تأتي من وسيطك في MT4 مباشرة، بلا فرق.");
		case "/price":
			return keep(priceText(ctx.quote, ctx.now));
		case "/status":
			return keep(statusText(ctx.state, ctx.now, ctx.quote));
		default:
			return keep(HELP);
	}
}

export function feedLine(quote: BrokerQuote | null, now: number): string {
	if (quote === null) return "⚠️ لم تصل أي بيانات من وسيطك بعد: ثبّت برنامج SamaFeed في MT4.";
	if (!isQuoteFresh(quote, now))
		return `⚠️ آخر بيانات من وسيطك ${fmt.esc(fmt.dateTime(quote.at))}: الكمبيوتر أو MT4 مغلق.`;
	return `🟢 بيانات وسيطك تصل (${fmt.esc(quote.symbol)})`;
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

export function statusText(state: BotState, now: number, quote: BrokerQuote | null): string {
	const lines = ["<b>📊 حالة سما الشام الآن</b>", feedLine(quote, now), ""];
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
