import { describe, expect, it } from "vitest";
import type { Signal } from "../../src/analysis/decide";
import { PARAMS_V1 } from "../../src/analysis/params";
import {
	addSignal,
	capJournal,
	entryId,
	journalToCsv,
	PAGE_JOURNAL_MAX,
	parseJournal,
	parseJournalReport,
	settle,
} from "../../src/app/journal";
import type { Candle } from "../../src/core/types";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 9, 0);
const costs = { feeRate: 0, slippage: 0 };

function bars(rows: Array<[number, number, number, number]>, start = T0): Candle[] {
	return rows.map(([open, high, low, close], k) => ({
		openTime: start + k * HOUR,
		closeTime: start + (k + 1) * HOUR - 1,
		open,
		high,
		low,
		close,
		volume: 1,
	}));
}

const SIG: Signal = {
	strategy: "trend_pullback",
	strategyVersion: "1.0.0",
	side: "long",
	index: 0,
	issuedAt: T0 + HOUR - 1,
	reference: 100,
	entryZone: [95, 105],
	stop: 90,
	target: 120,
	rr: 2,
	atr: 10,
	regime: "strong_uptrend",
	reasons: ["a", "b", "c"],
	expiresAt: T0 + 2 * HOUR,
};

describe("journal", () => {
	it("adds each signal once", () => {
		const j1 = addSignal([], SIG, 5);
		const j2 = addSignal(j1, SIG, 6);
		expect(j2).toHaveLength(1);
		expect(j2[0]).toMatchObject({ id: entryId(SIG), status: "open", seenAt: 5, r: null });
	});

	it("settles outcomes from closed candles, even after the history grew", () => {
		// The history now starts 3 hours earlier, so the signal's index has moved.
		const earlier = bars(
			[
				[100, 100, 100, 100],
				[100, 100, 100, 100],
				[100, 100, 100, 100],
			],
			T0 - 3 * HOUR,
		);
		const after = bars([
			[99, 101, 98, 100],
			[100, 121, 99, 119],
		]);
		const j = settle(addSignal([], SIG, 0), [...earlier, ...after], PARAMS_V1, costs);
		expect(j[0]).toMatchObject({ status: "win", r: 2 });
		// The exact simulated fill is kept for the detailed result message.
		expect(j[0]?.fill).toEqual({
			entryTime: (after[1] as { openTime: number }).openTime,
			entryPrice: (after[1] as { open: number }).open + costs.slippage,
			exitBarOpen: (after[1] as { openTime: number }).openTime,
			exitTime: (after[1] as { closeTime: number }).closeTime,
			exitPrice: SIG.target,
		});
		expect(parseJournal(JSON.stringify(j))[0]?.fill).toEqual(j[0]?.fill);
		// Settled entries never change again.
		expect(settle(j, [...earlier, ...after], PARAMS_V1, costs)).toEqual(j);
	});

	it("keeps an entry open while its outcome is unknown", () => {
		const j = addSignal([], SIG, 0);
		expect(settle(j, bars([[99, 101, 98, 100]]), PARAMS_V1, costs)[0]?.status).toBe("open");
		expect(settle(j, [], PARAMS_V1, costs)[0]?.status).toBe("open");
	});

	it("records cancellations with the reason", () => {
		const j = settle(
			addSignal([], SIG, 0),
			bars([
				[99, 101, 98, 100],
				[110, 112, 108, 111],
			]),
			PARAMS_V1,
			costs,
		);
		expect(j[0]).toMatchObject({ status: "cancelled", note: expect.stringMatching(/entry zone/) });
	});

	it("keeps timeframes apart", () => {
		const fiveMin = { ...SIG, expiresAt: SIG.issuedAt + 1 + 300_000 };
		expect(entryId(SIG)).toBe(`${SIG.issuedAt}:trend_pullback:long`);
		expect(entryId(fiveMin)).toBe(`${SIG.issuedAt}:trend_pullback:long:5m`);
		const j = addSignal(addSignal([], SIG, 0), fiveMin, 0);
		expect(j).toHaveLength(2);
		// Hourly candles settle only the hourly entry.
		const after = bars([
			[99, 101, 98, 100],
			[100, 121, 99, 119],
		]);
		const settled = settle(j, after, PARAMS_V1, costs);
		expect(settled.map((e) => e.status)).toEqual(["win", "open"]);
	});

	it("round-trips through storage and survives corrupt data", () => {
		const j = addSignal([], SIG, 1);
		expect(parseJournal(JSON.stringify(j))).toEqual(j);
		expect(parseJournal(null)).toEqual([]);
		expect(parseJournal("{not json")).toEqual([]);
		expect(parseJournal(JSON.stringify([{ id: 1 }]))).toEqual([]);
	});

	it("exports CSV with quoting", () => {
		const j = addSignal([], SIG, 0).map((e) => ({ ...e, note: 'said "hi", ok' }));
		const csv = journalToCsv(j).split("\n");
		expect(csv[0]).toBe(
			"id,issued_utc,strategy,version,side,reference,stop,target,rr,status,r,note",
		);
		expect(csv[1]).toBe(
			`${entryId(SIG)},2026-12-09T01:00:00.000Z,trend_pullback,1.0.0,long,100,90,120,2.00,open,,"said ""hi"", ok"`,
		);
	});
});

