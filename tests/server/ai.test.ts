import { describe, expect, it } from "vitest";
import type { Candle } from "../../src/core/types";
import {
	AI_MODELS,
	AI_RULES,
	AI_VOTE_RULES,
	type AiResult,
	aiReply,
	askAi,
	marketBrief,
	nextOpen,
	parseAiVotes,
	parseVotes,
	scoreVotes,
	voteBoardLines,
} from "../../src/server/ai";
import { legs, pathCandles } from "../fixtures/synthetic";

const T = Date.UTC(2026, 11, 15);
const M = 60_000;
const sets = {
	"5m": pathCandles(legs([3700, 3650, 3670, 3640], 40), 5 * M, T),
	"15m": pathCandles(legs([3700, 3640], 120), 15 * M, T),
	"1h": pathCandles(legs([3600, 3700, 3650], 60), 60 * M, T),
};

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };
const fakeFetch = (answers: ReadonlyArray<() => Response>) => {
	const calls: Call[] = [];
	let k = 0;
	const fn = async (url: string, init: RequestInit) => {
		calls.push({
			url,
			body: JSON.parse(String(init.body)) as Record<string, unknown>,
			headers: init.headers as Record<string, string>,
		});
		const a = answers[Math.min(k++, answers.length - 1)] as () => Response;
		return a();
	};
	return { fn, calls };
};
const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 });
const busy = () => new Response("{}", { status: 503 });

