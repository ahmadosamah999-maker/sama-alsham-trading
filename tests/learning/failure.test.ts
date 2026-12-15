import { describe, expect, it } from "vitest";
import type { Factor, Signal } from "../../src/analysis/decide";
import type { JournalEntry } from "../../src/app/journal";
import type { Candle } from "../../src/core/types";
import {
	FAILURE_AR,
	failureReasons,
	learnedWeights,
	MIN_LESSON_TRADES,
	topFailures,
} from "../../src/learning/failure";

const M = 15 * 60_000;
const T0 = Date.UTC(2026, 11, 14, 8);
const bar = (k: number, o: number, h: number, l: number, c: number): Candle => ({
	openTime: T0 + k * M,
	closeTime: T0 + (k + 1) * M - 1,
	open: o,
	high: h,
	low: l,
	close: c,
	volume: 1,
});
const signal = (patch: Partial<Signal> = {}): Signal => ({
	strategy: "pattern",
	strategyVersion: "x",
	side: "long",
	index: 0,
	issuedAt: T0 + M - 1,
	reference: 100,
	entryZone: [99, 101],
	stop: 98,
	target: 104,
	rr: 2,
	atr: 2,
	regime: "unclear",
	reasons: [],
	expiresAt: T0 + 2 * M,
	...patch,
});
const loss = (patch: Partial<JournalEntry> = {}, sig: Partial<Signal> = {}): JournalEntry => ({
	id: "a",
	signal: signal(sig),
	seenAt: 0,
	status: "loss",
	r: -1,
	note: "",
	fill: {
		entryTime: T0 + M,
		entryPrice: 100,
		exitBarOpen: T0 + 4 * M,
		exitTime: T0 + 5 * M - 1,
		exitPrice: 98,
	},
	...patch,
});
const calm = Array.from({ length: 8 }, (_, k) => bar(k, 100, 100.5, 99.5, 100));

describe("failureReasons", () => {
	it("finds a gap through the stop, a violent candle and a news release", () => {
		const candles = [...calm.slice(0, 4), bar(4, 96, 97, 92, 93), ...calm.slice(5)];
		const ev = [{ at: T0 + 4 * M + 60_000, kind: "cpi" as const, title: "CPI" }];
		const why = failureReasons(loss({}, {}), candles, M, 24, ev);
		expect(why.map((w) => w.key)).toEqual(["shock", "news"]);
		const gapped = loss({
			fill: { ...(loss().fill as NonNullable<JournalEntry["fill"]>), exitPrice: 96 },
		});
		expect(failureReasons(gapped, candles, M, 24, []).map((w) => w.key)).toContain("gap_stop");
	});

	it("finds an instant reversal and a stop that was too close", () => {
		const fast = loss({
			fill: { ...(loss().fill as NonNullable<JournalEntry["fill"]>), exitBarOpen: T0 + M },
		});
		const after = [...calm.slice(0, 5), bar(5, 100, 105, 99, 104)];
		const why = failureReasons(fast, after, M, 24, []);
		expect(why.map((w) => w.key)).toEqual(["instant_reversal", "tight_stop"]);
		const short = loss({}, { side: "short", stop: 102, target: 96 });
		const down = [...calm.slice(0, 5), bar(5, 100, 100.5, 95, 96)];
		expect(failureReasons(short, down, M, 24, []).map((w) => w.key)).toContain("tight_stop");
	});

	it("lists what was already against it, or calls it a normal loss", () => {
		const factors: Factor[] = [
			{ key: "session", text: "جلسة سيولة ضعيفة", weight: -1 },
			{ key: "bias", text: "ضد الفريمات الأكبر", weight: -1 },
			{ key: "news", text: "خبر", weight: -2 },
			{ key: "rr", text: "عائد جيد", weight: 1 },
		];
		const why = failureReasons(loss({}, { grade: "C", factors }), calm, M, 24, []);
		expect(why.map((w) => w.key)).toEqual(["weak_grade", "factor", "factor"]);
		expect(why[1]?.text).toContain("جلسة سيولة ضعيفة");
		expect(failureReasons(loss(), calm, M, 24, []).map((w) => w.key)).toEqual(["normal"]);
		// Not a loss, or no fill: nothing to explain.
		expect(failureReasons(loss({ status: "win" }), calm, M, 24, [])).toEqual([]);
		expect(failureReasons(loss({ fill: undefined }), calm, M, 24, [])).toEqual([]);
		expect(failureReasons(loss(), calm, M, 24).length).toBeGreaterThan(0);
	});
});

describe("learning from losses", () => {
	const against = (key: string): Factor[] => [{ key, text: key, weight: -1 }];
	const done = (status: "win" | "loss", factors: Factor[], k: number): JournalEntry => ({
		...loss({ id: `${status}${k}`, status, r: status === "win" ? 1.5 : -1 }, { factors }),
	});

	it("weighs a reason more against once it shows up far more in losses than in wins", () => {
		const n = MIN_LESSON_TRADES;
		const j = [
			...Array.from({ length: n }, (_, k) => done("loss", against("session"), k)),
			...Array.from({ length: n }, (_, k) => done("win", k < 2 ? against("session") : [], k)),
			done("loss", against("bias"), 99),
			done("win", against("bias"), 99),
		];
		const { weights, stats } = learnedWeights(j);
		expect(weights).toEqual({ session: -1 });
		expect(stats.find((s) => s.key === "session")).toMatchObject({
			inLosses: 8 / 9,
			inWins: 2 / 9,
		});
		// Too few results: no lesson at all.
		expect(learnedWeights(j.slice(0, 3)).weights).toEqual({});
		expect(learnedWeights([]).stats).toEqual([]);
		expect(learnedWeights([done("loss", against("x"), 1)]).stats[0]).toMatchObject({ inWins: 0 });
		expect(learnedWeights([done("win", against("x"), 1)]).stats[0]).toMatchObject({ inLosses: 0 });
	});

	it("counts the most common failure reasons", () => {
		const j = [
			loss({
				why: [
					{ key: "news", text: "" },
					{ key: "shock", text: "" },
				],
			}),
			loss({ why: [{ key: "news", text: "" }] }),
			loss(),
		];
		expect(topFailures(j)).toEqual([
			{ key: "news", count: 2 },
			{ key: "shock", count: 1 },
		]);
		expect(FAILURE_AR.news).toBe("خبر اقتصادي");
	});
});
