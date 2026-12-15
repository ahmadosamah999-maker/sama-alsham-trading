import { describe, expect, it } from "vitest";
import type { CandlePattern } from "../../src/analysis/candle-patterns";
import type { ChartPattern } from "../../src/analysis/chart-patterns";
import type { Signal } from "../../src/analysis/decide";
import { gradeSetup, shouldSend, withGrade } from "../../src/analysis/grade";
import type { MarketReport } from "../../src/analysis/market-report";
import { PATTERN_PRIOR, priorOf } from "../../src/analysis/pattern-prior";
import {
	patternKey,
	patternSignal,
	patternStats,
	patternsAt,
	seriesOf,
} from "../../src/analysis/pattern-stats";
import { goldenSetup, gradeGreen, readPatterns } from "../../src/analysis/setups";
import { SHOCK, SHOCK_AR, shockAt } from "../../src/analysis/shock";
import type { Candle } from "../../src/core/types";
import { atr } from "../../src/indicators";
import { legs, pathCandles, syntheticCandles } from "../fixtures/synthetic";

const H = 3_600_000;
const costs = { feeRate: 0, slippage: 0.175 };

const report = (patch: Partial<MarketReport> = {}): MarketReport => ({
	tf: "1h",
	at: 0,
	price: 100,
	atr: 2,
	trends: [],
	bias: 0,
	structure: { structure: "range", lastHigh: null, lastLow: null, label: "عرضي" },
	levels: { above: [], below: [] },
	volatility: "normal",
	atrPercentile: 0.5,
	session: "london",
	events: [],
	...patch,
});
const level = (price: number, strength = 1) => ({
	price,
	strength,
	touches: 3,
	source: "swings" as const,
});

describe("gradeSetup", () => {
	const long = { side: "long" as const, entry: 100, stop: 98, target: 105 };

	it("adds every reason for a long in a strong, supported uptrend: grade A", () => {
		const g = gradeSetup({
			...long,
			report: report({
				bias: 70,
				structure: { structure: "uptrend", lastHigh: null, lastLow: null, label: "صاعد" },
				levels: { above: [level(110)], below: [level(99)] },
				session: "overlap",
			}),
			prior: [100, 55, 0.2],
			stat: {
				key: "k",
				label: "x",
				trades: 20,
				wins: 12,
				winRate: 0.6,
				winRateCI: [0.4, 0.8],
				expectancyR: 0.3,
			},
		});
		expect(g.factors.map((f) => f.key)).toEqual([
			"rr",
			"bias",
			"structure",
			"level_behind",
			"session",
			"prior",
			"history",
		]);
		expect(g.score).toBe(8);
		expect(g.grade).toBe("A");
	});

	it("counts the reasons against a short into the same market", () => {
		const g = gradeSetup({
			side: "short",
			entry: 100,
			stop: 102,
			target: 98,
			report: report({
				bias: 70,
				structure: { structure: "uptrend", lastHigh: null, lastLow: null, label: "صاعد" },
				levels: { above: [], below: [level(99)] },
				volatility: "high",
				session: "asia",
			}),
			prior: [100, 30, -0.2],
			stat: {
				key: "k",
				label: "x",
				trades: 20,
				wins: 6,
				winRate: 0.3,
				winRateCI: [0.1, 0.5],
				expectancyR: -0.3,
			},
			eventSoon: "CPI 15:30",
			learned: { bias: -1, unknown: -1, session: 1 },
		});
		const keys = g.factors.map((f) => `${f.key}:${f.weight}`);
		expect(keys).toEqual([
			"rr:-1",
			"bias:-2",
			"structure:-1",
			"level_ahead:-1",
			"volatility:-1",
			"session:-1",
			"news:-2",
			"prior:-2",
			"history:-1",
			"learned:bias:-1",
		]);
		expect(g.grade).toBeNull();
	});

	it("weak reasons give B and C; notes weigh nothing; no report is fine", () => {
		const b = gradeSetup({
			...long,
			target: 104,
			report: report({ bias: 30 }),
			prior: [100, 50, 0.1],
		});
		expect(b.grade).toBe("B");
		const c = gradeSetup({
			...long,
			target: 103,
			report: report({ bias: -30, session: "late" }),
			prior: [5, 3, 0.01],
			stat: {
				key: "k",
				label: "x",
				trades: 3,
				wins: 2,
				winRate: 0.67,
				winRateCI: [0.2, 0.9],
				expectancyR: 0.4,
			},
		});
		expect(c.factors.filter((f) => f.weight === 0).map((f) => f.key)).toEqual(["prior", "history"]);
		expect(c.grade).toBeNull();
		const flat = gradeSetup({
			...long,
			target: 103.5,
			report: null,
			stat: {
				key: "k",
				label: "x",
				trades: 30,
				wins: 15,
				winRate: 0.5,
				winRateCI: [0.3, 0.7],
				expectancyR: 0.05,
			},
		});
		expect(flat.grade).toBe("C");
		expect(gradeSetup({ ...long, stop: 100, report: null }).factors[0]?.key).toBe("rr");
		const shortDown = gradeSetup({
			side: "short",
			entry: 100,
			stop: 102,
			target: 95,
			report: report({
				bias: -30,
				structure: { structure: "downtrend", lastHigh: null, lastLow: null, label: "هابط" },
				levels: { above: [level(100.5)], below: [level(97, 0.9)] },
			}),
		});
		expect(shortDown.factors.map((f) => f.key)).toEqual([
			"rr",
			"bias",
			"structure",
			"level_behind",
			"level_ahead",
		]);
	});

	it("sends 🟢 at any grade, 🟡 only at A/B with no losing recent record", () => {
		const a = { score: 5, grade: "A" as const, factors: [] };
		const c = { score: 0, grade: "C" as const, factors: [] };
		const none = { score: -1, grade: null, factors: [] };
		const bad = {
			key: "k",
			label: "x",
			trades: 12,
			wins: 3,
			winRate: 0.25,
			winRateCI: [0, 1] as const,
			expectancyR: -0.4,
		};
		expect(shouldSend("green", c, 2)).toBe(true);
		expect(shouldSend("green", none, 2)).toBe(false);
		expect(shouldSend("green", a, 1)).toBe(false);
		expect(shouldSend("yellow", a, 2)).toBe(true);
		expect(shouldSend("yellow", c, 2)).toBe(false);
		expect(shouldSend("yellow", a, 2, bad)).toBe(false);
		expect(shouldSend("yellow", a, 2, { ...bad, trades: 5 })).toBe(true);
		const s = { reasons: [] } as unknown as Signal;
		expect(withGrade(s, "yellow", none)).toMatchObject({ tier: "yellow", grade: "C" });
	});
});

