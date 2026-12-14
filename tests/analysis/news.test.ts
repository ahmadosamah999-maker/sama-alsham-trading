import { describe, expect, it } from "vitest";
import {
	blockingEvent,
	CALENDAR_END,
	calendarExpired,
	EVENTS,
	newYorkToUtc,
	upcomingEvents,
} from "../../src/analysis/news";

const MIN = 60_000;
const HOUR = 60 * MIN;

describe("newYorkToUtc", () => {
	it("handles winter (UTC-5) and summer (UTC-4) time", () => {
		expect(newYorkToUtc(2027, 1, 13, 8, 30)).toBe(Date.UTC(2027, 0, 13, 13, 30));
		expect(newYorkToUtc(2027, 6, 10, 8, 30)).toBe(Date.UTC(2027, 5, 10, 12, 30));
	});
	it("switches on the right days (2027: March 14 and November 7)", () => {
		expect(newYorkToUtc(2027, 3, 12, 14, 0)).toBe(Date.UTC(2027, 2, 12, 19, 0));
		expect(newYorkToUtc(2027, 3, 17, 14, 0)).toBe(Date.UTC(2027, 2, 17, 18, 0));
		expect(newYorkToUtc(2027, 11, 5, 8, 30)).toBe(Date.UTC(2027, 10, 5, 12, 30));
		expect(newYorkToUtc(2027, 11, 10, 8, 30)).toBe(Date.UTC(2027, 10, 10, 13, 30));
	});
});

describe("EVENTS", () => {
	it("holds the official 2027 schedule, sorted", () => {
		const y2027 = EVENTS.filter((e) => new Date(e.at).getUTCFullYear() === 2027);
		expect(y2027.filter((e) => e.kind === "fomc")).toHaveLength(7); // revised schedule, Oct without decision
		expect(y2027.filter((e) => e.kind === "cpi")).toHaveLength(12);
		expect(y2027.filter((e) => e.kind === "nfp")).toHaveLength(12);
		for (let k = 1; k < EVENTS.length; k++)
			expect(EVENTS[k]?.at).toBeGreaterThanOrEqual(EVENTS[k - 1]?.at ?? 0);
		const oct = EVENTS.find((e) => e.kind === "fomc" && new Date(e.at).getUTCMonth() === 9);
		expect(oct).toBeUndefined();
	});
});

describe("blockingEvent", () => {
	const cpi = Date.UTC(2027, 0, 13, 13, 30);

	it("blocks from 60 minutes after back to the end of the entry candle + 30 minutes", () => {
		// 1h signal issued at 12:00: entry candle 12:00-13:00, +30 min = 13:30 -> blocked.
		expect(blockingEvent(Date.UTC(2027, 0, 13, 12, 0), HOUR)?.kind).toBe("cpi");
		// 1h signal issued at 11:00: window ends 12:30 -> not blocked.
		expect(blockingEvent(Date.UTC(2027, 0, 13, 11, 0), HOUR)).toBeNull();
		// 5m signal 25 minutes before -> blocked; 40 minutes before -> not blocked.
		expect(blockingEvent(cpi - 25 * MIN, 5 * MIN)).not.toBeNull();
		expect(blockingEvent(cpi - 40 * MIN, 5 * MIN)).toBeNull();
		// 50 minutes after -> blocked; 70 minutes after -> not blocked.
		expect(blockingEvent(cpi + 50 * MIN, 5 * MIN)).not.toBeNull();
		expect(blockingEvent(cpi + 70 * MIN, 5 * MIN)).toBeNull();
	});

	it("treats a negative step as zero", () => {
		expect(blockingEvent(cpi - 20 * MIN, -1)).not.toBeNull();
	});
});

describe("upcomingEvents / calendar end", () => {
	it("lists the next events", () => {
		const list = upcomingEvents(Date.UTC(2027, 0, 1), 10);
		expect(list.map((e) => e.kind)).toEqual(["nfp"]);
		expect(upcomingEvents(Date.UTC(2027, 0, 1), 14).map((e) => e.kind)).toEqual(["nfp", "cpi"]);
	});
	it("knows when the built-in calendar must be extended", () => {
		expect(calendarExpired(CALENDAR_END - 1)).toBe(false);
		expect(calendarExpired(CALENDAR_END + 1)).toBe(true);
	});
});
