import type { Features } from "../analysis/features";
import type { Costs } from "../backtest/outcome";
import { wilson } from "../backtest/stats";

/**
 * Next-candle model: estimates the probability that the NEXT candle closes above its open.
 *
 * It learns from the history (logistic regression) and is judged only on data it never saw
 * (the most recent 30%). A forecast is shown to the user only if, on that unseen data,
 * trading its confident calls made money after costs with 95% confidence. Otherwise the
 * app says plainly that the model has no proven edge.
 */

export const MODEL_VERSION = "1.0.0";
/** Pre-registered: trade only when the model is at least this sure of a direction. */
export const CONFIDENCE = 0.55;
/** Pre-registered: minimum number of out-of-sample trades before any verdict. */
export const MIN_TEST_TRADES = 100;
const TEST_SHARE = 0.3;
const L2 = 1e-3;
const LEARNING_RATE = 0.2;
const EPOCHS = 400;

export const FEATURE_NAMES = [
	"RSI",
	"السعر مقابل EMA21",
	"EMA21 مقابل EMA50",
	"EMA50 مقابل EMA200",
	"زخم MACD",
	"جسم الشمعة",
	"حركة شمعة واحدة",
	"حركة 3 شموع",
	"الموقع في Bollinger",
	"ADX",
	"DI+ ناقص DI−",
	"الذيل العلوي",
	"الذيل السفلي",
	"الساعة (جيب)",
	"الساعة (جيب تمام)",
] as const;

function allNumbers<T extends readonly unknown[]>(
	v: T,
): v is T & { readonly [K in keyof T]: number } {
	return v.every((x) => typeof x === "number");
}

/** Feature vector for bar i from closed data 0..i only, or null while indicators warm up. */
export function featureRow(f: Features, i: number): number[] | null {
	const c = f.candles[i];
	const p1 = f.candles[i - 1];
	const p3 = f.candles[i - 3];
	if (c === undefined || p1 === undefined || p3 === undefined) return null;
	const vals = [
		f.atr14[i],
		f.rsi14[i],
		f.ema21[i],
		f.ema50[i],
		f.ema200[i],
		f.macdHist[i],
		f.bbUpper[i],
		f.bbLower[i],
		f.adx[i],
		f.plusDI[i],
		f.minusDI[i],
	] as const;
	if (!allNumbers(vals)) return null;
	const [atr, rsi, e21, e50, e200, hist, up, lo, adx, pdi, mdi] = vals;
	if (atr <= 0 || up <= lo) return null;
	const hour =
		new Date(c.closeTime + 1).getUTCHours() + new Date(c.closeTime + 1).getUTCMinutes() / 60;
	const angle = (2 * Math.PI * hour) / 24;
	return [
		rsi / 100 - 0.5,
		(c.close - e21) / atr,
		(e21 - e50) / atr,
		(e50 - e200) / atr,
		hist / atr,
		(c.close - c.open) / atr,
		(c.close - p1.close) / atr,
		(c.close - p3.close) / atr,
		(c.close - lo) / (up - lo) - 0.5,
		adx / 100,
		(pdi - mdi) / 100,
		(c.high - Math.max(c.open, c.close)) / atr,
		(Math.min(c.open, c.close) - c.low) / atr,
		Math.sin(angle),
		Math.cos(angle),
	];
}

export interface Dataset {
	/** Bar index each row was built at. */
	readonly index: number[];
	readonly x: number[][];
	/** 1 if the next candle closed above its open. */
	readonly y: number[];
	/** Next candle's close - open (price units). */
	readonly move: number[];
}

/** Rows for every bar whose next candle is known. The label uses bar i+1 only. */
export function buildDataset(f: Features): Dataset {
	const index: number[] = [];
	const x: number[][] = [];
	const y: number[] = [];
	const move: number[] = [];
	for (let i = 0; i + 1 < f.candles.length; i++) {
		const row = featureRow(f, i);
		const next = f.candles[i + 1];
		if (row === null || next === undefined) continue;
		index.push(i);
		x.push(row);
		const m = next.close - next.open;
		y.push(m > 0 ? 1 : 0);
		move.push(m);
	}
	return { index, x, y, move };
}

