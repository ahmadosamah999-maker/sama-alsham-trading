import { describe, expect, it } from "vitest";
import {
	type FeedSignal,
	feedHealth,
	feedTimeframe,
	parseFeed,
	summarize,
} from "../../src/app/feed";

const T = Date.UTC(2026, 11, 15, 12);
const sig = (patch: Partial<FeedSignal>): FeedSignal => ({
	id: "a",
	side: "long",
	strategy: "trend_pullback",
	issuedAt: T - 1,
	expiresAt: T + 300_000,
	entryZone: [1, 2],
	stop: 0,
	target: 3,
	status: "open",
	r: null,
	tier: "green",
	grade: null,
	pattern: null,
	why: [],
	...patch,
});

describe("feed", () => {
	it("parses the server feed and rejects anything else", () => {
		const raw = {
			version: 2,
			updatedAt: new Date(T).toISOString(),
			now: T,
			decisions: { "5m": { kind: "no_trade", reason: "x", at: T - 1, close: 3700 } },
			journal: [sig({})],
			extra: true,
		};
		expect(parseFeed(raw)?.decisions["5m"]?.reason).toBe("x");
		expect(parseFeed({ version: 2 })).toBeNull();
		expect(parseFeed(null)).toBeNull();
	});

	it("knows when the server has stopped", () => {
		const f = parseFeed({
			version: 2,
			updatedAt: new Date(T).toISOString(),
			now: T,
			decisions: {},
			journal: [],
		});
		if (!f) throw new Error("feed");
		expect(feedHealth(f, T + 60_000)).toEqual({ ok: true, ageMs: 60_000 });
		expect(feedHealth(f, T + 10 * 60_000).ok).toBe(false);
		expect(feedHealth(f, T - 5000).ageMs).toBe(0);
		expect(feedHealth({ ...f, updatedAt: "garbage" }, T).ok).toBe(false);
	});

	it("summarises results and timeframes", () => {
		const s = summarize([
			sig({ status: "win", r: 2 }),
			sig({ status: "loss", r: -1.05 }),
			sig({ status: "expired", r: null }),
			sig({ status: "cancelled" }),
			sig({}),
		]);
		expect(s).toEqual({ signals: 5, closed: 3, wins: 1, totalR: 0.95 });
		expect(feedTimeframe(sig({}))).toBe("5m");
		expect(feedTimeframe(sig({ expiresAt: T + 3_600_000 }))).toBe("1h");
	});
});
