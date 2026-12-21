import { describe, expect, it } from "vitest";
import type { AiVote } from "../../src/server/ai";
import { handleCommand } from "../../src/server/commands";
import {
	CHIEF_RULES,
	chiefBrief,
	councilLine,
	councilText,
	leanOf,
	MEMBER,
	memberBrief,
	memberRecord,
	memberRules,
	memberVoteRules,
	recordText,
	riskCheck,
} from "../../src/server/council";
import { EMPTY_STATE } from "../../src/server/runner";
import { legs, pathCandles } from "../fixtures/synthetic";

const T = Date.UTC(2026, 11, 21, 12);
const M = 60_000;
const H = 3_600_000;
const sets = {
	"5m": pathCandles(legs([3700, 3650, 3670], 60), 5 * M, T - 600 * M),
	"15m": pathCandles(legs([3700, 3640], 120), 15 * M, T - 1800 * M),
	"1h": pathCandles(legs([3600, 3700, 3650], 60), H, T - 200 * H),
	"4h": pathCandles(legs([3500, 3700], 120), 4 * H, T - 500 * H),
	"1d": pathCandles(legs([3200, 3700], 120), 24 * H, T - 130 * 24 * H),
};
const ctx = { usd: { changePct: -0.3, hours: 24 }, events: [{ title: "CPI", at: T + H }], now: T };

const okR = (text: string) => ({ ok: true as const, text, model: "m" });
const vote = (ai: AiVote["ai"], dir: AiVote["dir"], at: number, hit?: boolean): AiVote => ({
	ai,
	tf: "1h",
	dir,
	at,
	start: at + H,
	...(hit === undefined ? {} : { hit }),
});

