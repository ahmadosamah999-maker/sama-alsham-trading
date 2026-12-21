import { type Candle, INTERVALS, type Interval } from "../core/types";
import type { FetchLike } from "./binance";

/**
 * The backup feed: read-only gold prices from the internet, for when MT4 stops.
 *
 * Source: COMEX gold futures (GC=F) candles from Yahoo Finance, no account, no key. Futures
 * trade a few dollars above spot (the "basis"), so each candle is shifted by the measured gap
 * to the broker's own price. The backup is for analysis only: live signals stay on the
 * broker's candles, never on these.
 */

export const BACKUP_SYMBOL = "GC=F";
const YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/";

/** Yahoo interval and range for each of our timeframes (4h is built from 1h). */
const PLAN: Record<Exclude<Interval, "1m" | "10m">, { interval: string; range: string }> = {
	"5m": { interval: "5m", range: "5d" },
	"15m": { interval: "15m", range: "1mo" },
	"1h": { interval: "60m", range: "3mo" },
	"4h": { interval: "60m", range: "6mo" },
	"1d": { interval: "1d", range: "2y" },
};
export type BackupTf = keyof typeof PLAN;
export const isBackupTf = (tf: string): tf is BackupTf => Object.hasOwn(PLAN, tf);

export const backupUrl = (tf: BackupTf): string => {
	const p = PLAN[tf];
	return `${YAHOO}${encodeURIComponent(BACKUP_SYMBOL)}?interval=${p.interval}&range=${p.range}`;
};

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Yahoo's chart JSON as candles, oldest first; bars with a missing price are skipped. */
export function parseYahooChart(body: unknown, step: number): Candle[] {
	const r = (body as { chart?: { result?: unknown[] } } | null)?.chart?.result?.[0] as
		| {
				timestamp?: unknown[];
				indicators?: { quote?: Array<Record<string, unknown[] | undefined>> };
		  }
		| undefined;
	const ts = r?.timestamp ?? [];
	const q = r?.indicators?.quote?.[0] ?? {};
	const out: Candle[] = [];
	for (let k = 0; k < ts.length; k++) {
		const t = num(ts[k]);
		const open = num(q["open"]?.[k]);
		const high = num(q["high"]?.[k]);
		const low = num(q["low"]?.[k]);
		const close = num(q["close"]?.[k]);
		if (t === null || open === null || high === null || low === null || close === null) continue;
		const openTime = t * 1000;
		if (out.length && (out.at(-1) as Candle).openTime >= openTime) continue;
		out.push({
			openTime,
			closeTime: openTime + step - 1,
			open,
			high,
			low,
			close,
			volume: num(q["volume"]?.[k]) ?? 0,
		});
	}
	return out;
}

/**
 * Hourly candles into 4-hour candles on the broker's grid: `phase` is where the broker's
 * 4-hour candles start (openTime mod 4h, e.g. 22:00 UTC → 2h).
 */
export function to4h(c1h: ReadonlyArray<Candle>, phase: number): Candle[] {
	const step = INTERVALS["4h"];
	const out: Candle[] = [];
	for (const c of c1h) {
		const start = c.openTime - ((((c.openTime - phase) % step) + step) % step);
		const cur = out.at(-1);
		if (cur && cur.openTime === start)
			out[out.length - 1] = {
				...cur,
				high: Math.max(cur.high, c.high),
				low: Math.min(cur.low, c.low),
				close: c.close,
				volume: cur.volume + c.volume,
			};
		else out.push({ ...c, openTime: start, closeTime: start + step - 1 });
	}
	return out;
}

/**
 * The gap between the broker's price and the futures price: the median, over the last
 * common 5-minute candles (up to 24), of broker close − futures close. Null without any.
 */
export function measureGap(
	broker: ReadonlyArray<Candle>,
	futures: ReadonlyArray<Candle>,
): number | null {
	const byTime = new Map(futures.map((c) => [c.openTime, c.close]));
	const gaps: number[] = [];
	for (let k = broker.length - 1; k >= 0 && gaps.length < 24; k--) {
		const b = broker[k] as Candle;
		const f = byTime.get(b.openTime);
		if (f !== undefined) gaps.push(b.close - f);
	}
	if (!gaps.length) return null;
	gaps.sort((x, y) => x - y);
	const mid = gaps.length >> 1;
	return gaps.length % 2
		? (gaps[mid] as number)
		: ((gaps[mid - 1] as number) + (gaps[mid] as number)) / 2;
}

export const shift = (cs: ReadonlyArray<Candle>, gap: number): Candle[] =>
	cs.map((c) => ({
		...c,
		open: c.open + gap,
		high: c.high + gap,
		low: c.low + gap,
		close: c.close + gap,
	}));

/** The broker's candles, then the backup's from where the broker's stopped. */
export function fillFrom(broker: ReadonlyArray<Candle>, backup: ReadonlyArray<Candle>): Candle[] {
	const last = broker.at(-1)?.openTime ?? Number.NEGATIVE_INFINITY;
	return [...broker, ...backup.filter((c) => c.openTime > last)];
}

/** One timeframe from the backup, or null when it cannot be reached (never throws). */
export async function fetchBackup(
	fetchFn: FetchLike,
	tf: BackupTf,
	phase4h: number,
): Promise<Candle[] | null> {
	try {
		const res = await fetchFn(backupUrl(tf), { signal: AbortSignal.timeout(8000) });
		if (!res.ok) return null;
		const step = tf === "4h" ? INTERVALS["1h"] : INTERVALS[tf];
		const cs = parseYahooChart(await res.json(), step);
		const out = tf === "4h" ? to4h(cs, phase4h) : cs;
		return out.length ? out : null;
	} catch {
		return null;
	}
}

/** The line that opens every reply built on the backup. */
export function backupNote(since: number, gap: number | null, now: number): string {
	const mins = Math.max(0, Math.round((now - since) / 60_000));
	const ago = mins < 60 ? `${mins} دقيقة` : `${Math.floor(mins / 60)} ساعة و${mins % 60} دقيقة`;
	const adj =
		gap === null
			? "غير معدّلة (لا توجد شموع مشتركة لقياس الفرق)"
			: `معدّلة بفرق ${gap >= 0 ? "+" : ""}${gap.toFixed(2)}$ لتقارب سعر وسيطك`;
	return [
		`⚠️ <b>مصدر احتياطي</b>: MT4 متوقف منذ ${ago}.`,
		`الشموع الجديدة من عقود الذهب الآجلة (COMEX)، ${adj}.`,
		"<i>للتحليل فقط: لا إشارات حية حتى يعود MT4.</i>",
		"",
	].join("\n");
}