describe("journal integrity (review phase 1)", () => {
	const families: Signal[] = [
		{ ...SIG, tier: "green", grade: "B", odds: { p: 0.38, n: 512 } },
		{
			...SIG,
			strategy: "pattern",
			tier: "yellow",
			grade: "A",
			pattern: "قمة مزدوجة",
			factors: [{ key: "bias", text: "معك", weight: 1 }],
		},
		{
			...SIG,
			strategy: "breakout",
			tier: "yellow",
			manage: { breakevenR: 1, trailAtr: 2 },
			maxBars: 48,
			odds: { p: 0.26, n: 1515 },
			pattern: "اختراق مع وقف متحرك",
		},
		{ ...SIG, strategy: "day_setup", tier: "hot", maxBars: 24, pattern: "رفض ثانٍ عند قاع اليوم" },
	];

	it("saves and reloads every family without changing a field", () => {
		let j: ReturnType<typeof parseJournal> = [];
		for (const s of families) j = addSignal(j, s, 1, { feeRate: 0, slippage: 0.2 });
		const withExtras = j.map((e, k) =>
			k === 2
				? { ...e, lastStop: 101.5 }
				: k === 3
					? { ...e, why: [{ key: "news", text: "CPI" }] }
					: e,
		);
		expect(parseJournal(JSON.stringify(withExtras))).toEqual(withExtras);
	});

	it("keeps two setups of the same family on one candle apart", () => {
		const a = { ...families[1], pattern: "قمة مزدوجة", stop: 110 } as Signal;
		const b = { ...families[1], pattern: "رأس وكتفان", stop: 112 } as Signal;
		const j = addSignal(addSignal([], a, 1), b, 1);
		expect(j).toHaveLength(2);
		expect(entryId(a)).not.toBe(entryId(b));
		// The tested 🟢 ids keep their original form.
		expect(entryId(SIG)).toBe(`${SIG.issuedAt}:trend_pullback:long`);
	});

	it("sets aside a damaged entry instead of losing the whole history", () => {
		const j = addSignal([], families[0] as Signal, 1);
		const text = JSON.stringify([
			...j,
			{ id: "broken" },
			...addSignal([], families[1] as Signal, 1),
		]);
		expect(parseJournalReport(text)).toMatchObject({ dropped: 1 });
		expect(parseJournal(text)).toHaveLength(2);
		expect(parseJournalReport("{")).toEqual({ entries: [], dropped: 1 });
		expect(parseJournalReport('{"a":1}')).toEqual({ entries: [], dropped: 1 });
		expect(parseJournalReport(null)).toEqual({ entries: [], dropped: 0 });
	});

	it("caps a journal without ever dropping an open entry", () => {
		const open = (id: string) => ({
			...(addSignal([], SIG, 1)[0] as ReturnType<typeof parseJournal>[number]),
			id,
		});
		const done = (id: string) => ({ ...open(id), status: "win" as const, r: 1 });
		const j = [done("a"), open("b"), done("c"), done("d")];
		const r = capJournal(j, 2);
		expect(r.removed.map((e) => e.id)).toEqual(["a", "c"]);
		expect(r.kept.map((e) => e.id)).toEqual(["b", "d"]);
		expect(capJournal(j, 10).removed).toEqual([]);
		expect(capJournal([open("x"), open("y")], 1).kept).toHaveLength(2);
		expect(PAGE_JOURNAL_MAX).toBeGreaterThan(100);
	});
});
