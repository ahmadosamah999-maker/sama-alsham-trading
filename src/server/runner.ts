import { upcomingEvents } from "../analysis/news";
import { PARAMS_V1, type StrategyParams } from "../analysis/params";
import * as fmt from "../app/format";
import { addSignal, type JournalEntry, parseJournal, settle, signalStep } from "../app/journal";
import { costsFor, DEFAULT_PLATFORM } from "../app/platform";
import { guardState } from "../app/risk-guard";
import { loadSnapshot } from "../app/snapshot";
import { resultMessage, signalMessage } from "../app/telegram";
import { roundSignalLevels } from "../core/ticks";
import { INTERVALS, type Timeframe } from "../core/types";
import { type FetchLike, fetchContractRules } from "../data/binance";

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

const TF_AR: Record<Timeframe, string> = {
	"1m": "دقيقة",
	"5m": "5 دقائق",
	"10m": "10 دقائق",
	"15m": "15 دقيقة",
	"1h": "ساعة",
};
const STRATEGY_AR = {
	trend_pullback: "ارتداد في اتجاه قوي",
	mean_reversion: "ارتداد من حد Bollinger",
} as const;
const STATUS_AR = {
	win: "وصلت الهدف",
	loss: "ضربت وقف الخسارة",
	expired: "انتهت مدتها",
} as const;

export const WELCOME = [
	"<b>✅ تم تشغيل الإرسال الدائم · سما الشام</b>",
	"الخادم يحلل الذهب كل دقيقة على فريمات 5 دقائق و15 دقيقة وساعة، ويرسل هنا كل إشارة ونتيجتها حتى وهاتفك مغلق.",
	"كل صباح يصلك تقرير قصير يؤكد أن النظام يعمل.",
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
}

export const EMPTY_STATE: BotState = {
	journal: [],
	lastBar: {},
	sent: [],
	lastDaily: "",
	tickSize: null,
};

/** Reads stored state; anything unreadable starts fresh rather than crashing the server. */
export function parseState(raw: unknown): BotState {
	if (typeof raw !== "object" || raw === null) return EMPTY_STATE;
	const o = raw as Record<string, unknown>;
	const lastBar: Record<string, number> = {};
	if (typeof o["lastBar"] === "object" && o["lastBar"] !== null) {
		for (const [k, v] of Object.entries(o["lastBar"])) if (typeof v === "number") lastBar[k] = v;
	}
	return {
		journal: parseJournal(JSON.stringify(o["journal"] ?? [])),
		lastBar,
		sent: Array.isArray(o["sent"]) ? o["sent"].filter((x) => typeof x === "string") : [],
		lastDaily: typeof o["lastDaily"] === "string" ? o["lastDaily"] : "",
		tickSize: typeof o["tickSize"] === "string" ? o["tickSize"] : null,
	};
}

export interface RunDeps {
	readonly fetchFn: FetchLike;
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

export function signalText(e: JournalEntry, tickSize: string | null): string {
	const s = e.signal;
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
		zone: lv.zone,
		stop: lv.stop,
		target: lv.target,
		platform: "Binance. في MT4 أضف فرق سعر وسيطك (يظهر في التطبيق)",
		issued: fmt.dateTime(s.issuedAt + 1),
		expires: fmt.dateTime(s.expiresAt),
	});
}

export function resultText(e: JournalEntry): string {
	const tf = tfOfStep(signalStep(e.signal));
	const tfAr = tf ? TF_AR[tf] : "";
	if (e.status === "cancelled") {
		return `⚪️ أُلغيت إشارة ${e.signal.side === "long" ? "الشراء" : "البيع"} · فريم ${tfAr}\nفتحت الشمعة التالية خارج منطقة الدخول، فلا تدخل.`;
	}
	return resultMessage({
		side: e.signal.side,
		timeframe: tfAr,
		status: STATUS_AR[e.status as keyof typeof STATUS_AR],
		r: e.r ?? 0,
	});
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
			if (!snap.dataStatus.ok) {
				log.push(`${tf}: ${snap.dataStatus.reason}`);
				continue; // try again next minute
			}
			journal = settle(journal, snap.candles, params, costs, step);
			const d = snap.decision;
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
			await deliver(sigKey, signalText(e, state.tickSize));
		// A result only follows a signal the user actually received.
		if (e.status !== "open" && sent.includes(sigKey)) await deliver(`res:${e.id}`, resultText(e));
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
		},
		log,
	};
}
