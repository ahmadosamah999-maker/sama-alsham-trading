import { describe, expect, it } from "vitest";
import type { Candle } from "../../src/core/types";
import {
	AI_MODELS,
	AI_RULES,
	type AiResult,
	aiReply,
	askAi,
	marketBrief,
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
		const r = await askAi("groq", "k-groq", "brief", fn);
		expect(r).toEqual({ ok: true, text: "الخلاصة: 🔴 نازل", model: AI_MODELS.groq[0] });
		expect(calls[0]?.url).toBe("https://api.groq.com/openai/v1/chat/completions");
		expect(calls[0]?.headers["authorization"]).toBe("Bearer k-groq");
		expect(calls[0]?.body).toMatchObject({ model: "openai/gpt-oss-120b", reasoning_effort: "low" });
		const first = calls[0] as Call;
		expect((first.body["messages"] as { content: string }[])[0]?.content).toBe(AI_RULES);
	});

	it("moves to the next model when one is busy or answers nothing, and says when all failed", async () => {
		const g = fakeFetch([busy, ok({ choices: [{ message: { content: "نص" } }] })]);
		const r = await askAi("groq", "k", "brief", g.fn);
		expect(r).toMatchObject({ ok: true, model: AI_MODELS.groq[1] });
		expect(g.calls[1]?.body["reasoning_effort"]).toBeUndefined();
		const empty = fakeFetch([ok({ choices: [] })]);
		const e = await askAi("groq", "k", "brief", empty.fn);
		expect(e.ok).toBe(false);
		expect(e.ok ? "" : e.error).toContain("empty");
		const thrown = await askAi("gemini", "k", "brief", async () => {
			throw new Error("network");
		});
		expect(thrown).toMatchObject({ ok: false });
		expect(thrown.ok ? "" : thrown.error).toContain("network");
		const notError = await askAi("gemini", "k", "brief", async () => {
			throw "odd";
		});
		expect(notError.ok ? "" : notError.error).toContain("odd");
		expect(await askAi("groq", null, "brief", g.fn)).toEqual({ ok: false, error: "no key" });
		// A model that never answers is given up after the time limit.
		const slow = (_url: string, init: RequestInit) =>
			new Promise<Response>((_res, rej) => {
				init.signal?.addEventListener("abort", () => rej(new Error("timeout")));
			});
		const late = await askAi("groq", "k", "brief", slow, 5);
		expect(late.ok ? "" : late.error).toContain("timeout");
		// No time left for another model: stop and say so.
		let t = 0;
		const clock = () => t;
		const spent = async (_u: string, _i: RequestInit) => {
			t += 27_000;
			return busy();
		};
		const out = await askAi("gemini", "k", "brief", spent, 15_000, 28_000, clock);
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
		const r = await askAi("gemini", "k-gem", "brief", fn);
		expect(r).toEqual({ ok: true, text: "الخلاصة: ⚪ عرضي", model: AI_MODELS.gemini[1] });
		expect(calls[0]?.url).toContain("/models/gemini-3.5-flash:generateContent");
		expect(calls[0]?.headers["x-goog-api-key"]).toBe("k-gem");
		expect(calls[0]?.body).toMatchObject({ systemInstruction: { parts: [{ text: AI_RULES }] } });
		const none = fakeFetch([ok({})]);
		expect((await askAi("gemini", "k", "b", none.fn)).ok).toBe(false);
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
