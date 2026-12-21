import { BREAKOUT, breakoutAt } from "../analysis/breakout";
import { type DayReport, dayReport, dayStartOf, goldenAt } from "../analysis/day";
import type { Signal } from "../analysis/decide";
import { type DeepDay, deepDay, deepDayLines } from "../analysis/deep-day";
import {
	divergences,
	type Extras,
	extrasLines,
	fibonacci,
	hourlyMove,
	pivotPoints,
	sessionVwap,
	type UsdStrength,
	usdStrength,
} from "../analysis/extras";
import {
	biasLabel,
	type CandleSet,
	CONTEXT_TFS,
	type MarketReport,
	marketReport,
	SESSION_AR,
} from "../analysis/market-report";
import { blockingEvent, type EconEvent, upcomingEvents } from "../analysis/news";
import { PARAMS_V1, type StrategyParams } from "../analysis/params";
import { extremeIdea, moveIdea, PRACTICE } from "../analysis/practice";
import { effectiveRR, qualityBlock } from "../analysis/quality";
import { isBrokerBreak, isWeekendWindow, marketClose } from "../analysis/session";
import {
	breakoutSetup,
	goldenSetup,
	gradeGreen,
	readPatterns,
	type Setup,
} from "../analysis/setups";
import { SHOCK_AR, SHOCK_PAUSE_MS, type Shock, shockAt } from "../analysis/shock";
import { knownAt, zigzag } from "../analysis/zigzag";
import * as fmt from "../app/format";
import {
	addSignal,
	capJournal,
	entryId,
	type JournalEntry,
	parseJournalReport,
	settle,
	signalStep,
} from "../app/journal";
import { costsFor, type Platform } from "../app/platform";
import { exposureBlock, guardState } from "../app/risk-guard";
import { loadSnapshot, type Snapshot } from "../app/snapshot";
import { signalMessage } from "../app/telegram";
import { type Costs, managedStop } from "../backtest/outcome";
import { closedCandles } from "../core/candles";
import { roundSignalLevels } from "../core/ticks";
import { type Candle, INTERVALS, type Timeframe } from "../core/types";
import {
	type BrokerQuote,
	freshQuote,
	isQuoteFresh,
	type MarketSource,
	spreadOf,
	tickSizeOf,
} from "../data/source";
import { ema } from "../indicators";
import { FAILURE_AR, failureReasons, learnedWeights, topFailures } from "../learning/failure";
import {
	AI_TFS,
	type AiName,
	type AiResult,
	type AiVote,
	MAX_VOTES,
	marketBrief,
	nextOpen,
	parseAiVotes,
	parseVotes,
	scoreVotes,
} from "./ai";
import {
	type AskTf,
	bigPictureLine,
	chaseWarning,
	driverLines,
	readMarket,
	type SystemDecision,
} from "./candle-analysis";
import { feedDownText, KEYBOARD, marketClosedText, type UserSettings } from "./commands";
import {
	AI_MEMBERS,
	type AiMember,
	expelledText,
	isExpelled,
	MEMBER,
	MEMBERS,
	memberBrief,
	RULE_MEMBERS,
	ruleVotes,
} from "./council";
import { dayText } from "./day-report";
import { signalFlags } from "./filters";
import type { FeedStatus } from "./ingest";
import {
	type HeldSignal,
	ideaResultText,
	ideaText,
	keepHeld,
	newsWithin,
	parseHeld,
	weeklyDue,
	weeklyReport,
} from "./insights";
import { STATUS_AR, STRATEGY_AR, TF_AR } from "./labels";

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
/**
 * The deep day is read on 15-minute closes only: between them (5-minute runs) the last one
 * is kept, as long as it is of the same broker day.
 */
export function deepKept(
	fresh: ReadonlyArray<string> | null,
	day: DayReport,
	prev: BotState["day"],
): { readonly deep?: ReadonlyArray<string> } {
	if (fresh) return { deep: fresh };
	const old = prev?.report.dayStart === day.dayStart ? prev.deep : undefined;
	return old ? { deep: old } : {};
}

/** The rule members' hourly votes on the next 1-hour candle (sitting members only). */
export function ruleMemberVotes(
	facts: DeepDay,
	votes: ReadonlyArray<AiVote>,
	now: number,
	lastOpen: number | undefined,
): AiVote[] {
	const rv = ruleVotes(facts);
	return RULE_MEMBERS.flatMap((m) => {
		const v = rv[m];
		return v && !isExpelled(votes, m)
			? [
					{
						ai: m,
						tf: "1h" as const,
						dir: v.dir,
						at: now,
						start: nextOpen(now, AI_STEPS["1h"], lastOpen),
					},
				]
			: [];
	});
}

/** Hourly candles behind the deep day's counts (about four months). */
export const DEEP_HOURS = 2600;
/** Broker data older than this during market hours means the feed has stopped. */
export const FEED_DOWN_MS = 10 * 60_000;
/** No price for this long after the closing hour: the broker has closed. */
const MARKET_QUIET_MS = 2 * 60_000;
/** Used only when no fresh broker quote is known. */
export const FALLBACK_SPREAD = 0.35;
/**
 * Timeframes where the 🟢 rules are still sent. 2019-2022: 5m −0.22R and 1h −0.31R per
 * trade (clear losers, stopped); 15m −0.05R (near break-even, kept as experimental).
 */
/**
 * Breakout signals are off: with the trade management really tested, the portfolio earns
 * +0.057R a trade, does not beat random entries and loses at double spread (docs/RESEARCH.md,
 * correction of batch 4). Stopped by the user's decision on 2026-12-15.
 */
export const BREAKOUT_LIVE = false;