describe("👥 the council: each member sees a different part of the market", () => {
	it("gives each member only its own timeframes and facts", () => {
		const trend = memberBrief("trend", sets, 3660, ctx) as string;
		expect(trend).toContain("[4 ساعات]");
		expect(trend).toContain("[يوم]");
		expect(trend).not.toContain("[5 دقائق]");
		expect(trend).not.toContain("الدولار");
		const now = memberBrief("now", sets, 3660, ctx) as string;
		expect(now).toContain("[5 دقائق]");
		expect(now).toContain("[15 دقيقة]");
		expect(now).not.toContain("[ساعة]");
		const macro = memberBrief("macro", sets, 3660, ctx) as string;
		expect(macro).toContain("[ساعة]");
		expect(macro).toContain("الدولار يضعف");
		expect(macro).toContain("CPI");
		expect(memberBrief("trend", {}, 1, ctx)).toBeNull();
		expect(memberRules("trend")).toContain("VOTES 4h:up 1d:up");
		expect(memberVoteRules("now")).toContain("VOTES 5m:up 15m:up");
		expect(MEMBER.macro.tfs).toEqual(["1h"]);
		expect(CHIEF_RULES).toContain("إذا اعترض مدير المخاطر فالقرار انتظار");
	});

	it("lets the risk manager (fixed rules) veto", () => {
		const base = {
			feedFresh: true,
			weekend: false,
			spread: 0.3,
			atr15: 6,
			guard: null,
			newsSoon: null,
			shock: false,
			openTrades: 1,
		};
		expect(riskCheck(base)).toEqual({
			veto: false,
			lines: ["✅ لا اعتراض من القواعد.", "السبريد 0.30$ · صفقات مفتوحة: 1"],
		});
		const all = riskCheck({
			...base,
			feedFresh: false,
			weekend: true,
			guard: "خسارة اليوم بلغت الحد",
			newsSoon: "CPI",
			shock: true,
			spread: 2,
		});
		expect(all.veto).toBe(true);
		const t = all.lines.join("\n");
		for (const w of [
			"لا تصل من MT4",
			"السوق يغلق",
			"حماية الحساب",
			"خبر قوي خلال ساعتين: CPI",
			"حركة مفاجئة",
			"السبريد 2.00$ كبير",
		])
			expect(t).toContain(w);
		expect(riskCheck({ ...base, atr15: null, spread: 5 }).veto).toBe(false);
	});

	it("measures each member's record and tells the chief", () => {
		const votes = [
			...Array.from({ length: 30 }, (_, k) => vote("trend", "up", k, k < 18)),
			vote("now", "down", 1, true),
			vote("trend", "flat", 99),
		];
		expect(memberRecord(votes, "trend")).toEqual({ n: 30, p: 0.6 });
		expect(memberRecord(votes, "macro")).toEqual({ n: 0, p: 0.5 });
		expect(recordText({ n: 30, p: 0.6 })).toBe("أصاب 60% من 30 رأياً");
		expect(recordText({ n: 3, p: 1 })).toBe("سجل قليل (3 رأياً)");
		const brief = chiefBrief(
			[
				{ member: "trend", result: okR("صاعد") },
				{ member: "now", result: { ok: false, error: "x" } },
			],
			riskCheck({
				feedFresh: true,
				weekend: false,
				spread: 0.3,
				atr15: 6,
				guard: null,
				newsSoon: null,
				shock: false,
				openTrades: 0,
			}),
			votes,
		);
		expect(brief).toContain("📈 محلل الاتجاه (أصاب 60% من 30 رأياً):\nصاعد");
		expect(brief).toContain("⚡ محلل اللحظة (سجل قليل (1 رأياً)):\nلم يرد.");
		expect(brief).toContain("🛡️ مدير المخاطر: لا اعتراض.");
		expect(brief).not.toContain("<b>");
	});

	it("writes one message: members, risk, the vote count and the chief's decision", () => {
		expect(leanOf("VOTES 4h:up 1d:up")).toBe("up");
		expect(leanOf("VOTES 5m:down 15m:up 1h:down")).toBe("down");
		expect(leanOf("كلام")).toBe("flat");
		const answers = [
			{ member: "trend" as const, result: okR("السوق الكبير صاعد.\nVOTES 4h:up 1d:up") },
			{ member: "now" as const, result: okR("هبوط قصير.\nVOTES 5m:down 15m:down") },
			{ member: "macro" as const, result: { ok: false as const, error: "busy" } },
		];
		const calm = riskCheck({
			feedFresh: true,
			weekend: false,
			spread: 0.3,
			atr15: 6,
			guard: null,
			newsSoon: null,
			shock: false,
			openTrades: 0,
		});
		const t = councilText(answers, calm, okR("القرار: ⏳ انتظار.\nالسبب: الفريمات متعارضة."), []);
		expect(t.split("\n")[0]).toBe("👥 <b>مجلس سما</b>");
		expect(t).toContain("<b>📈 محلل الاتجاه</b> · 🟢 صاعد");
		expect(t).toContain("السوق الكبير صاعد.");
		expect(t).not.toContain("VOTES");
		expect(t).toContain("<b>🌍 محلل الاقتصاد</b> · ⚠️ لم يرد");
		expect(t).toContain("🗳 التصويت: 1 صاعد · 1 نازل · 1 بلا رأي");
		expect(t).toContain("القرار: ⏳ انتظار.");
		expect(t).not.toContain("\n\n\n");
		const veto = riskCheck({
			feedFresh: false,
			weekend: false,
			spread: 0.3,
			atr15: 6,
			guard: null,
			newsSoon: null,
			shock: false,
			openTrades: 0,
		});
		expect(councilText(answers, veto, { ok: false, error: "veto" }, [])).toContain(
			"القرار: ⏳ انتظار، لأن مدير المخاطر اعترض.",
		);
		expect(councilText(answers, calm, { ok: false, error: "x" }, [])).toContain(
			"⚠️ الرئيس لم يرد الآن",
		);
	});
});

