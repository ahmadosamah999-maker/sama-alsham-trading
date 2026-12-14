import { describe, expect, it } from "vitest";
import { checkCandles, closedCandles, msUntilNextClose } from "../../src/core/candles";
import type { Candle } from "../../src/core/types";
import { syntheticCandles } from "../fixtures/synthetic";

const HOUR = 3_600_000;

describe("checkCandles", () => {
	it("accepts a clean series", () => {
		const r = checkCandles(syntheticCandles(500), "1h");
		expect(r.ok).toBe(true);
		expect(r.count).toBe(500);
		expect(r.missingCandles).toBe(0);
	});

	it("finds gaps, duplicates and out-of-order candles", () => {
		const s = syntheticCandles(10);
		const broken: Candle[] = [
			s[0] as Candle,
			s[1] as Candle,
			s[1] as Candle, // duplicate
			s[4] as Candle, // gap of 2
			s[3] as Candle, // out of order
		];
		const r = checkCandles(broken, "1h");
		expect(r.ok).toBe(false);
		expect(r.issues.map((i) => i.kind)).toEqual(["duplicate", "gap", "out_of_order"]);
		expect(r.missingCandles).toBe(2);
	});

	it("rejects impossible prices", () => {
		const [c] = syntheticCandles(1);
		const base = c as Candle;
		const bad: Candle[] = [
			{ ...base, high: base.low - 1 },
			{ ...base, openTime: base.openTime + HOUR, closeTime: base.closeTime + HOUR, low: 0 },
			{
				...base,
				openTime: base.openTime + 2 * HOUR,
				closeTime: base.closeTime + 2 * HOUR,
				close: Number.NaN,
			},
			{
				...base,
				openTime: base.openTime + 3 * HOUR,
				closeTime: base.closeTime + 3 * HOUR,
				volume: -1,
			},
		];
		const r = checkCandles(bad, "1h");
		expect(r.issues.filter((i) => i.kind === "invalid_ohlc")).toHaveLength(4);
	});

	it("checks close time and alignment", () => {
		const [c] = syntheticCandles(1);
		const base = c as Candle;
		const r = checkCandles(
			[
				{ ...base, closeTime: base.closeTime + 1 },
				{ ...base, openTime: base.openTime + HOUR + 5, closeTime: base.closeTime + HOUR + 5 },
			],
			"1h",
		);
		expect(r.issues.map((i) => i.kind)).toEqual(["wrong_close_time", "misaligned_open_time"]);
	});

	it("does not demand UTC-midnight alignment for daily candles", () => {
		const day = 86_400_000;
		const open = Date.UTC(2026, 0, 5);
		const r = checkCandles(
			[
				{
					openTime: open,
					closeTime: open + day - 1,
					open: 1,
					high: 2,
					low: 0.5,
					close: 1.5,
					volume: 1,
				},
			],
			"1d",
		);
		expect(r.ok).toBe(true);
	});
});

describe("closedCandles", () => {
	const s = syntheticCandles(3);
	const last = s[2] as Candle;

	it("drops the candle that is still forming", () => {
		expect(closedCandles(s, last.closeTime)).toHaveLength(2);
	});
	it("keeps it one millisecond after it closes", () => {
		expect(closedCandles(s, last.closeTime + 1)).toHaveLength(3);
	});
	it("rejects an invalid clock", () => {
		expect(() => closedCandles(s, Number.NaN)).toThrow(RangeError);
	});
});

describe("msUntilNextClose", () => {
	it("counts down to the next hour boundary", () => {
		const t = Date.UTC(2026, 11, 14, 10, 59, 30);
		expect(msUntilNextClose(t, "1h")).toBe(30_000);
		expect(msUntilNextClose(Date.UTC(2026, 11, 14, 11), "1h")).toBe(HOUR);
	});
});