describe("🤖✨ the AI assistants", () => {
	it("gives them the computed facts of every timeframe, and nothing invented", () => {
		const b = marketBrief(sets, 3641, {
			now: T,
			usd: { changePct: 0.3, hours: 24 },
			events: [{ title: "CPI", at: T + 3_600_000 }],
		}) as string;
		expect(b.split("\n")[0]).toBe("سعر الذهب الآن 3641.00");
		expect(b).toContain("[5 دقائق] آخر إغلاق");
		expect(b).toContain("[15 دقيقة]");
		expect(b).toContain("[ساعة]");
		expect(b).not.toContain("[4 ساعات]");
		expect(b).toMatch(/المؤشرات: \d صاعدة، \d هابطة، \d محايدة من 6/);
		expect(b).toContain("الحركة المعتادة للشمعة ±");
		expect(b).toContain("الدولار يقوى");
		expect(b).toContain("CPI");
		expect(marketBrief({}, 1)).toBeNull();
		// The rules forbid probabilities, promises and invented numbers.
		expect(AI_RULES).toContain("لا تخترع");
		expect(AI_RULES).toContain("لا تكتب نسبة احتمال");
	});

	it("asks Groq with its key and rules, and reads the answer", async () => {
		const { fn, calls } = fakeFetch([
			ok({ choices: [{ message: { content: " الخلاصة: 🔴 نازل " } }] }),
		]);
		const r = await askAi("groq", "k-groq", "brief", { fetchFn: fn });
		expect(r).toEqual({ ok: true, text: "الخلاصة: 🔴 نازل", model: AI_MODELS.groq[0] });
		expect(calls[0]?.url).toBe("https://api.groq.com/openai/v1/chat/completions");
		expect(calls[0]?.headers["authorization"]).toBe("Bearer k-groq");
		expect(calls[0]?.body).toMatchObject({ model: "openai/gpt-oss-120b", reasoning_effort: "low" });
		const first = calls[0] as Call;
		expect((first.body["messages"] as { content: string }[])[0]?.content).toBe(AI_RULES);
	});

	it("moves to the next model when one is busy or answers nothing, and says when all failed", async () => {
		const g = fakeFetch([busy, ok({ choices: [{ message: { content: "نص" } }] })]);
		const r = await askAi("groq", "k", "brief", { fetchFn: g.fn });
		expect(r).toMatchObject({ ok: true, model: AI_MODELS.groq[1] });
		expect(g.calls[1]?.body["reasoning_effort"]).toBeUndefined();
		const empty = fakeFetch([ok({ choices: [] })]);
		const e = await askAi("groq", "k", "brief", { fetchFn: empty.fn });
		expect(e.ok).toBe(false);
		expect(e.ok ? "" : e.error).toContain("empty");
		const thrown = await askAi("gemini", "k", "brief", {
			fetchFn: async () => {
				throw new Error("network");
			},
		});
		expect(thrown).toMatchObject({ ok: false });
		expect(thrown.ok ? "" : thrown.error).toContain("network");
		const notError = await askAi("gemini", "k", "brief", {
			fetchFn: async () => {
				throw "odd";
			},
		});
		expect(notError.ok ? "" : notError.error).toContain("odd");
		expect(await askAi("groq", null, "brief", { fetchFn: g.fn })).toEqual({
			ok: false,
			error: "no key",
		});
		// A model that never answers is given up after the time limit.
		const slow = (_url: string, init: RequestInit) =>
			new Promise<Response>((_res, rej) => {
				init.signal?.addEventListener("abort", () => rej(new Error("timeout")));
			});
		const late = await askAi("groq", "k", "brief", { fetchFn: slow, modelMs: 5 });
		expect(late.ok ? "" : late.error).toContain("timeout");
		// No time left for another model: stop and say so.
		let t = 0;
		const clock = () => t;
		const spent = async (_u: string, _i: RequestInit) => {
			t += 27_000;
			return busy();
		};
		const out = await askAi("gemini", "k", "brief", {
			fetchFn: spent,
			modelMs: 15_000,
			deadlineMs: 28_000,
			clock,
		});
		expect(out.ok ? "" : out.error).toContain("out of time");
	});

	it("asks Gemini with its key, skips its thinking, and falls back when the first model is busy", async () => {
		const { fn, calls } = fakeFetch([
			busy,
			ok({
				candidates: [
					{
						content: {
							parts: [{ text: "أفكر", thought: true }, { text: "الخلاصة: " }, { text: "⚪ عرضي" }],
						},
					},
				],
			}),
		]);
		const r = await askAi("gemini", "k-gem", "brief", { fetchFn: fn });
		expect(r).toEqual({ ok: true, text: "الخلاصة: ⚪ عرضي", model: AI_MODELS.gemini[1] });
		expect(calls[0]?.url).toContain("/models/gemini-3.5-flash:generateContent");
		expect(calls[0]?.headers["x-goog-api-key"]).toBe("k-gem");
		expect(calls[0]?.body).toMatchObject({ systemInstruction: { parts: [{ text: AI_RULES }] } });
		const none = fakeFetch([ok({})]);
		expect((await askAi("gemini", "k", "b", { fetchFn: none.fn })).ok).toBe(false);
	});

	it("shows the answer escaped, cut, and labelled as an untested AI opinion", () => {
		const r: AiResult = { ok: true, text: "<b>فوق 3700</b> & صعود", model: "openai/gpt-oss-120b" };
		const t = aiReply("groq", r);
		expect(t.split("\n")[0]).toBe("🤖 Groq <b>· تحليل كل الفريمات</b>");
		expect(t).toContain("&lt;b&gt;فوق 3700&lt;/b&gt; &amp; صعود");
		expect(t).toContain(
			"رأي ذكاء اصطناعي (openai/gpt-oss-120b) مبني على أرقام النظام، غير مختبر، وليس توصية.",
		);
		const long = aiReply("gemini", { ok: true, text: "س".repeat(5000), model: "m" });
		expect(long.length).toBeLessThan(4096);
		expect(long).toContain("…");
		expect(aiReply("gemini", { ok: false, error: "x: 503" })).toContain(
			"✨ Gemini\n⚠️ المساعد لم يرد الآن (x: 503)",
		);
		expect((sets["5m"].at(-1) as Candle).close).toBeGreaterThan(0);
	});
});

