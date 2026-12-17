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
						{ role: "system", content: AI_RULES },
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
					systemInstruction: { parts: [{ text: AI_RULES }] },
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

/**
 * Asks one assistant, trying its models in order, within one overall deadline (each model at
 * most `modelMs`). Never throws.
 */
export async function askAi(
	name: AiName,
	key: string | null,
	brief: string,
	fetchFn: Fetch = fetch,
	modelMs = AI_MODEL_MS,
	deadlineMs = AI_DEADLINE_MS,
	clock: () => number = Date.now,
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
			const text = await callOne(name, model, key, brief, fetchFn, Math.min(modelMs, left));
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