/**
 * Families sent to the user. 🟢 (the V1 rules: -0.05R on 15m in 2019-2022) and 🔥 (today's
 * levels: never tested) are measured in the shadow only, until a family shows a positive
 * expectancy on 300 shadow trades (review 2026-12-17; docs/DECISIONS.md 4.13).
 */
/** Candle length of each timeframe the assistants vote on. */
const AI_STEPS: Record<AskTf, number> = {
	"5m": 5 * 60_000,
	"15m": 15 * 60_000,
	"30m": 30 * 60_000,
	"1h": 3_600_000,
	"4h": 4 * 3_600_000,
	"1d": 86_400_000,
};

export const LIVE_TIERS: ReadonlyArray<"green" | "yellow" | "hot"> = ["yellow"];
export const GREEN_TFS: ReadonlyArray<Timeframe> = ["15m"];

/** Shadow trades kept (the oldest settled ones are dropped; open ones never). */
export const MAX_SHADOW = 500;

/** Entries kept in the state; older settled ones move to the archive table, never deleted. */
export const MAX_JOURNAL = 1000;
const MAX_SENT = 1000;
/** Daily report hour, Damascus time (UTC+3). */
const DAILY_HOUR_UTC = 6;

export const WELCOME = [
	"<b>✅ سما الشام 1.0 · محلل الذهب الدائم</b>",
	"يحلل شموع وسيطك في MT4 لحظة إغلاقها، على 5 دقائق و15 دقيقة وساعة، مع سياق 4 ساعات واليوم.",
	"الجديد: أنماط الشموع والرسم (تتكوّن / مكتملة) مع سجلها التاريخي، إشارات تجريبية بدرجة A/B/C وأسباب معها وضدها، تحليل سبب كل خسارة، وتنبيه فوري ⚡️ عند الحركات المفاجئة.",
	"يرسل هنا: كل إشارة ونتيجتها بالتفصيل، وتقرير تحليل عند كل شمعة 15 دقيقة وساعة، وتقريراً صباحياً.",
	"",
	"الأوامر: /status حالة السوق الآن · /price سعر وسيطك · /balance رصيدك لحساب اللوت · /help",
	"",
	"<i>مساعد تحليل احتمالي، والقرار لك. النظام لا ينفذ صفقات أبداً.</i>",
].join("\n");

/** Bumped when the keyboard changes, so the new buttons reach the chat once. */
/** Prices arrived with a wrong or empty key (said at most once an hour). */
export const BAD_KEY_TEXT = [
	"⚠️ <b>وصلت أسعار بمفتاح خاطئ أو فارغ</b>، ورُفضت.",
	"إن كان هذا جهازك: افتح خصائص SamaFeed ثم Inputs، واضغط Load واختر <code>sama.set</code>.",
	"إن لم يكن جهازك: اطلب تغيير المفتاح، فقد يكون أحد آخر يحاول الإرسال.",
].join("\n");

export const KEYS_KEY = "keys:7";

export const KEYS_TEXT = [
	"⌨️ <b>أزرار أبسط</b>",
	"🕯 5 د · 15 د · ساعة: الخلاصة والقرار في شاشة واحدة.",
	"🔍 التفاصيل: المؤشرات والمستويات والسيناريوهات لآخر فريم.",
	"👥 المجلس: خمسة أعضاء ومحامي الشيطان ومدير المخاطر، ثم القرار.",
	"☰ المزيد: 4 ساعات، يوم، السعر، الإشارات، الحالة، الحاسبة، والمساعدان.",
	"الإشارات تصلك وحدها كما هي، ولم يتغير فيها شيء.",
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
	/** No new signal before this time (UTC ms): a sudden move was just detected. */
	readonly shockUntil: number;
	/** Damaged journal entries set aside when the state was read (reported in the log). */
	readonly journalDropped?: number | undefined;
	/** The latest "gold today" report and its extra readings, for /scan. */
	readonly day: {
		readonly report: DayReport;
		readonly notes: ReadonlyArray<string>;
		/** 🗺 The deep day (analysis/deep-day.ts), as Telegram lines, for «📊 الذهب اليوم». */
		readonly deep?: ReadonlyArray<string> | undefined;
	} | null;
	/** Signals the send gate held back in the last week (for /why and the weekly report). */
	readonly held: ReadonlyArray<HeldSignal>;
	/**
	 * Shadow mode: every held signal as a virtual trade, settled by the same rules and never
	 * sent. Its `note` keeps the gate's reason. Kept apart from the journal, so it never counts
	 * for exposure, the guard, messages or the learned weights.
	 */
	readonly shadow: ReadonlyArray<JournalEntry>;
	/** 🧪 Practice ideas as virtual trades (`note` = "from|move"), reported, never the journal. */
	readonly ideas: ReadonlyArray<JournalEntry>;
	/** 🤖✨ The assistants' scored votes on the next candle of each timeframe. */
	readonly aiVotes: ReadonlyArray<AiVote>;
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
	shockUntil: 0,
	day: null,
	held: [],
	shadow: [],
	ideas: [],
	aiVotes: [],
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function parseSettings(raw: unknown): UserSettings {
	const s = isObject(raw) ? raw : {};
	const tfs = ["5m", "15m", "30m", "1h", "4h", "1d"] as const;
	const lastTf = tfs.find((t) => t === s["lastTf"]);
	return {
		balance: typeof s["balance"] === "string" ? s["balance"] : null,
		...(lastTf ? { lastTf } : {}),
		...(s["ideas"] === false ? { ideas: false } : {}),
		...(Array.isArray(s["aiAt"])
			? { aiAt: s["aiAt"].filter((t): t is number => typeof t === "number").slice(-50) }
			: {}),
	};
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
		journal: journalOf(raw["journal"]).entries,
		journalDropped: journalOf(raw["journal"]).dropped,
		lastBar,
		sent: Array.isArray(raw["sent"]) ? raw["sent"].filter((x) => typeof x === "string") : [],
		lastDaily: typeof raw["lastDaily"] === "string" ? raw["lastDaily"] : "",
		settings: parseSettings(raw["settings"]),
		decisions,
		reports,
		feedDownSince: typeof raw["feedDownSince"] === "number" ? raw["feedDownSince"] : null,
		shockUntil: typeof raw["shockUntil"] === "number" ? raw["shockUntil"] : 0,
		// Written only by this server; kept as it is (display only).
		day:
			isObject(raw["day"]) && isObject(raw["day"]["report"]) && Array.isArray(raw["day"]["notes"])
				? (raw["day"] as unknown as BotState["day"])
				: null,
		held: parseHeld(raw["held"]),
		shadow: journalOf(raw["shadow"]).entries,
		ideas: journalOf(raw["ideas"]).entries,
		aiVotes: parseAiVotes(raw["aiVotes"]),
	};
}

