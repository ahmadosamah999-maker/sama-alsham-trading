import { upcomingEvents } from "../analysis/news";
import { PARAMS_V1, type StrategyParams } from "../analysis/params";
import * as fmt from "../app/format";
import { addSignal, type JournalEntry, parseJournal, settle, signalStep } from "../app/journal";
import { costsFor, DEFAULT_PLATFORM, type Platform, sizeFor } from "../app/platform";
import { guardState } from "../app/risk-guard";
import { loadSnapshot } from "../app/snapshot";
import { signalMessage } from "../app/telegram";
import { roundSignalLevels } from "../core/ticks";
import { INTERVALS, type Timeframe } from "../core/types";
import { type FetchLike, fetchContractRules } from "../data/binance";
import { type Command, handleCommand, type UserSettings } from "./commands";
import { STATUS_AR, STRATEGY_AR, TF_AR } from "./labels";

export { STATUS_AR, STRATEGY_AR, TF_AR };

/**
 * The always-on signal sender (stage 4). Runs once a minute on a server, with the SAME
 * analysis as the page: closed candles only, news filter, risk guard, MT4 costs.
 * It only sends messages. It never places orders and holds no exchange keys.
 *
 * Messages are sent from the journal, not at the moment of analysis: a message that fails
 * (network, Telegram down) is simply tried again on the next run until it goes out or the
 * signal expires. Each message goes out at most once.
 */

export const SERVER_TIMEFRAMES: ReadonlyArray<Timeframe> = ["5m", "15m", "1h"];
/** Candles fetched per timeframe: enough warm-up for every indicator and the data checks. */
export const SERVER_HISTORY = 1500;
/** Wait this long after a candle closes, so Binance has finalised it. */
export const CLOSE_GRACE_MS = 5_000;
const MAX_JOURNAL = 400;
const MAX_SENT = 1000;
/** Daily report hour, Damascus time (UTC+3). */
const DAILY_HOUR_UTC = 6;

export const WELCOME = [
	"<b>✅ تم تشغيل الإرسال الدائم · سما الشام</b>",
	"الخادم يحلل الذهب كل دقيقة على فريمات 5 دقائق و15 دقيقة وساعة، ويرسل هنا كل إشارة ونتيجتها حتى وهاتفك مغلق.",
	"كل صباح يصلك تقرير قصير يؤكد أن النظام يعمل.",
	"",
	"أرسل /help لترى الأوامر: /status حالة السوق الآن، /offset فرق سعر وسيطك، /balance رصيدك لحساب اللوت.",
	"",
	"<i>تحليل احتمالي وليس ضماناً للربح. النظام لا ينفذ صفقات.</i>",
].join("\n");

export interface BotState {
	readonly journal: ReadonlyArray<JournalEntry>;
	/** Open time of the last closed candle analysed, per timeframe. */
	readonly lastBar: Readonly<Record<string, number>>;
	/** Keys of messages already delivered. */
	readonly sent: ReadonlyArray<string>;
	/** Damascus date (YYYY-MM-DD) of the last daily report. */
	readonly lastDaily: string;
	readonly tickSize: string | null;
	/** The user's own settings, set with Telegram commands. */
	readonly settings: UserSettings;
	/** Next Telegram update id to read (getUpdates offset). */
	readonly updateId: number;
	/** Latest decision per timeframe, for /status and the page. */
	readonly decisions: Readonly<Record<string, DecisionView>>;
}

export interface DecisionView {
	readonly kind: "signal" | "no_trade" | "bad_data";
	readonly reason: string;
	/** Close time of the analysed candle (UTC ms). */
	readonly at: number;
	readonly close: number;
}

export const EMPTY_SETTINGS: UserSettings = { offset: null, offsetAt: 0, balance: null };

export const EMPTY_STATE: BotState = {
	journal: [],
	lastBar: {},
	sent: [],
	lastDaily: "",
	tickSize: null,
	settings: EMPTY_SETTINGS,
	updateId: 0,
	decisions: {},
};

