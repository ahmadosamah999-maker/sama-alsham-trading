import { describe, expect, it } from "vitest";
import { decideAt } from "../../src/analysis/decide";
import { PARAMS_V1 as P } from "../../src/analysis/params";
import { REGIME_AR, regimeAt } from "../../src/analysis/regime";
import { isWeekendWindow } from "../../src/analysis/session";
import { DOWNTREND, I, RANGE_HIGH, RANGE_LOW, type Scene, scene, UPTREND } from "./helpers";

const decide = (s: Scene) => decideAt(scene(s), I, P);
const reason = (s: Scene) => {
	const d = decide(s);
	return d.kind === "no_trade" ? d.reason : "SIGNAL";
};

describe("regimeAt", () => {
	it("classifies the reference scenes", () => {
		expect(regimeAt(scene(UPTREND), I, P)).toBe("strong_uptrend");
		expect(regimeAt(scene(DOWNTREND), I, P)).toBe("strong_downtrend");
		expect(regimeAt(scene(RANGE_LOW), I, P)).toBe("ranging");
	});
	it("needs every condition for a strong trend", () => {
		expect(regimeAt(scene({ ...UPTREND, ema50Before: 3985 }), I, P)).toBe("strong_uptrend");
		expect(regimeAt(scene({ ...UPTREND, ema50Before: 3995 }), I, P)).toBe("unclear");
		expect(regimeAt(scene({ ...UPTREND, ema50Before: 3995, ema50: 3995 }), I, P)).toBe("unclear");
		expect(regimeAt(scene({ ...UPTREND, ema200: 3995 }), I, P)).toBe("unclear");
		expect(regimeAt(scene({ ...DOWNTREND, minusDI: 10 }), I, P)).toBe("unclear");
	});
	it("treats ADX between the range and trend thresholds as unclear", () => {
		expect(regimeAt(scene({ ...UPTREND, adx: 22 }), I, P)).toBe("unclear");
	});
	it("blocks abnormal volatility", () => {
		expect(regimeAt(scene({ ...UPTREND, atrPct: 0.99 }), I, P)).toBe("high_volatility");
	});
	it("waits while data is missing", () => {
		expect(regimeAt(scene({ ...UPTREND, adx: null }), I, P)).toBe("warming_up");
		expect(regimeAt(scene({ ...UPTREND, atrPct: null }), I, P)).toBe("warming_up");
		expect(regimeAt(scene(UPTREND), 2, P)).toBe("warming_up");
	});
	it("has an Arabic label for every regime", () => {
		expect(Object.keys(REGIME_AR)).toHaveLength(6);
	});
});

describe("trend pullback strategy", () => {
	it("gives a long signal with stop 1.5 ATR and target 2R", () => {
		const d = decide(UPTREND);
		expect(d.kind).toBe("signal");
		if (d.kind !== "signal") return;
		expect(d.signal).toMatchObject({
			strategy: "trend_pullback",
			strategyVersion: "1.0.0",
			side: "long",
			reference: 4005,
			stop: 3990,
			target: 4035,
			rr: 2,
			entryZone: [4000, 4010],
			regime: "strong_uptrend",
		});
		expect(d.signal.reasons).toHaveLength(3);
		expect(d.signal.expiresAt - d.signal.issuedAt).toBe(3_600_001);
	});

	it("gives a short signal in a downtrend", () => {
		const d = decide(DOWNTREND);
		expect(d.kind === "signal" && d.signal.side).toBe("short");
		if (d.kind !== "signal") return;
		expect(d.signal.stop).toBe(4010);
		expect(d.signal.target).toBe(3965);
	});

	it("explains every rejection", () => {
		expect(reason({ ...UPTREND, h4: "down" })).toMatch(/H4/);
		expect(reason({ ...UPTREND, h4: null })).toMatch(/H4/);
		expect(reason({ ...UPTREND, bar: { open: 4010, high: 4015, low: 4008, close: 4012 } })).toMatch(
			/EMA21/,
		);
		expect(reason({ ...UPTREND, bar: { open: 4000, high: 4001, low: 3995, close: 3998 } })).toMatch(
			/EMA21/,
		);
		expect(
			reason({ ...DOWNTREND, bar: { open: 3990, high: 3992, low: 3985, close: 3988 } }),
		).toMatch(/EMA21/);
		expect(reason({ ...UPTREND, rsi: 70 })).toMatch(/RSI/);
		expect(reason({ ...UPTREND, rsi: 35 })).toMatch(/RSI/);
		expect(reason({ ...DOWNTREND, rsi: 30 })).toMatch(/RSI/);
		expect(reason({ ...UPTREND, macdHist: -0.1 })).toMatch(/MACD/);
		expect(reason({ ...DOWNTREND, macdHist: 0 })).toMatch(/MACD/);
	});
});

