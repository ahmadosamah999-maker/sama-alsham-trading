import { describe, expect, it } from "vitest";
import type { Signal } from "../../src/analysis/decide";
import type { JournalEntry } from "../../src/app/journal";
import { parseJournalReport } from "../../src/app/journal";
import type { AiVote } from "../../src/server/ai";
import { councilMajority, filterBoardLines, signalFlags } from "../../src/server/filters";
import { boardText } from "../../src/server/insights";
import { EMPTY_STATE } from "../../src/server/runner";

const H = 3_600_000;
// Wednesday 12:00 UTC: market open, far from the daily break.
const T = Date.UTC(2026, 11, 16, 12);
const sig = (
	side: "long" | "short",
	issuedAt = T - 1,
	stop = side === "long" ? 3640 : 3660,
): Signal => ({
	strategy: "pattern",
	strategyVersion: "1",
	side,
	index: 0,
	issuedAt,
	reference: 3650,
	entryZone: [3649, 3651],
	stop,
	target: 3670,
	rr: 2,
	atr: 5,
	regime: "strong_uptrend",
	reasons: [],
	expiresAt: issuedAt + H,
});
const v = (
	ai: AiVote["ai"],
	dir: AiVote["dir"],
	at = T - 600_000,
	tf: AiVote["tf"] = "1h",
): AiVote => ({
	ai,
	tf,
	dir,
	at,
	start: at + H,
});

describe("🔬 filters under measurement: they mark, never block", () => {
	it("reads the council's majority from its latest batch", () => {
		expect(councilMajority([], T)).toBeNull();
		expect(councilMajority([v("trend", "up"), v("now", "up"), v("macro", "down")], T)).toBe("up");
		expect(
			councilMajority(
				[v("trend", "down"), v("now", "down"), v("groq", "up"), v("gemini", "up")],
				T,
			),
		).toBe("down");
		// Split, or an old batch, or a member's two timeframes that cancel: no majority.
		expect(councilMajority([v("trend", "up"), v("now", "down")], T)).toBeNull();
		expect(councilMajority([v("trend", "up", T - 3 * H), v("now", "up", T - 3 * H)], T)).toBeNull();
		expect(
			councilMajority(
				[
					v("trend", "up", T - 600_000, "4h"),
					v("trend", "down", T - 600_000, "1d"),
					v("now", "flat"),
				],
				T,
			),
		).toBeNull();
		// Only the newest batch counts.
		expect(
			councilMajority(
				[v("trend", "down", T - H), v("now", "down", T - H), v("trend", "up"), v("now", "up")],
				T,
			),
		).toBe("up");
	});

	it("marks a signal against the council, with a wide spread, or just after the open", () => {
		const against = [v("trend", "down"), v("now", "down"), v("macro", "down")];
		expect(signalFlags(sig("long"), { votes: against, spread: 0.3, now: T })).toEqual([
			"council_against",
		]);
		expect(signalFlags(sig("short"), { votes: against, spread: 0.3, now: T })).toEqual([]);
		expect(signalFlags(sig("long"), { votes: [], spread: 1.5, now: T })).toEqual(["wide_spread"]);
		expect(signalFlags(sig("long", T - 1, 3650), { votes: [], spread: 9, now: T })).toEqual([]);
		// Monday 22:05 UTC: five minutes after the weekly open.
		const open = Date.UTC(2026, 11, 14, 22, 5);
		expect(signalFlags(sig("long", open - 1), { votes: [], spread: 0.3, now: open })).toContain(
			"after_open",
		);
	});

	it("compares marked and unmarked closed trades on the board, and keeps the marks", () => {
		const entry = (k: number, r: number, flags?: string[]): JournalEntry => ({
			id: `e${k}`,
			signal: sig("long", T - k * H),
			seenAt: T,
			status: r > 0 ? "win" : "loss",
			r,
			note: "",
			...(flags ? { flags } : {}),
		});
		expect(filterBoardLines([])).toContain("لا صفقات مغلقة مُعلَّمة بعد.");
		expect(filterBoardLines([entry(1, 1)])).toContain("لا صفقات مغلقة مُعلَّمة بعد.");
		const few = filterBoardLines([entry(1, -1, ["wide_spread"]), entry(2, 2, [])]).join("\n");
		expect(few).toContain("• السبريد أكبر من 10% من المخاطرة: مُعلَّمة 1 · -1.00R · غيرها 1 · +2.00R");
		expect(few).toContain("• المجلس ضدها بأغلبية: مُعلَّمة 0 · غيرها 2 · +0.50R");
		expect(few).toContain("⏳ أقل من 30 صفقة");
		const many = [
			...Array.from({ length: 30 }, (_, k) => entry(k, -1, ["council_against"])),
			...Array.from({ length: 30 }, (_, k) => entry(100 + k, 1, ["after_open"])),
		];
		const t = filterBoardLines(many).join("\n");
		expect(t).toContain("📉 المُعلَّمة أسوأ: مرشح للتفعيل، والقرار لك");
		expect(t).toContain("⚪ لا فرق لصالح الفلتر");
		expect(boardText({ ...EMPTY_STATE, journal: [entry(1, 1, ["after_open"])] })).toContain(
			"🔬 <b>فلاتر قيد القياس</b>",
		);
		const back = parseJournalReport(JSON.stringify([entry(1, 1, ["after_open"])])).entries[0];
		expect(back?.flags).toEqual(["after_open"]);
	});
});

describe("🔒 stored AI request times", () => {
	it("reads only numbers, and keeps the last 50", async () => {
		const { parseSettings } = await import("../../src/server/runner");
		expect(parseSettings({ aiAt: [1, "x", 2] }).aiAt).toEqual([1, 2]);
		expect(parseSettings({ aiAt: Array.from({ length: 60 }, (_, k) => k) }).aiAt).toHaveLength(50);
		expect(parseSettings({}).aiAt).toBeUndefined();
	});
});
