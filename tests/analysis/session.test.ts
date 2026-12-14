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