export interface RunDeps {
	/** The user's broker candles (stored by the EA). */
	readonly source: MarketSource;
	/** Latest broker quote, or null if the EA never sent one. */
	readonly quote: BrokerQuote | null;
	readonly now: () => number;
	/**
	 * Sends one HTML message; resolves true only when Telegram confirmed delivery. `keyboard`
	 * attaches the reply keyboard (the buttons under the chat).
	 */
	readonly send: (text: string, keyboard?: unknown) => Promise<boolean>;
	readonly timeframes?: ReadonlyArray<Timeframe>;
	/** Asks a council member for its hourly vote (memberVoteRules); none = no member votes. */
	readonly councilVote?: (m: AiMember, brief: string) => Promise<AiResult>;
	/** Asks an assistant for its short vote (AI_VOTE_RULES); none = no votes collected. */
	readonly aiVote?: (ai: AiName, brief: string) => Promise<AiResult>;
	/** SamaFeed's last status report (4.6+), to say why the feed stopped. */
	readonly feed?: FeedStatus | null;
	/** Families sent to the user (default LIVE_TIERS). */
	readonly liveTiers?: ReadonlyArray<"green" | "yellow" | "hot">;
	/** Send breakout signals (default BREAKOUT_LIVE). */
	readonly breakoutLive?: boolean;
	/** Timeframes where 🟢 signals are sent (default GREEN_TFS). */
	readonly greenTimeframes?: ReadonlyArray<Timeframe>;
	readonly params?: StrategyParams;
	/**
	 * Claims a message key in the database before sending (atomic: true only for the first
	 * claim of a key), so a message can never go out twice, even if two runs overlap or a run
	 * dies after sending and before saving its state. Absent in tests: the state list is used.
	 */
	readonly claim?: (key: string) => Promise<boolean>;
	/** Frees a claimed key when the send failed, so the next run tries again. */
	readonly release?: (key: string) => Promise<void>;
	/** Hourly candles of the dollar pairs from the broker (for the dollar's strength). */
	readonly fx?: (symbol: FxSymbol) => Promise<Candle[]>;
}

export type FxSymbol = "EURUSD" | "USDJPY" | "XAGUSD";

const journalOf = (raw: unknown) => parseJournalReport(JSON.stringify(raw ?? []));

export interface RunResult {
	/** Settled entries moved out of the state (to be stored in the archive). */
	readonly archived: ReadonlyArray<JournalEntry>;
	readonly state: BotState;
	readonly log: ReadonlyArray<string>;
}

/**
 * The one gate every signal family passes before it is sent (review phase 3), in order:
 * a usable grade, an open market, no high-impact news, the loss guard, no shock pause, the
 * 1% open-risk cap, and a reward that still pays after the spread from the worst entry.
 * Returns why the signal is held back, or null to send it.
 */
export function sendBlock(
	setup: Setup,
	tf: Timeframe,
	ctx: {
		readonly journal: ReadonlyArray<JournalEntry>;
		readonly now: number;
		readonly shockUntil: number;
		readonly spread: number;
		readonly events?: ReadonlyArray<EconEvent>;
		/** Families sent to the user (default LIVE_TIERS); the others go to the shadow. */
		readonly live?: ReadonlyArray<"green" | "yellow" | "hot">;
	},
): string | null {
	const sig = setup.signal;
	if (!setup.send || setup.graded.grade === null) return `grade (score ${setup.graded.score})`;
	const at = sig.issuedAt + 1;
	if (isWeekendWindow(at) || isBrokerBreak(at)) return "market closing or closed";
	const ev = blockingEvent(at, INTERVALS[tf], ctx.events);
	if (ev) return `news ${ev.title}`;
	const guard = guardState(ctx.journal, ctx.now);
	if (guard.active) return guard.rule;
	if (at < ctx.shockUntil) return "shock";
	const block = exposureBlock(ctx.journal, sig, ctx.now) ?? qualityBlock(sig, ctx.spread);
	if (block) return block;
	// Passed every check, but its family has no proof yet: measured in the shadow, not sent.
	return (ctx.live ?? LIVE_TIERS).includes(sig.tier ?? "green") ? null : "shadow";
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

/**
 * The loss at the stop for each 0.01 lot (1 ounce), from the worst edge of the entry zone and
 * with the spread: the user sizes the trade with /calc.
 */
export function perLotLine(e: JournalEntry): string {
	const s = e.signal;
	const entry = s.side === "long" ? s.entryZone[1] : s.entryZone[0];
	const loss = Math.abs(entry - s.stop) + spreadAt(e);
	const risk =
		s.strategy === "breakout" ? ` · خاطر بـ ${Number(BREAKOUT.riskFraction) * 100}% فقط` : "";
	return `كل 0.01 لوت = ${loss.toFixed(2)}$ خسارة عند الوقف · احسب حجمك بـ /calc${risk}`;
}

export function signalText(
	e: JournalEntry,
	tickSize: string,
	_u: UserSettings = EMPTY_SETTINGS,
	now = 0,
	context: ReadonlyArray<string> = [],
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
		size: perLotLine(e),
		effectiveRR: effectiveRR(e.signal, spreadAt(e) / 2),
		sent: fmt.dateTimeSec(now),
		context,
	});
}