describe("👥 every analysis consults the council", () => {
	it("shows the latest hourly votes with the share of the council that agrees", () => {
		expect(councilLine([], T)).toEqual([]);
		const at = T - 10 * M;
		const votes = [
			vote("trend", "up", at),
			{ ...vote("trend", "up", at), tf: "1d" as const },
			vote("now", "up", at),
			vote("macro", "down", at),
			vote("groq", "down", at),
			vote("now", "down", at - H),
		];
		const [head, agree] = councilLine(votes, T);
		expect(head).toContain("👥 <b>المجلس</b>");
		expect(head).toContain("📈 🟢 صاعد · ⚡ 🟢 صاعد · 🌍 🔴 نازل");
		expect(agree).toBe("↳ اتفاق 67% على الصعود (2 من 3)");
		const split = councilLine([vote("trend", "up", at), vote("now", "down", at)], T);
		expect(split[1]).toBe("↳ المجلس منقسم: لا اتفاق");
		// The measured record shows once there are 30 scored votes.
		const rec = [...votes, ...Array.from({ length: 30 }, (_, k) => vote("trend", "up", k, k < 21))];
		expect(councilLine(rec, T)[0]).toContain("📈 🟢 صاعد (أصاب 70%)");
		// Older than two hours: not shown.
		expect(councilLine([vote("trend", "up", T - 3 * H)], T)).toEqual([]);
	});

	it("is reached from the 👥 button, and shows in the market state", () => {
		const c = { state: EMPTY_STATE, now: T, quote: null };
		expect(handleCommand("👥 المجلس", c)).toMatchObject({ council: true });
		expect(handleCommand("/council", c).reply).toContain("مجلس سما يجتمع");
	});
});

describe("⌨️ simple keyboards and 🔒 AI limits", () => {
	it("keeps six buttons on the main keyboard, and the rest behind «☰ المزيد»", async () => {
		const { KEYBOARD, MORE_KEYBOARD, BUTTONS } = await import("../../src/server/commands");
		expect(KEYBOARD.keyboard.flat()).toHaveLength(6);
		const c = { state: EMPTY_STATE, now: T, quote: null };
		expect(handleCommand(BUTTONS.more, c)).toMatchObject({ keyboard: "more" });
		expect(handleCommand(BUTTONS.back, c)).toMatchObject({ keyboard: "main" });
		expect(MORE_KEYBOARD.keyboard.flat().map((b) => b.text)).toContain(BUTTONS.back);
		// The label of the older keyboard still works.
		expect(handleCommand("🔍 التفاصيل الفنية", c)).toMatchObject({ detail: true });
	});

	it("limits the AI buttons to protect the keys", async () => {
		const { aiAllowance, AI_PER_HOUR } = await import("../../src/server/commands");
		const base = { balance: null };
		const first = handleCommand("/groq", { state: EMPTY_STATE, now: T, quote: null });
		expect(first.settings.aiAt).toEqual([T]);
		const st = { ...EMPTY_STATE, settings: first.settings };
		expect(handleCommand("/council", { state: st, now: T + 5000, quote: null }).reply).toContain(
			"بعد 15 ثانية",
		);
		expect(handleCommand("/gemini", { state: st, now: T + 5000, quote: null }).ai).toBeUndefined();
		expect(handleCommand("/council", { state: st, now: T + 30_000, quote: null }).council).toBe(
			true,
		);
		const full = {
			...base,
			aiAt: Array.from({ length: AI_PER_HOUR }, (_, k) => T - 3_000_000 + k * 60_000),
		};
		const no = aiAllowance(full, T);
		expect(no.ok).toBe(false);
		expect(no.ok ? "" : no.reply).toContain("يعود بعد 10 دقيقة");
		// Older than an hour, or in the future: forgotten.
		expect(aiAllowance({ ...base, aiAt: [T - 3_700_000, T + 1] }, T)).toEqual({
			ok: true,
			aiAt: [T],
		});
	});
});
