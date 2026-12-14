import {
	type CandleSet,
	CONTEXT_TFS,
	type MarketReport,
	marketReport,
} from "../analysis/market-report";
import { upcomingEvents } from "../analysis/news";
import { PARAMS_V1, type StrategyParams } from "../analysis/params";
import { isWeekendWindow } from "../analysis/session";
import * as fmt from "../app/format";
import { addSignal, type JournalEntry, parseJournal, settle, signalStep } from "../app/journal";
import { costsFor, type Platform, sizeFor } from "../app/platform";
import { guardState } from "../app/risk-guard";
import { loadSnapshot } from "../app/snapshot";
import { signalMessage } from "../app/telegram";
import type { Costs } from "../backtest/outcome";
import { closedCandles } from "../core/candles";
import { roundSignalLevels } from "../core/ticks";
import { INTERVALS, type Timeframe } from "../core/types";
import {
	type BrokerQuote,
	freshQuote,
	isQuoteFresh,
	type MarketSource,
	spreadOf,
	tickSizeOf,
} from "../data/source";
import type { UserSettings } from "./commands";
import { STATUS_AR, STRATEGY_AR, TF_AR } from "./labels";
import { reportText } from "./report";

export { STATUS_AR, STRATEGY_AR, TF_AR };

/**
 * The always-on analyst. Runs when the MT4 EA delivers a closed candle (and once a minute as
 * a safety net), on the user's own broker candles only: closed candles, news filter, broker
 * daily break, risk guard, the broker's real spread. It only sends messages: it never places
 * orders and holds no trading keys.
 *
 * Messages are sent from the journal, not at the moment of analysis: a message that fails
 * (network, Telegram down) is tried again on the next run until it goes out or expires.
 * Each message goes out at most once (keys in `sent`).
 */

export const SERVER_TIMEFRAMES: ReadonlyArray<Timeframe> = ["5m", "15m", "1h"];
/** Timeframes that get a market report at every candle close. */
export const REPORT_TFS: ReadonlyArray<Timeframe> = ["15m", "1h"];
/** Candles loaded per timeframe: enough warm-up for every indicator and the data checks. */
export const SERVER_HISTORY = 1500;
/** Context candles for reports. */
const CONTEXT_HISTORY: Record<(typeof CONTEXT_TFS)[number], number> = {
	"5m": 300,
	"15m": 300,
	"1h": 600,
	"4h": 300,
	"1d": 120,
};
/** Wait this long after a candle closes, so the EA has sent it. */
export const CLOSE_GRACE_MS = 5_000;
/** Broker data older than this during market hours means the feed has stopped. */
export const FEED_DOWN_MS = 10 * 60_000;
/** Used only when no fresh broker quote is known. */
export const FALLBACK_SPREAD = 0.35;
const MAX_JOURNAL = 400;
const MAX_SENT = 1000;
/** Daily report hour, Damascus time (UTC+3). */
const DAILY_HOUR_UTC = 6;

export const WELCOME = [
	"<b>✅ سما الشام 3.0 · محلل الذهب الدائم</b>",
	"يحلل شموع وسيطك في MT4 لحظة إغلاقها، على 5 دقائق و15 دقيقة وساعة، مع سياق 4 ساعات واليوم.",
	"يرسل هنا: كل إشارة ونتيجتها بالتفصيل، وتقرير تحليل عند كل شمعة 15 دقيقة وساعة، وتقريراً صباحياً.",
	"",
	"الأوامر: /status حالة السوق الآن · /price سعر وسيطك · /balance رصيدك لحساب اللوت · /help",
	"",
	"<i>مساعد تحليل احتمالي، والقرار لك. النظام لا ينفذ صفقات أبداً.</i>",
].join("\n");

export interface DecisionView {
	readonly kind: "signal" | "no_trade" | "bad_data";
	readonly reason: string;
	/** Close time of the analysed candle (UTC ms). */
	readonly at: number;
	readonly close: number;
}

export interface BotState {
	readonly journal: ReadonlyArray<JournalEntry>;
	/** Open time of the last closed candle analysed, per timeframe. */
	readonly lastBar: Readonly<Record<string, number>>;
	/** Keys of messages already delivered. */
	readonly sent: ReadonlyArray<string>;
	/** Damascus date (YYYY-MM-DD) of the last daily report. */
	readonly lastDaily: string;
	/** The user's own settings, set with Telegram commands (stored in their own column). */
	readonly settings: UserSettings;
	/** Latest decision per timeframe, for /status and the page. */
	readonly decisions: Readonly<Record<string, DecisionView>>;
	/** Latest market report per timeframe, for the page. */
	readonly reports: Readonly<Record<string, MarketReport>>;
	/** When the broker feed was found stopped (UTC ms), or null while it flows. */
	readonly feedDownSince: number | null;
}