const RESULT_ICON = { win: "✅", loss: "❌", expired: "⏱" } as const;

/** Result with the exact simulated fill: entry and exit prices and times to the second. */
export function resultText(e: JournalEntry, _u: UserSettings = EMPTY_SETTINGS): string {
	const tf = tfOfStep(signalStep(e.signal));
	const tfAr = tf ? TF_AR[tf] : "";
	const side = e.signal.side === "long" ? "الشراء" : "البيع";
	if (e.status === "cancelled" || e.status === "open") {
		return `⚪️ أُلغيت إشارة ${side} · فريم ${tfAr}\nفتحت الشمعة التالية خارج منطقة الدخول، فلا تدخل.`;
	}
	const r = e.r ?? 0;
	const tier = e.signal.tier ? { green: "⭐ ", yellow: "🔸 ", hot: "🔥 " }[e.signal.tier] : "";
	const lines = [
		`${RESULT_ICON[e.status]} <b>${STATUS_AR[e.status]} ${r >= 0 ? "+" : ""}${r.toFixed(2)}R</b> · نتيجة إشارة ${side}`,
		`${tier}فريم ${fmt.esc(tfAr)}${e.signal.grade ? ` · الدرجة ${e.signal.grade}` : ""}${e.signal.pattern ? ` · ${fmt.esc(e.signal.pattern)}` : ""}`,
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
		// The system takes no trades and sizes none: the result per 0.01 lot (1 ounce).
		const usd = (f.exitPrice - f.entryPrice) * (e.signal.side === "long" ? 1 : -1);
		lines.push(`لكل 0.01 لوت: <b>${usd >= 0 ? "+" : "−"}${Math.abs(usd).toFixed(2)}$</b>`);
		lines.push("<i>أسعار وسيطك، وتشمل نصف السبريد عند الدخول ونصفه عند الخروج.</i>");
	}
	if (e.why?.length)
		lines.push("", "<b>🔍 لماذا خسرت</b>", ...e.why.map((w) => `• ${fmt.esc(w.text)}`));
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
	const tierLine = (tier: "green" | "yellow" | "hot", icon: string) => {
		const all = state.journal.filter(
			(e) =>
				(e.signal.tier ?? "green") === tier &&
				(e.status === "win" || e.status === "loss" || e.status === "expired"),
		);
		if (!all.length) return `${icon} لا نتائج بعد`;
		const wins = all.filter((e) => (e.r ?? 0) > 0).length;
		const total = all.reduce((s2, e) => s2 + (e.r ?? 0), 0);
		return `${icon} ${all.length} صفقة · نجاح ${Math.round((100 * wins) / all.length)}% · المجموع ${fmt.r(total)}`;
	};
	const top = topFailures(state.journal);
	const lessons = Object.keys(learnedWeights(state.journal).weights);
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
		"<b>السجل الكامل</b> (كل نوع وحده)",
		tierLine("green", "⭐"),
		tierLine("yellow", "🔸"),
		tierLine("hot", "🔥"),
		...(top.length
			? [
					`أكثر أسباب الخسارة: ${top.map((t) => `${FAILURE_AR[t.key as keyof typeof FAILURE_AR] ?? t.key} (${t.count})`).join("، ")}`,
				]
			: []),
		...(lessons.length
			? [`دروس مطبّقة الآن: ${lessons.length} عامل صار وزنه ضد الإشارات أكبر`]
			: []),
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

/** A high-impact release in the next 4 hours, as "title HH:MM", or null. */
export function eventSoon(now: number): string | null {
	const ev = upcomingEvents(now, 1).find((e) => e.at >= now && e.at <= now + 4 * 3_600_000);
	return ev ? `${ev.title} ${fmt.clock(ev.at)}` : null;
}

/** One line per context fact, for the signal message. */
export function contextLines(r: MarketReport | null): string[] {
	if (!r) return [];
	const above = r.levels.above[0];
	const below = r.levels.below[0];
	return [
		`الميل العام: ${biasLabel(r.bias)} (${r.bias >= 0 ? "+" : ""}${r.bias}) · الهيكل: ${r.structure.label}`,
		`الجلسة: ${SESSION_AR[r.session]} · التذبذب: ${VOL_AR[r.volatility]} (ATR ${r.atr.toFixed(2)}$)`,
		...(above ? [`أقرب مقاومة: ${above.price.toFixed(2)}`] : []),
		...(below ? [`أقرب دعم: ${below.price.toFixed(2)}`] : []),
		...(r.notes ?? []),
	];
}

const VOL_AR = { calm: "هادئ", normal: "طبيعي", high: "مرتفع" } as const;

export function shockText(sh: Shock, open: ReadonlyArray<JournalEntry>): string {
	const dir = sh.direction === "up" ? "⬆️ صعود" : "⬇️ هبوط";
	return [
		`⚡️ <b>حركة مفاجئة على الذهب</b> · ${SHOCK_AR[sh.kind]}`,
		`${dir} ${sh.move.toFixed(2)}$ (${sh.atrMultiple.toFixed(1)} ضعف التذبذب المعتاد)`,
		`عند إغلاق ${fmt.esc(fmt.dateTimeSec(sh.at + 1))}`,
		"",
		`لا إشارات جديدة لمدة ${SHOCK_PAUSE_MS / 60_000} دقيقة: السبريد يتسع والحركة عشوائية بعد الصدمات.`,
		...(open.length ? [`⚠️ لديك ${open.length} إشارة مفتوحة: راجع وقفك الآن.`] : []),
		"<i>غالباً بسبب خبر أو تصريح مفاجئ. انتظر حتى يهدأ السوق.</i>",
	].join("\n");
}

export async function runOnce(input: BotState, deps: RunDeps): Promise<RunResult> {
	const params = deps.params ?? PARAMS_V1;
	const log: string[] = [];
	const held: HeldSignal[] = [];
	let shadow: ReadonlyArray<JournalEntry> = input.shadow;
	let ideas: ReadonlyArray<JournalEntry> = input.ideas;
	let aiVotes: AiVote[] = [...input.aiVotes];
	if (input.journalDropped)
		log.push(`journal: ${input.journalDropped} damaged entr(y/ies) set aside, the rest kept`);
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
	const snaps = new Map<Timeframe, Snapshot>();
	let day: DayReport | null = null;
	let deep: string[] | null = null;
	let deepFacts: DeepDay | null = null;
	/** Lines under "gold today": the big picture, the news ahead, a don't-chase warning. */
	let dayNotes: ReadonlyArray<string> = [];
	let shockUntil = state.shockUntil;
	const shocks: Shock[] = [];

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
			const before = new Set(journal.filter((e) => e.status === "loss").map((e) => e.id));
			journal = settle(journal, snap.candles, params, costs, step).map((e) =>
				// Each new loss is examined at once: why did it lose?
				e.status === "loss" && !before.has(e.id) && signalStep(e.signal) === step
					? { ...e, why: failureReasons(e, snap.candles, step, params.maxBarsInTrade) }
					: e,
			);
			// Managed trades: where their stop stands now (sent when it has moved enough).
			journal = journal.map((e) => updateStop(e, snap.candles, step, costs));
			shadow = settle(shadow, snap.candles, params, costs, step);
			ideas = settle(ideas, snap.candles, params, costs, step);
			// Sudden moves are read on the fastest timeframe, the moment its candle closes.
			if (tf === "5m") {
				const sh = shockAt(snap.candles, snap.features.atr14, snap.candles.length - 1);
				if (sh && now - (sh.at + 1) < FEED_DOWN_MS) {
					shocks.push(sh);
					shockUntil = Math.max(shockUntil, sh.at + 1 + SHOCK_PAUSE_MS);
					log.push(`5m: shock ${sh.kind} ${sh.direction} ${sh.atrMultiple.toFixed(1)} ATR`);
				}
			}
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
			lastBar[tf] = lastC.openTime;
			newBars.push(tf);
			snaps.set(tf, snap);
		} catch (err) {
			log.push(`${tf}: ${String(err)}`);
		}
	}

	// Context (all timeframes), then grading and pattern setups for every new candle.
	if (newBars.length) {
		let set: CandleSet = {};
		try {
			set = await contextSet(deps.source, now);
		} catch (err) {
			log.push(`report: ${String(err)}`);
		}
		const learned = learnedWeights(journal).weights;
		const soon = eventSoon(now);
		let usd: UsdStrength | null = null;
		let silver: { readonly changePct: number; readonly hours: number } | null = null;
		if (deps.fx) {
			try {
				usd = usdStrength(await deps.fx("EURUSD"), await deps.fx("USDJPY"));
				silver = hourlyMove(await deps.fx("XAGUSD"));
			} catch (err) {
				log.push(`fx: ${String(err)}`);
			}
		}
		/**
		 * The ONE gate every family passes before a signal is sent: its grade, the live filters
		 * (weekend, daily break, news), the guard, a recent shock, the total open risk and the
		 * signal's real worth after costs. No family skips any of them.
		 */
		const tryAdd = (tf: Timeframe, setup: Setup) => {
			const sig: Signal = setup.signal;
			const icon = sig.tier === "yellow" ? "🟡" : sig.tier === "hot" ? "🔥" : "🟢";
			const tag = `${tf}: ${icon} ${sig.side} ${sig.grade ?? ""}`;
			const why = sendBlock(setup, tf, {
				journal,
				now,
				shockUntil,
				spread: 2 * costs.slippage,
				...(deps.liveTiers ? { live: deps.liveTiers } : {}),
			});
			// Marks only (measured on the board); they change nothing about sending.
			const flags = signalFlags(sig, { votes: aiVotes, spread: 2 * costs.slippage, now });
			const mark = (e: JournalEntry) =>
				e.id === entryId(sig) && e.flags === undefined ? { ...e, flags } : e;
			if (why) {
				shadow = addSignal(shadow, { ...sig }, now, costs).map((e) =>
					mark(e.id === entryId(sig) && e.note === "" ? { ...e, note: why } : e),
				);
				held.push({
					at: sig.issuedAt + 1,
					tf,
					side: sig.side,
					tier: sig.tier ?? "green",
					price: sig.reference,
					why,
				});
				return void log.push(`${tag} held back: ${why}`);
			}
			journal = addSignal(journal, sig, now, costs).map(mark);
			log.push(`${tag} signal`);
			if (sig.tier !== "green")
				decisions[tf] = {
					...(decisions[tf] as DecisionView),
					kind: "signal",
					reason: `${icon} ${sig.side === "long" ? "شراء" : "بيع"} · ${sig.pattern ?? ""}`,
				};
		};
		for (const tf of newBars) {
			const snap = snaps.get(tf) as Snapshot;
			const step = INTERVALS[tf];
			const report = marketReport(tf, set, now);
			const d = snap.decision;
			// The 🟢 rules lose clearly on 5m and 1h (docs/RESEARCH.md): sent on 15m only.
			if (d.kind === "signal" && (deps.greenTimeframes ?? GREEN_TFS).includes(tf))
				tryAdd(tf, gradeGreen(d.signal, tf, report, learned, soon));
			const last = snap.candles.at(-1) as (typeof snap.candles)[number];
			// 🧪 Practice ideas on the 15-minute close: a clear move, or a rejected day extreme.
			if (
				tf === "15m" &&
				!isWeekendWindow(last.closeTime + 1) &&
				!isBrokerBreak(last.closeTime + 1)
			) {
				const n = snap.candles.length - 1;
				const start = dayStartOf(set["1d"] ?? [], now);
				const today = snap.candles.filter((c) => c.openTime >= start);
				const idea =
					moveIdea(snap.candles, n, step) ??
					(today.length >= 2
						? extremeIdea(
								snap.candles,
								n,
								Math.max(...today.map((c) => c.high)),
								Math.min(...today.map((c) => c.low)),
								step,
							)
						: null);
				// One idea per move: none while one of the same kind and side is open or recent.
				const recent = (e: JournalEntry) =>
					e.signal.strategyVersion === idea?.signal.strategyVersion &&
					e.signal.side === idea.signal.side &&
					(e.status === "open" ||
						e.signal.issuedAt > idea.signal.issuedAt - PRACTICE.windowBars * step);
				if (idea && !ideas.some(recent)) {
					// Always recorded and settled; sent only when the user wants them, never just
					// before high-impact news nor during a shock pause (review 2026-12-17).
					const at = idea.signal.issuedAt + 1;
					const quiet =
						state.settings.ideas === false
							? "off"
							: blockingEvent(at, INTERVALS["15m"])
								? "news"
								: at < shockUntil
									? "shock"
									: "";
					ideas = addSignal(ideas, idea.signal, now, costs).map((e) =>
						e.id === entryId(idea.signal) && e.note === ""
							? { ...e, note: `${idea.from.toFixed(2)}|${idea.move.toFixed(2)}|${quiet}` }
							: e,
					);
					log.push(
						`15m: 🧪 ${idea.kind} ${idea.signal.side}${quiet ? ` (not sent: ${quiet})` : ""}`,
					);
				}
			}
			// The live filters that apply to every signal: weekend, daily break, news.
			const quiet =
				!isWeekendWindow(last.closeTime + 1) &&
				!isBrokerBreak(last.closeTime + 1) &&
				blockingEvent(last.closeTime + 1, step) === null;
			const reading = readPatterns({
				candles: snap.candles,
				tf,
				stepMs: step,
				costs,
				maxBars: params.maxBarsInTrade,
				report,
				learned,
				eventSoon: soon,
			});
			if (report) {
				const pv = knownAt(zigzag(snap.candles), snap.candles.length - 1);
				const prevDay = (set["1d"] ?? []).at(-1);
				const extras: Extras = {
					divergences: divergences(pv, snap.features.rsi14, snap.features.macdHist),
					fib: fibonacci(pv, last.close),
					pivots: prevDay ? pivotPoints(prevDay) : null,
					vwap: sessionVwap(snap.candles),
					usd,
				};
				reports[tf] = {
					...report,
					patterns: reading.views,
					extras,
					notes: extrasLines(extras, last.close),
				};
			}
			if (quiet) for (const setup of reading.setups) tryAdd(tf, setup);
			// The breakout portfolio, on the hourly candle in the daily trend: stopped by default
			// (BREAKOUT_LIVE, docs/DECISIONS.md 4.7).
			if (tf === "1h" && quiet && (deps.breakoutLive ?? BREAKOUT_LIVE)) {
				const daily = set["1d"] ?? [];
				const day = daily.at(-1) ?? null;
				const ev = ema(
					daily.map((c) => c.close),
					50,
				).at(-1);
				const n = snap.candles.length - 1;
				const b = breakoutAt(
					snap.candles,
					snap.features.atr14,
					n,
					day && ev != null ? day.close > ev : null,
					day,
				);
				if (b)
					tryAdd(
						tf,
						breakoutSetup(
							snap.candles,
							n,
							b,
							snap.features.atr14[n] as number,
							step,
							report,
							learned,
							soon,
						),
					);
			}
		}
		// "Gold today" from today's candles, and the 🔥 golden setups on the 5-minute close.
		day = dayReport({
			now,
			daily: set["1d"] ?? [],
			c5: set["5m"] ?? [],
			c15: set["15m"] ?? [],
			c1h: set["1h"] ?? [],
		});
		// 🗺 The deep day: four months of the broker's hourly candles, read on each 15-minute close.
		if (day && newBars.includes("15m")) {
			try {
				const h1 = closedCandles(await deps.source.history("1h", DEEP_HOURS), now);
				const start = day.dayStart;
				const today5 = (set["5m"] ?? []).filter((c) => c.openTime >= start);
				const dd = deepDay(today5, h1, now);
				deepFacts = dd;
				deep = dd ? deepDayLines(dd) : null;
			} catch (err) {
				log.push(`deep: ${String(err)}`);
			}
		}
		if (day) {
			const c15 = set["15m"] ?? [];
			const atr15 = readMarket(c15)?.atr;
			dayNotes = [
				bigPictureLine(set["1d"], day.price),
				...driverLines({ events: upcomingEvents(now, 1), now }),
				atr15 === undefined ? null : chaseWarning(c15, atr15),
				...(reports["15m"]?.notes ?? []),
			].filter((x): x is string => x !== null);
		}
		// 🤖✨ Scored votes: the assistants' verdict on the next candle of every timeframe, every
		// 15 minutes, silent. Earlier votes are scored as their candles close.
		aiVotes = scoreVotes(aiVotes, set as Partial<Record<AskTf, Candle[]>>, AI_STEPS, now);
		if (deps.aiVote && newBars.includes("15m")) {
			const last = (set["5m"] ?? []).at(-1);
			const brief = last
				? marketBrief(set as Partial<Record<AskTf, Candle[]>>, last.close, {
						daily: set["1d"],
						usd,
						events: upcomingEvents(now, 1),
						now,
					})
				: null;
			if (brief) {
				const ask = deps.aiVote;
				const answers = await Promise.all(
					// Gemini's free quota is small: it votes on the hour only.
					(newBars.includes("1h") ? (["groq", "gemini"] as const) : (["groq"] as const)).map(
						async (ai) => [ai, await ask(ai, brief)] as const,
					),
				);
				for (const [ai, r] of answers) {
					if (!r.ok) {
						log.push(`vote ${ai}: ${r.error.slice(0, 120)}`);
						continue;
					}
					const v = parseVotes(r.text);
					for (const tf of AI_TFS) {
						const dir = v[tf];
						const lastOpen = ((set as Partial<Record<AskTf, Candle[]>>)[tf] ?? []).at(-1)?.openTime;
						if (dir)
							aiVotes.push({ ai, tf, dir, at: now, start: nextOpen(now, AI_STEPS[tf], lastOpen) });
					}
				}
			}
		}
		// 👥 The council members vote every hour, each on its own timeframes, from its own view.
		if (deps.councilVote && newBars.includes("1h")) {
			const sets = set as Partial<Record<AskTf, Candle[]>>;
			const price = (set["5m"] ?? []).at(-1)?.close;
			if (price !== undefined) {
				const vote = deps.councilVote;
				const ctx = { daily: set["1d"], usd, silver, events: upcomingEvents(now, 1), now };
				const answers = await Promise.all(
					AI_MEMBERS.filter((m) => !isExpelled(aiVotes, m)).map(async (m) => {
						const brief = memberBrief(m, sets, price, ctx);
						return [m, brief ? await vote(m, brief) : null] as const;
					}),
				);
				for (const [m, r] of answers) {
					if (!r) continue;
					if (!r.ok) {
						log.push(`council ${m}: ${r.error.slice(0, 120)}`);
						continue;
					}
					const v = parseVotes(r.text);
					for (const tf of MEMBER[m].tfs) {
						const dir = v[tf];
						const lastOpen = (sets[tf] ?? []).at(-1)?.openTime;
						if (dir)
							aiVotes.push({
								ai: m,
								tf,
								dir,
								at: now,
								start: nextOpen(now, AI_STEPS[tf], lastOpen),
							});
					}
				}
			}
		}
		// 📊🪤 The rule members vote on the hour too, from the deep day (no AI, no cost).
		if (newBars.includes("1h") && deepFacts)
			aiVotes.push(...ruleMemberVotes(deepFacts, aiVotes, now, (set["1h"] ?? []).at(-1)?.openTime));
		const five = snaps.get("5m");
		if (day && five) {
			const last5 = five.candles.at(-1) as Candle;
			const today5 = (set["5m"] ?? []).filter((c) => c.openTime >= (day as DayReport).dayStart);
			const g = goldenAt(day, today5);
			const calm =
				!isWeekendWindow(last5.closeTime + 1) &&
				!isBrokerBreak(last5.closeTime + 1) &&
				blockingEvent(last5.closeTime + 1, INTERVALS["5m"]) === null;
			if (g && calm) {
				const n5 = five.candles.length - 1;
				const setup = goldenSetup(
					five.candles,
					g,
					five.features.atr14[n5] as number,
					INTERVALS["5m"],
					reports["5m"] ?? null,
					learned,
					soon,
				);
				if (setup) tryAdd("5m", setup);
			}
		}
	}

	// Deliver every message that is due and not yet delivered.
	let sent = [...state.sent];
	const deliver = async (key: string, text: string, keyboard?: unknown): Promise<boolean> => {
		if (sent.includes(key)) return true;
		if (deps.claim && !(await deps.claim(key))) {
			// Another run already sent it (or is sending it now).
			sent.push(key);
			return true;
		}
		if (await deps.send(text, keyboard)) {
			sent.push(key);
			return true;
		}
		await deps.release?.(key);
		log.push(`send failed: ${key}`);
		return false;
	};
	await deliver("welcome:4", WELCOME);
	await deliver(KEYS_KEY, KEYS_TEXT, KEYBOARD);
	for (const sh of shocks)
		await deliver(
			`shock:${sh.at}`,
			shockText(
				sh,
				journal.filter((e) => e.status === "open"),
			),
		);
	for (const e of journal) {
		const sigKey = `sig:${e.id}`;
		if (e.status === "open" && e.signal.expiresAt > now)
			await deliver(
				sigKey,
				signalText(e, tickSize, state.settings, now, contextLines(reportFor(e, reports))),
			);
		// Stop moves of a managed trade, after its signal went out.
		if (e.status === "open" && e.lastStop !== undefined && sent.includes(sigKey))
			await deliver(`mgmt:${e.id}:${e.lastStop.toFixed(2)}`, stopText(e, tickSize));
		// A result only follows a signal the user actually received.
		if (e.status !== "open" && sent.includes(sigKey))
			await deliver(`res:${e.id}`, resultText(e, state.settings));
	}
	// 🧪 Practice ideas and their results (virtual trades, never the journal).
	for (const e of ideas) {
		const key = `idea:${e.id}`;
		const quiet = (e.note.split("|")[2] ?? "") !== "";
		if (e.status === "open" && e.signal.expiresAt > now && !quiet)
			await deliver(key, ideaText(e, newsWithin(now, 2 * 3_600_000)));
		if (e.status !== "open" && sent.includes(key))
			await deliver(`idea-res:${e.id}`, ideaResultText(e));
	}
	// The day report at every 15-minute close (the 15m candle and the 5m one close together).
	if (day && newBars.includes("15m")) await deliver(`day:${day.at}`, dayText(day, dayNotes));
	// 🚪 A member clearly below half after 100 votes leaves the council (said once).
	for (const m of MEMBERS)
		if (isExpelled(aiVotes, m)) await deliver(`expel:${m}`, expelledText(m, aiVotes));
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
			"🟢 <b>MT4 متصل من جديد</b>\nالتحليل والإشارات يعملان، والشموع الفائتة تُعوَّض تلقائياً.",
		);
		feedDownSince = null;
	} else if (
		!fresh &&
		feedDownSince === null &&
		quote !== null &&
		now - quote.at > FEED_DOWN_MS &&
		!isWeekendWindow(now) &&
		!isBrokerBreak(now)
	) {
		feedDownSince = quote.at;
		await deliver(`feed:down:${quote.at}`, feedDownText(quote.at, deps.feed ?? null, now));
	}

	// 🔒 The market's close, said once. A price still arriving means the broker is not closed yet.
	const close = marketClose(now);
	if (close && (quote === null || now - quote.at > MARKET_QUIET_MS))
		await deliver(`closed:${close.closedAt}`, marketClosedText(close, quote?.bid ?? null));

	const week = weeklyDue(now);
	if (week)
		await deliver(
			week,
			weeklyReport(
				{ ...state, journal, shadow, ideas, held: keepHeld(state.held, held, now) },
				now,
			),
		);

	let lastDaily = state.lastDaily;
	const today = damascusDate(now);
	if (lastDaily !== today && new Date(now).getUTCHours() >= DAILY_HOUR_UTC) {
		if (await deliver(`daily:${today}`, dailyReport({ ...state, journal }, now, quote)))
			lastDaily = today;
	}

	if (sent.length > MAX_SENT) sent = sent.slice(-MAX_SENT);
	const capped = capJournal(journal, MAX_JOURNAL);
	return {
		archived: capped.removed,
		state: {
			...state,
			journalDropped: 0,
			journal: capped.kept,
			lastBar,
			sent,
			lastDaily,
			decisions,
			reports,
			feedDownSince,
			shockUntil,
			day: day ? { report: day, notes: dayNotes, ...deepKept(deep, day, state.day) } : state.day,
			held: keepHeld(state.held, held, now),
			shadow: capJournal(shadow, MAX_SHADOW).kept,
			ideas: capJournal(ideas, MAX_SHADOW).kept,
			aiVotes: aiVotes.slice(-MAX_VOTES),
		},
		log,
	};
}