/** Reads stored state; anything unreadable starts fresh rather than crashing the server. */
export function parseState(raw: unknown): BotState {
	if (typeof raw !== "object" || raw === null) return EMPTY_STATE;
	const o = raw as Record<string, unknown>;
	const lastBar: Record<string, number> = {};
	if (typeof o["lastBar"] === "object" && o["lastBar"] !== null) {
		for (const [k, v] of Object.entries(o["lastBar"])) if (typeof v === "number") lastBar[k] = v;
	}
	const s = (
		typeof o["settings"] === "object" && o["settings"] !== null ? o["settings"] : {}
	) as Record<string, unknown>;
	const decisions: Record<string, DecisionView> = {};
	if (typeof o["decisions"] === "object" && o["decisions"] !== null) {
		for (const [k, v] of Object.entries(o["decisions"] as Record<string, unknown>)) {
			const d = v as Record<string, unknown>;
			if (
				typeof v === "object" &&
				v !== null &&
				(d["kind"] === "signal" || d["kind"] === "no_trade" || d["kind"] === "bad_data") &&
				typeof d["reason"] === "string" &&
				typeof d["at"] === "number" &&
				typeof d["close"] === "number"
			)
				decisions[k] = { kind: d["kind"], reason: d["reason"], at: d["at"], close: d["close"] };
		}
	}
	return {
		journal: parseJournal(JSON.stringify(o["journal"] ?? [])),
		lastBar,
		sent: Array.isArray(o["sent"]) ? o["sent"].filter((x) => typeof x === "string") : [],
		lastDaily: typeof o["lastDaily"] === "string" ? o["lastDaily"] : "",
		tickSize: typeof o["tickSize"] === "string" ? o["tickSize"] : null,
		settings: {
			offset: typeof s["offset"] === "number" ? s["offset"] : null,
			offsetAt: typeof s["offsetAt"] === "number" ? s["offsetAt"] : 0,
			balance: typeof s["balance"] === "string" ? s["balance"] : null,
		},
		updateId: typeof o["updateId"] === "number" ? o["updateId"] : 0,
		decisions,
	};
}

export interface RunDeps {
	readonly fetchFn: FetchLike;
	readonly now: () => number;
	/** Sends one HTML message; resolves true only when Telegram confirmed delivery. */
	readonly send: (text: string) => Promise<boolean>;
	readonly timeframes?: ReadonlyArray<Timeframe>;
	readonly params?: StrategyParams;
	/** New Telegram messages from `offset` on; only the authorised chat is obeyed. */
	readonly getUpdates?: (offset: number) => Promise<ReadonlyArray<Command>>;
	readonly chatId?: string;
}

export interface RunResult {
	readonly state: BotState;
	readonly log: ReadonlyArray<string>;
}

/** Open time of the newest candle that has closed (with the grace period) at `now`. */
export function lastClosedOpen(now: number, step: number): number {
	return Math.floor((now - CLOSE_GRACE_MS) / step) * step - step;
}

const tfOfStep = (step: number): Timeframe | null =>
	(Object.keys(TF_AR) as Timeframe[]).find((tf) => INTERVALS[tf] === step) ?? null;

/** Damascus calendar date (UTC+3, no daylight saving since 2022). */
export const damascusDate = (t: number) => new Date(t + 3 * 3_600_000).toISOString().slice(0, 10);

/** An offset older than this is not trusted: the Binance–broker gap drifts. */
export const OFFSET_MAX_AGE_MS = 7 * 24 * 3_600_000;

export function mt4Platform(u: UserSettings, now: number): Platform | null {
	if (u.offset === null || now - u.offsetAt > OFFSET_MAX_AGE_MS) return null;
	return {
		kind: "mt4",
		spread: DEFAULT_PLATFORM.kind === "mt4" ? DEFAULT_PLATFORM.spread : 0.35,
		offset: u.offset,
		offsetAt: u.offsetAt,
	};
}