describe("mean reversion strategy", () => {
	it("gives a long signal at the lower band with target at the middle", () => {
		const d = decide(RANGE_LOW);
		expect(d.kind).toBe("signal");
		if (d.kind !== "signal") return;
		// stop = low 3968 - 0.5*10 = 3963 ; risk 12 ; reward 4000-3975 = 25 ; rr 2.0833
		expect(d.signal).toMatchObject({
			strategy: "mean_reversion",
			side: "long",
			stop: 3963,
			target: 4000,
		});
		expect(d.signal.rr).toBeCloseTo(25 / 12, 12);
	});

	it("gives a short signal at the upper band", () => {
		const d = decide(RANGE_HIGH);
		expect(d.kind === "signal" && d.signal.side).toBe("short");
		if (d.kind !== "signal") return;
		expect(d.signal.stop).toBe(4037);
	});

	it("rejects without a real rejection candle or extreme RSI", () => {
		expect(reason({ ...RANGE_LOW, rsi: 40 })).toMatch(/Bollinger/);
		expect(reason({ ...RANGE_LOW, bar: { ...RANGE_LOW.bar, close: 3971, open: 3975 } })).toMatch(
			/Bollinger/,
		);
		expect(reason({ ...RANGE_LOW, bar: { ...RANGE_LOW.bar, low: 3971 } })).toMatch(/Bollinger/);
		expect(reason({ ...RANGE_HIGH, rsi: 60 })).toMatch(/Bollinger/);
	});

	it("rejects when the middle band is too close for 1.5R", () => {
		expect(reason({ ...RANGE_LOW, bb: [3970, 3985, 4000] })).toMatch(/العائد/);
	});
});

describe("no-trade conditions", () => {
	it("refuses unclear, volatile and warming-up markets", () => {
		expect(reason({ ...UPTREND, adx: 22 })).toMatch(/غير واضحة/);
		expect(reason({ ...UPTREND, atrPct: 0.99 })).toMatch(/تذبذب/);
		expect(reason({ ...UPTREND, adx: null })).toMatch(/لم تكتمل/);
		expect(reason({ ...UPTREND, atr: 0 })).toMatch(/لم تكتمل/);
	});

	it("is silent during the gold weekend", () => {
		const friday21 = Date.UTC(2026, 11, 11, 21);
		expect(reason({ ...UPTREND, openTime: friday21 })).toMatch(/عطلة/);
	});

	it("reports missing indicator values instead of guessing", () => {
		const f = scene(UPTREND);
		const noEma = { ...f, ema21: f.ema21.map(() => null) };
		expect(decideAt(noEma, I, P)).toMatchObject({ kind: "no_trade", regime: "warming_up" });
		const r = scene(RANGE_LOW);
		const noBands = { ...r, bbLower: r.bbLower.map(() => null) };
		expect(decideAt(noBands, I, P)).toMatchObject({ kind: "no_trade", regime: "warming_up" });
	});
});

describe("isWeekendWindow", () => {
	const at = (d: number, h: number) => Date.UTC(2026, 11, d, h); // Dec 2026: 11=Fri, 12=Sat, 13=Sun
	it("covers Friday evening to Sunday night UTC", () => {
		expect(isWeekendWindow(at(11, 19))).toBe(false);
		expect(isWeekendWindow(at(11, 20))).toBe(true);
		expect(isWeekendWindow(at(12, 12))).toBe(true);
		expect(isWeekendWindow(at(13, 22))).toBe(true);
		expect(isWeekendWindow(at(13, 23))).toBe(false);
		expect(isWeekendWindow(at(14, 3))).toBe(false);
	});
});