describe("pattern signals and statistics", () => {
	const c = pathCandles(
		[
			...Array.from({ length: 30 }, (_, i) => 100 + (i % 2) * 0.2),
			...legs([100, 120, 108, 120.3, 95], 10),
		],
		H,
		Date.UTC(2026, 0, 5),
	);

	it("turns a completed pattern into a signal with its stop and measured target", () => {
		const chart: ChartPattern = {
			family: "chart",
			kind: "double_top",
			side: "short",
			stage: "completed",
			index: 63,
			startIndex: 40,
			trigger: 107.5,
			target: 94,
			invalidation: 121,
			label: "قمة مزدوجة",
		};
		const close = (c[63] as Candle).close;
		const s = patternSignal(chart, c, 2, H) as Signal;
		expect(s).toMatchObject({
			strategy: "pattern",
			side: "short",
			stop: 121,
			target: 94,
			pattern: "قمة مزدوجة",
		});
		expect(s.rr).toBeCloseTo((close - 94) / (121 - close), 9);
		const candle: CandlePattern = {
			family: "candle",
			kind: "pin_bar",
			side: "long",
			stage: "completed",
			index: 63,
			invalidation: close - 2,
			label: "مطرقة",
		};
		const cs = patternSignal(candle, c, 2, H) as Signal;
		expect(cs.stop).toBeCloseTo(close - 2.2, 9);
		expect(cs.rr).toBeCloseTo(1.5, 9);
		// Forming, neutral, past the end, no ATR, wrong-side stop, too little reward: no signal.
		expect(patternSignal({ ...chart, stage: "forming" }, c, 2, H)).toBeNull();
		expect(patternSignal({ ...candle, side: "neutral" }, c, 2, H)).toBeNull();
		expect(patternSignal({ ...chart, index: 9999 }, c, 2, H)).toBeNull();
		expect(patternSignal(chart, c, 0, H)).toBeNull();
		expect(patternSignal({ ...chart, invalidation: 50 }, c, 2, H)).toBeNull();
		expect(patternSignal({ ...chart, target: close - 1 }, c, 2, H)).toBeNull();
		expect(patternKey(chart)).toBe("double_top:short");
	});

	it("measures each pattern's record on a history, causally", () => {
		const hist = syntheticCandles(2500, 7);
		const st = patternStats(hist, H, costs, 24);
		expect(st.size).toBeGreaterThan(3);
		for (const s of st.values()) {
			expect(s.trades).toBeGreaterThan(0);
			expect(s.wins).toBeLessThanOrEqual(s.trades);
			expect(s.winRateCI[0]).toBeLessThanOrEqual(s.winRate);
			expect(Number.isFinite(s.expectancyR)).toBe(true);
		}
		// The record at bar i never depends on candles after i.
		expect(patternsAt(hist, seriesOf(hist), [], 3)).toEqual([]);
	});

	it("knows the long-run record of each pattern on gold", () => {
		expect(priorOf("1h", "engulfing:long")?.[0]).toBeGreaterThan(500);
		expect(priorOf("1h", "nope")).toBeNull();
		expect(Object.keys(PATTERN_PRIOR)).toEqual(["5m", "15m", "1h"]);
		// On 5m every pattern loses after costs: that is why 🟡 signals skip 5m.
		expect(Object.values(PATTERN_PRIOR["5m"]).filter((r) => r[0] >= 20 && r[2] > 0)).toEqual([]);
	});
});

