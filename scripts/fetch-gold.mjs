// Downloads long XAUUSD (spot gold, bid) history from Dukascopy for research.
// Runs on GitHub Actions (workflow "Gold history"); the result is an artifact, not committed.
// Output: data/xauusd-<tf>.csv.gz with rows "openTimeMs,open,high,low,close,volume".
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";

const require = createRequire(import.meta.url);
const { getHistoricalRates } = require("dukascopy-node");

const END = process.env.END_DATE ?? new Date().toISOString().slice(0, 10);
const JOBS = [
	["h1", 2012],
	["m15", 2015],
	["m5", 2019],
];

mkdirSync("data", { recursive: true });
for (const [tf, startYear] of JOBS) {
	const rows = [];
	const endYear = Number(END.slice(0, 4));
	for (let y = startYear; y <= endYear; y++) {
		const to = y === endYear ? END : `${y + 1}-01-01`;
		const data = await getHistoricalRates({
			instrument: "xauusd",
			dates: { from: `${y}-01-01`, to },
			timeframe: tf,
			priceType: "bid",
			format: "array",
			volumes: true,
			batchSize: 10,
			pauseBetweenBatchesMs: 300,
			retryCount: 5,
			pauseBetweenRetriesMs: 2000,
		});
		for (const r of data) rows.push(r.join(","));
		console.log(`${tf} ${y}: ${data.length}`);
	}
	writeFileSync(`data/xauusd-${tf}.csv.gz`, gzipSync(rows.join("\n")));
	console.log(`${tf}: ${rows.length} candles written`);
}
