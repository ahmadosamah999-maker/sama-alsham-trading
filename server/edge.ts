/**
 * Supabase Edge Function: Sama Al-Sham Trading 3.0.
 *
 * Routes (one function, one deployment):
 *   POST ?ingest=1        candles + quote from the read-only SamaFeed EA (header x-sama-key)
 *   POST (cron)           safety-net run every minute (header x-cron-secret)
 *   POST (Telegram)       bot commands, answered at once (header x-telegram-bot-api-secret-token)
 *   GET  ?candles=5m&limit=N   public broker candles for the page
 *   GET                   public feed: decisions, reports, signals, quote
 *
 * No exchange or trading keys exist anywhere; nothing here can place an order.
 * The bot token is a secret or the locked state row's bot_token; never in code.
 */

import { to30m } from "../src/analysis/day";
import { deepDay } from "../src/analysis/deep-day";
import { hourlyMove, usdStrength } from "../src/analysis/extras";
import { CONTEXT_TFS } from "../src/analysis/market-report";
import { upcomingEvents } from "../src/analysis/news";
import { isBrokerBreak, isWeekendWindow } from "../src/analysis/session";
import { guardState } from "../src/app/risk-guard";
import { closedCandles } from "../src/core/candles";
import type { Candle, Interval } from "../src/core/types";
import {
	backupNote,
	fetchBackup,
	fillFrom,
	isBackupTf,
	measureGap,
	shift,
} from "../src/data/backup";
import {
	type BrokerQuote,
	freshQuote,
	type MarketSource,
	parseQuote,
	rowsToCandles,
} from "../src/data/source";
import { AI_TFS, AI_VOTE_RULES, aiReply, askAi, marketBrief } from "../src/server/ai";
import { secretMatches } from "../src/server/auth";
import {
	type AskTf,
	candleAnalysis,
	readMarket,
	simpleAnalysis,
} from "../src/server/candle-analysis";
import { handleCommand, KEYBOARD, MENU, MORE_KEYBOARD, publicView } from "../src/server/commands";
import {
	AI_MEMBERS,
	activeMembers,
	CHIEF_RULES,
	chiefBrief,
	councilLine,
	councilText,
	DEVIL_RULES,
	devilBrief,
	MEMBER,
	MEMBERS,
	memberBrief,
	memberRules,
	memberVoteRules,
	RULE_MEMBERS,
	riskCheck,
	ruleVotes,
} from "../src/server/council";
import { parseIngest, parseStatus, readStatus } from "../src/server/ingest";
import { newsWithin } from "../src/server/insights";
import {
	BAD_KEY_TEXT,
	DEEP_HOURS,
	FEED_DOWN_MS,
	parseSettings,
	parseState,
	runOnce,
	systemDecision,
} from "../src/server/runner";

declare const Deno: {
	env: { get(name: string): string | undefined };
	serve(handler: (req: Request) => Promise<Response>): void;
};
/** Supabase's runtime: keeps a promise running after the response has been sent. */
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const CORS = { "access-control-allow-origin": "*", "cache-control": "no-store" };
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json", ...CORS },
	});

/** PostgREST returns at most 1000 rows per request. */
const PAGE = 1000;
const MAX_PUBLIC_CANDLES = 20_000;
/** A run holds the lease at most this long; a crashed run frees it by expiry. */
const LEASE_MS = 90_000;

interface Row {
	state: unknown;
	chat_id: string;
	cron_secret: string;
	bot_token: string | null;
	settings: unknown;
	ingest_key: string;
	broker: unknown;
	updated_at: string;
	/** AI assistants' keys (service role only, never in the repository). */
	groq_key: string | null;
	gemini_key: string | null;
}