/** The market report of a signal's own timeframe, if it was written for its candle. */
function reportFor(
	e: JournalEntry,
	reports: Readonly<Record<string, MarketReport>>,
): MarketReport | null {
	const tf = tfOfStep(signalStep(e.signal));
	const r = tf ? reports[tf] : undefined;
	return r && r.at === e.signal.issuedAt ? r : null;
}

/** Moves of the managed stop smaller than this share of ATR are not worth a message. */
const STOP_STEP_ATR = 0.25;

/** Records the managed stop of an open trade once it has moved enough since the last message. */
export function updateStop(
	e: JournalEntry,
	candles: ReadonlyArray<Candle>,
	step: number,
	costs: Costs,
): JournalEntry {
	if (e.status !== "open" || !e.signal.manage || signalStep(e.signal) !== step) return e;
	const idx = candles.findIndex((c) => c.openTime === e.signal.issuedAt + 1 - step);
	if (idx < 0) return e;
	const ms = managedStop(candles, { ...e.signal, index: idx }, e.costs ?? costs);
	if (!ms?.armed) return e;
	const last = e.lastStop ?? e.signal.stop;
	if (Math.abs(ms.stop - last) < STOP_STEP_ATR * e.signal.atr) return e;
	return { ...e, lastStop: ms.stop };
}