/** Lot size line for a signal, or a hint how to get one. */
/** Lots for a signal at 0.5% risk of the user's balance, or why there are none. */
export function sizing(
	e: JournalEntry,
	u: UserSettings,
	now: number,
): { readonly lots: string; readonly lossAtStop: string } | { readonly error: string } {
	if (u.balance === null) return { error: "أرسل /balance ورصيدك لأحسب لك حجم اللوت." };
	const p = mt4Platform(u, now) ?? { ...DEFAULT_PLATFORM, offset: 0 };
	const s = e.signal;
	try {
		const r = sizeFor(p, {
			balance: u.balance,
			riskFraction: "0.005",
			side: s.side,
			entry: s.reference,
			stop: s.stop,
			binanceStep: "0.001",
		});
		if (r.lots === null || Number(r.lots) <= 0)
			return { error: "الرصيد صغير جداً لهذه الصفقة بمخاطرة 0.5%: لا تدخل." };
		return { lots: r.lots, lossAtStop: r.lossAtStop };
	} catch {
		return { error: "تعذّر حساب الحجم لهذه الصفقة: لا تدخل بحجم كبير." };
	}
}

export function sizeLine(e: JournalEntry, u: UserSettings, now: number): string {
	const z = sizing(e, u, now);
	return "error" in z
		? z.error
		: `${z.lots} لوت (مخاطرة 0.5% من ${u.balance}$، الخسارة عند الوقف ≈ ${z.lossAtStop}$)`;
}

export function signalText(
	e: JournalEntry,
	tickSize: string | null,
	u: UserSettings = EMPTY_SETTINGS,
	now = 0,
): string {
	const s = e.signal;
	const mt4 = mt4Platform(u, now);
	const shift = (v: string) =>
		mt4 && mt4.kind === "mt4" ? (Number(v) + mt4.offset).toFixed(2) : v;
	const lv = tickSize
		? roundSignalLevels(s.side, { stop: s.stop, target: s.target, zone: s.entryZone }, tickSize)
		: {
				stop: fmt.price(s.stop),
				target: fmt.price(s.target),
				zone: [fmt.price(s.entryZone[0]), fmt.price(s.entryZone[1])] as [string, string],
			};
	const tf = tfOfStep(signalStep(s));
	return signalMessage({
		signal: s,
		timeframe: tf ? TF_AR[tf] : "",
		strategy: STRATEGY_AR[s.strategy],
		zone: [shift(lv.zone[0]), shift(lv.zone[1])],
		stop: shift(lv.stop),
		target: shift(lv.target),
		platform:
			mt4 && mt4.kind === "mt4"
				? `سعر وسيطك في MT4 (الفرق ${mt4.offset >= 0 ? "+" : ""}${mt4.offset.toFixed(2)})`
				: "Binance. أرسل /offset مع فرق سعر وسيطك لتصلك أسعار MT4 مباشرة",
		issued: fmt.dateTimeSec(s.issuedAt + 1),
		expires: fmt.dateTimeSec(s.expiresAt),
		size: sizeLine(e, u, now),
		sent: fmt.dateTimeSec(now),
	});
}

const RESULT_ICON = { win: "✅", loss: "❌", expired: "⏱" } as const;

