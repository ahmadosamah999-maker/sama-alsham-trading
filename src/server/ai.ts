import * as fmt from "../app/format";
import type { Candle } from "../core/types";
import {
	ASK_TF_AR,
	type AskTf,
	bigPictureLine,
	chaseWarning,
	driverLines,
	type MarketContext,
	readMarket,
} from "./candle-analysis";

/**
 * 🤖 Groq and ✨ Gemini: two AI assistants that write an Arabic reading of ALL the timeframes
 * from the numbers the system computed on the broker's candles. They only explain those
 * numbers: they get no tool, no web, and no say in the signals or the journal. Their opinion is
 * untested (docs/DECISIONS.md 4.16), and every reply says so.
 */

export type AiName = "groq" | "gemini";

export const AI_LABEL: Record<AiName, string> = { groq: "🤖 Groq", gemini: "✨ Gemini" };

/**
 * Tried in order: the next one when a model is busy, slow or gone (checked live 2026-12-17).
 * Gemini's fast model comes first: gemini-4-hydrogen was overloaded (503) in the live test and
 * a slow first try left no time for the others.
 */
export const AI_MODELS: Record<AiName, ReadonlyArray<string>> = {
	groq: ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
	gemini: ["gemini-3.5-flash", "gemini-4-hydrogen", "gemini-flash-latest"],
};

/** The whole answer must come within this time (Telegram waits for it). */
export const AI_DEADLINE_MS = 28_000;
/** One model gets at most this long. */
export const AI_MODEL_MS = 15_000;

export const AI_TFS: ReadonlyArray<AskTf> = ["5m", "15m", "1h", "4h", "1d"];

const DIR = { up: "صاعد", down: "نازل", flat: "عرضي" } as const;
const n2 = (x: number | null) => (x === null ? "لا يوجد" : x.toFixed(2));

/**
 * The facts given to the assistant: per timeframe the direction, strength, who controls, the
 * indicator votes, the nearest levels and the usual candle size; then the big picture, the
 * dollar, the news ahead and the price now. Numbers only from the broker's candles.
 */
export function marketBrief(
	sets: Partial<Record<AskTf, ReadonlyArray<Candle>>>,
	price: number,
	context: MarketContext = {},
): string | null {
	const lines: string[] = [];
	for (const tf of AI_TFS) {
		const c = sets[tf] ?? [];
		const m = readMarket(c);
		const last = c.at(-1);
		if (!m || !last) continue;
		const v = m.votes;
		lines.push(
			[
				`[${ASK_TF_AR[tf]}] آخر إغلاق ${last.close.toFixed(2)} (${fmt.clock(last.closeTime + 1)})`,
				`الاتجاه ${DIR[m.dir]}، القوة ${m.strength ?? "غير محسوبة"}${m.adx === null ? "" : ` (ADX ${m.adx.toFixed(0)})`}`,
				`${m.control.text}`,
				`المؤشرات: ${v.up} صاعدة، ${v.down} هابطة، ${v.flat} محايدة من ${v.total} (${m.agreement})`,
				`مقاومة ${n2(m.resistance)} ثم ${n2(m.resistance2)}، دعم ${n2(m.support)} ثم ${n2(m.support2)}`,
				`الحركة المعتادة للشمعة ±${m.atr.toFixed(2)}$${m.wide ? "، وآخر شمعة كانت أكبر من ضعفها" : ""}`,
				chaseWarning(c, m.atr) ?? "",
			]
				.filter(Boolean)
				.join(" · "),
		);
	}
	if (!lines.length) return null;
	const extra = [
		bigPictureLine(context.daily, price),
		...driverLines({ ...context, events: (context.events ?? []).slice(0, 3) }),
	].filter((x): x is string => x !== null);
	return [`سعر الذهب الآن ${price.toFixed(2)}`, ...lines, ...extra].join("\n");
}

/** The rules every assistant gets, so both answer alike and honestly. */
export const AI_RULES = [
	"أنت محلل فني لسعر الذهب (XAUUSD) تكتب لمتداول عادي باللغة العربية البسيطة.",
	"حلّل فقط الأرقام المعطاة لك، ولا تخترع أي سعر أو مؤشر أو خبر غير مذكور.",
	"لا تكتب نسبة احتمال ولا تعد بربح، ولا تقل «ادخل الآن». السوق قد يخالف أي تحليل.",
	"اكتب نصاً عادياً بلا Markdown وبلا جداول، واستخدم فقط هذه الرموز: 🟢 للصعود، 🔴 للنزول، ⚪ للمحايد.",
	"الطول أقل من 1500 حرف، بهذا الترتيب وبهذه العناوين:",
	"الخلاصة: سطر واحد عن حال السوق الآن.",
	"الفريمات: سطر لكل فريم، واذكر إن كانت الفريمات متفقة أو متعارضة.",
	"المستويات: أهم مقاومة وأهم دعم.",
	"السيناريو الأول والسيناريو الثاني: ماذا يحدث فوق المقاومة وتحت الدعم.",
	"انتبه: الأخبار، أو الحركة الممتدة، أو التعارض بين الفريمات.",
].join("\n");

