import { describe, expect, it } from "vitest";
import type { Signal } from "../../src/analysis/decide";
import type { JournalEntry } from "../../src/app/journal";
import { GUARD, guardState, guardStats, startOfUtcWeek } from "../../src/app/risk-guard";

const HOUR = 3_600_000;
const WED = Date.UTC(2026, 11, 16, 0); // Wednesday

function entry(
	issuedAt: number,
	r: number | null,
	status: JournalEntry["status"] = r === null ? "open" : r > 0 ? "win" : "loss",
): JournalEntry {
	const signal: Signal = {
		strategy: "trend_pullback",
		strategyVersion: "1.0.0",
		side: "long",
		index: 0,
		issuedAt: issuedAt - 1,
		reference: 100,
		entryZone: [99, 101],
		stop: 90,
		target: 120,
		rr: 2,
		atr: 10,
		regime: "strong_uptrend",
		reasons: [],
		expiresAt: issuedAt + HOUR,
	};
	return { id: String(issuedAt), signal, seenAt: issuedAt, status, r, note: "" };
}

describe("startOfUtcWeek", () => {
	it("returns Monday 00:00 UTC", () => {
		expect(startOfUtcWeek(WED + 5 * HOUR)).toBe(Date.UTC(2026, 11, 14));
		expect(startOfUtcWeek(Date.UTC(2026, 11, 13, 23))).toBe(Date.UTC(2026, 11, 7)); // Sunday
		expect(startOfUtcWeek(Date.UTC(2026, 11, 14))).toBe(Date.UTC(2026, 11, 14)); // Monday itself
	});
});

describe("guardStats", () => {
	it("adds up today, this week, drawdown and the losing streak", () => {
		const j = [
			entry(WED - 2 * 24 * HOUR, 2), // Monday: +1%
			entry(WED + HOUR, -1),
			entry(WED + 2 * HOUR, -1),
			entry(WED + 3 * HOUR, null), // open: ignored
			entry(WED + 4 * HOUR, 0, "cancelled"), // cancelled: ignored
		];
		const s = guardStats(j, WED + 5 * HOUR);
		expect(s.todayPct).toBeCloseTo(-0.01, 12);
		expect(s.weekPct).toBeCloseTo(0, 12);
		expect(s.lossStreak).toBe(2);
		expect(s.drawdownPct).toBeCloseTo(1 - 0.995 * 0.995, 12);
	});
});

describe("guardState", () => {
	it("is inactive with a normal record", () => {
		expect(guardState([entry(WED + HOUR, -1), entry(WED + 2 * HOUR, 2)], WED + 3 * HOUR)).toEqual({
			active: false,
		});
	});

	it("enforces a break after three losses in a row, then lifts it", () => {
		const j = [entry(WED + HOUR, -1), entry(WED + 2 * HOUR, -1), entry(WED + 3 * HOUR, -1)];
		const s = guardState(j, WED + 4 * HOUR);
		expect(s).toMatchObject({
			active: true,
			rule: "streak",
			// No recorded fill: the last loss counts at its expiry, one hour after issue.
			until: WED + 4 * HOUR + GUARD.breakMs,
		});
		expect(guardState(j, WED + 4 * HOUR + GUARD.breakMs)).toEqual({ active: false });
	});

	it("counts a loss on the day the trade closed, not the day it was issued", () => {
		// Seven 1R losses issued on Tuesday evening, all stopped out on Wednesday morning.
		const j = Array.from({ length: 7 }, (_, k) => {
			const e = entry(WED - 2 * HOUR + k * 60_000, -1);
			const exitTime = WED + HOUR + k * 60_000 - 1;
			return {
				...e,
				fill: { entryTime: 0, entryPrice: 100, exitBarOpen: 0, exitTime, exitPrice: 90 },
			};
		});
		expect(guardStats(j, WED + 12 * HOUR).todayPct).toBeCloseTo(-0.035, 6);
		expect(guardState(j, WED + 12 * HOUR)).toMatchObject({ active: true, rule: "daily" });
	});

	it("stops for the day after a 3% daily loss", () => {
		// 7 losses of 1R at 0.5% = 3.5%, alternating with tiny wins so the streak rule is not the cause.
		const j = Array.from({ length: 14 }, (_, k) =>
			entry(WED + k * HOUR, k % 2 === 0 ? -1 : 0.0001),
		);
		const s = guardState(j, WED + 14 * HOUR);
		expect(s).toMatchObject({ active: true, rule: "daily", until: WED + 24 * HOUR });
	});

	it("stops for the week after a 6% weekly loss", () => {
		const mon = Date.UTC(2026, 11, 14, 8);
		const j = Array.from({ length: 26 }, (_, k) =>
			entry(mon + k * 2 * HOUR, k % 2 === 0 ? -1 : 0.0001),
		);
		const s = guardState(j, Date.UTC(2026, 11, 18, 12));
		expect(s).toMatchObject({ active: true, rule: "weekly", until: Date.UTC(2026, 11, 21) });
	});

	it("stops completely after a 10% drawdown until the user resumes", () => {
		const start = Date.UTC(2026, 10, 2, 8);
		// 22 losses over many weeks: 1 - 0.995^22 = 10.4% without daily or weekly limits.
		const j = Array.from({ length: 44 }, (_, k) =>
			entry(start + k * 26 * HOUR, k % 2 === 0 ? -1 : 0.0001),
		);
		const now = start + 44 * 26 * HOUR;
		expect(guardState(j, now)).toMatchObject({ active: true, rule: "drawdown", until: null });
		expect(guardState(j, now, now)).toEqual({ active: false });
	});
});

describe("exposureBlock", () => {
	it("caps the total open risk at 1% across timeframes and families, and refuses opposite trades", async () => {
		const { exposureBlock, riskOfSignal, stillOpen } = await import("../../src/app/risk-guard");
		const now = WED + 2 * HOUR;
		const open = entry(WED + HOUR, null);
		const sig = (side: "long" | "short", strategy: Signal["strategy"] = "trend_pullback") =>
			({ ...open.signal, side, strategy }) as Signal;
		expect(exposureBlock([], sig("long"), now)).toBeNull();
		// 0.5% open + 0.5% new = 1%: allowed. A third one is not.
		expect(exposureBlock([open], sig("long"), now)).toBeNull();
		expect(exposureBlock([open, entry(WED + HOUR + 1, null)], sig("long"), now)).toContain(
			"تتجاوز الحد 1%",
		);
		// The experimental breakout carries half the risk: 0.5% + 0.25% + 0.25% fits.
		const b = { ...open, signal: sig("long", "breakout") };
		expect(riskOfSignal(b.signal)).toBe(0.0025);
		expect(exposureBlock([open, b], sig("long", "breakout"), now)).toBeNull();
		expect(exposureBlock([open], sig("short"), now)).toContain("المعاكس");
		// Settled entries do not count; an old open one counts until its time limit passes.
		expect(exposureBlock([entry(WED, -1), entry(WED, -1)], sig("short"), now)).toBeNull();
		const life = (24 + 1) * HOUR;
		expect(stillOpen(open, WED + HOUR + life - 1)).toBe(true);
		expect(stillOpen(open, WED + HOUR + life)).toBe(false);
		expect(stillOpen({ ...open, signal: { ...open.signal, maxBars: 48 } }, WED + HOUR + life)).toBe(
			true,
		);
	});
});