describe("readPatterns and gradeGreen", () => {
	it("lists the patterns on the newest candle and grades completed ones", () => {
		const c = syntheticCandles(400, 3);
		// Walk to the first bar with a completed, tradable pattern.
		let reading = null;
		for (let n = 200; n <= c.length; n++) {
			const r = readPatterns({
				candles: c.slice(0, n),
				tf: "15m",
				stepMs: 15 * 60_000,
				costs,
				maxBars: 24,
				report: report({ bias: -70 }),
			});
			if (r.setups.length) {
				reading = r;
				break;
			}
		}
		expect(reading).not.toBeNull();
		const setup = reading?.setups[0] as NonNullable<typeof reading>["setups"][number];
		expect(setup.signal.tier).toBe("yellow");
		const view = reading?.views.find((v) => v.label === setup.signal.pattern);
		expect(view?.stage).toBe("completed");
		// Some setups are sent at grade A/B on 15m, others held back.
		expect(typeof setup.send).toBe("boolean");
		// 5m never sends a 🟡 signal.
		const five = readPatterns({
			candles: c,
			tf: "5m",
			stepMs: 5 * 60_000,
			costs,
			maxBars: 24,
			report: null,
		});
		expect(five.setups.every((s) => !s.send)).toBe(true);
		// Too short for ATR: nothing.
		expect(
			readPatterns({
				candles: c.slice(0, 5),
				tf: "1h",
				stepMs: H,
				costs,
				maxBars: 24,
				report: null,
			}),
		).toEqual({ views: [], setups: [] });
	});

	it("grades a 🟢 signal in its context", () => {
		const s = {
			side: "long",
			reference: 100,
			stop: 98,
			target: 104,
			rr: 2,
			reasons: [],
		} as unknown as Signal;
		const g = gradeGreen(s, "1h", report({ bias: 70 }), {}, null);
		expect(g.signal).toMatchObject({ tier: "green", grade: "B" });
		expect(g.send).toBe(true);
	});
});

describe("shockAt", () => {
	const base = (n: number): Candle[] =>
		Array.from({ length: n }, (_, k) => ({
			openTime: k * 300_000,
			closeTime: (k + 1) * 300_000 - 1,
			open: 100,
			high: 100.5,
			low: 99.5,
			close: 100,
			volume: 1,
		}));
	const flatAtr = (n: number) => Array.from({ length: n }, () => 1 as number | null);

	it("detects a gap, a spike and a burst, measured on the ATR before the shock", () => {
		const gap = [
			...base(5),
			{ ...(base(6)[5] as Candle), open: 103, high: 103.5, low: 102.8, close: 103.2 },
		];
		expect(shockAt(gap, flatAtr(6), 5)).toMatchObject({
			kind: "gap",
			direction: "up",
			move: 3,
			atrMultiple: 3,
		});
		const spike = [
			...base(5),
			{ ...(base(6)[5] as Candle), open: 100, high: 101, low: 96.5, close: 97 },
		];
		expect(shockAt(spike, flatAtr(6), 5)).toMatchObject({ kind: "spike", direction: "down" });
		const up = [
			...base(5),
			{ ...(base(6)[5] as Candle), open: 100, high: 104, low: 100, close: 103.9 },
		];
		expect(shockAt(up, flatAtr(6), 5)).toMatchObject({ kind: "spike", direction: "up" });
		const steps = base(8).map((c, k) =>
			k >= 5
				? {
						...c,
						open: 100 + (k - 5) * 1.4,
						close: 101.4 + (k - 5) * 1.4,
						high: 101.6 + (k - 5) * 1.4,
						low: 99.9 + (k - 5) * 1.4,
					}
				: c,
		);
		expect(shockAt(steps, flatAtr(8), 7)).toMatchObject({ kind: "burst", direction: "up" });
		expect(shockAt(base(8), flatAtr(8), 7)).toBeNull();
		expect(shockAt(base(8), [null, ...flatAtr(7)], 1)).toBeNull();
		expect(shockAt(base(8), flatAtr(8), 0)).toBeNull();
		expect(shockAt(base(8), [...flatAtr(4), null, ...flatAtr(3)], 7)).toBeNull();
		expect(SHOCK.spikeAtr).toBe(3);
		expect(SHOCK_AR.gap).toBe("فجوة سعرية");
	});
});

describe("goldenSetup", () => {
	it("builds the 🔥 signal with a 2R target, and refuses a stop on the wrong side", () => {
		const c = syntheticCandles(30, 2);
		const close = (c.at(-1) as Candle).close;
		const s = goldenSetup(
			c,
			{ side: "short", kind: "reject_high", stop: close + 5, label: "رفض" },
			2,
			300_000,
			null,
		);
		expect(s?.signal).toMatchObject({
			tier: "hot",
			strategy: "day_setup",
			target: close - 10,
			maxBars: 24,
		});
		expect(
			goldenSetup(
				c,
				{ side: "long", kind: "reject_low", stop: close + 1, label: "x" },
				2,
				300_000,
				null,
			),
		).toBeNull();
	});
});
