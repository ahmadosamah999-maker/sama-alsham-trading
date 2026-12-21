import { describe, expect, it } from "vitest";
import { isBrokerBreak, isWeekendWindow, marketClose } from "../../src/analysis/session";

describe("isBrokerBreak", () => {
	it("covers 16:45 to 18:15 New York time in winter", () => {
		expect(isBrokerBreak(Date.UTC(2026, 11, 15, 21, 40))).toBe(false); // 16:40
		expect(isBrokerBreak(Date.UTC(2026, 11, 15, 21, 45))).toBe(true); // 16:45
		expect(isBrokerBreak(Date.UTC(2026, 11, 15, 22, 0))).toBe(true); // 17:00
		expect(isBrokerBreak(Date.UTC(2026, 11, 15, 23, 10))).toBe(true); // 18:10
		expect(isBrokerBreak(Date.UTC(2026, 11, 15, 23, 15))).toBe(false); // 18:15
	});

	it("moves with daylight saving in summer", () => {
		expect(isBrokerBreak(Date.UTC(2026, 6, 15, 21, 0))).toBe(true); // 17:00 EDT
		expect(isBrokerBreak(Date.UTC(2026, 6, 15, 22, 20))).toBe(false); // 18:20 EDT
	});

	it("is independent of the weekend window", () => {
		expect(isWeekendWindow(Date.UTC(2026, 11, 15, 22))).toBe(false);
	});
});

describe("gapDuringClosedMarket", () => {
	const M5 = 5 * 60_000;
	it("accepts the weekend and the daily break, refuses a gap in open hours", async () => {
		const { gapDuringClosedMarket } = await import("../../src/analysis/session");
		// Friday 20:55 UTC to Sunday 23:00 UTC.
		expect(
			gapDuringClosedMarket(Date.UTC(2026, 11, 11, 20, 55), Date.UTC(2026, 11, 13, 23, 0), M5),
		).toBe(true);
		// 21:55 to 23:05 UTC on a December Tuesday = 16:55 to 18:05 New York.
		expect(
			gapDuringClosedMarket(Date.UTC(2026, 11, 15, 21, 55), Date.UTC(2026, 11, 15, 23, 5), M5),
		).toBe(true);
		// A gap inside the break that ends before the reopen (17:15 New York).
		expect(
			gapDuringClosedMarket(Date.UTC(2026, 11, 15, 21, 55), Date.UTC(2026, 11, 15, 22, 15), M5),
		).toBe(true);
		// Missing 10:05 and 10:10 on a Tuesday morning: a real fault.
		expect(
			gapDuringClosedMarket(Date.UTC(2026, 11, 15, 10, 0), Date.UTC(2026, 11, 15, 10, 15), M5),
		).toBe(false);
	});

	it("accepts a holiday early close that resumes at the 18:00 New York reopen", async () => {
		const { gapDuringClosedMarket } = await import("../../src/analysis/session");
		const H1 = 3600_000;
		// Thanksgiving 2026: last bar 19:00 UTC, reopen 23:00 UTC (18:00 New York).
		expect(gapDuringClosedMarket(Date.UTC(2026, 10, 26, 19), Date.UTC(2026, 10, 26, 23), H1)).toBe(
			true,
		);
		// Summer: the reopen is 22:00 UTC.
		expect(gapDuringClosedMarket(Date.UTC(2026, 6, 3, 17), Date.UTC(2026, 6, 3, 22), H1)).toBe(
			true,
		);
		// Same gap resuming at 21:00 UTC (16:00 New York, open hours): a real fault.
		expect(gapDuringClosedMarket(Date.UTC(2026, 10, 26, 15), Date.UTC(2026, 10, 26, 21), H1)).toBe(
			false,
		);
		// A week-long hole ending at the reopen is still a fault.
		expect(gapDuringClosedMarket(Date.UTC(2026, 10, 16, 10), Date.UTC(2026, 10, 23, 23), H1)).toBe(
			false,
		);
	});
});

describe("marketClose", () => {
	it("follows New York time in summer and winter, and skips the weekend", () => {
		const summer = Date.UTC(2026, 6, 15, 21);
		expect(marketClose(summer + 5)).toEqual({
			weekend: false,
			closedAt: summer,
			reopensAt: Date.UTC(2026, 6, 15, 22),
		});
		// The clocks go back on Sunday 1 November 2026.
		expect(marketClose(Date.UTC(2026, 9, 30, 21, 5))?.reopensAt).toBe(Date.UTC(2026, 10, 1, 23));
		expect(marketClose(Date.UTC(2026, 11, 21, 21, 59))).toBeNull();
		expect(marketClose(Date.UTC(2026, 11, 19, 22, 5))).toBeNull();
	});
});
