/**
 * Measures every pattern of src/analysis/pattern-stats.ts on the development period
 * (2019-01-01 to 2022-12-31) and prints the table of src/analysis/pattern-prior.ts.
 * Never runs on the 2023+ holdout. Usage: npx tsx research/pattern-prior.ts data
 */
import { patternStats } from "../src/analysis/pattern-stats";
import { loadCsv } from "./harness";

const FROM = Date.UTC(2019, 0, 1);
const DEV_END = Date.UTC(2023, 0, 1);
const dir = process.argv[2] ?? "data";
const costs = { feeRate: 0, slippage: 0.175 };

for (const [tf, file, step] of [
	["5m", "xauusd-m5", 5 * 60_000],
	["15m", "xauusd-m15", 15 * 60_000],
	["1h", "xauusd-h1", 3_600_000],
] as const) {
	const c = loadCsv(`${dir}/${file}.csv.gz`, step).filter(
		(x) => x.openTime >= FROM && x.openTime < DEV_END,
	);
	const stats = [...patternStats(c, step, costs, 24).values()].sort((a, b) =>
		a.key.localeCompare(b.key),
	);
	console.log(`\t"${tf}": {`);
	for (const s of stats)
		console.log(`\t\t"${s.key}": [${s.trades}, ${s.wins}, ${s.expectancyR.toFixed(3)}],`);
	console.log("\t},");
}
