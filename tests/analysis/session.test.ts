import { describe, expect, it } from "vitest";
import { isBrokerBreak, isWeekendWindow } from "../../src/analysis/session";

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
		// Missing 10:05 and 10:10 on a Tuesday morning: a real fault.
		expect(
			gapDuringClosedMarket(Date.UTC(2026, 11, 15, 10, 0), Date.UTC(2026, 11, 15, 10, 15), M5),
		).toBe(false);
	});
});