export const EMPTY_SETTINGS: UserSettings = { balance: null };

export const EMPTY_STATE: BotState = {
	journal: [],
	lastBar: {},
	sent: [],
	lastDaily: "",
	settings: EMPTY_SETTINGS,
	decisions: {},
	reports: {},
	feedDownSince: null,
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function parseSettings(raw: unknown): UserSettings {
	const s = isObject(raw) ? raw : {};
	return { balance: typeof s["balance"] === "string" ? s["balance"] : null };
}

/** Reads stored state; anything unreadable starts fresh rather than crashing the server. */
export function parseState(raw: unknown): BotState {
	if (!isObject(raw)) return EMPTY_STATE;
	const lastBar: Record<string, number> = {};
	if (isObject(raw["lastBar"])) {
		for (const [k, v] of Object.entries(raw["lastBar"])) if (typeof v === "number") lastBar[k] = v;
	}
	const decisions: Record<string, DecisionView> = {};
	if (isObject(raw["decisions"])) {
		for (const [k, d] of Object.entries(raw["decisions"])) {
			if (
				isObject(d) &&
				(d["kind"] === "signal" || d["kind"] === "no_trade" || d["kind"] === "bad_data") &&
				typeof d["reason"] === "string" &&
				typeof d["at"] === "number" &&
				typeof d["close"] === "number"
			)
				decisions[k] = { kind: d["kind"], reason: d["reason"], at: d["at"], close: d["close"] };
		}
	}
	const reports: Record<string, MarketReport> = {};
	if (isObject(raw["reports"])) {
		// Written only by this server; kept as they are (display only).
		for (const [k, r] of Object.entries(raw["reports"]))
			if (isObject(r) && typeof r["at"] === "number") reports[k] = r as unknown as MarketReport;
	}
	return {
		journal: parseJournal(JSON.stringify(raw["journal"] ?? [])),
		lastBar,
		sent: Array.isArray(raw["sent"]) ? raw["sent"].filter((x) => typeof x === "string") : [],
		lastDaily: typeof raw["lastDaily"] === "string" ? raw["lastDaily"] : "",
		settings: parseSettings(raw["settings"]),
		decisions,
		reports,
		feedDownSince: typeof raw["feedDownSince"] === "number" ? raw["feedDownSince"] : null,
	};
}

export interface RunDeps {
	/** The user's broker candles (stored by the EA). */
	readonly source: MarketSource;
	/** Latest broker quote, or null if the EA never sent one. */
	readonly quote: BrokerQuote | null;
	readonly now: () => number;
	/** Sends one HTML message; resolves true only when Telegram confirmed delivery. */
	readonly send: (text: string) => Promise<boolean>;
	readonly timeframes?: ReadonlyArray<Timeframe>;
	readonly params?: StrategyParams;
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

/** The user's MT4 account as a platform: the broker's live spread, prices as they are. */
export function brokerPlatform(spread: number): Platform {
	return { kind: "mt4", spread, offset: 0, offsetAt: 0 };
}

/** Costs of a signal: half the broker's real spread on each side. */
export function brokerCosts(quote: BrokerQuote | null, now: number): Costs {
	const q = freshQuote(quote, now);
	return costsFor(brokerPlatform(q ? spreadOf(q) : FALLBACK_SPREAD));
}

/** Spread recorded with the signal (the costs keep half of it per side). */
const spreadAt = (e: JournalEntry) => (e.costs ? e.costs.slippage * 2 : FALLBACK_SPREAD);

/** Lots for a signal at 0.5% risk of the user's balance, or why there are none. */
export function sizing(
	e: JournalEntry,
	u: UserSettings,
): { readonly lots: string; readonly lossAtStop: string } | { readonly error: string } {
	if (u.balance === null) return { error: "أرسل /balance ورصيدك لأحسب لك حجم اللوت." };
	const s = e.signal;
	// The worst edge of the entry zone: the size must hold wherever in the zone you enter.
	const entry = s.side === "long" ? s.entryZone[1] : s.entryZone[0];
	try {
		const r = sizeFor(brokerPlatform(spreadAt(e)), {
			balance: u.balance,
			riskFraction: "0.005",
			side: s.side,
			entry,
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

export function sizeLine(e: JournalEntry, u: UserSettings): string {
	const z = sizing(e, u);
	return "error" in z
		? z.error
		: `${z.lots} لوت (مخاطرة 0.5% من ${u.balance}$، الخسارة عند الوقف ≈ ${z.lossAtStop}$)`;
}

export function signalText(
	e: JournalEntry,
	tickSize: string,
	u: UserSettings = EMPTY_SETTINGS,
	now = 0,
): string {
	const s = e.signal;
	const lv = roundSignalLevels(
		s.side,
		{ stop: s.stop, target: s.target, zone: s.entryZone },
		tickSize,
	);
	const tf = tfOfStep(signalStep(s));
	return signalMessage({
		signal: s,
		timeframe: tf ? TF_AR[tf] : "",
		strategy: STRATEGY_AR[s.strategy],
		zone: lv.zone,
		stop: lv.stop,
		target: lv.target,
		platform: `سعر وسيطك في MT4 · السبريد وقت الإشارة ${spreadAt(e).toFixed(2)}$`,
		issued: fmt.dateTimeSec(s.issuedAt + 1),
		expires: fmt.dateTimeSec(s.expiresAt),
		size: sizeLine(e, u),
		sent: fmt.dateTimeSec(now),
	});
}

const RESULT_ICON = { win: "✅", loss: "❌", expired: "⏱" } as const;

/** Result with the exact simulated fill: entry and exit prices and times to the second. */
export function resultText(e: JournalEntry, u: UserSettings = EMPTY_SETTINGS): string {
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
		const minutes = Math.round((f.exitTime + 1 - f.entryTime) / 60_000);
		lines.push(
			"",
			`الدخول: <code>${f.entryPrice.toFixed(2)}</code> · ${fmt.esc(fmt.dateTimeSec(f.entryTime))}`,
			e.status === "expired"
				? `الخروج: <code>${f.exitPrice.toFixed(2)}</code> · ${fmt.esc(fmt.dateTimeSec(f.exitTime + 1))} (انتهاء المدة)`
				: `الخروج: <code>${f.exitPrice.toFixed(2)}</code> · خلال الشمعة ${fmt.esc(fmt.clock(f.exitBarOpen))} – ${fmt.esc(fmt.clock(f.exitTime + 1))}`,
			`المدة: ${minutes} دقيقة`,
		);
		const z = sizing(e, u);
		if (!("error" in z)) {
			const dir = e.signal.side === "long" ? 1 : -1;
			const usd = Number(z.lots) * 100 * (f.exitPrice - f.entryPrice) * dir;
			lines.push(
				`النتيجة بحجم ${z.lots} لوت: <b>${usd >= 0 ? "+" : "−"}${Math.abs(usd).toFixed(2)}$</b>`,
			);
		}
		lines.push("<i>أسعار وسيطك، وتشمل نصف السبريد عند الدخول ونصفه عند الخروج.</i>");
	}
	return lines.join("\n");
}

export function dailyReport(state: BotState, now: number, quote: BrokerQuote | null): string {
	const day = 24 * 3_600_000;
	const recent = state.journal.filter((e) => e.signal.issuedAt + 1 >= now - day);
	const done = state.journal.filter(
		(e) => e.status !== "open" && e.status !== "cancelled" && e.signal.expiresAt >= now - day,
	);
	const sumR = done.reduce((s, e) => s + (e.r ?? 0), 0);
	const events = upcomingEvents(now, 1);
	const guard = guardState(state.journal, now);
	const q = freshQuote(quote, now);
	return [
		"<b>☀️ تقرير سما الشام اليومي</b>",
		q
			? `بيانات وسيطك تصل الآن (${fmt.esc(q.symbol)}، سبريد ${spreadOf(q).toFixed(2)}$).`
			: "⚠️ لا تصل بيانات من وسيطك الآن: شغّل الكمبيوتر وMT4 ليبدأ التحليل.",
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

async function contextSet(source: MarketSource, now: number): Promise<CandleSet> {
	const set: CandleSet = {};
	for (const tf of CONTEXT_TFS) {
		set[tf] = closedCandles(await source.history(tf, CONTEXT_HISTORY[tf]), now);
	}
	return set;
}

export async function runOnce(input: BotState, deps: RunDeps): Promise<RunResult> {
	const params = deps.params ?? PARAMS_V1;
	const log: string[] = [];
	const now = deps.now();
	const quote = deps.quote;
	const costs = brokerCosts(quote, now);
	const tickSize = quote ? tickSizeOf(quote) : "0.01";
	const state = input;
	let journal = [...state.journal];
	const lastBar = { ...state.lastBar };
	const decisions: Record<string, DecisionView> = { ...state.decisions };
	const reports: Record<string, MarketReport> = { ...state.reports };
	const newBars: Timeframe[] = [];

	// Without fresh broker data there is nothing new to analyse: no reads at all.
	const fresh = isQuoteFresh(quote, now);
	for (const tf of fresh ? (deps.timeframes ?? SERVER_TIMEFRAMES) : []) {
		const step = INTERVALS[tf];
		if ((lastBar[tf] ?? 0) >= lastClosedOpen(now, step)) continue;
		try {
			const snap = await loadSnapshot(deps.source, { now: deps.now }, params, tf, SERVER_HISTORY);
			const lastC = snap.candles.at(-1);
			if (!snap.dataStatus.ok || !lastC) {
				const reason = snap.dataStatus.ok ? "لا توجد شموع" : snap.dataStatus.reason;
				log.push(`${tf}: ${reason}`);
				decisions[tf] = {
					kind: "bad_data",
					reason,
					at: lastC?.closeTime ?? 0,
					close: lastC?.close ?? 0,
				};
				continue; // the EA may still be sending: try again on the next run
			}
			if (lastC.openTime < lastClosedOpen(now, step)) {
				// The newest candle of this timeframe has not arrived yet (each timeframe comes in
				// its own batch): never analyse an older candle as if it were new.
				log.push(`${tf}: waiting for the newest candle`);
				continue;
			}
			journal = settle(journal, snap.candles, params, costs, step);
			const d = snap.decision;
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
				journal = addSignal(journal, d.signal, now, costs);
				log.push(`${tf}: signal ${d.signal.side}`);
			}
			lastBar[tf] = lastC.openTime;
			newBars.push(tf);
		} catch (err) {
			log.push(`${tf}: ${String(err)}`);
		}
	}

	// Market reports at every new 15m and 1h candle.
	const toReport = newBars.filter((tf) => REPORT_TFS.includes(tf));
	if (toReport.length) {
		try {
			const set = await contextSet(deps.source, now);
			for (const tf of toReport) {
				const r = marketReport(tf, set, now);
				if (r) reports[tf] = r;
			}
		} catch (err) {
			log.push(`report: ${String(err)}`);
		}
	}

	// Deliver every message that is due and not yet delivered.
	let sent = [...state.sent];
	const deliver = async (key: string, text: string) => {
		if (sent.includes(key)) return;
		if (await deps.send(text)) sent.push(key);
		else log.push(`send failed: ${key}`);
	};
	await deliver("welcome:3", WELCOME);
	for (const e of journal) {
		const sigKey = `sig:${e.id}`;
		if (e.status === "open" && e.signal.expiresAt > now)
			await deliver(sigKey, signalText(e, tickSize, state.settings, now));
		// A result only follows a signal the user actually received.
		if (e.status !== "open" && sent.includes(sigKey))
			await deliver(`res:${e.id}`, resultText(e, state.settings));
	}
	for (const tf of toReport) {
		const r = reports[tf];
		// Only a report written for this very candle (an older one would be stale).
		if (r && r.at === decisions[tf]?.at) {
			const d = decisions[tf];
			await deliver(`rep:${tf}:${r.at}`, reportText(r, d && d.kind !== "signal" ? d.reason : null));
		}
	}
	const guard = guardState(journal, now);
	if (guard.active)
		await deliver(
			`guard:${guard.rule}:${guard.until ?? "manual"}`,
			`⛔️ <b>توقف الحماية</b>\n${fmt.esc(guard.reason)}`,
		);

	// Broker feed watch: say once when it stops during market hours, and once when it is back.
	let feedDownSince = state.feedDownSince;
	if (fresh && feedDownSince !== null) {
		await deliver(
			`feed:up:${feedDownSince}`,
			"✅ <b>عادت بيانات وسيطك</b>\nالتحليل والإشارات يعملان من جديد.",
		);
		feedDownSince = null;
	} else if (
		!fresh &&
		feedDownSince === null &&
		quote !== null &&
		now - quote.at > FEED_DOWN_MS &&
		!isWeekendWindow(now)
	) {
		feedDownSince = quote.at;
		await deliver(
			`feed:down:${quote.at}`,
			`⚠️ <b>توقفت بيانات وسيطك</b> منذ ${fmt.esc(fmt.clock(quote.at))}\nهل أُغلق الكمبيوتر أو MT4؟ لا تحليل ولا إشارات حتى تعود.`,
		);
	}

	let lastDaily = state.lastDaily;
	const today = damascusDate(now);
	if (lastDaily !== today && new Date(now).getUTCHours() >= DAILY_HOUR_UTC) {
		if (await deps.send(dailyReport({ ...state, journal }, now, quote))) lastDaily = today;
	}

	if (sent.length > MAX_SENT) sent = sent.slice(-MAX_SENT);
	return {
		state: {
			...state,
			journal: journal.slice(-MAX_JOURNAL),
			lastBar,
			sent,
			lastDaily,
			decisions,
			reports,
			feedDownSince,
		},
		log,
	};
}
