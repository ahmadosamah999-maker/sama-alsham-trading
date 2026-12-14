import { upcomingEvents } from "../analysis/news";
import { STRATEGY_STATUS } from "../analysis/params";
import * as fmt from "../app/format";
import { guardState } from "../app/risk-guard";
import type { Timeframe } from "../core/types";
import { type FetchLike, fetchLastPrice } from "../data/binance";
import { TF_AR } from "./labels";
import type { BotState } from "./runner";

/**
 * Telegram commands. Only the user's own chat is obeyed (checked by the caller).
 * Commands change display settings only: they can never trade or change the rules.
 */

export interface Command {
	readonly updateId: number;
	readonly chatId: string;
	readonly text: string;
}

export interface UserSettings {
	/** MT4 price minus Binance price, set by the user; null = unknown. */
	readonly offset: number | null;
	readonly offsetAt: number;
	/** Account balance in USD as typed (exact decimal string), for lot sizes. */
	readonly balance: string | null;
}

export interface CommandContext {
	readonly state: BotState;
	readonly now: number;
	readonly fetchFn: FetchLike;
}

export interface CommandResult {
	readonly settings: UserSettings;
	readonly reply: string;
}

export const HELP = [
	"<b>أوامر سما الشام</b>",
	"/status — حالة السوق الآن على كل فريم، ولماذا لا توجد إشارة",
	"/price — سعر الذهب الآن (Binance، ومعدّل لوسيطك إن ضبطت الفرق)",
	"/offset -2.25 — فرق سعر وسيطك: سعر MT4 ناقص سعر Binance",
	"/balance 1000 — رصيدك بالدولار لحساب حجم اللوت (مخاطرة 0.5%)",
	"/help — هذه القائمة",
	"",
	"<i>الأوامر تغيّر طريقة العرض فقط. النظام لا ينفذ صفقات أبداً.</i>",
].join("\n");

const TFS: ReadonlyArray<Timeframe> = ["5m", "15m", "1h"];
const NUM = /^[-+]?\d+(\.\d+)?$/;

export async function handleCommand(text: string, ctx: CommandContext): Promise<CommandResult> {
	const s = ctx.state.settings;
	const [rawCmd = "", arg = ""] = text.trim().split(/\s+/);
	const cmd = rawCmd.toLowerCase().replace(/@.*$/, "");
	const keep = (reply: string): CommandResult => ({ settings: s, reply });

	switch (cmd) {
		case "/offset": {
			const v = arg.replace(",", ".").replace("−", "-");
			if (!NUM.test(v) || Math.abs(Number(v)) > 100) {
				return keep(
					"اكتب الفرق هكذا: <code>/offset -2.25</code>\nالفرق = سعر الذهب في MT4 ناقص سعر Binance. أرسل /price لترى سعر Binance الآن.",
				);
			}
			const offset = Number(v);
			return {
				settings: { ...s, offset, offsetAt: ctx.now },
				reply: `✅ حُفظ فرق السعر: <b>${offset >= 0 ? "+" : ""}${offset.toFixed(2)}</b>\nستصلك الإشارات بأسعار وسيطك. أعد ضبطه كل بضعة أيام، فالفرق يتغير.`,
			};
		}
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
		case "/price": {
			try {
				const p = await fetchLastPrice(ctx.fetchFn);
				const lines = [`سعر Binance الآن: <code>${p.price.toFixed(2)}</code>`];
				if (s.offset !== null)
					lines.push(`معدّل لوسيطك: <code>${(p.price + s.offset).toFixed(2)}</code>`);
				lines.push("لضبط الفرق: قارن مع سعر MT4 الآن وأرسل /offset والفرق.");
				return keep(lines.join("\n"));
			} catch {
				return keep("تعذّر جلب السعر الآن. حاول بعد دقيقة.");
			}
		}
		case "/status":
			return keep(statusText(ctx.state, ctx.now));
		default:
			return keep(HELP);
	}
}

export function statusText(state: BotState, now: number): string {
	const lines = ["<b>📊 حالة سما الشام الآن</b>"];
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
		state.settings.offset === null
			? "فرق سعر الوسيط: غير مضبوط (/offset)"
			: `فرق سعر الوسيط: ${state.settings.offset.toFixed(2)}`,
		state.settings.balance === null
			? "الرصيد: غير مضبوط (/balance)"
			: `الرصيد: ${state.settings.balance}$`,
	);
	if (!STRATEGY_STATUS.accepted)
		lines.push("", "<i>الإشارات تجريبية حتى تجتاز القواعد اختبارات الدستور.</i>");
	return lines.join("\n");
}

/** What the page may see: no token, no chat id, no secret. */
export function publicView(state: BotState, now: number, updatedAt: string) {
	return {
		version: 2,
		updatedAt,
		now,
		decisions: state.decisions,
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
		})),
	};
}
