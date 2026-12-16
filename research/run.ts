/** Runs the pre-registered research on the development period (or the holdout with HOLDOUT=1). */
import type { Candle } from "../src/core/types";
import { bucket, evaluate, loadCsv, type Strategy } from "./harness";
import {
	breakoutPortfolio,
	sessionTiming,
	t6,
	t7,
	t8,
	t9,
	t10,
	t11,
	t13,
	t18,
	t19,
	t20,
	v1Params,
} from "./strategies";

const HOUR = 3_600_000;
const DEV_END = Date.UTC(2023, 0, 1);
const TRIALS = 20;
const HOLDOUT = process.env["HOLDOUT"] === "1";
const ONLY = process.env["ONLY"]?.split(",");
const costs = { feeRate: 0, slippage: 0.175 };
const doubleCosts = { feeRate: 0, slippage: 0.35 };

const dir = process.argv[2] ?? "data";
const h1 = loadCsv(`${dir}/xauusd-h1.csv.gz`, HOUR);
const m15 = loadCsv(`${dir}/xauusd-m15.csv.gz`, 15 * 60_000);
const h4 = bucket(h1, 4 * HOUR);
const d1 = bucket(h1, 24 * HOUR);

function range(c: ReadonlyArray<Candle>, warmupDays: number): [number, number] {
	const startT = (c[0] as Candle).openTime + warmupDays * 24 * HOUR;
	const from = c.findIndex((x) => x.openTime >= (HOLDOUT ? DEV_END : startT));
	let to = c.findIndex((x) => x.openTime >= DEV_END) - 1;
	if (HOLDOUT || to < 0) to = c.length - 1;
	return [from, to];
}

const jobs: Array<
	[
		string,
		ReadonlyArray<Candle>,
		(p: Record<string, number>) => Strategy,
		Record<string, number>,
		string[],
		number,
		number,
	]
> = [
	["T6", h1, t6(h1), v1Params(), [], HOUR, 120],
	["T7", h1, t7(h1), { ...v1Params(), dailyEma: 50 }, ["dailyEma"], HOUR, 120],
	[
		"T8",
		h4,
		t8(h4),
		{ n: 20, stopAtr: 2, targetAtr: 4, maxBars: 30 },
		["n", "maxBars"],
		4 * HOUR,
		60,
	],
	[
		"T9",
		m15,
		t9(m15),
		{ rangeEndHour: 7, windowHours: 3, rr: 1.5, maxBars: 40 },
		["rangeEndHour", "windowHours", "maxBars"],
		15 * 60_000,
		30,
	],
	[
		"T10",
		d1,
		t10(d1),
		{ lookback: 20, stopAtr: 2, targetAtr: 4, maxBars: 20 },
		["lookback", "maxBars"],
		24 * HOUR,
		60,
	],
	[
		"T11",
		h4,
		t11(h4, d1),
		{ n: 20, stopAtr: 2, targetAtr: 4, maxBars: 30, dailyEma: 50 },
		["n", "maxBars", "dailyEma"],
		4 * HOUR,
		90,
	],
	[
		"T12",
		d1,
		t10(d1),
		{ lookback: 60, stopAtr: 2, targetAtr: 4, maxBars: 40 },
		["lookback", "maxBars"],
		24 * HOUR,
		90,
	],
	[
		"T13",
		h4,
		t13(h4),
		{ fast: 20, slow: 50, stopAtr: 2, targetAtr: 4, maxBars: 60 },
		["fast", "slow", "maxBars"],
		4 * HOUR,
		60,
	],
	[
		"T14",
		h1,
		sessionTiming(h1, "long", "T14 long Asia 00-08 UTC"),
		{ entryHour: 0, bars: 8, stopAtr: 3, targetAtr: 10 },
		["entryHour", "bars"],
		HOUR,
		30,
	],
	[
		"T15",
		h1,
		sessionTiming(h1, "short", "T15 short NY 13-20 UTC"),
		{ entryHour: 13, bars: 7, stopAtr: 3, targetAtr: 10 },
		["entryHour", "bars"],
		HOUR,
		30,
	],
	[
		"T16",
		h1,
		breakoutPortfolio(h1, d1, true),
		{ n: 20, stopAtr: 1.5, trailAtr: 2, dailyEma: 50 },
		["n", "dailyEma"],
		HOUR,
		90,
	],
	[
		"T17",
		h1,
		breakoutPortfolio(h1, d1, false),
		{ n: 20, stopAtr: 1.5, trailAtr: 2, dailyEma: 50 },
		["n", "dailyEma"],
		HOUR,
		90,
	],
	[
		"T18",
		m15,
		t18(m15, d1),
		{ trendAtr: 0.6, minBars: 8, trailAtr: 2 },
		["minBars"],
		15 * 60_000,
		30,
	],
	[
		"T19",
		m15,
		t19(m15, d1),
		{ rangeEndHour: 7, retestBars: 8, trailAtr: 2, dailyEma: 50 },
		["rangeEndHour", "retestBars", "dailyEma"],
		15 * 60_000,
		90,
	],
	["T20", m15, t20(m15), {}, [], 15 * 60_000, 60],
];

console.log(
	`data: h1 ${h1.length} (${new Date((h1[0] as Candle).openTime).toISOString().slice(0, 10)} → ${new Date((h1.at(-1) as Candle).openTime).toISOString().slice(0, 10)}), m15 ${m15.length}, h4 ${h4.length}, d1 ${d1.length}`,
);
console.log(HOLDOUT ? "=== HOLDOUT 2023-01-01 → end ===" : "=== DEVELOPMENT (to 2022-12-31) ===");
for (const [id, candles, build, params, ints, step, warm] of jobs) {
	if (ONLY && !ONLY.includes(id)) continue;
	const [from, to] = range(candles, warm);
	const t0 = Date.now();
	const e = evaluate({
		candles,
		build,
		params,
		intParams: ints,
		costs,
		doubleCosts,
		stepMs: step,
		from,
		to,
		trials: TRIALS,
	});
	console.log(
		`\n## ${e.name}  [${e.passed ? "PASSED" : "failed"}]  (${((Date.now() - t0) / 1000).toFixed(1)}s)`,
	);
	console.log(
		`all: n=${e.all.trades} exp=${e.all.expectancyR.toFixed(3)}R PF=${e.all.profitFactor.toFixed(2)} win=${(e.all.winRate * 100).toFixed(1)}% total=${e.all.totalR.toFixed(1)}R ddR=${e.all.maxDrawdownR.toFixed(1)}`,
	);
	for (const [name, ok, detail] of e.checks)
		console.log(`  ${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
	console.log(
		`  per year: ${Object.entries(e.perYear)
			.map(([y, [n, r]]) => `${y}:${n}/${r.toFixed(1)}`)
			.join(" ")}`,
	);
}
