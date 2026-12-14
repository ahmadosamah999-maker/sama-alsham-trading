/**
 * One-off research endpoint (not scheduled): runs the full-history evaluation on REAL Binance
 * data, on the server, because the analyst's sandbox cannot reach Binance. Read-only: it
 * fetches market data and returns numbers. Protected by the same cron_secret as the sender.
 * Body: {"tf": "5m" | "15m" | "1h", "sensitivity": boolean}
 */
import { computeFeatures } from "../src/analysis/features";
import { PARAMS_V1 } from "../src/analysis/params";
import { costsFor, DEFAULT_PLATFORM } from "../src/app/platform";
import { FULL_HISTORY, loadSnapshot } from "../src/app/snapshot";
import { evaluateStrategy } from "../src/backtest/report";
import { INTERVALS, type Timeframe } from "../src/core/types";
import { binanceSource } from "../src/data/source";
import { learn } from "../src/learning/patterns";
import { evaluateNextCandle } from "../src/ml/next-candle";

declare const Deno: {
	env: { get(name: string): string | undefined };
	serve(handler: (req: Request) => Promise<Response>): void;
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req) => {
	const url = Deno.env.get("SUPABASE_URL");
	const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	if (!url || !key) return json({ error: "server not configured" }, 500);
	const rows = (await (
		await fetch(`${url}/rest/v1/sama_trading_bot_state?id=eq.1&select=cron_secret`, {
			headers: { apikey: key, authorization: `Bearer ${key}` },
		})
	).json()) as Array<{ cron_secret: string }>;
	if (req.headers.get("x-cron-secret") !== rows[0]?.cron_secret)
		return json({ error: "unauthorized" }, 401);

	const body = (await req.json().catch(() => ({}))) as {
		tf?: Timeframe;
		sensitivity?: boolean;
		total?: number;
	};
	const tf: Timeframe = body.tf ?? "1h";
	const step = INTERVALS[tf];
	const costs = costsFor(DEFAULT_PLATFORM);
	const t0 = Date.now();
	const snap = await loadSnapshot(
		binanceSource((u, i) => fetch(u, i)),
		{ now: () => Date.now() },
		PARAMS_V1,
		tf,
		body.total ?? FULL_HISTORY[tf],
	);
	const t1 = Date.now();
	const report = evaluateStrategy(snap.candles, PARAMS_V1, costs, {
		stepMs: step,
		sensitivity: body.sensitivity ?? true,
	});
	const trades = [
		...report.train.result.trades,
		...report.validation.result.trades,
		...report.test.result.trades,
	];
	const lessons = learn(trades.map((t) => ({ signal: t.signal, r: t.r })));
	const model = evaluateNextCandle(
		computeFeatures(snap.candles, PARAMS_V1, step),
		costs,
	).evaluation;
	const first = snap.candles[0];
	const last = snap.candles.at(-1);
	const s = (p: typeof report.test) => ({
		trades: p.stats.trades,
		winRate: p.stats.winRate,
		expectancyR: p.stats.expectancyR,
		profitFactor: p.stats.profitFactor,
		totalR: p.stats.totalR,
		maxDdPct: p.stats.maxDrawdownPct,
		streak: p.stats.longestLosingStreak,
	});
	return json({
		tf,
		candles: snap.candles.length,
		from: first ? new Date(first.openTime).toISOString() : null,
		to: last ? new Date(last.closeTime).toISOString() : null,
		dataOk: snap.dataStatus,
		issues: snap.quality.issues.length,
		accepted: report.accepted,
		checks: report.checks.map((c) => `${c.passed ? "PASS" : "FAIL"} ${c.name}: ${c.detail}`),
		train: s(report.train),
		validation: s(report.validation),
		test: s(report.test),
		mcDd95: report.monteCarloDrawdownPct95,
		pValue: report.benchmarkPValue,
		adjP: report.adjustedPValue,
		walkForward: report.walkForward,
		sensitivity: report.sensitivity,
		buyHoldPct: report.buyAndHoldPct,
		strategyPct: report.strategyPct,
		lessons: lessons.groups.map(
			(g) =>
				`${g.dimension}/${g.key} n=${g.n} win=${g.winRateEstimate.toFixed(3)} meanR=${g.meanR.toFixed(3)} ci=[${g.meanRCI[0].toFixed(2)},${g.meanRCI[1].toFixed(2)}] ${g.verdict}`,
		),
		hours: (() => {
			const by = new Map<number, number[]>();
			for (const t of trades) {
				const h = new Date(t.signal.issuedAt + 1).getUTCHours();
				by.set(h, [...(by.get(h) ?? []), t.r]);
			}
			return [...by.entries()]
				.sort((a, b) => a[0] - b[0])
				.map(
					([h, rs]) =>
						`${h}:${rs.length}/${(rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(2)}`,
				);
		})(),
		model: {
			acc: model.accuracy,
			base: model.baseline,
			trades: model.trades,
			meanNet: model.meanNet,
			ci: model.meanNetCI,
			accepted: model.accepted,
		},
		ms: { fetch: t1 - t0, compute: Date.now() - t1 },
	});
});