/** Result with the exact simulated fill: entry and exit prices and times to the second. */
export function resultText(e: JournalEntry, u: UserSettings = EMPTY_SETTINGS, now = 0): string {
	const tf = tfOfStep(signalStep(e.signal));
	const tfAr = tf ? TF_AR[tf] : "";
	const side = e.signal.side === "long" ? "الشراء" : "البيع";
	if (e.status === "cancelled" || e.status === "open") {
		return `⚪️ أُلغيت إشارة ${side} · فريم ${tfAr}\nفتحت الشمعة التالية خارج منطقة الدخول، فلا تدخل.`;
	}
	const r = e.r ?? 0;
	const lines = [
		`${RESULT_ICON[e.status]} <b>نتيجة إشارة ${side}</b> · فريم ${fmt.esc(tfAr)}`,
		`${STATUS_AR[e.status]}: <b>${r >= 0 ? "+" : ""}${r.toFixed(2)}R</b>`,
	];
	const f = e.fill;
	if (f) {
		const mt4 = mt4Platform(u, now);
		const off = mt4 && mt4.kind === "mt4" ? mt4.offset : 0;
		const px = (v: number) => (v + off).toFixed(2);
		const minutes = Math.round((f.exitTime + 1 - f.entryTime) / 60_000);
		lines.push(
			"",
			`الدخول: <code>${px(f.entryPrice)}</code> · ${fmt.esc(fmt.dateTimeSec(f.entryTime))}`,
			e.status === "expired"
				? `الخروج: <code>${px(f.exitPrice)}</code> · ${fmt.esc(fmt.dateTimeSec(f.exitTime + 1))} (انتهاء المدة)`
				: `الخروج: <code>${px(f.exitPrice)}</code> · خلال الشمعة ${fmt.esc(fmt.clock(f.exitBarOpen))} – ${fmt.esc(fmt.clock(f.exitTime + 1))}`,
			`المدة: ${minutes} دقيقة`,
		);
		const z = sizing(e, u, now);
		if (!("error" in z)) {
			const dir = e.signal.side === "long" ? 1 : -1;
			const usd = Number(z.lots) * 100 * (f.exitPrice - f.entryPrice) * dir;
			lines.push(
				`النتيجة بحجم ${z.lots} لوت: <b>${usd >= 0 ? "+" : "−"}${Math.abs(usd).toFixed(2)}$</b>`,
			);
		}
		lines.push(
			mt4
				? "<i>أسعار وسيطك، وتشمل نصف السبريد عند الدخول ونصفه عند الخروج.</i>"
				: "<i>أسعار Binance، وتشمل نصف السبريد عند الدخول ونصفه عند الخروج.</i>",
		);
	}
	return lines.join("\n");
}

export function dailyReport(state: BotState, now: number): string {
	const day = 24 * 3_600_000;
	const recent = state.journal.filter((e) => e.signal.issuedAt + 1 >= now - day);
	const done = state.journal.filter(
		(e) => e.status !== "open" && e.status !== "cancelled" && e.signal.expiresAt >= now - day,
	);
	const sumR = done.reduce((s, e) => s + (e.r ?? 0), 0);
	const events = upcomingEvents(now, 1);
	const guard = guardState(state.journal, now);
	return [
		"<b>☀️ تقرير سما الشام اليومي</b>",
		"النظام يعمل ويحلل الذهب كل دقيقة.",
		`إشارات آخر 24 ساعة: ${recent.length}`,
		`نتائج مغلقة: ${done.length}${done.length ? ` · المجموع ${fmt.r(sumR)}` : ""}`,
		events.length
			? `أخبار قوية اليوم: ${events.map((ev) => `${ev.title} ${fmt.dateTime(ev.at)}`).join("، ")}`
			: "لا أخبار قوية خلال 24 ساعة.",
		guard.active ? `⛔️ الحماية متوقفة: ${guard.reason}` : "الحماية: لا قيود حالياً.",
		"",
		"<i>قلة الإشارات طبيعية: النظام لا يرسل إلا إذا اجتمعت كل الشروط.</i>",
	].join("\n");
}