export interface LogisticModel {
	readonly version: string;
	readonly mean: number[];
	readonly std: number[];
	readonly weights: number[];
	readonly bias: number;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Logistic regression with L2, full-batch gradient descent. Deterministic. */
export function train(
	x: ReadonlyArray<ReadonlyArray<number>>,
	y: ReadonlyArray<number>,
): LogisticModel {
	const n = x.length;
	if (n === 0 || n !== y.length) throw new RangeError("train: need matching, non-empty x and y");
	const d = (x[0] as ReadonlyArray<number>).length;
	const mean = new Array<number>(d).fill(0);
	const std = new Array<number>(d).fill(0);
	for (const row of x)
		for (let j = 0; j < d; j++) mean[j] = (mean[j] as number) + (row[j] as number) / n;
	for (const row of x) {
		for (let j = 0; j < d; j++)
			std[j] = (std[j] as number) + ((row[j] as number) - (mean[j] as number)) ** 2 / n;
	}
	// A (near-)constant feature carries no information; scale it by 1 instead of ~0.
	for (let j = 0; j < d; j++) {
		const sd = Math.sqrt(std[j] as number);
		std[j] = sd > 1e-9 ? sd : 1;
	}
	const z = x.map((row) => row.map((v, j) => (v - (mean[j] as number)) / (std[j] as number)));

	const w = new Array<number>(d).fill(0);
	let b = 0;
	for (let e = 0; e < EPOCHS; e++) {
		const gw = new Array<number>(d).fill(0);
		let gb = 0;
		for (let i = 0; i < n; i++) {
			const row = z[i] as number[];
			let s = b;
			for (let j = 0; j < d; j++) s += (w[j] as number) * (row[j] as number);
			const err = sigmoid(s) - (y[i] as number);
			for (let j = 0; j < d; j++) gw[j] = (gw[j] as number) + err * (row[j] as number);
			gb += err;
		}
		for (let j = 0; j < d; j++)
			w[j] = (w[j] as number) - LEARNING_RATE * ((gw[j] as number) / n + L2 * (w[j] as number));
		b -= LEARNING_RATE * (gb / n);
	}
	return { version: MODEL_VERSION, mean, std, weights: w, bias: b };
}

/** Probability that the next candle closes above its open. */
export function predict(m: LogisticModel, row: ReadonlyArray<number>): number {
	let s = m.bias;
	for (let j = 0; j < row.length; j++) {
		s +=
			(m.weights[j] as number) *
			(((row[j] as number) - (m.mean[j] as number)) / (m.std[j] as number));
	}
	return sigmoid(s);
}

export interface Evaluation {
	readonly trainRows: number;
	readonly testRows: number;
	/** Direction accuracy on every unseen bar. */
	readonly accuracy: number;
	readonly accuracyCI: readonly [number, number];
	/** Accuracy of always guessing the more common direction of the unseen bars. */
	readonly baseline: number;
	/** Confident calls only (p >= CONFIDENCE or p <= 1 - CONFIDENCE). */
	readonly trades: number;
	readonly tradeWinRate: number;
	readonly tradeWinRateCI: readonly [number, number];
	/** Average result per trade in price units, after costs. */
	readonly meanNet: number;
	/** 95% interval of meanNet. */
	readonly meanNetCI: readonly [number, number];
	readonly costPerTrade: number;
	/** True only if there are enough trades and the lower bound of meanNet is above zero. */
	readonly accepted: boolean;
}

/** Cost of one in-and-out trade on one candle: market order both ways. */
export function costPerTrade(costs: Costs, price: number): number {
	return 2 * costs.slippage + 2 * costs.feeRate * price;
}

export interface NextCandleResult {
	readonly evaluation: Evaluation;
	/** Model trained on all rows, for the live forecast. */
	readonly model: LogisticModel;
	/** Probability for the candle after the last closed one, or null if features are missing. */
	readonly pUp: number | null;
}

/**
 * Trains on the oldest 70%, judges on the newest 30%, then retrains on everything for the
 * live forecast (the procedure was validated, not the exact weights).
 */
export function evaluateNextCandle(
	f: Features,
	costs: Costs,
	confidence: number = CONFIDENCE,
): NextCandleResult {
	const ds = buildDataset(f);
	const n = ds.x.length;
	const cut = Math.floor(n * (1 - TEST_SHARE));
	if (cut < 50 || n - cut < 50) throw new RangeError("not enough history to train and test");
	const model = train(ds.x.slice(0, cut), ds.y.slice(0, cut));

	let correct = 0;
	let ups = 0;
	const nets: number[] = [];
	let wins = 0;
	const lastPrice = f.candles.at(-1)?.close ?? 0;
	const cost = costPerTrade(costs, lastPrice);
	for (let k = cut; k < n; k++) {
		const p = predict(model, ds.x[k] as number[]);
		const y = ds.y[k] as number;
		ups += y;
		if ((p >= 0.5 ? 1 : 0) === y) correct++;
		if (p >= confidence || p <= 1 - confidence) {
			const side = p >= confidence ? 1 : -1;
			const net = side * (ds.move[k] as number) - cost;
			nets.push(net);
			if (net > 0) wins++;
		}
	}
	const testRows = n - cut;
	const trades = nets.length;
	const meanNet = trades ? nets.reduce((s, v) => s + v, 0) / trades : 0;
	const sd =
		trades > 1 ? Math.sqrt(nets.reduce((s, v) => s + (v - meanNet) ** 2, 0) / (trades - 1)) : 0;
	const half = trades > 1 ? (1.96 * sd) / Math.sqrt(trades) : Number.POSITIVE_INFINITY;
	const meanNetCI: readonly [number, number] = [meanNet - half, meanNet + half];

	const full = train(ds.x, ds.y);
	const lastRow = featureRow(f, f.candles.length - 1);
	return {
		evaluation: {
			trainRows: cut,
			testRows,
			accuracy: correct / testRows,
			accuracyCI: wilson(correct, testRows),
			baseline: Math.max(ups, testRows - ups) / testRows,
			trades,
			tradeWinRate: trades ? wins / trades : 0,
			tradeWinRateCI: wilson(wins, trades),
			meanNet,
			meanNetCI,
			costPerTrade: cost,
			accepted: trades >= MIN_TEST_TRADES && meanNetCI[0] > 0,
		},
		model: full,
		pUp: lastRow === null ? null : predict(full, lastRow),
	};
}