export type AiResult =
	| { readonly ok: true; readonly text: string; readonly model: string }
	| { readonly ok: false; readonly error: string };

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function callOne(
	name: AiName,
	model: string,
	key: string,
	brief: string,
	rules: string,
	fetchFn: Fetch,
	timeoutMs: number,
): Promise<string> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		if (name === "groq") {
			const res = await fetchFn("https://api.groq.com/openai/v1/chat/completions", {
				method: "POST",
				signal: ctrl.signal,
				headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
				body: JSON.stringify({
					model,
					messages: [
						{ role: "system", content: rules },
						{ role: "user", content: brief },
					],
					temperature: 0.3,
					max_completion_tokens: 2000,
					...(model.startsWith("openai/") ? { reasoning_effort: "low" } : {}),
				}),
			});
			if (!res.ok) throw new Error(`${model}: ${res.status}`);
			const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
			return j.choices?.[0]?.message?.content?.trim() ?? "";
		}
		const res = await fetchFn(
			`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
			{
				method: "POST",
				signal: ctrl.signal,
				headers: { "content-type": "application/json", "x-goog-api-key": key },
				body: JSON.stringify({
					systemInstruction: { parts: [{ text: rules }] },
					contents: [{ role: "user", parts: [{ text: brief }] }],
					generationConfig: { temperature: 0.3, maxOutputTokens: 4096 },
				}),
			},
		);
		if (!res.ok) throw new Error(`${model}: ${res.status}`);
		const j = (await res.json()) as {
			candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
		};
		return (j.candidates?.[0]?.content?.parts ?? [])
			.filter((p) => !p.thought)
			.map((p) => p.text ?? "")
			.join("")
			.trim();
	} finally {
		clearTimeout(timer);
	}
}

export interface AskOptions {
	readonly fetchFn?: Fetch;
	readonly modelMs?: number;
	readonly deadlineMs?: number;
	readonly clock?: () => number;
	/** The instructions: the full reading (default) or the short vote. */
	readonly rules?: string;
}

/**
 * Asks one assistant, trying its models in order, within one overall deadline (each model at
 * most `modelMs`). Never throws.
 */
export async function askAi(
	name: AiName,
	key: string | null,
	brief: string,
	{
		fetchFn = fetch,
		modelMs = AI_MODEL_MS,
		deadlineMs = AI_DEADLINE_MS,
		clock = Date.now,
		rules = AI_RULES,
	}: AskOptions = {},
): Promise<AiResult> {
	if (!key) return { ok: false, error: "no key" };
	const errors: string[] = [];
	const end = clock() + deadlineMs;
	for (const model of AI_MODELS[name]) {
		const left = end - clock();
		if (left < 2_000) {
			errors.push("out of time");
			break;
		}
		try {
			const text = await callOne(name, model, key, brief, rules, fetchFn, Math.min(modelMs, left));
			if (text) return { ok: true, text, model };
			errors.push(`${model}: empty`);
		} catch (e) {
			errors.push(e instanceof Error ? e.message : String(e));
		}
	}
	return { ok: false, error: errors.join("; ") };
}

/** Telegram's limit is 4096 characters; the assistant's text is cut well before it. */
const MAX_TEXT = 3300;

/** The reply in Telegram: the assistant's text escaped (never trusted as HTML), and its label. */
export function aiReply(name: AiName, result: AiResult): string {
	if (!result.ok)
		return `${AI_LABEL[name]}\n⚠️ المساعد لم يرد الآن (${fmt.esc(result.error.slice(0, 200))}). جرّب بعد قليل، أو استخدم أزرار الفريمات.`;
	const text = result.text.length > MAX_TEXT ? `${result.text.slice(0, MAX_TEXT)}…` : result.text;
	return [
		`${AI_LABEL[name]} <b>· تحليل كل الفريمات</b>`,
		"",
		fmt.esc(text),
		"",
		`<i>رأي ذكاء اصطناعي (${fmt.esc(result.model)}) مبني على أرقام النظام، غير مختبر، وليس توصية.</i>`,
	].join("\n");
}

/** The short instruction for the scored vote: one line, nothing else. */
export const AI_VOTE_RULES = [
	"أنت محلل فني لسعر الذهب. لكل فريم، قرّر: هل ستغلق الشمعة القادمة على هذا الفريم أعلى من افتتاحها (up) أم أدنى (down)؟",
	"إذا لم يكن لديك رأي، اكتب flat. اعتمد فقط على الأرقام المعطاة.",
	"أجب بسطر واحد فقط بالإنجليزية بهذا الشكل بالضبط، دون أي كلمة أخرى:",
	"VOTES 5m:up 15m:down 1h:flat 4h:up 1d:down",
].join("\n");

export type VoteDir = "up" | "down" | "flat";

/** The votes in an answer, per timeframe (the last mention of each wins). */
export function parseVotes(text: string): Partial<Record<AskTf, VoteDir>> {
	const out: Partial<Record<AskTf, VoteDir>> = {};
	for (const m of text.matchAll(/\b(5m|15m|1h|4h|1d)\s*[:=]\s*(up|down|flat)\b/gi))
		out[(m[1] as string).toLowerCase() as AskTf] = (m[2] as string).toLowerCase() as VoteDir;
	return out;
}

/**
 * One scored vote: for timeframe `tf`, the candle opening at `start` (the first one after the
 * vote) closes above its open (up) or below (down). `hit` is set once that candle has closed.
 */
/** Who voted: an assistant (every 15 minutes) or a council member (every hour). */
export type Voter = AiName | "trend" | "now" | "macro" | "stat" | "liquidity";

export const VOTER_LABEL: Record<Voter, string> = {
	...AI_LABEL,
	trend: "📈 محلل الاتجاه",
	now: "⚡ محلل اللحظة",
	macro: "💵 محلل الدولار والفضة",
	stat: "📊 الإحصائي",
	liquidity: "🪤 محلل السيولة",
};

export interface AiVote {
	readonly ai: Voter;
	readonly tf: AskTf;
	readonly dir: VoteDir;
	readonly at: number;
	readonly start: number;
	readonly hit?: boolean | null | undefined;
}

export const MAX_VOTES = 3000;

export function parseAiVotes(raw: unknown): AiVote[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter(
		(v): v is AiVote =>
			typeof v === "object" &&
			v !== null &&
			Object.hasOwn(VOTER_LABEL, v.ai) &&
			AI_TFS.includes(v.tf) &&
			(v.dir === "up" || v.dir === "down" || v.dir === "flat") &&
			typeof v.at === "number" &&
			typeof v.start === "number",
	);
}

/**
 * The open time of the first candle that opens after `at`, following the broker's own grid
 * (its 4h and daily candles do not start on UTC boundaries): from the last closed candle.
 */
export function nextOpen(at: number, step: number, lastOpen?: number): number {
	let s = lastOpen === undefined ? Math.floor(at / step) * step : lastOpen;
	while (s <= at) s += step;
	return s;
}

/**
 * Scores the votes whose candle has closed: `hit` true or false (a flat vote: null). A vote
 * whose candle never came (market closed) is dropped after 3 more candles... or 4 days.
 */
export function scoreVotes(
	votes: ReadonlyArray<AiVote>,
	candles: Partial<Record<AskTf, ReadonlyArray<Candle>>>,
	steps: Record<AskTf, number>,
	now: number,
): AiVote[] {
	const out: AiVote[] = [];
	for (const v of votes) {
		if (v.hit !== undefined) {
			out.push(v);
			continue;
		}
		// The first candle from that time on (after a weekend it opens later than planned), as
		// long as it comes within the waiting window.
		const wait = Math.max(4 * steps[v.tf], 4 * 86_400_000);
		const c = candles[v.tf]?.find((k) => k.openTime >= v.start && k.openTime < v.start + wait);
		if (c) {
			out.push({
				...v,
				hit: v.dir === "flat" ? null : v.dir === "up" ? c.close > c.open : c.close < c.open,
			});
			continue;
		}
		if (now < v.start + wait) out.push(v);
	}
	return out.slice(-MAX_VOTES);
}

/** 📋 How often each assistant called the next candle right, per timeframe, against a coin. */
export function voteBoardLines(votes: ReadonlyArray<AiVote>): string[] {
	const lines = [
		"",
		"🤖✨👥 <b>آراء المساعدين والمجلس: هل أصابوا لون الشمعة القادمة؟</b> (الصدفة = 50%)",
	];
	const voters = (Object.keys(VOTER_LABEL) as Voter[]).filter(
		(ai) => ai === "groq" || ai === "gemini" || votes.some((v) => v.ai === ai),
	);
	for (const ai of voters) {
		const parts: string[] = [];
		for (const tf of AI_TFS) {
			const done = votes.filter((v) => v.ai === ai && v.tf === tf && typeof v.hit === "boolean");
			if (!done.length) continue;
			const hits = done.filter((v) => v.hit).length;
			const p = hits / done.length;
			// 95% interval of the hit rate; "better than chance" only when all of it is above 50%.
			const half = 1.96 * Math.sqrt((p * (1 - p)) / done.length);
			const mark = done.length < 30 ? "⏳" : p - half > 0.5 ? "✅" : p + half < 0.5 ? "❌" : "⚪";
			parts.push(`${ASK_TF_AR[tf]} ${Math.round(p * 100)}% من ${done.length} ${mark}`);
		}
		lines.push(`${VOTER_LABEL[ai]}: ${parts.length ? parts.join(" · ") : "لا آراء مقاسة بعد"}`);
	}
	lines.push(
		"<i>⏳ أقل من 30 رأياً · ✅ أفضل من الصدفة بثقة · ❌ أسوأ من الصدفة · ⚪ لا يختلف عن الصدفة. آراء المساعدين تُجمع كل 15 دقيقة وآراء المجلس كل ساعة، بصمت، ولا تُرسل كإشارات.</i>",
	);
	return lines;
}
