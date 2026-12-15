import { describe, expect, it } from "vitest";
import type { Signal } from "../../src/analysis/decide";
import { managedStop, resolveSignal } from "../../src/backtest/outcome";
import type { Candle } from "../../src/core/types";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 9, 0);
const NO_COSTS = { feeRate: 0, slippage: 0 };

function bars(rows: Array<[o: number, h: number, l: number, c: number]>): Candle[] {
	return rows.map(([open, high, low, close], k) => ({
		openTime: T0 + k * HOUR,
		closeTime: T0 + (k + 1) * HOUR - 1,
		open,
		high,
		low,
		close,
		volume: 1,
	}));
}

const LONG: Signal = {
	strategy: "trend_pullback",
	strategyVersion: "test",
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
	reasons: [],
	expiresAt: T0 + 2 * HOUR,
};
const SHORT: Signal = { ...LONG, side: "short", stop: 110, target: 80, regime: "strong_downtrend" };

const SIGNAL_BAR: [number, number, number, number] = [99, 101, 98, 100];

describe("resolveSignal", () => {
	it("win: target touched first", () => {
		const c = bars([SIGNAL_BAR, [100, 110, 95, 108], [108, 121, 105, 119]]);
		const r = resolveSignal(c, LONG, NO_COSTS, 24);
		expect(r).toMatchObject({
			kind: "trade",
			trade: { outcome: "win", entryPrice: 100, exitPrice: 120, r: 2, exitIndex: 2 },
		});
	});

	it("loss: stop touched first", () => {
		const c = bars([SIGNAL_BAR, [100, 104, 89, 92]]);
		expect(resolveSignal(c, LONG, NO_COSTS, 24)).toMatchObject({
			kind: "trade",
			trade: { outcome: "loss", r: -1 },
		});
	});

	it("a gap beyond the stop exits at the worse open, not at the stop", () => {
		// Entry 100, stop 90; the third candle opens at 85 (news gap): loss of 1.5R, not 1R.
		const long = bars([SIGNAL_BAR, [100, 104, 95, 101], [85, 88, 84, 87]]);
		expect(resolveSignal(long, LONG, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "loss", exitPrice: 85, r: -1.5 },
		});
		const short = bars([SIGNAL_BAR, [100, 104, 96, 101], [116, 118, 115, 117]]);
		expect(resolveSignal(short, SHORT, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "loss", exitPrice: 116, r: -1.6 },
		});
	});

	it("manages the trade: stop to entry at +1R, then trailing the best price", () => {
		const managed = { ...LONG, target: 200, manage: { breakevenR: 1, trailAtr: 2 } };
		// Entry 100 (risk 10). +1R at 112: stop -> max(100, 112 - 20) = 100. Then 130: stop 110.
		// The next candle falls to 105: out at the trailed stop 110, +1R.
		const up = bars([
			SIGNAL_BAR,
			[100, 112, 99, 111],
			[111, 130, 110.5, 128],
			[128, 129, 105, 106],
		]);
		expect(resolveSignal(up, managed, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "win", exitPrice: 110, r: 1 },
		});
		// Back to the entry after +1R: out at break-even (counted as a loss: no gain).
		const be = bars([SIGNAL_BAR, [100, 111, 99, 108], [108, 109, 98, 99]]);
		expect(resolveSignal(be, managed, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "loss", exitPrice: 100, r: 0 },
		});
		// Short mirror.
		const sm = { ...SHORT, target: 0, manage: { breakevenR: 1, trailAtr: 2 } };
		const down = bars([SIGNAL_BAR, [100, 101, 88, 89], [89, 89.5, 70, 72], [72, 95, 71, 94]]);
		expect(resolveSignal(down, sm, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "win", exitPrice: 90, r: 1 },
		});
		// Never reaching +1R: the original stop stays.
		const flat = bars([SIGNAL_BAR, [100, 105, 95, 101], [101, 103, 89, 90]]);
		expect(resolveSignal(flat, managed, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "loss", exitPrice: 90, r: -1 },
		});
	});

	it("reports where the managed stop of an open trade stands", () => {
		const managed = { ...LONG, target: 200, manage: { breakevenR: 1, trailAtr: 2 } };
		const c = bars([SIGNAL_BAR, [100, 112, 99, 111], [111, 130, 110.5, 128]]);
		expect(managedStop(c, managed, NO_COSTS)).toMatchObject({
			stop: 110,
			armed: true,
			entryPrice: 100,
			risk: 10,
		});
		expect(managedStop(c, LONG, NO_COSTS)).toBeNull();
		expect(managedStop(bars([SIGNAL_BAR]), managed, NO_COSTS)).toBeNull();
		const short = { ...SHORT, target: 0, manage: { breakevenR: 1, trailAtr: 2 } };
		expect(managedStop(bars([SIGNAL_BAR, [100, 101, 95, 96]]), short, NO_COSTS)).toMatchObject({
			stop: 110,
			armed: false,
		});
	});

	it("both touched in the same candle counts as a loss", () => {
		const c = bars([SIGNAL_BAR, [100, 125, 85, 110]]);
		expect(resolveSignal(c, LONG, NO_COSTS, 24)).toMatchObject({ trade: { outcome: "loss" } });
	});

	it("expired: closed at the last allowed candle", () => {
		const c = bars([SIGNAL_BAR, [100, 105, 95, 103], [103, 106, 97, 105]]);
		expect(resolveSignal(c, LONG, NO_COSTS, 2)).toMatchObject({
			trade: { outcome: "expired", exitPrice: 105, r: 0.5, exitIndex: 2 },
		});
	});

	it("short side mirrors the rules", () => {
		const win = bars([SIGNAL_BAR, [100, 105, 79, 81]]);
		expect(resolveSignal(win, SHORT, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "win", r: 2 },
		});
		const loss = bars([SIGNAL_BAR, [100, 111, 95, 108]]);
		expect(resolveSignal(loss, SHORT, NO_COSTS, 24)).toMatchObject({
			trade: { outcome: "loss", r: -1 },
		});
		const expired = bars([SIGNAL_BAR, [100, 104, 96, 98]]);
		expect(resolveSignal(expired, SHORT, NO_COSTS, 1)).toMatchObject({
			trade: { outcome: "expired", r: 0.2 },
		});
	});

	it("applies slippage on market fills and fees on both sides", () => {
		const c = bars([SIGNAL_BAR, [100, 104, 89, 92]]);
		const r = resolveSignal(c, LONG, { feeRate: 0.001, slippage: 0.5 }, 24);
		// entry 100.5, exit 89.5, risk 10.5, move -11, fees 0.1005 + 0.0895 = 0.19 -> (-11.19)/10.5
		expect(r).toMatchObject({ trade: { entryPrice: 100.5, exitPrice: 89.5 } });
		if (r.kind === "trade") expect(r.trade.r).toBeCloseTo(-11.19 / 10.5, 6);
		const s = resolveSignal(
			bars([SIGNAL_BAR, [100, 111, 95, 108]]),
			SHORT,
			{ feeRate: 0, slippage: 0.5 },
			24,
		);
		expect(s).toMatchObject({ trade: { entryPrice: 99.5, exitPrice: 110.5 } });
		const e = resolveSignal(
			bars([SIGNAL_BAR, [100, 104, 96, 98]]),
			SHORT,
			{ feeRate: 0, slippage: 0.5 },
			1,
		);
		expect(e).toMatchObject({ trade: { exitPrice: 98.5 } });
	});

	it("cancels when the next open leaves the entry zone or passes a level", () => {
		expect(
			resolveSignal(bars([SIGNAL_BAR, [106, 110, 100, 108]]), LONG, NO_COSTS, 24),
		).toMatchObject({
			kind: "cancelled",
		});
		expect(resolveSignal(bars([SIGNAL_BAR, [94, 96, 90, 95]]), LONG, NO_COSTS, 24)).toMatchObject({
			kind: "cancelled",
		});
		const tightLong = { ...LONG, stop: 101 };
		expect(
			resolveSignal(bars([SIGNAL_BAR, [100, 102, 99, 101]]), tightLong, NO_COSTS, 24),
		).toMatchObject({
			kind: "cancelled",
			reason: /beyond/,
		});
		const tightShort = { ...SHORT, target: 101 };
		expect(
			resolveSignal(bars([SIGNAL_BAR, [100, 102, 99, 101]]), tightShort, NO_COSTS, 24),
		).toMatchObject({
			kind: "cancelled",
		});
	});

	it("is unresolved when the future is not known yet", () => {
		expect(resolveSignal(bars([SIGNAL_BAR]), LONG, NO_COSTS, 24)).toEqual({ kind: "unresolved" });
		expect(resolveSignal(bars([SIGNAL_BAR, [100, 105, 95, 101]]), LONG, NO_COSTS, 3)).toEqual({
			kind: "unresolved",
		});
	});
});