export function stopText(e: JournalEntry, tickSize: string): string {
	const s = e.signal;
	const stop = roundSignalLevels(
		s.side,
		{ stop: e.lastStop as number, target: s.target, zone: s.entryZone },
		tickSize,
	).stop;
	const atEntry = Math.abs((e.lastStop as number) - s.reference) <= 0.5 * s.atr;
	return [
		`🔒 <b>حرّك وقف الخسارة إلى <code>${stop}</code></b>`,
		`صفقة ${s.side === "long" ? "الشراء" : "البيع"} من فريم الساعة · ${fmt.esc(fmt.dateTimeSec(s.issuedAt + 1))}`,
		atEntry
			? "الصفقة صارت بلا خسارة: الوقف عند سعر الدخول."
			: "الوقف يتبع السعر ليحمي الربح، وأرسل لك كل تحريك جديد.",
		"<i>إذا لم تدخل هذه الصفقة، تجاهل الرسالة.</i>",
	].join("\n");
}

/**
 * The system's own decision on one timeframe, for the simple analysis: an open signal of the
 * journal on that timeframe (waiting for its entry or in the trade), else the rules' last
 * reading.
 */
export function systemDecision(state: BotState, tf: AskTf): SystemDecision {
	const step = INTERVALS[tf as Timeframe];
	// Open = still waiting for its entry or in the trade (settle closes it otherwise).
	const open = [...state.journal]
		.reverse()
		.find((e) => e.status === "open" && signalStep(e.signal) === step);
	if (open) return { signal: { side: open.signal.side, stop: open.signal.stop } };
	const d = state.decisions[tf as Timeframe];
	return d && d.kind !== "signal" ? { reason: d.reason } : {};
}