Deno.serve(async (req) => {
	const url = Deno.env.get("SUPABASE_URL");
	const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	if (!url || !key) return json({ error: "server not configured" }, 500);
	const headers = {
		apikey: key,
		authorization: `Bearer ${key}`,
		"content-type": "application/json",
	};
	const rest = (path: string, init: RequestInit = {}) =>
		fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
	const patchState = (body: Record<string, unknown>, filter = "") =>
		rest(`sama_trading_bot_state?id=eq.1${filter}`, {
			method: "PATCH",
			headers: { prefer: "return=representation" },
			body: JSON.stringify(body),
		});

	const readCandles = async (tf: Interval, limit: number): Promise<Candle[]> => {
		const rows: number[][] = [];
		for (let offset = 0; offset < limit; offset += PAGE) {
			const n = Math.min(PAGE, limit - offset);
			const res = await rest(
				`sama_candles?tf=eq.${tf}&select=open_time,open,high,low,close,volume&order=open_time.desc&limit=${n}&offset=${offset}`,
			);
			const page = (await res.json()) as Array<Record<string, number>>;
			for (const r of page)
				rows.push([
					r["open_time"],
					r["open"],
					r["high"],
					r["low"],
					r["close"],
					r["volume"],
				] as number[]);
			if (page.length < n) break;
		}
		return rowsToCandles(rows, tf);
	};
	/** The last 30 hourly closes of a dollar pair, oldest first, as candles. */
	const readFx = async (symbol: string): Promise<Candle[]> => {
		const res = await rest(
			`sama_fx?symbol=eq.${symbol}&select=open_time,close&order=open_time.desc&limit=30`,
		);
		const rows = (await res.json()) as Array<{ open_time: number; close: number }>;
		return rowsToCandles(
			rows.map((r) => [r.open_time, r.close, r.close, r.close, r.close, 0]),
			"1h",
		);
	};
	const source: MarketSource = {
		kind: "broker",
		serverTime: async () => Date.now(),
		history: (tf, total) => readCandles(tf, total),
		latest: (tf, n) => readCandles(tf, n),
	};

	const u = new URL(req.url);

	// ---- public, read-only ----
	if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
	if (req.method === "GET") {
		const tf = u.searchParams.get("candles");
		if (tf !== null) {
			if (!(CONTEXT_TFS as ReadonlyArray<string>).includes(tf))
				return json({ error: "unknown timeframe" }, 400);
			const limit = Math.max(
				1,
				Math.min(MAX_PUBLIC_CANDLES, Number(u.searchParams.get("limit")) || 500),
			);
			const candles = await readCandles(tf as Interval, limit);
			return json({
				now: Date.now(),
				candles: candles.map((c) => [c.openTime, c.open, c.high, c.low, c.close, c.volume]),
			});
		}
		const pub = (await (
			await rest("sama_trading_bot_state?id=eq.1&select=state,broker,updated_at")
		).json()) as Row[];
		const r = pub[0];
		if (!r) return json({ error: "state row missing" }, 500);
		return json(publicView(parseState(r.state), Date.now(), r.updated_at, parseQuote(r.broker)));
	}

	// ---- authenticated ----
	const rows = (await (
		await rest(
			"sama_trading_bot_state?id=eq.1&select=state,chat_id,cron_secret,bot_token,settings,ingest_key,broker,updated_at,groq_key,gemini_key",
		)
	).json()) as Row[];
	const row = rows[0];
	if (!row) return json({ error: "state row missing" }, 500);
	// The assistants' keys, read once (service role only; never in the repository).
	const aiKey = (ai: "groq" | "gemini") => (ai === "groq" ? row.groq_key : row.gemini_key);
	async function warnBadKey(): Promise<void> {
		const tok = Deno.env.get("TELEGRAM_BOT_TOKEN") || row?.bot_token;
		if (!tok || !row) return;
		const res = await rest("sama_sent", {
			method: "POST",
			headers: { prefer: "resolution=ignore-duplicates,return=representation" },
			body: JSON.stringify({ key: `badkey:${Math.floor(Date.now() / 3_600_000)}` }),
		});
		if (!res.ok || ((await res.json()) as unknown[]).length === 0) return;
		await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ chat_id: row.chat_id, text: BAD_KEY_TEXT, parse_mode: "HTML" }),
		}).catch(() => undefined);
	}
	const fromEa =
		u.searchParams.has("ingest") && secretMatches(req.headers.get("x-sama-key"), row.ingest_key);
	const fromTelegram = secretMatches(
		req.headers.get("x-telegram-bot-api-secret-token"),
		row.cron_secret,
	);
	const fromCron = secretMatches(req.headers.get("x-cron-secret"), row.cron_secret);
	if (!fromEa && !fromTelegram && !fromCron) {
		// Prices sent with a wrong or empty key: refused, and said once an hour, since it is
		// either a mistyped ApiKey in SamaFeed or someone else trying.
		if (u.searchParams.has("ingest")) await warnBadKey();
		return json({ error: "unauthorized" }, 401);
	}

	const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || row.bot_token;
	const send = async (text: string, keyboard?: unknown): Promise<boolean> => {
		if (!token) return false;
		try {
			const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					chat_id: row.chat_id,
					text,
					parse_mode: "HTML",
					disable_web_page_preview: true,
					...(keyboard ? { reply_markup: keyboard } : {}),
				}),
			});
			return ((await res.json()) as { ok?: boolean }).ok === true;
		} catch {
			return false;
		}
	};
	/** Claims a key in the sama_sent table: true only the first time (atomic). */
	const claimKey = async (k: string): Promise<boolean> => {
		const res = await rest("sama_sent", {
			method: "POST",
			headers: { prefer: "resolution=ignore-duplicates,return=representation" },
			body: JSON.stringify({ key: k }),
		});
		if (!res.ok) return true;
		return ((await res.json()) as unknown[]).length > 0;
	};
	const settings = parseSettings(row.settings);
	let quote: BrokerQuote | null = parseQuote(row.broker);
	const feed = readStatus(row.broker);

	// Telegram: a command is answered the moment it is sent. Only the user's chat.
	if (fromTelegram) {
		const update = (await req.json().catch(() => ({}))) as {
			message?: { chat?: { id?: number }; text?: string };
		};
		if (String(update.message?.chat?.id ?? "") !== row.chat_id) return json({ ok: true });
		const out = handleCommand(update.message?.text ?? "", {
			state: { ...parseState(row.state), settings },
			now: Date.now(),
			quote,
			feed,
		});
		// MT4 stopped (no fresh price, no new 5-minute candle, market open): the analysis goes on
		// from the read-only backup feed, said at the top of the reply. Signals stay on MT4.
		const now0 = Date.now();
		const last5 = (await readCandles("5m", 1)).at(-1);
		const mt4Down =
			freshQuote(quote, now0) === null &&
			!isWeekendWindow(now0) &&
			(last5 === undefined || now0 - (last5.closeTime + 1) > FEED_DOWN_MS);
		let backupGap: number | null = null;
		let backupOn = false;
		if (mt4Down && (out.analyze || out.council)) {
			const f5 = await fetchBackup(fetch, "5m", 0);
			if (f5) {
				backupGap = measureGap(await readCandles("5m", 300), f5);
				backupOn = true;
			}
		}
		/** The broker's candles, filled from the backup when MT4 is down. */
		const readAny = async (tf: Interval, n: number): Promise<Candle[]> => {
			const own = await readCandles(tf, n);
			if (!backupOn || !isBackupTf(tf)) return own;
			const phase = (await readCandles("4h", 1)).at(-1)?.openTime ?? 2 * 3_600_000;
			const extra = await fetchBackup(fetch, tf, phase % (4 * 3_600_000));
			return extra ? fillFrom(own, shift(extra, backupGap ?? 0)).slice(-n) : own;
		};
		const backupHead = backupOn
			? backupNote(quote?.at ?? (last5 ? last5.closeTime + 1 : now0), backupGap, now0)
			: "";
		let reply = out.reply;
		if (out.analyze) {
			const tf = out.analyze;
			const raw = tf === "30m" ? to30m(await readAny("15m", 1000)) : await readAny(tf, 500);
			const forming = (row.broker as { forming?: Record<string, [number, number]> } | null)
				?.forming?.[tf];
			const live = freshQuote(quote, Date.now());
			const now = Date.now();
			const liveCandle = {
				forming,
				price: live ? live.bid : undefined,
				now,
				// The open candle so far is built from the 5-minute candles since it opened.
				sub: tf === "5m" ? [] : closedCandles(await readAny("5m", 300), now),
			};
			const candles = closedCandles(raw, now);
			// Beyond the timeframe: the 200-day average, the dollar, the big news ahead, and the
			// council's latest votes (every analysis consults the council).
			const context = {
				council: councilLine(parseState(row.state).aiVotes, now),
				daily: closedCandles(await readAny("1d", 260), now),
				usd: usdStrength(await readFx("EURUSD"), await readFx("USDJPY")),
				events: upcomingEvents(now, 1),
				now,
			};
			reply =
				backupHead +
				(out.detail
					? candleAnalysis(tf, candles, liveCandle, context)
					: simpleAnalysis(
							tf,
							candles,
							liveCandle,
							systemDecision(parseState(row.state), tf),
							context,
						));
		}
		// The buttons go with every reply, so they never disappear.
		await send(reply, out.keyboard === "more" ? MORE_KEYBOARD : KEYBOARD);
		// 👥 The council meets: three members in parallel, the risk rules, then the chief.
		if (out.council) {
			const meet = async () => {
				const now = Date.now();
				const sets: Partial<Record<AskTf, ReturnType<typeof closedCandles>>> = {};
				for (const tf of AI_TFS)
					sets[tf] = closedCandles(await readAny(tf as Exclude<AskTf, "30m">, 300), now);
				const live = freshQuote(quote, now);
				const price = live ? live.bid : (sets["5m"]?.at(-1)?.close ?? 0);
				const context = {
					daily: closedCandles(await readCandles("1d", 260), now),
					usd: usdStrength(await readFx("EURUSD"), await readFx("USDJPY")),
					silver: hourlyMove(await readFx("XAGUSD")),
					events: upcomingEvents(now, 1),
					now,
				};
				const st = parseState(row.state);
				// 📊🪤 The rule members read the deep day of the broker's own days.
				const dayStart = st.day?.report.dayStart ?? now - 86_400_000;
				const facts = deepDay(
					(sets["5m"] ?? []).filter((c) => c.openTime >= dayStart),
					closedCandles(await readCandles("1h", DEEP_HOURS), now),
					now,
				);
				const sitting = activeMembers(st.aiVotes);
				const rv = ruleVotes(facts);
				const rules = Object.fromEntries(
					RULE_MEMBERS.filter((m) => sitting.includes(m)).map((m) => [m, rv[m]]),
				);
				// 😈 The devil argues against the latest hourly majority, beside the members.
				const majority = councilLine(st.aiVotes, now)
					.join(" ")
					.replace(/<[^>]+>/g, "");
				const devilJob = askAi(
					"groq",
					aiKey("groq"),
					devilBrief(majority || "لا أغلبية مسجلة بعد", marketBrief(sets, price, context) ?? ""),
					{ rules: DEVIL_RULES, modelMs: 13_000, deadlineMs: 15_000 },
				);
				const answers = await Promise.all(
					AI_MEMBERS.filter((m) => sitting.includes(m)).map(async (member) => {
						const brief = memberBrief(member, sets, price, context);
						const result = brief
							? await askAi(MEMBER[member].ai, aiKey(MEMBER[member].ai), brief, {
									rules: memberRules(member),
									modelMs: 13_000,
									deadlineMs: 15_000,
								})
							: ({ ok: false, error: "no candles" } as const);
						return { member, result };
					}),
				);
				const devil = await devilJob;
				const atr15 = readMarket(sets["15m"] ?? [])?.atr ?? null;
				const risk = riskCheck({
					feedFresh: live !== null,
					weekend: isWeekendWindow(now) || isBrokerBreak(now),
					spread: live ? live.ask - live.bid : 0,
					atr15,
					guard: (() => {
						const g = guardState(st.journal, now);
						return g.active ? g.reason : null;
					})(),
					newsSoon: newsWithin(now, 2 * 3_600_000),
					shock: now < st.shockUntil,
					openTrades: st.journal.filter((e) => e.status === "open").length,
				});
				const chief = risk.veto
					? ({ ok: false, error: "veto" } as const)
					: await askAi(
							"groq",
							aiKey("groq"),
							chiefBrief(answers, risk, st.aiVotes, { rules, devil }),
							{
								rules: CHIEF_RULES,
								modelMs: 10_000,
								deadlineMs: 11_000,
							},
						);
				await send(
					backupHead + councilText(answers, risk, chief, st.aiVotes, { rules, devil }),
					KEYBOARD,
				);
			};
			await meet().catch(async () => {
				await send("⚠️ تعذّر اجتماع المجلس الآن. جرّب بعد قليل.", KEYBOARD).catch(() => undefined);
			});
		}
		// An AI assistant reads all the timeframes; the waiting note went first.
		if (out.ai) {
			const ai = out.ai;
			const job = async () => {
				const now = Date.now();
				const sets: Partial<Record<AskTf, ReturnType<typeof closedCandles>>> = {};
				for (const tf of AI_TFS)
					sets[tf] = closedCandles(await readCandles(tf as Exclude<AskTf, "30m">, 300), now);
				const live = freshQuote(quote, now);
				const last = sets["5m"]?.at(-1);
				const brief = marketBrief(sets, live ? live.bid : (last?.close ?? 0), {
					daily: closedCandles(await readCandles("1d", 260), now),
					usd: usdStrength(await readFx("EURUSD"), await readFx("USDJPY")),
					events: upcomingEvents(now, 1),
					now,
				});
				const key = aiKey(ai);
				const answer = brief
					? aiReply(ai, await askAi(ai, key ?? null, brief))
					: "⚠️ لا توجد شموع كافية بعد للتحليل. تأكد أن MT4 يعمل.";
				await send(answer, KEYBOARD);
			};
			// Done before answering Telegram (within AI_DEADLINE_MS): a background task can be cut
			// when the worker shuts down, and the answer was lost that way on 2026-12-17.
			await job().catch(async () => {
				await send("⚠️ تعذّر تحليل المساعد الآن. جرّب بعد قليل.", KEYBOARD).catch(() => undefined);
			});
		}
		// The "/" menu of the bot, set once.
		if (token && (await claimKey("menu:6")))
			await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ commands: MENU }),
			}).catch(() => undefined);
		if (out.settings !== settings)
			await rest("sama_trading_bot_state?id=eq.1", {
				method: "PATCH",
				body: JSON.stringify({ settings: out.settings }),
			});
		return json({ ok: true });
	}

	// EA: store the candles and the quote, then analyse at once.
	let stored = 0;
	if (fromEa) {
		const body = await req.json().catch(() => null);
		// SamaFeed's own state while no price arrives: kept with the quote, nothing to analyse.
		const status = parseStatus(body, Date.now());
		if (status) {
			await rest("sama_trading_bot_state?id=eq.1", {
				method: "PATCH",
				body: JSON.stringify({ broker: { ...((row.broker as object | null) ?? {}), status } }),
			});
			return json({ ok: true, status: true });
		}
		const parsed = parseIngest(body, Date.now());
		if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
		const { batch } = parsed;
		// A dollar pair: stored apart (closes only), never analysed as gold, quote untouched.
		if (batch.fx !== null) {
			if (batch.rows.length) {
				const res = await rest("sama_fx?on_conflict=symbol,open_time", {
					method: "POST",
					headers: { prefer: "resolution=merge-duplicates,return=minimal" },
					body: JSON.stringify(
						batch.rows.map((r) => ({ symbol: batch.fx, open_time: r.open_time, close: r.close })),
					),
				});
				if (!res.ok) return json({ ok: false, error: `store failed: ${res.status}` }, 500);
			}
			return json({ ok: true, stored: batch.rows.length, fx: batch.fx });
		}
		if (batch.rows.length) {
			const res = await rest("sama_candles?on_conflict=tf,open_time", {
				method: "POST",
				headers: { prefer: "resolution=merge-duplicates,return=minimal" },
				body: JSON.stringify(batch.rows),
			});
			if (!res.ok) return json({ ok: false, error: `store failed: ${res.status}` }, 500);
			stored = batch.rows.length;
		}
		if (quote === null || batch.quote.at >= quote.at) {
			quote = batch.quote;
			// The open candles' opens travel with the quote (for the candle buttons).
			const prev = (row.broker as { forming?: unknown } | null)?.forming;
			await rest("sama_trading_bot_state?id=eq.1", {
				method: "PATCH",
				body: JSON.stringify({
					broker: { ...quote, forming: batch.forming ?? prev ?? null, status: feed },
				}),
			});
		}
		// A heartbeat without candles needs no analysis.
		if (!stored) return json({ ok: true, stored });
		// The EA waits for this answer (MT4's WebRequest blocks it): answer at once and analyse
		// in the background, so a slow analysis can never stop the feed.
		if (typeof EdgeRuntime !== "undefined") {
			EdgeRuntime.waitUntil(analyse().catch(() => undefined));
			return json({ ok: true, stored, queued: true });
		}
	}
	return json(await analyse());

	async function analyse(): Promise<Record<string, unknown>> {
		// One run at a time: take the lease, or leave the work to the run that holds it.
		const nowIso = new Date().toISOString();
		const lease = await patchState(
			{ lease_until: new Date(Date.now() + LEASE_MS).toISOString() },
			`&or=(lease_until.is.null,lease_until.lt.${encodeURIComponent(nowIso)})`,
		);
		const held = (await lease.json()) as Row[];
		if (held.length === 0) return { ok: true, stored, busy: true };
		// The state as it is NOW, under the lease: the copy read at the start of this request may
		// be older than the state a run saved meanwhile (that would resend its messages).
		const current = held[0] as Row;

		// Each message key is claimed in its own table before sending: the primary key makes the
		// claim atomic, so a message cannot go out twice even across overlapping or crashed runs.
		// If a claim cannot be recorded, it falls back to the state list rather than stay silent.
		const claim = claimKey;
		const release = async (k: string): Promise<void> => {
			await rest(`sama_sent?key=eq.${encodeURIComponent(k)}`, { method: "DELETE" });
		};

		let result = await runOnce(
			{ ...parseState(current.state), settings: parseSettings(current.settings) },
			{
				source,
				quote,
				feed,
				now: () => Date.now(),
				send,
				claim,
				release,
				fx: readFx,
				// The council members' hourly votes, all at once, within 20 s.
				councilVote: (m, brief) =>
					askAi(MEMBER[m].ai, aiKey(MEMBER[m].ai), brief, {
						rules: memberVoteRules(m),
						modelMs: 12_000,
						deadlineMs: 20_000,
					}),
				// The assistants' short votes, both at once, within 20 s.
				aiVote: (ai, brief) =>
					askAi(ai, aiKey(ai), brief, {
						rules: AI_VOTE_RULES,
						modelMs: 12_000,
						deadlineMs: 20_000,
					}),
			},
		);
		// Settled entries leaving the live state are kept in the archive, never deleted.
		if (result.archived.length) {
			const res = await rest("sama_journal_archive?on_conflict=id", {
				method: "POST",
				headers: { prefer: "resolution=ignore-duplicates,return=minimal" },
				body: JSON.stringify(result.archived.map((e) => ({ id: e.id, entry: e }))),
			});
			// Without the archive saved, keep them in the state rather than lose them.
			if (!res.ok)
				result = {
					...result,
					state: { ...result.state, journal: [...result.archived, ...result.state.journal] },
				};
		}
		// Keep the claims table small: keys older than 30 days can never be sent again anyway.
		if (Math.random() < 0.02)
			await rest(
				`sama_sent?at=lt.${encodeURIComponent(new Date(Date.now() - 30 * 86_400_000).toISOString())}`,
				{ method: "DELETE" },
			);
		await patchState({
			state: result.state,
			last_log: result.log,
			updated_at: new Date().toISOString(),
			lease_until: null,
		});
		return { ok: true, stored, log: result.log };
	}
});
