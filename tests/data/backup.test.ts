import { describe, expect, it } from "vitest";
import type { Candle } from "../../src/core/types";
import {
	backupNote,
	backupUrl,
	fetchBackup,
	fillFrom,
	isBackupTf,
	measureGap,
	parseYahooChart,
	shift,
	to4h,
} from "../../src/data/backup";

const M5 = 5 * 60_000;
const H = 3_600_000;
const T = Date.UTC(2026, 11, 21, 10);
const bar = (openTime: number, close: number, step = M5): Candle => ({
	openTime,
	closeTime: openTime + step - 1,
	open: close - 1,
	high: close + 1,
	low: close - 2,
	close,
	volume: 3,
});
const chart = (ts: number[], close: Array<number | null>) => ({
	chart: {
		result: [
			{
				timestamp: ts.map((t) => t / 1000),
				indicators: {
					quote: [
						{
							open: close.map((c) => (c === null ? null : c - 1)),
							high: close.map((c) => (c === null ? null : c + 1)),
							low: close.map((c) => (c === null ? null : c - 2)),
							close,
							volume: close.map(() => null),
						},
					],
				},
			},
		],
	},
});

describe("📡 the backup feed (read-only, for analysis only)", () => {
	it("reads Yahoo's chart, skipping empty and repeated bars", () => {
		const cs = parseYahooChart(chart([T, T + M5, T, T + 2 * M5], [10, null, 11, 12]), M5);
		expect(cs.map((c) => [c.openTime, c.close, c.volume])).toEqual([
			[T, 10, 0],
			[T + 2 * M5, 12, 0],
		]);
		expect((cs[0] as Candle).closeTime).toBe(T + M5 - 1);
		expect(parseYahooChart(null, M5)).toEqual([]);
		expect(parseYahooChart({ chart: { result: [{}] } }, M5)).toEqual([]);
		expect(parseYahooChart(chart([Number.NaN], [1]), M5)).toEqual([]);
		expect(backupUrl("1h")).toBe(
			"https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=60m&range=3mo",
		);
		expect(isBackupTf("4h")).toBe(true);
		expect(isBackupTf("30m")).toBe(false);
	});

	it("builds 4-hour candles on the broker's grid", () => {
		const day = Date.UTC(2026, 11, 21);
		const hours = [21, 22, 23, 0 + 24, 1 + 24, 2 + 24].map((h, k) =>
			bar(day + h * H - 24 * H, 100 + k, H),
		);
		const c4 = to4h(hours, 2 * H);
		expect(c4.map((c) => new Date(c.openTime).getUTCHours())).toEqual([18, 22, 2]);
		const mid = c4[1] as Candle;
		expect([mid.open, mid.high, mid.low, mid.close, mid.volume]).toEqual([100, 105, 99, 104, 12]);
		expect(mid.closeTime).toBe(mid.openTime + 4 * H - 1);
	});

	it("measures the gap to the broker's price on common candles", () => {
		const broker = [bar(T, 3650), bar(T + M5, 3651), bar(T + 2 * M5, 3652)];
		const fut = [bar(T, 3670), bar(T + M5, 3672), bar(T + 2 * M5, 3671), bar(T + 3 * M5, 3680)];
		expect(measureGap(broker, fut)).toBe(-20);
		expect(measureGap(broker.slice(0, 2), fut)).toBe(-20.5);
		expect(measureGap(broker, [])).toBeNull();
		const moved = shift(fut, -20);
		expect([
			(moved[0] as Candle).open,
			(moved[0] as Candle).high,
			(moved[0] as Candle).low,
			(moved[0] as Candle).close,
		]).toEqual([3649, 3651, 3648, 3650]);
		expect(fillFrom(broker, moved).map((c) => c.openTime)).toEqual([
			T,
			T + M5,
			T + 2 * M5,
			T + 3 * M5,
		]);
		expect(fillFrom([], moved)).toHaveLength(4);
	});

	it("fetches a timeframe, and never throws", async () => {
		const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });
		const five = await fetchBackup(ok(chart([T], [3670])), "5m", 0);
		expect(five?.[0]?.close).toBe(3670);
		const four = await fetchBackup(ok(chart([T, T + H], [1, 2])), "4h", 2 * H);
		expect(four).toHaveLength(1);
		expect(await fetchBackup(ok(chart([], [])), "1d", 0)).toBeNull();
		expect(
			await fetchBackup(async () => ({ ok: false, status: 429, json: async () => ({}) }), "5m", 0),
		).toBeNull();
		expect(
			await fetchBackup(
				async () => {
					throw new Error("dns");
				},
				"5m",
				0,
			),
		).toBeNull();
	});

	it("says at the top that the prices come from the backup, and no live signals", () => {
		const a = backupNote(T - 25 * 60_000, -20.4, T);
		expect(a).toContain("⚠️ <b>مصدر احتياطي</b>: MT4 متوقف منذ 25 دقيقة.");
		expect(a).toContain("معدّلة بفرق -20.40$");
		expect(a).toContain("لا إشارات حية");
		expect(a.endsWith("\n")).toBe(true);
		expect(backupNote(T - 135 * 60_000, 1, T)).toContain("منذ 2 ساعة و15 دقيقة");
		expect(backupNote(T - 135 * 60_000, 1, T)).toContain("+1.00$");
		expect(backupNote(T + 5, null, T)).toContain("منذ 0 دقيقة");
		expect(backupNote(T, null, T)).toContain("غير معدّلة");
	});
});