export async function runOnce(input: BotState, deps: RunDeps): Promise<RunResult> {
	const params = deps.params ?? PARAMS_V1;
	const costs = costsFor(DEFAULT_PLATFORM);
	const log: string[] = [];
	const now = deps.now();
	let state = input;
	let journal = [...state.journal];
	const lastBar = { ...state.lastBar };
	const decisions: Record<string, DecisionView> = { ...state.decisions };

	if (state.tickSize === null) {
		try {
			state = { ...state, tickSize: (await fetchContractRules(deps.fetchFn)).tickSize };
		} catch (err) {
			log.push(`contract rules: ${String(err)}`);
		}
	}

	for (const tf of deps.timeframes ?? SERVER_TIMEFRAMES) {
		const step = INTERVALS[tf];
		const expected = lastClosedOpen(now, step);
		if ((lastBar[tf] ?? 0) >= expected) continue;
		try {
			const snap = await loadSnapshot(deps.fetchFn, { now: deps.now }, params, tf, SERVER_HISTORY);
			const lastC = snap.candles.at(-1);
			if (!snap.dataStatus.ok) {
				log.push(`${tf}: ${snap.dataStatus.reason}`);
				decisions[tf] = {
					kind: "bad_data",
					reason: snap.dataStatus.reason,
					at: lastC ? lastC.closeTime : 0,
					close: lastC ? lastC.close : 0,
				};
				continue; // try again next minute
			}
			journal = settle(journal, snap.candles, params, costs, step);
			const d = snap.decision;
			if (lastC)
				decisions[tf] = {
					kind: d.kind,
					reason:
						d.kind === "signal"
							? `${d.signal.side === "long" ? "شراء" : "بيع"} · ${STRATEGY_AR[d.signal.strategy]}`
							: d.reason,
					at: lastC.closeTime,
					close: lastC.close,
				};
			if (d.kind === "signal" && !guardState(journal, now).active) {
				journal = addSignal(journal, d.signal, now);
				log.push(`${tf}: signal ${d.signal.side}`);
			}
			const last = snap.candles.at(-1);
			if (last) lastBar[tf] = last.openTime;
		} catch (err) {
			log.push(`${tf}: ${String(err)}`);
		}
	}

	// Commands from the user's own chat (others are ignored).
	let settings = state.settings;
	let updateId = state.updateId;
	if (deps.getUpdates && deps.chatId) {
		try {
			const cmds = await deps.getUpdates(updateId);
			for (const c of cmds) {
				updateId = Math.max(updateId, c.updateId + 1);
				if (c.chatId !== deps.chatId) continue;
				const out = await handleCommand(c.text, {
					state: { ...state, journal, decisions, settings },
					now,
					fetchFn: deps.fetchFn,
				});
				settings = out.settings;
				if (!(await deps.send(out.reply))) log.push("send failed: command reply");
			}
		} catch (err) {
			log.push(`commands: ${String(err)}`);
		}
	}

	// Deliver every message that is due and not yet delivered.
	let sent = [...state.sent];
	const deliver = async (key: string, text: string) => {
		if (sent.includes(key)) return;
		if (await deps.send(text)) sent.push(key);
		else log.push(`send failed: ${key}`);
	};
	await deliver("welcome", WELCOME);
	for (const e of journal) {
		const sigKey = `sig:${e.id}`;
		if (e.status === "open" && e.signal.expiresAt > now)
			await deliver(sigKey, signalText(e, state.tickSize, settings, now));
		// A result only follows a signal the user actually received.
		if (e.status !== "open" && sent.includes(sigKey))
			await deliver(`res:${e.id}`, resultText(e, settings, now));
	}
	const guard = guardState(journal, now);
	if (guard.active)
		await deliver(
			`guard:${guard.rule}:${guard.until ?? "manual"}`,
			`⛔️ <b>توقف الحماية</b>\n${fmt.esc(guard.reason)}`,
		);

	let lastDaily = state.lastDaily;
	const today = damascusDate(now);
	if (lastDaily !== today && new Date(now).getUTCHours() >= DAILY_HOUR_UTC) {
		const next = { ...state, journal };
		if (await deps.send(dailyReport(next, now))) lastDaily = today;
	}

	if (sent.length > MAX_SENT) sent = sent.slice(-MAX_SENT);
	return {
		state: {
			...state,
			journal: journal.slice(-MAX_JOURNAL),
			lastBar,
			sent,
			lastDaily,
			settings,
			updateId,
			decisions,
		},
		log,
	};
}