describe("🤖✨ scored votes on the next candle", () => {
	const H = 3_600_000;
	it("reads the vote line and keeps only valid stored votes", () => {
		expect(parseVotes("VOTES 5m:up 15m:DOWN 1h:flat 4h = up 1d:down")).toEqual({
			"5m": "up",
			"15m": "down",
			"1h": "flat",
			"4h": "up",
			"1d": "down",
		});
		expect(parseVotes("لا أعرف")).toEqual({});
		const ok = { ai: "groq", tf: "1h", dir: "up", at: 1, start: H };
		expect(
			parseAiVotes([ok, { ...ok, ai: "x" }, { ...ok, tf: "30m" }, { ...ok, dir: "maybe" }, 3]),
		).toEqual([ok]);
		expect(parseAiVotes(null)).toEqual([]);
		expect(AI_VOTE_RULES).toContain("VOTES 5m:up");
	});

	it("targets the first candle opening after the vote, on the broker's own grid", () => {
		expect(nextOpen(10 * H + 5, H)).toBe(11 * H);
		expect(nextOpen(11 * H, H)).toBe(12 * H);
		// Daily candles opening at 22:00 UTC.
		expect(nextOpen(Date.UTC(2026, 11, 17, 16), 24 * H, Date.UTC(2026, 11, 15, 22))).toBe(
			Date.UTC(2026, 11, 17, 22),
		);
	});

	it("scores a vote once its candle has closed, and drops one whose candle never came", () => {
		const c = (openTime: number, open: number, close: number): Candle => ({
			openTime,
			closeTime: openTime + H - 1,
			open,
			high: Math.max(open, close),
			low: Math.min(open, close),
			close,
			volume: 1,
		});
		const steps = {
			"5m": 300_000,
			"15m": 900_000,
			"30m": 1_800_000,
			"1h": H,
			"4h": 4 * H,
			"1d": 24 * H,
		};
		const v = (dir: "up" | "down" | "flat", start: number, ai: "groq" | "gemini" = "groq") =>
			({ ai, tf: "1h", dir, at: start - H, start }) as const;
		const candles = { "1h": [c(10 * H, 100, 101), c(11 * H, 101, 100)] };
		const out = scoreVotes(
			[
				v("up", 10 * H),
				v("up", 11 * H),
				v("down", 11 * H),
				v("flat", 10 * H),
				v("up", 12 * H),
				v("up", 2 * H - 4 * 24 * H),
			],
			candles,
			steps,
			13 * H,
		);
		expect(out.map((x) => x.hit)).toEqual([true, false, true, null, undefined]);
		// Already scored: kept as it is.
		expect(scoreVotes(out, {}, steps, 13 * H)).toHaveLength(5);
		// After a weekend the first candle from the planned time on is used.
		expect(scoreVotes([v("up", 9 * H)], candles, steps, 13 * H)[0]?.hit).toBe(true);
	});

	it("shows each assistant's hit rate per timeframe against a coin toss", () => {
		const mk = (ai: "groq" | "gemini", tf: "5m" | "1h", hits: number, n: number) =>
			Array.from({ length: n }, (_, k) => ({
				ai,
				tf,
				dir: "up" as const,
				at: k,
				start: k,
				hit: k < hits,
			}));
		const lines = voteBoardLines([
			...mk("groq", "5m", 80, 100),
			...mk("groq", "1h", 20, 100),
			...mk("gemini", "5m", 50, 100),
			...mk("gemini", "1h", 5, 10),
			{ ai: "gemini", tf: "5m", dir: "flat", at: 0, start: 0, hit: null },
		]).join("\n");
		expect(lines).toContain("🤖 Groq: 5 دقائق 80% من 100 ✅ · ساعة 20% من 100 ❌");
		expect(lines).toContain("✨ Gemini: 5 دقائق 50% من 100 ⚪ · ساعة 50% من 10 ⏳");
		expect(voteBoardLines([]).join("\n")).toContain("🤖 Groq: لا آراء مقاسة بعد");
	});
});
