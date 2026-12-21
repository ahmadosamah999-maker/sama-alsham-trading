// src/indicators/_shared.ts
function assertPeriod(name, period) {
  if (!Number.isInteger(period) || period < 1) {
    throw new RangeError(`${name}: period must be a positive integer, got ${period}`);
  }
}
function assertFinite(name, values) {
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === void 0 || !Number.isFinite(v)) {
      throw new RangeError(`${name}: input at index ${i} is not a finite number`);
    }
  }
}
function at(arr, i) {
  const v = arr[i];
  if (v === void 0) {
    throw new RangeError(`index ${i} out of range (length ${arr.length})`);
  }
  return v;
}
function smoothSeries(values, period, alpha) {
  const out = new Array(values.length).fill(null);
  let count = 0;
  let sum = 0;
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === void 0) {
      if (prev !== null) {
        throw new RangeError("smoothSeries: null value after the series has started");
      }
      count = 0;
      sum = 0;
      continue;
    }
    if (prev === null) {
      count++;
      sum += v;
      if (count === period) {
        prev = sum / period;
        out[i] = prev;
      }
      continue;
    }
    prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

// src/indicators/moving-averages.ts
function ema(values, period) {
  assertPeriod("ema", period);
  assertFinite("ema", values);
  return smoothSeries(values, period, 2 / (period + 1));
}
function rma(values, period) {
  assertPeriod("rma", period);
  assertFinite("rma", values);
  return smoothSeries(values, period, 1 / period);
}

// src/indicators/oscillators.ts
function rsi(closes, period = 14) {
  assertPeriod("rsi", period);
  assertFinite("rsi", closes);
  const out = new Array(closes.length).fill(null);
  if (closes.length < 2) return out;
  const gains = [];
  const losses = [];
  for (let i = 1; i < closes.length; i++) {
    const change = at(closes, i) - at(closes, i - 1);
    gains.push(Math.max(change, 0));
    losses.push(Math.max(-change, 0));
  }
  const avgGain = rma(gains, period);
  const avgLoss = rma(losses, period);
  for (let k = 0; k < gains.length; k++) {
    const up = avgGain[k];
    const down = avgLoss[k];
    if (up === null || up === void 0 || down === null || down === void 0) continue;
    let value;
    if (up === 0 && down === 0) value = 50;
    else if (down === 0) value = 100;
    else if (up === 0) value = 0;
    else value = 100 - 100 / (1 + up / down);
    out[k + 1] = value;
  }
  return out;
}
function trueRange(bars) {
  const out = [];
  for (let i = 0; i < bars.length; i++) {
    const b = at(bars, i);
    assertFinite("trueRange", [b.high, b.low, b.close]);
    if (b.high < b.low) throw new RangeError(`trueRange: high < low at index ${i}`);
    if (i === 0) {
      out.push(b.high - b.low);
      continue;
    }
    const prevClose = at(bars, i - 1).close;
    out.push(Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose)));
  }
  return out;
}
function atr(bars, period = 14) {
  assertPeriod("atr", period);
  return rma(trueRange(bars), period);
}
function dmi(bars, diLength = 14, adxSmoothing = 14) {
  assertPeriod("dmi.diLength", diLength);
  assertPeriod("dmi.adxSmoothing", adxSmoothing);
  const n = bars.length;
  const plusDI = new Array(n).fill(null);
  const minusDI = new Array(n).fill(null);
  const adx = new Array(n).fill(null);
  if (n < 2) return { plusDI, minusDI, adx };
  const tr = trueRange(bars).slice(1);
  const plusDM = [];
  const minusDM = [];
  for (let i = 1; i < n; i++) {
    const up = at(bars, i).high - at(bars, i - 1).high;
    const down = at(bars, i - 1).low - at(bars, i).low;
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
  }
  const trS = rma(tr, diLength);
  const plusS = rma(plusDM, diLength);
  const minusS = rma(minusDM, diLength);
  const dx = new Array(n - 1).fill(null);
  for (let k = 0; k < n - 1; k++) {
    const t = trS[k];
    const p = plusS[k];
    const m = minusS[k];
    if (t == null || p == null || m == null) continue;
    const pdi = t === 0 ? 0 : 100 * p / t;
    const mdi = t === 0 ? 0 : 100 * m / t;
    plusDI[k + 1] = pdi;
    minusDI[k + 1] = mdi;
    const sum = pdi + mdi;
    dx[k] = sum === 0 ? 0 : 100 * Math.abs(pdi - mdi) / sum;
  }
  const adxS = smoothSeries(dx, adxSmoothing, 1 / adxSmoothing);
  for (let k = 0; k < adxS.length; k++) {
    const v = adxS[k];
    if (v !== null && v !== void 0) adx[k + 1] = v;
  }
  return { plusDI, minusDI, adx };
}
function macd(closes, fast = 12, slow = 26, signalPeriod = 9) {
  assertPeriod("macd.fast", fast);
  assertPeriod("macd.slow", slow);
  assertPeriod("macd.signal", signalPeriod);
  if (fast >= slow) throw new RangeError("macd: fast period must be shorter than slow period");
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => {
    const a = f[i];
    const b = s[i];
    return a === null || a === void 0 || b === null || b === void 0 ? null : a - b;
  });
  const signal = smoothSeries(line, signalPeriod, 2 / (signalPeriod + 1));
  const histogram = line.map((m, i) => {
    const sg = signal[i];
    return m === null || sg === null || sg === void 0 ? null : m - sg;
  });
  return { macd: line, signal, histogram };
}
function bollinger(closes, period = 20, multiplier = 2) {
  assertPeriod("bollinger", period);
  assertFinite("bollinger", closes);
  if (!(multiplier > 0)) throw new RangeError("bollinger: multiplier must be > 0");
  const n = closes.length;
  const middle = new Array(n).fill(null);
  const upper = new Array(n).fill(null);
  const lower = new Array(n).fill(null);
  const width = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += at(closes, j);
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = at(closes, j) - mean;
      sq += d * d;
    }
    const dev = Math.sqrt(sq / period) * multiplier;
    middle[i] = mean;
    upper[i] = mean + dev;
    lower[i] = mean - dev;
    width[i] = mean === 0 ? null : 2 * dev / mean;
  }
  return { middle, upper, lower, width };
}

// src/core/types.ts
var INTERVALS = {
  "1m": 6e4,
  "5m": 5 * 6e4,
  "10m": 10 * 6e4,
  "15m": 15 * 6e4,
  "1h": 60 * 6e4,
  "4h": 4 * 60 * 6e4,
  "1d": 24 * 60 * 6e4
};

// src/analysis/timeframes.ts
function aggregate(candles, stepMs, factor) {
  if (!Number.isInteger(factor) || factor < 1)
    throw new RangeError("factor must be a positive integer");
  if (!(stepMs > 0)) throw new RangeError("stepMs must be > 0");
  const big = stepMs * factor;
  const out = [];
  let block = [];
  let blockStart = Number.NaN;
  const flush = () => {
    if (block.length === factor) {
      const first = block[0];
      const last = block[factor - 1];
      out.push({
        openTime: blockStart,
        closeTime: blockStart + big - 1,
        open: first.open,
        high: Math.max(...block.map((c) => c.high)),
        low: Math.min(...block.map((c) => c.low)),
        close: last.close,
        volume: block.reduce((s, c) => s + c.volume, 0)
      });
    }
    block = [];
  };
  for (const c of candles) {
    const start = c.openTime - c.openTime % big;
    if (start !== blockStart) {
      flush();
      blockStart = start;
    }
    if (c.openTime === blockStart + block.length * stepMs) block.push(c);
    else block = [];
  }
  flush();
  return out;
}
function mapToClosedHigher(lower, higher) {
  const out = [];
  let j = -1;
  for (const c of lower) {
    while (j + 1 < higher.length && higher[j + 1].closeTime <= c.closeTime) j++;
    out.push(j);
  }
  return out;
}

// src/analysis/features.ts
function trailingPercentile(values, lookback) {
  return values.map((v, i) => {
    if (v === null || i + 1 < lookback) return null;
    let count = 0;
    for (let j = i - lookback + 1; j <= i; j++) {
      const w = values[j];
      if (w === null || w === void 0) return null;
      if (w <= v) count++;
    }
    return count / lookback;
  });
}
function slopeDirection(series, i, bars) {
  if (i - bars < 0) return null;
  const now = series[i];
  const before = series[i - bars];
  if (now === null || now === void 0 || before === null || before === void 0) return null;
  if (now > before) return "up";
  if (now < before) return "down";
  return "flat";
}
var HIGHER_TF_FACTOR = 4;
function computeFeatures(candles, params, stepMs = 36e5) {
  const closes = candles.map((c) => c.close);
  const d = dmi(candles, 14, 14);
  const bb = bollinger(closes, 20, 2);
  const atr14 = atr(candles, 14);
  const h4 = aggregate(candles, stepMs, HIGHER_TF_FACTOR);
  const h4Ema50 = ema(
    h4.map((c) => c.close),
    50
  );
  const h4Index = mapToClosedHigher(candles, h4);
  const h4Trend = h4Index.map((j) => j < 0 ? null : slopeDirection(h4Ema50, j, 3));
  return {
    candles,
    stepMs,
    ema21: ema(closes, 21),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    rsi14: rsi(closes, 14),
    atr14,
    adx: d.adx,
    plusDI: d.plusDI,
    minusDI: d.minusDI,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    macdHist: macd(closes).histogram,
    atrPercentile: trailingPercentile(atr14, params.atrPctLookback),
    h4Trend
  };
}

// src/analysis/params.ts
var PARAMS_V1 = {
  version: "1.0.0",
  adxTrend: 25,
  adxRange: 20,
  slopeBars: 5,
  atrPctLookback: 100,
  atrPctMax: 0.95,
  trendPullbackAtr: 0.3,
  trendRsiLong: [40, 65],
  trendRsiShort: [35, 60],
  trendStopAtr: 1.5,
  trendRR: 2,
  mrRsiLong: 35,
  mrRsiShort: 65,
  mrStopBufferAtr: 0.5,
  mrMinRR: 1.5,
  entryZoneAtr: 0.5,
  maxBarsInTrade: 24
};
var TRIALS_SO_FAR = 20;

// src/app/platform.ts
import Decimal2 from "npm:decimal.js@10.6.0";
import { z } from "npm:zod@4.6.7";

// src/core/money.ts
import Decimal from "npm:decimal.js@10.6.0";
var D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
var RiskInputError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "RiskInputError";
  }
};
function dec(name, value) {
  let d;
  try {
    d = new D(value);
  } catch {
    throw new RiskInputError(`${name}: not a number`);
  }
  if (!d.isFinite()) throw new RiskInputError(`${name}: not a finite number`);
  return d;
}
var MAX_RISK_FRACTION = new D("0.01");
function resultInR(params) {
  const entry = dec("entry", params.entry);
  const stop = dec("stop", params.stop);
  const exit = dec("exit", params.exit);
  const fee = dec("feeRate", params.feeRate);
  const risk = entry.minus(stop).abs();
  if (risk.isZero()) throw new RiskInputError("entry and stop must differ");
  const move = params.side === "long" ? exit.minus(entry) : entry.minus(exit);
  const fees = entry.mul(fee).plus(exit.mul(fee));
  return move.minus(fees).div(risk).toDecimalPlaces(6).toFixed();
}

// src/app/platform.ts
var DEFAULT_PLATFORM = { kind: "mt4", spread: 0.35, offset: 0, offsetAt: 0 };
var OFFSET_MAX_AGE_MS = 24 * 36e5;
var schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("mt4"),
    spread: z.number().min(0).max(10),
    offset: z.number().min(-200).max(200),
    offsetAt: z.number().int().min(0)
  }),
  z.object({ kind: z.literal("binance"), feeRate: z.number().min(0).max(5e-3) })
]);
function costsFor(p) {
  return p.kind === "mt4" ? { feeRate: 0, slippage: p.spread / 2 } : { feeRate: p.feeRate, slippage: 0.1 };
}

// src/analysis/regime.ts
function regimeAt(f, i, p) {
  const c = f.candles[i];
  const adx = f.adx[i];
  const pdi = f.plusDI[i];
  const mdi = f.minusDI[i];
  const e50 = f.ema50[i];
  const e200 = f.ema200[i];
  const pct = f.atrPercentile[i];
  const slope = slopeDirection(f.ema50, i, p.slopeBars);
  if (c == null || adx == null || pdi == null || mdi == null || e50 == null || e200 == null) {
    return "warming_up";
  }
  if (pct == null || slope === null) return "warming_up";
  if (pct > p.atrPctMax) return "high_volatility";
  if (adx >= p.adxTrend) {
    if (pdi > mdi && c.close > e50 && e50 > e200 && slope === "up") return "strong_uptrend";
    if (mdi > pdi && c.close < e50 && e50 < e200 && slope === "down") return "strong_downtrend";
    return "unclear";
  }
  if (adx < p.adxRange) return "ranging";
  return "unclear";
}

// src/analysis/session.ts
function isWeekendWindow(utcMs) {
  const d = new Date(utcMs);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  if (day === 6) return true;
  if (day === 5) return hour >= 20;
  if (day === 0) return hour < 23;
  return false;
}
var nyClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit"
});
function isBrokerBreak(utcMs) {
  const p = Object.fromEntries(
    nyClock.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value])
  );
  const minutes = Number(p["hour"]) * 60 + Number(p["minute"]);
  return minutes >= 16 * 60 + 45 && minutes < 18 * 60 + 15;
}
var MAX_HOLIDAY_MS = 4 * 24 * 36e5;
function gapDuringClosedMarket(prevOpen, nextOpen, stepMs) {
  if (nextOpen - prevOpen <= MAX_HOLIDAY_MS && isSessionReopen(nextOpen)) return true;
  for (let t = prevOpen + stepMs; t < nextOpen; t += stepMs) {
    if (!isWeekendWindow(t) && !isBrokerBreak(t)) return false;
  }
  return true;
}
function isSessionReopen(utcMs) {
  const p = Object.fromEntries(
    nyClock.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value])
  );
  const minutes = Number(p["hour"]) * 60 + Number(p["minute"]);
  return minutes >= 18 * 60 && minutes < 18 * 60 + 15;
}
var nyWeekday = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short"
});

// src/analysis/decide.ts
var noTrade = (regime, reason) => ({
  kind: "no_trade",
  regime,
  reason
});
function fmt(x) {
  return x.toFixed(2);
}
function decideAt(f, i, p) {
  const regime = regimeAt(f, i, p);
  const bar = f.candles[i];
  if (bar !== void 0 && isWeekendWindow(bar.closeTime + 1)) {
    return noTrade(regime, "\u0639\u0637\u0644\u0629 \u0633\u0648\u0642 \u0627\u0644\u0630\u0647\u0628: \u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A");
  }
  if (regime === "warming_up") return noTrade(regime, "\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0628\u0639\u062F");
  if (regime === "high_volatility") return noTrade(regime, "\u062A\u0630\u0628\u0630\u0628 \u0623\u0639\u0644\u0649 \u0645\u0646 \u0627\u0644\u0637\u0628\u064A\u0639\u064A: \u0644\u0627 \u062A\u062F\u0627\u0648\u0644");
  if (regime === "unclear") return noTrade(regime, "\u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642 \u063A\u064A\u0631 \u0648\u0627\u0636\u062D\u0629: \u0644\u0627 \u062A\u062F\u0627\u0648\u0644");
  const c = f.candles[i];
  const atr2 = f.atr14[i];
  const rsi2 = f.rsi14[i];
  const hist = f.macdHist[i];
  const adx = f.adx[i];
  if (c == null || atr2 == null || rsi2 == null || hist == null || adx == null || atr2 <= 0) {
    return noTrade("warming_up", "\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0628\u0639\u062F");
  }
  const base = {
    strategyVersion: p.version,
    index: i,
    issuedAt: c.closeTime,
    reference: c.close,
    entryZone: [c.close - p.entryZoneAtr * atr2, c.close + p.entryZoneAtr * atr2],
    atr: atr2,
    regime,
    expiresAt: c.closeTime + 1 + f.stepMs
  };
  if (regime === "strong_uptrend" || regime === "strong_downtrend") {
    const long2 = regime === "strong_uptrend";
    const h4 = f.h4Trend[i];
    if (h4 !== (long2 ? "up" : "down")) {
      return noTrade(regime, "\u0627\u062A\u062C\u0627\u0647 H4 \u0644\u0627 \u064A\u0624\u0643\u062F \u0627\u062A\u062C\u0627\u0647 H1");
    }
    const e21 = f.ema21[i];
    if (e21 == null) return noTrade("warming_up", "\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0628\u0639\u062F");
    const touch = long2 ? c.low <= e21 + p.trendPullbackAtr * atr2 && c.close > e21 : c.high >= e21 - p.trendPullbackAtr * atr2 && c.close < e21;
    if (!touch) return noTrade(regime, "\u0644\u0627 \u064A\u0648\u062C\u062F \u0627\u0631\u062A\u062F\u0627\u062F \u0625\u0644\u0649 EMA21 \u0628\u0639\u062F");
    const [rMin, rMax] = long2 ? p.trendRsiLong : p.trendRsiShort;
    if (rsi2 < rMin || rsi2 > rMax) return noTrade(regime, `RSI ${fmt(rsi2)} \u062E\u0627\u0631\u062C \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u0645\u0646\u0627\u0633\u0628`);
    if (long2 ? hist <= 0 : hist >= 0) return noTrade(regime, "\u0632\u062E\u0645 MACD \u0644\u0627 \u064A\u0624\u0643\u062F \u0627\u0644\u0627\u062A\u062C\u0627\u0647");
    const risk2 = p.trendStopAtr * atr2;
    const stop2 = long2 ? c.close - risk2 : c.close + risk2;
    const target = long2 ? c.close + p.trendRR * risk2 : c.close - p.trendRR * risk2;
    return {
      kind: "signal",
      signal: {
        ...base,
        strategy: "trend_pullback",
        side: long2 ? "long" : "short",
        stop: stop2,
        target,
        rr: p.trendRR,
        reasons: [
          `\u0627\u0644\u0627\u062A\u062C\u0627\u0647: ADX ${fmt(adx)}\u060C \u0648\u0627\u0644\u0633\u0639\u0631 ${long2 ? "\u0641\u0648\u0642" : "\u062A\u062D\u062A"} EMA50 \u0648EMA200\u060C \u0648H4 ${long2 ? "\u0635\u0627\u0639\u062F" : "\u0647\u0627\u0628\u0637"}`,
          `\u0627\u0644\u0632\u062E\u0645: RSI ${fmt(rsi2)} \u0648MACD ${long2 ? "\u0645\u0648\u062C\u0628" : "\u0633\u0627\u0644\u0628"}`,
          `\u0627\u0644\u0645\u0633\u062A\u0648\u0649: \u0627\u0631\u062A\u062F\u0627\u062F \u0645\u0646 EMA21 (${fmt(e21)}) \u0648\u0625\u063A\u0644\u0627\u0642 ${long2 ? "\u0641\u0648\u0642\u0647" : "\u062A\u062D\u062A\u0647"}`
        ]
      }
    };
  }
  const lower = f.bbLower[i];
  const upper = f.bbUpper[i];
  const middle = f.bbMiddle[i];
  if (lower == null || upper == null || middle == null) {
    return noTrade("warming_up", "\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0628\u0639\u062F");
  }
  const longSetup = c.low <= lower && c.close > lower && c.close > c.open && rsi2 <= p.mrRsiLong;
  const shortSetup = c.high >= upper && c.close < upper && c.close < c.open && rsi2 >= p.mrRsiShort;
  if (!longSetup && !shortSetup) return noTrade(regime, "\u0644\u0627 \u064A\u0648\u062C\u062F \u0631\u0641\u0636 \u0633\u0639\u0631\u064A \u0639\u0646\u062F \u062D\u062F\u0648\u062F Bollinger");
  const long = longSetup;
  const stop = long ? c.low - p.mrStopBufferAtr * atr2 : c.high + p.mrStopBufferAtr * atr2;
  const risk = Math.abs(c.close - stop);
  const reward = long ? middle - c.close : c.close - middle;
  const rr = reward / risk;
  if (!(rr >= p.mrMinRR)) {
    return noTrade(regime, `\u0627\u0644\u0639\u0627\u0626\u062F \u0625\u0644\u0649 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 ${fmt(rr)} \u0623\u0642\u0644 \u0645\u0646 ${p.mrMinRR}`);
  }
  return {
    kind: "signal",
    signal: {
      ...base,
      strategy: "mean_reversion",
      side: long ? "long" : "short",
      stop,
      target: middle,
      rr,
      reasons: [
        `\u0627\u0644\u0627\u062A\u062C\u0627\u0647: \u0633\u0648\u0642 \u0639\u0631\u0636\u064A\u060C ADX ${fmt(adx)}`,
        `\u0627\u0644\u0632\u062E\u0645: RSI ${fmt(rsi2)} \u0641\u064A \u0645\u0646\u0637\u0642\u0629 ${long ? "\u062A\u0634\u0628\u0639 \u0628\u064A\u0639" : "\u062A\u0634\u0628\u0639 \u0634\u0631\u0627\u0621"}`,
        `\u0627\u0644\u0645\u0633\u062A\u0648\u0649: \u0631\u0641\u0636 \u0633\u0639\u0631\u064A \u0639\u0646\u062F \u062D\u062F Bollinger ${long ? "\u0627\u0644\u0633\u0641\u0644\u064A" : "\u0627\u0644\u0639\u0644\u0648\u064A"} (${fmt(long ? lower : upper)})`
      ]
    }
  };
}

// src/analysis/news.ts
var NEWS_WINDOW = { beforeMs: 30 * 6e4, afterMs: 60 * 6e4 };
var nyParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit"
});
function newYorkToUtc(y, m, d, h, min) {
  const wanted = Date.UTC(y, m - 1, d, h, min);
  let guess = wanted + 5 * 36e5;
  for (let k = 0; k < 2; k++) {
    const p = Object.fromEntries(
      nyParts.formatToParts(new Date(guess)).map((x) => [x.type, x.value])
    );
    const seen = Date.UTC(
      Number(p["year"]),
      Number(p["month"]) - 1,
      Number(p["day"]),
      Number(p["hour"]),
      Number(p["minute"])
    );
    guess += wanted - seen;
  }
  return guess;
}
var TITLES = {
  fomc: "\u0642\u0631\u0627\u0631 \u0627\u0644\u0641\u0627\u0626\u062F\u0629 \u0627\u0644\u0623\u0645\u0631\u064A\u0643\u064A\u0629 (FOMC)",
  cpi: "\u0627\u0644\u062A\u0636\u062E\u0645 \u0627\u0644\u0623\u0645\u0631\u064A\u0643\u064A (CPI)",
  nfp: "\u0627\u0644\u0648\u0638\u0627\u0626\u0641 \u0627\u0644\u0623\u0645\u0631\u064A\u0643\u064A\u0629 (NFP)"
};
var FOMC = [
  [2026, 12, 9],
  [2027, 1, 27],
  [2027, 3, 17],
  [2027, 4, 28],
  [2027, 6, 9],
  [2027, 7, 28],
  [2027, 9, 15],
  [2027, 11, 17],
  [2028, 1, 26]
];
var CPI = [
  [2026, 12, 10],
  [2027, 1, 13],
  [2027, 2, 11],
  [2027, 3, 10],
  [2027, 4, 13],
  [2027, 5, 12],
  [2027, 6, 10],
  [2027, 7, 14],
  [2027, 8, 11],
  [2027, 9, 14],
  [2027, 10, 14],
  [2027, 11, 10],
  [2027, 12, 10]
];
var NFP = [
  [2026, 12, 4],
  [2027, 1, 8],
  [2027, 2, 5],
  [2027, 3, 5],
  [2027, 4, 2],
  [2027, 5, 7],
  [2027, 6, 4],
  [2027, 7, 2],
  [2027, 8, 6],
  [2027, 9, 3],
  [2027, 10, 8],
  [2027, 11, 5],
  [2027, 12, 3]
];
function build(kind, dates, h, min) {
  return dates.map(([y, m, d]) => ({
    at: newYorkToUtc(y, m, d, h, min),
    kind,
    title: TITLES[kind]
  }));
}
var EVENTS = [
  ...build("fomc", FOMC, 14, 0),
  ...build("cpi", CPI, 8, 30),
  ...build("nfp", NFP, 8, 30)
].sort((a, b) => a.at - b.at);
var CALENDAR_END = Date.UTC(2027, 11, 31);
function blockingEvent(issuedAt, stepMs, events = EVENTS) {
  const from = issuedAt - NEWS_WINDOW.afterMs;
  const to = issuedAt + Math.max(stepMs, 0) + NEWS_WINDOW.beforeMs;
  return events.find((e) => e.at >= from && e.at <= to) ?? null;
}

// src/core/candles.ts
function checkCandles(candles, interval) {
  const step = INTERVALS[interval];
  const issues = [];
  let missing = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const push = (kind, detail) => issues.push({ kind, index: i, openTime: c.openTime, detail });
    const values = [c.open, c.high, c.low, c.close, c.volume];
    if (!values.every(Number.isFinite) || c.low <= 0 || c.volume < 0 || c.high < c.low || c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close)) {
      push("invalid_ohlc", `O=${c.open} H=${c.high} L=${c.low} C=${c.close} V=${c.volume}`);
    }
    if (c.closeTime !== c.openTime + step - 1) {
      push("wrong_close_time", `closeTime ${c.closeTime} != openTime + ${step} - 1`);
    }
    if (c.openTime % step !== 0 && interval !== "1d") {
      push("misaligned_open_time", `openTime not on a ${interval} boundary`);
    }
    if (i === 0) continue;
    const prev = candles[i - 1];
    const diff = c.openTime - prev.openTime;
    if (diff === 0) push("duplicate", "same openTime as previous candle");
    else if (diff < 0) push("out_of_order", "openTime earlier than previous candle");
    else {
      const gap = Math.floor(diff / step) - 1;
      if (gap > 0) {
        missing += gap;
        push("gap", `${gap} candle(s) missing before this one`);
      }
    }
  }
  return { ok: issues.length === 0, count: candles.length, issues, missingCandles: missing };
}
function closedCandles(candles, serverNowMs) {
  if (!Number.isFinite(serverNowMs)) throw new RangeError("closedCandles: invalid server time");
  return candles.filter((c) => c.closeTime < serverNowMs);
}

// src/app/snapshot.ts
var RECENT_BARS = 300;
var SOURCES = {
  "5m": { total: 5e3 },
  // about 17 trading days
  "15m": { total: 5e3 },
  // about 52 trading days
  "1h": { total: 5e3 }
  // about 10 months
};
var FULL_HISTORY = {
  "5m": 2e4,
  "15m": 2e4,
  "1h": 2e4
};
async function measureClockOffset(source, clock) {
  const t0 = clock.now();
  const server = await source.serverTime();
  const t1 = clock.now();
  return server - Math.round((t0 + t1) / 2);
}
function judgeData(candles, quality, serverNow, stepMs) {
  const last = candles.at(-1);
  if (last === void 0) return { ok: false, reason: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0645\u0648\u0639 \u0645\u063A\u0644\u0642\u0629" };
  if (serverNow - last.closeTime > stepMs + 6e4) {
    return { ok: false, reason: "\u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0642\u062F\u064A\u0645\u0629: \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 \u0645\u063A\u0644\u0642\u0629 \u0645\u062A\u0623\u062E\u0631\u0629 \u0639\u0646 \u0627\u0644\u0648\u0642\u062A \u0627\u0644\u062D\u0627\u0644\u064A" };
  }
  const firstRecent = candles.length - RECENT_BARS;
  const first = quality.issues.find(
    (i) => i.index >= firstRecent && // Weekend and daily-break gaps are normal on broker data.
    !(i.kind === "gap" && gapDuringClosedMarket(candles[i.index - 1].openTime, i.openTime, stepMs))
  );
  if (first !== void 0) {
    return { ok: false, reason: `\u062E\u0644\u0644 \u0641\u064A \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062D\u062F\u064A\u062B\u0629 (${first.kind}): ${first.detail}` };
  }
  return { ok: true };
}
function buildSnapshot(source, timeframe, params, clockOffsetMs, localNow) {
  const serverNow = localNow + clockOffsetMs;
  const step = INTERVALS[timeframe];
  const candles = closedCandles(source, serverNow);
  const quality = checkCandles(candles, timeframe);
  const dataStatus = judgeData(candles, quality, serverNow, step);
  const features = computeFeatures(candles, params, step);
  let decision = dataStatus.ok ? decideAt(features, candles.length - 1, params) : { kind: "no_trade", regime: "warming_up", reason: dataStatus.reason };
  if (decision.kind === "signal" && isBrokerBreak(decision.signal.issuedAt + 1)) {
    decision = {
      kind: "no_trade",
      regime: decision.signal.regime,
      reason: "\u0638\u0647\u0631\u062A \u0625\u0634\u0627\u0631\u0629 \u0648\u0642\u062A \u062A\u0648\u0642\u0641 \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u064A\u0648\u0645\u064A \u0639\u0646\u062F \u0627\u0644\u0648\u0633\u0637\u0627\u0621 (17:00\u201318:00 \u0646\u064A\u0648\u064A\u0648\u0631\u0643)\u060C \u0648\u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0641\u064A\u0647 \u0645\u0631\u062A\u0641\u0639. \u0644\u0627 \u062F\u062E\u0648\u0644."
    };
  }
  if (decision.kind === "signal") {
    const ev = blockingEvent(decision.signal.issuedAt + 1, step);
    if (ev !== null) {
      decision = {
        kind: "no_trade",
        regime: decision.signal.regime,
        reason: `\u0638\u0647\u0631\u062A \u0625\u0634\u0627\u0631\u0629\u060C \u0644\u0643\u0646 \u062E\u0628\u0631\u0627\u064B \u0642\u0648\u064A\u0627\u064B \u0642\u0631\u064A\u0628: ${ev.title}. \u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u0642\u0628\u0644 \u0627\u0644\u062E\u0628\u0631 \u0628\u0640 30 \u062F\u0642\u064A\u0642\u0629 \u0648\u062D\u062A\u0649 \u0633\u0627\u0639\u0629 \u0628\u0639\u062F\u0647.`
      };
    }
  }
  return {
    timeframe,
    clockOffsetMs,
    source,
    candles,
    quality,
    dataStatus,
    features,
    decision,
    loadedAt: localNow
  };
}
async function loadSnapshot(source, clock, params, timeframe = "1h", total, onProgress) {
  const offset = await measureClockOffset(source, clock);
  const raw = await source.history(timeframe, total ?? SOURCES[timeframe].total, onProgress);
  return buildSnapshot(raw, timeframe, params, offset, clock.now());
}

// src/backtest/outcome.ts
function resolveSignal(candles, signal, costs, maxBars) {
  const entryIndex = signal.index + 1;
  const entryBar = candles[entryIndex];
  if (entryBar === void 0) return { kind: "unresolved" };
  const long = signal.side === "long";
  const [zoneLow, zoneHigh] = signal.entryZone;
  if (entryBar.open < zoneLow || entryBar.open > zoneHigh) {
    return { kind: "cancelled", reason: "next open outside entry zone" };
  }
  const entryPrice = long ? entryBar.open + costs.slippage : entryBar.open - costs.slippage;
  if (long ? entryPrice <= signal.stop || entryPrice >= signal.target : entryPrice >= signal.stop || entryPrice <= signal.target) {
    return { kind: "cancelled", reason: "fill already beyond stop or target" };
  }
  const last = entryIndex + maxBars - 1;
  const risk0 = Math.abs(entryPrice - signal.stop);
  const m = signal.manage;
  let stop = signal.stop;
  let peak = long ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  let armed = false;
  for (let k = entryIndex; k <= last; k++) {
    const bar = candles[k];
    if (bar === void 0) return { kind: "unresolved" };
    const hitStop = long ? bar.low <= stop : bar.high >= stop;
    const hitTarget = long ? bar.high >= signal.target : bar.low <= signal.target;
    let outcome = null;
    let exitPrice = 0;
    if (hitStop) {
      const gapped = long ? bar.open < stop : bar.open > stop;
      const fill = gapped ? bar.open : stop;
      exitPrice = long ? fill - costs.slippage : fill + costs.slippage;
      const gain = long ? exitPrice - entryPrice : entryPrice - exitPrice;
      outcome = stop === signal.stop || gain <= 0 ? "loss" : "win";
    } else if (hitTarget) {
      outcome = "win";
      exitPrice = signal.target;
    } else if (k === last) {
      outcome = "expired";
      exitPrice = long ? bar.close - costs.slippage : bar.close + costs.slippage;
    }
    if (outcome !== null) {
      const r = Number(
        resultInR({
          side: signal.side,
          entry: String(entryPrice),
          stop: String(signal.stop),
          exit: String(exitPrice),
          feeRate: String(costs.feeRate)
        })
      );
      return {
        kind: "trade",
        trade: {
          signal,
          entryIndex,
          entryTime: entryBar.openTime,
          entryPrice,
          exitIndex: k,
          exitTime: bar.closeTime,
          exitPrice,
          outcome,
          r
        }
      };
    }
    if (m) {
      peak = long ? Math.max(peak, bar.high) : Math.min(peak, bar.low);
      const gain = long ? peak - entryPrice : entryPrice - peak;
      if (!armed && gain >= m.breakevenR * risk0) armed = true;
      if (armed) {
        const trail = long ? peak - m.trailAtr * signal.atr : peak + m.trailAtr * signal.atr;
        stop = long ? Math.max(stop, entryPrice, trail) : Math.min(stop, entryPrice, trail);
      }
    }
  }
  return { kind: "unresolved" };
}

// src/backtest/engine.ts
function runBacktest(candles, params, costs, range = {}, features) {
  const f = features ?? computeFeatures(candles, params);
  const from = range.fromIndex ?? 0;
  const to = Math.min(range.toIndex ?? candles.length - 1, candles.length - 1);
  const visible = candles.slice(0, to + 1);
  const trades = [];
  const cancelled = [];
  let unresolved = 0;
  let i = from;
  while (i <= to) {
    const d = decideAt(f, i, params);
    if (d.kind !== "signal") {
      i++;
      continue;
    }
    const res = resolveSignal(visible, d.signal, costs, params.maxBarsInTrade);
    if (res.kind === "trade") {
      trades.push(res.trade);
      i = res.trade.exitIndex;
    } else if (res.kind === "cancelled") {
      cancelled.push({ signal: d.signal, reason: res.reason });
      i++;
    } else {
      unresolved++;
      break;
    }
  }
  return { trades, cancelled, unresolved, barsTested: Math.max(0, to - from + 1) };
}

// src/backtest/stats.ts
function wilson(successes, n, z4 = 1.96) {
  if (!Number.isInteger(n) || n < 0 || successes < 0 || successes > n) {
    throw new RangeError("wilson: need 0 <= successes <= n");
  }
  if (n === 0) return [0, 1];
  const p = successes / n;
  const z22 = z4 * z4;
  const denom = 1 + z22 / n;
  const centre = (p + z22 / (2 * n)) / denom;
  const half = z4 * Math.sqrt(p * (1 - p) / n + z22 / (4 * n * n)) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
function computeStats(rs, riskFraction = 5e-3) {
  const n = rs.length;
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const sumWin = wins.reduce((s, r) => s + r, 0);
  const sumLoss = losses.reduce((s, r) => s + r, 0);
  const totalR = sumWin + sumLoss;
  let peakR = 0;
  let cumR = 0;
  let maxDdR = 0;
  let equity = 1;
  let peakEq = 1;
  let maxDdPct = 0;
  let streak = 0;
  let longest = 0;
  for (const r of rs) {
    cumR += r;
    peakR = Math.max(peakR, cumR);
    maxDdR = Math.max(maxDdR, peakR - cumR);
    equity *= 1 + riskFraction * r;
    peakEq = Math.max(peakEq, equity);
    maxDdPct = Math.max(maxDdPct, (peakEq - equity) / peakEq);
    streak = r <= 0 ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  const avgWin = wins.length ? sumWin / wins.length : 0;
  const avgLoss = losses.length ? sumLoss / losses.length : 0;
  return {
    trades: n,
    wins: wins.length,
    winRate: n ? wins.length / n : 0,
    winRateCI: wilson(wins.length, n),
    avgWinR: avgWin,
    avgLossR: avgLoss,
    expectancyR: n ? totalR / n : 0,
    profitFactor: sumLoss === 0 ? sumWin > 0 ? Number.POSITIVE_INFINITY : 0 : sumWin / -sumLoss,
    totalR,
    maxDrawdownR: maxDdR,
    maxDrawdownPct: maxDdPct * 100,
    longestLosingStreak: longest,
    breakevenWinRate: avgWin > 0 && avgLoss < 0 ? -avgLoss / (avgWin - avgLoss) : null
  };
}
function quantile(sorted, q) {
  if (sorted.length === 0) throw new RangeError("quantile of empty sample");
  if (!(q >= 0 && q <= 1)) throw new RangeError("q must be in [0, 1]");
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[idx];
}

// src/backtest/rigor.ts
var WALK_FORWARD = {
  folds: 6,
  minFoldTrades: 5,
  minCountedFolds: 4,
  minPositiveShare: 0.7
};
function walkForward(candles, params, costs, f, folds = WALK_FORWARD.folds, n = candles.length) {
  if (!Number.isInteger(folds) || folds < 2) throw new RangeError("folds must be an integer >= 2");
  if (!Number.isInteger(n) || n < folds || n > candles.length)
    throw new RangeError("n must be an integer between folds and the number of candles");
  const size = Math.floor(n / folds);
  const out = [];
  for (let k = 0; k < folds; k++) {
    const range = { fromIndex: k * size, toIndex: k === folds - 1 ? n - 1 : (k + 1) * size - 1 };
    const r = runBacktest(candles, params, costs, range, f);
    const s = computeStats(r.trades.map((t) => t.r));
    out.push({ range, trades: s.trades, expectancyR: s.expectancyR });
  }
  const counted = out.filter((x) => x.trades >= WALK_FORWARD.minFoldTrades);
  const positive = counted.filter((x) => x.expectancyR > 0).length;
  const positiveShare = counted.length ? positive / counted.length : 0;
  return {
    folds: out,
    counted: counted.length,
    positiveShare,
    passed: counted.length >= WALK_FORWARD.minCountedFolds && positiveShare >= WALK_FORWARD.minPositiveShare
  };
}
var SENSITIVE_KEYS = [
  "adxTrend",
  "adxRange",
  "trendPullbackAtr",
  "trendStopAtr",
  "trendRR",
  "mrStopBufferAtr",
  "mrMinRR",
  "entryZoneAtr"
];
function sensitivity(candles, params, costs, f, ranges, keys = SENSITIVE_KEYS, factors = [0.8, 1.2]) {
  const variants = [];
  for (const key of keys) {
    for (const factor of factors) {
      const value = params[key] * factor;
      const p = { ...params, [key]: value };
      if (p.adxRange >= p.adxTrend) continue;
      const rs = ranges.flatMap(
        (range) => runBacktest(candles, p, costs, range, f).trades.map((t) => t.r)
      );
      const s = computeStats(rs);
      variants.push({ key, factor, value, trades: s.trades, expectancyR: s.expectancyR });
    }
  }
  const withTrades = variants.filter((v) => v.trades > 0);
  const worst = withTrades.reduce(
    (w, v) => w === null || v.expectancyR < w.expectancyR ? v : w,
    null
  );
  return {
    variants,
    worst,
    passed: withTrades.length > 0 && withTrades.every((v) => v.expectancyR > 0)
  };
}
function bonferroni(pValue, trials) {
  if (!Number.isInteger(trials) || trials < 1)
    throw new RangeError("trials must be an integer >= 1");
  if (!(pValue >= 0 && pValue <= 1)) throw new RangeError("pValue must be in [0, 1]");
  return Math.min(1, pValue * trials);
}
function buyAndHoldPct(candles, range) {
  const a = candles[range.fromIndex];
  const b = candles[range.toIndex];
  if (a === void 0 || b === void 0) throw new RangeError("range outside the candles");
  return (b.close - a.close) / a.close * 100;
}

// src/backtest/robustness.ts
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function monteCarlo(rs, runs = 1e3, seed = 1, riskFraction = 5e-3, blockLength = Math.max(1, Math.round(Math.cbrt(rs.length)))) {
  if (rs.length === 0) return { drawdownPct95: 0, losingStreak95: 0 };
  if (!Number.isInteger(blockLength) || blockLength < 1)
    throw new RangeError("blockLength must be an integer >= 1");
  const n = rs.length;
  const b = Math.min(blockLength, n);
  const rand = seededRandom(seed);
  const dds = [];
  const streaks = [];
  const arr = new Array(n);
  for (let k = 0; k < runs; k++) {
    let filled = 0;
    while (filled < n) {
      const start = Math.floor(rand() * (n - b + 1));
      for (let j = 0; j < b && filled < n; j++) arr[filled++] = rs[start + j];
    }
    const s = computeStats(arr, riskFraction);
    dds.push(s.maxDrawdownPct);
    streaks.push(s.longestLosingStreak);
  }
  dds.sort((a, b2) => a - b2);
  streaks.sort((a, b2) => a - b2);
  return { drawdownPct95: quantile(dds, 0.95), losingStreak95: quantile(streaks, 0.95) };
}
function randomEntryBenchmark(args) {
  const { candles, features, params, costs } = args;
  const runs = args.runs ?? 200;
  const rand = seededRandom(args.seed ?? 7);
  const candidates = [];
  for (let i = args.fromIndex; i <= args.toIndex - 1; i++) {
    if (features.atr14[i] != null) candidates.push(i);
  }
  const visible = candles.slice(0, args.toIndex + 1);
  const expectancies = [];
  if (candidates.length === 0 || args.tradesPerRun < 1) return { expectancies, pValue: 1 };
  for (let k = 0; k < runs; k++) {
    const rs = [];
    let guard = 0;
    while (rs.length < args.tradesPerRun && guard < args.tradesPerRun * 20) {
      guard++;
      const i = candidates[Math.floor(rand() * candidates.length)];
      const c = candles[i];
      const atr2 = features.atr14[i];
      const long = rand() < 0.5;
      const risk = params.trendStopAtr * atr2;
      const signal = {
        strategy: "trend_pullback",
        strategyVersion: "random",
        side: long ? "long" : "short",
        index: i,
        issuedAt: c.closeTime,
        reference: c.close,
        entryZone: [c.close - params.entryZoneAtr * atr2, c.close + params.entryZoneAtr * atr2],
        stop: long ? c.close - risk : c.close + risk,
        target: long ? c.close + params.trendRR * risk : c.close - params.trendRR * risk,
        rr: params.trendRR,
        atr: atr2,
        regime: "unclear",
        reasons: [],
        expiresAt: c.closeTime + 1 + features.stepMs
      };
      const res = resolveSignal(visible, signal, costs, params.maxBarsInTrade);
      if (res.kind === "trade") rs.push(res.trade.r);
    }
    expectancies.push(rs.length ? rs.reduce((s, r) => s + r, 0) / rs.length : 0);
  }
  const atLeast = expectancies.filter((e) => e >= args.strategyExpectancy).length;
  return { expectancies, pValue: atLeast / expectancies.length };
}
function splitByTime(n, embargo, fractions = [0.6, 0.2, 0.2]) {
  const sum = fractions[0] + fractions[1] + fractions[2];
  if (Math.abs(sum - 1) > 1e-9 || fractions.some((x) => x <= 0)) {
    throw new RangeError("fractions must be positive and sum to 1");
  }
  if (!Number.isInteger(embargo) || embargo < 0) throw new RangeError("embargo must be >= 0");
  const usable = n - 2 * embargo;
  if (usable < 3) throw new RangeError("not enough bars to split");
  const a = Math.floor(usable * fractions[0]);
  const b = Math.floor(usable * fractions[1]);
  const train2 = { fromIndex: 0, toIndex: a - 1 };
  const validation = { fromIndex: a + embargo, toIndex: a + embargo + b - 1 };
  const test = { fromIndex: validation.toIndex + 1 + embargo, toIndex: n - 1 };
  return { train: train2, validation, test };
}

// src/backtest/report.ts
var ACCEPTANCE = {
  minTrades: 300,
  minProfitFactor: 1.3,
  maxDrawdownPct: 15,
  maxBenchmarkPValue: 0.05
};
function evaluateStrategy(candles, params, costs, options = {}) {
  const riskFraction = options.riskFraction ?? 5e-3;
  const stepMs = options.stepMs ?? 36e5;
  const trials = options.trials ?? TRIALS_SO_FAR;
  const f = computeFeatures(candles, params, stepMs);
  const split = splitByTime(candles.length, params.maxBarsInTrade);
  const part = (range) => {
    const result = runBacktest(candles, params, costs, range, f);
    return {
      range,
      result,
      stats: computeStats(
        result.trades.map((t) => t.r),
        riskFraction
      )
    };
  };
  const train2 = part(split.train);
  const validation = part(split.validation);
  const test = part(split.test);
  const oosR = [...validation.result.trades, ...test.result.trades].map((t) => t.r);
  const oos = computeStats(oosR, riskFraction);
  const mc = monteCarlo(oosR, 1e3, 1, riskFraction);
  const bench = randomEntryBenchmark({
    candles,
    features: f,
    params,
    costs,
    tradesPerRun: Math.max(1, oos.trades),
    strategyExpectancy: oos.expectancyR,
    fromIndex: split.validation.fromIndex,
    toIndex: split.test.toIndex
  });
  const wf = walkForward(
    candles,
    params,
    costs,
    f,
    WALK_FORWARD.folds,
    split.validation.toIndex + 1
  );
  const sens = options.sensitivity === false ? null : sensitivity(candles, params, costs, f, [split.validation]);
  const adjustedPValue = bonferroni(bench.pValue, trials);
  const oosRange = { fromIndex: split.validation.fromIndex, toIndex: split.test.toIndex };
  const strategyPct = oosR.reduce((eq, r) => eq * (1 + riskFraction * r), 1) * 100 - 100;
  const allTrades = train2.stats.trades + oos.trades;
  const be = oos.breakevenWinRate;
  const checks = [
    {
      name: "\u0639\u062F\u062F \u0627\u0644\u0635\u0641\u0642\u0627\u062A",
      passed: allTrades >= ACCEPTANCE.minTrades,
      detail: `${allTrades} \u0635\u0641\u0642\u0629 (\u0627\u0644\u0645\u0637\u0644\u0648\u0628 ${ACCEPTANCE.minTrades} \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644)`
    },
    {
      name: "\u0627\u0644\u062A\u0648\u0642\u0639 \u062E\u0627\u0631\u062C \u0627\u0644\u0639\u064A\u0646\u0629",
      passed: oos.expectancyR > 0,
      detail: `${oos.expectancyR.toFixed(3)}R \u0644\u0643\u0644 \u0635\u0641\u0642\u0629 \u0628\u0639\u062F \u0627\u0644\u062A\u0643\u0627\u0644\u064A\u0641`
    },
    {
      name: "Profit Factor",
      passed: oos.profitFactor >= ACCEPTANCE.minProfitFactor,
      detail: `${oos.profitFactor.toFixed(2)} (\u0627\u0644\u0645\u0637\u0644\u0648\u0628 ${ACCEPTANCE.minProfitFactor} \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644)`
    },
    {
      name: "\u0623\u0642\u0635\u0649 \u062A\u0631\u0627\u062C\u0639 (Monte Carlo 95%)",
      passed: mc.drawdownPct95 <= ACCEPTANCE.maxDrawdownPct,
      detail: `${mc.drawdownPct95.toFixed(1)}% (\u0627\u0644\u062D\u062F ${ACCEPTANCE.maxDrawdownPct}%)`
    },
    {
      name: "\u0646\u0633\u0628\u0629 \u0627\u0644\u0646\u062C\u0627\u062D \u0641\u0648\u0642 \u0627\u0644\u062A\u0639\u0627\u062F\u0644",
      passed: be !== null && oos.winRateCI[0] > be,
      detail: be === null ? "\u063A\u064A\u0631 \u0645\u062A\u0627\u062D: \u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0641\u0642\u0627\u062A \u0631\u0627\u0628\u062D\u0629 \u0648\u062E\u0627\u0633\u0631\u0629 \u0645\u0639\u0627\u064B" : `\u0627\u0644\u062D\u062F \u0627\u0644\u0623\u062F\u0646\u0649 ${(oos.winRateCI[0] * 100).toFixed(1)}% \u0645\u0642\u0627\u0628\u0644 \u062A\u0639\u0627\u062F\u0644 ${(be * 100).toFixed(1)}%`
    },
    {
      name: "\u0627\u0644\u062A\u0641\u0648\u0642 \u0639\u0644\u0649 \u0627\u0644\u062F\u062E\u0648\u0644 \u0627\u0644\u0639\u0634\u0648\u0627\u0626\u064A (\u0645\u0635\u062D\u0651\u062D \u0644\u0639\u062F\u062F \u0627\u0644\u062A\u062C\u0627\u0631\u0628)",
      passed: adjustedPValue <= ACCEPTANCE.maxBenchmarkPValue,
      detail: `${(bench.pValue * 100).toFixed(1)}% \u0645\u0646 \u0627\u0644\u062A\u062C\u0627\u0631\u0628 \u0627\u0644\u0639\u0634\u0648\u0627\u0626\u064A\u0629 \u0645\u062B\u0644\u0647\u0627 \u0623\u0648 \u0623\u0641\u0636\u0644\u060C \u0648\u0628\u0639\u062F \u0627\u0644\u062A\u0635\u062D\u064A\u062D \u0644\u0640 ${trials} \u062A\u062C\u0627\u0631\u0628 ${(adjustedPValue * 100).toFixed(1)}% (\u0627\u0644\u062D\u062F ${ACCEPTANCE.maxBenchmarkPValue * 100}%)`
    },
    {
      name: "\u062B\u0628\u0627\u062A \u0627\u0644\u0646\u062A\u064A\u062C\u0629",
      passed: Math.min(validation.stats.expectancyR, test.stats.expectancyR) > 0,
      detail: `\u0627\u0644\u062A\u062D\u0642\u0642 ${validation.stats.expectancyR.toFixed(3)}R\u060C \u0627\u0644\u0627\u062E\u062A\u0628\u0627\u0631 \u0627\u0644\u0646\u0647\u0627\u0626\u064A ${test.stats.expectancyR.toFixed(3)}R`
    },
    {
      name: "\u0627\u0644\u062B\u0628\u0627\u062A \u0639\u0628\u0631 \u0627\u0644\u0632\u0645\u0646 (Walk-Forward)",
      passed: wf.passed,
      detail: `${wf.folds.length} \u0641\u062A\u0631\u0627\u062A \u0645\u062A\u062A\u0627\u0644\u064A\u0629: ${Math.round(wf.positiveShare * 100)}% \u0645\u0646 ${wf.counted} \u0641\u062A\u0631\u0629 \u0641\u064A\u0647\u0627 ${WALK_FORWARD.minFoldTrades} \u0635\u0641\u0642\u0627\u062A \u0623\u0648 \u0623\u0643\u062B\u0631 \u0631\u0627\u0628\u062D\u0629 (\u0627\u0644\u0645\u0637\u0644\u0648\u0628 ${WALK_FORWARD.minPositiveShare * 100}% \u0645\u0646 ${WALK_FORWARD.minCountedFolds} \u0641\u062A\u0631\u0627\u062A \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644)`
    },
    ...sens === null ? [] : [
      {
        name: "\u0627\u0644\u0635\u0645\u0648\u062F \u0623\u0645\u0627\u0645 \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0623\u0631\u0642\u0627\u0645 \xB120%",
        passed: sens.passed,
        detail: sens.worst === null ? "\u063A\u064A\u0631 \u0645\u062A\u0627\u062D: \u0644\u0627 \u0635\u0641\u0642\u0627\u062A" : `${sens.variants.length} \u062A\u062C\u0631\u0628\u0629\u061B \u0627\u0644\u0623\u0633\u0648\u0623 ${sens.worst.key} \xD7 ${sens.worst.factor}: ${sens.worst.expectancyR.toFixed(3)}R`
      }
    ]
  ];
  return {
    paramsVersion: params.version,
    train: train2,
    validation,
    test,
    monteCarloDrawdownPct95: mc.drawdownPct95,
    benchmarkPValue: bench.pValue,
    adjustedPValue,
    trials,
    walkForward: wf,
    sensitivity: sens,
    buyAndHoldPct: buyAndHoldPct(candles, oosRange),
    strategyPct,
    candles: candles.length,
    checks,
    accepted: checks.every((c) => c.passed)
  };
}

// src/data/source.ts
import { z as z3 } from "npm:zod@4.6.7";

// src/data/binance.ts
import { z as z2 } from "npm:zod@4.6.7";
var BINANCE_FUTURES_BASE = "https://fapi.binance.com";
var GOLD_SYMBOL = "XAUUSDT";
var MAX_KLINES_PER_REQUEST = 1500;
var BinanceDataError = class extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
    this.name = "BinanceDataError";
  }
  status;
};
var decimalString = z2.string().regex(/^-?\d+(\.\d+)?$/, "expected a decimal string").transform(Number);
var timestamp = z2.number().int().nonnegative();
var klineRow = z2.tuple(
  [timestamp, decimalString, decimalString, decimalString, decimalString, decimalString, timestamp],
  z2.unknown()
);
var klinesResponse = z2.array(klineRow);
var serverTimeResponse = z2.object({ serverTime: timestamp });
function parseKlines(raw) {
  const parsed = klinesResponse.safeParse(raw);
  if (!parsed.success) {
    throw new BinanceDataError(`Unexpected klines response:
${z2.prettifyError(parsed.error)}`);
  }
  return parsed.data.map(([openTime, open, high, low, close, volume, closeTime]) => ({
    openTime,
    closeTime,
    open,
    high,
    low,
    close,
    volume
  }));
}
async function getJson(fetchFn, url, signal) {
  let res;
  try {
    res = await fetchFn(url, signal ? { signal } : void 0);
  } catch (err) {
    throw new BinanceDataError(
      `Network error: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!res.ok) {
    const hint = res.status === 418 || res.status === 429 ? " (rate limit: wait before retrying)" : res.status === 451 ? " (not available from this location)" : "";
    throw new BinanceDataError(`Binance HTTP ${res.status}${hint}`, res.status);
  }
  return res.json();
}
async function fetchServerTime(fetchFn, base = BINANCE_FUTURES_BASE, signal) {
  const raw = await getJson(fetchFn, `${base}/fapi/v1/time`, signal);
  const parsed = serverTimeResponse.safeParse(raw);
  if (!parsed.success) throw new BinanceDataError("Unexpected server time response");
  return parsed.data.serverTime;
}
async function fetchKlines(fetchFn, req) {
  const limit = req.limit ?? 500;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_KLINES_PER_REQUEST) {
    throw new RangeError(`limit must be 1..${MAX_KLINES_PER_REQUEST}`);
  }
  const params = new URLSearchParams({
    symbol: req.symbol ?? GOLD_SYMBOL,
    interval: req.interval,
    limit: String(limit)
  });
  if (req.endTime !== void 0) params.set("endTime", String(req.endTime));
  const url = `${req.base ?? BINANCE_FUTURES_BASE}/fapi/v1/klines?${params.toString()}`;
  return parseKlines(await getJson(fetchFn, url, req.signal));
}
var HISTORY_CONCURRENCY = 4;
async function fetchHistory(fetchFn, req) {
  if (!Number.isInteger(req.total) || req.total < 1) throw new RangeError("total must be >= 1");
  const byOpenTime = /* @__PURE__ */ new Map();
  const firstLimit = Math.min(MAX_KLINES_PER_REQUEST, req.total);
  const first = await fetchKlines(fetchFn, { ...req, limit: firstLimit });
  for (const c of first) byOpenTime.set(c.openTime, c);
  const oldest = first[0];
  if (oldest !== void 0) req.onProgress?.(byOpenTime.size);
  if (oldest === void 0 || first.length < firstLimit) return finish(byOpenTime, req.total);
  const step = (first[1]?.openTime ?? oldest.openTime + 6e4) - oldest.openTime;
  const window = MAX_KLINES_PER_REQUEST * step;
  let nextEnd = oldest.openTime - 1;
  while (byOpenTime.size < req.total) {
    const pages = Math.min(
      HISTORY_CONCURRENCY,
      Math.ceil((req.total - byOpenTime.size) / MAX_KLINES_PER_REQUEST)
    );
    const ends = Array.from({ length: pages }, (_, k) => nextEnd - k * window);
    nextEnd -= pages * window;
    const results = await Promise.all(
      ends.map(
        (endTime) => fetchKlines(fetchFn, { ...req, limit: MAX_KLINES_PER_REQUEST, endTime })
      )
    );
    const before = byOpenTime.size;
    let exhausted = false;
    for (const page of results) {
      for (const c of page) byOpenTime.set(c.openTime, c);
      req.onProgress?.(Math.min(byOpenTime.size, req.total));
      if (page.length < MAX_KLINES_PER_REQUEST) exhausted = true;
    }
    if (exhausted || byOpenTime.size === before) break;
  }
  return finish(byOpenTime, req.total);
}
function finish(byOpenTime, total) {
  return [...byOpenTime.values()].sort((a, b) => a.openTime - b.openTime).slice(-total);
}
var tickerResponse = z2.object({ symbol: z2.string(), price: decimalString, time: timestamp });
var filter = z2.looseObject({ filterType: z2.string() });
var exchangeInfoResponse = z2.object({
  symbols: z2.array(
    z2.looseObject({
      symbol: z2.string(),
      status: z2.string(),
      filters: z2.array(filter)
    })
  )
});
var decimalText = z2.string().regex(/^\d+(\.\d+)?$/);

// src/data/source.ts
function binanceSource(fetchFn) {
  return {
    kind: "binance",
    serverTime: () => fetchServerTime(fetchFn),
    history: (interval, total, onProgress) => fetchHistory(fetchFn, { interval, total, ...onProgress ? { onProgress } : {} }),
    latest: (interval, limit) => fetchKlines(fetchFn, { interval, limit })
  };
}
var row = z3.tuple([z3.number().int(), z3.number(), z3.number(), z3.number(), z3.number(), z3.number()]);
var candlesResponse = z3.object({
  now: z3.number(),
  candles: z3.array(row)
});
var quoteSchema = z3.object({
  symbol: z3.string().min(1).max(32),
  bid: z3.number().positive(),
  ask: z3.number().positive(),
  digits: z3.number().int().min(0).max(8),
  at: z3.number().int().positive()
});
var QUOTE_STALE_MS = 2 * 6e4;

// src/learning/patterns.ts
var DIMENSION_AR = {
  strategy: "\u0627\u0644\u0627\u0633\u062A\u0631\u0627\u062A\u064A\u062C\u064A\u0629",
  side: "\u0627\u0644\u0627\u062A\u062C\u0627\u0647",
  regime: "\u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642",
  session: "\u062C\u0644\u0633\u0629 \u0627\u0644\u062A\u062F\u0627\u0648\u0644"
};
var MIN_SAMPLES = 30;
function sessionOf(utcMs) {
  const h = new Date(utcMs).getUTCHours();
  if (h < 7) return "asia";
  if (h < 13) return "london";
  if (h < 21) return "newyork";
  return "late";
}
var LABELS = {
  trend_pullback: "\u0627\u0631\u062A\u062F\u0627\u062F \u0641\u064A \u0627\u062A\u062C\u0627\u0647 \u0642\u0648\u064A",
  mean_reversion: "\u0627\u0631\u062A\u062F\u0627\u062F \u0645\u0646 Bollinger",
  long: "\u0634\u0631\u0627\u0621",
  short: "\u0628\u064A\u0639",
  strong_uptrend: "\u0627\u062A\u062C\u0627\u0647 \u0635\u0627\u0639\u062F",
  strong_downtrend: "\u0627\u062A\u062C\u0627\u0647 \u0647\u0627\u0628\u0637",
  ranging: "\u0639\u0631\u0636\u064A",
  asia: "\u0622\u0633\u064A\u0627 (00\u201307 UTC)",
  london: "\u0644\u0646\u062F\u0646 (07\u201313 UTC)",
  newyork: "\u0646\u064A\u0648\u064A\u0648\u0631\u0643 (13\u201321 UTC)",
  late: "\u0622\u062E\u0631 \u0627\u0644\u0644\u064A\u0644 (21\u201324 UTC)"
};
function keyOf(o, d) {
  switch (d) {
    case "strategy":
      return o.signal.strategy;
    case "side":
      return o.signal.side;
    case "regime":
      return o.signal.regime;
    case "session":
      return sessionOf(o.signal.issuedAt + 1);
  }
}
function summarize(dimension, key, rs) {
  const n = rs.length;
  const wins = rs.filter((r) => r > 0).length;
  const mean = rs.reduce((s, r) => s + r, 0) / n;
  const sd = n > 1 ? Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1)) : 0;
  const half = n > 1 ? 1.96 * sd / Math.sqrt(n) : Number.POSITIVE_INFINITY;
  const ci = [mean - half, mean + half];
  let verdict = "fine";
  if (n < MIN_SAMPLES) verdict = "too_few";
  else if (ci[1] < 0) verdict = "losing";
  else if (mean < 0) verdict = "weak";
  return {
    dimension,
    key,
    label: LABELS[key] ?? key,
    n,
    wins,
    winRateEstimate: (wins + 1) / (n + 2),
    winRateCI: wilson(wins, n),
    meanR: mean,
    meanRCI: ci,
    verdict
  };
}
function groupBy(outcomes, dimension) {
  const buckets = /* @__PURE__ */ new Map();
  for (const o of outcomes) {
    const k = keyOf(o, dimension);
    const list = buckets.get(k) ?? [];
    list.push(o.r);
    buckets.set(k, list);
  }
  return [...buckets.entries()].map(([k, rs]) => summarize(dimension, k, rs)).sort((a, b) => b.n - a.n);
}
function learn(outcomes) {
  const dims = ["strategy", "side", "regime", "session"];
  const groups = dims.flatMap((d) => groupBy(outcomes, d));
  const suggestions = groups.filter((g) => g.verdict === "losing").map((g) => ({
    group: g,
    text: `\u0627\u0642\u062A\u0631\u0627\u062D: \u062A\u062C\u0646\u0651\u0628 \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u062D\u064A\u0646 \u064A\u0643\u0648\u0646 ${DIMENSION_AR[g.dimension]} "${g.label}". \u062E\u0633\u0631\u062A \u0628\u0634\u0643\u0644 \u062B\u0627\u0628\u062A (${g.n} \u0635\u0641\u0642\u0629\u060C \u0645\u062A\u0648\u0633\u0637 ${g.meanR.toFixed(2)}R). \u0642\u0628\u0644 \u0627\u0639\u062A\u0645\u0627\u062F\u0647 \u064A\u062C\u0628 \u0623\u0646 \u064A\u062B\u0628\u062A \u062A\u062D\u0633\u0646\u0627\u064B \u0639\u0644\u0649 \u0628\u064A\u0627\u0646\u0627\u062A \u0644\u0645 \u064A\u064F\u0643\u062A\u0634\u0641 \u0639\u0644\u064A\u0647\u0627\u060C \u0648\u0628\u0645\u0648\u0627\u0641\u0642\u062A\u0643.`
  }));
  return { total: outcomes.length, groups, suggestions };
}

// src/ml/next-candle.ts
var MODEL_VERSION = "1.0.0";
var CONFIDENCE = 0.55;
var MIN_TEST_TRADES = 100;
var TEST_SHARE = 0.3;
var L2 = 1e-3;
var LEARNING_RATE = 0.2;
var EPOCHS = 400;
function allNumbers(v) {
  return v.every((x) => typeof x === "number");
}
function featureRow(f, i) {
  const c = f.candles[i];
  const p1 = f.candles[i - 1];
  const p3 = f.candles[i - 3];
  if (c === void 0 || p1 === void 0 || p3 === void 0) return null;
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
    f.minusDI[i]
  ];
  if (!allNumbers(vals)) return null;
  const [atr2, rsi2, e21, e50, e200, hist, up, lo, adx, pdi, mdi] = vals;
  if (atr2 <= 0 || up <= lo) return null;
  const hour = new Date(c.closeTime + 1).getUTCHours() + new Date(c.closeTime + 1).getUTCMinutes() / 60;
  const angle = 2 * Math.PI * hour / 24;
  return [
    rsi2 / 100 - 0.5,
    (c.close - e21) / atr2,
    (e21 - e50) / atr2,
    (e50 - e200) / atr2,
    hist / atr2,
    (c.close - c.open) / atr2,
    (c.close - p1.close) / atr2,
    (c.close - p3.close) / atr2,
    (c.close - lo) / (up - lo) - 0.5,
    adx / 100,
    (pdi - mdi) / 100,
    (c.high - Math.max(c.open, c.close)) / atr2,
    (Math.min(c.open, c.close) - c.low) / atr2,
    Math.sin(angle),
    Math.cos(angle)
  ];
}
function buildDataset(f) {
  const index = [];
  const x = [];
  const y = [];
  const move = [];
  for (let i = 0; i + 1 < f.candles.length; i++) {
    const row2 = featureRow(f, i);
    const next = f.candles[i + 1];
    if (row2 === null || next === void 0) continue;
    index.push(i);
    x.push(row2);
    const m = next.close - next.open;
    y.push(m > 0 ? 1 : 0);
    move.push(m);
  }
  return { index, x, y, move };
}
var sigmoid = (z4) => 1 / (1 + Math.exp(-z4));
function train(x, y) {
  const n = x.length;
  if (n === 0 || n !== y.length) throw new RangeError("train: need matching, non-empty x and y");
  const d = x[0].length;
  const mean = new Array(d).fill(0);
  const std = new Array(d).fill(0);
  for (const row2 of x)
    for (let j = 0; j < d; j++) mean[j] = mean[j] + row2[j] / n;
  for (const row2 of x) {
    for (let j = 0; j < d; j++)
      std[j] = std[j] + (row2[j] - mean[j]) ** 2 / n;
  }
  for (let j = 0; j < d; j++) {
    const sd = Math.sqrt(std[j]);
    std[j] = sd > 1e-9 ? sd : 1;
  }
  const z4 = x.map((row2) => row2.map((v, j) => (v - mean[j]) / std[j]));
  const w = new Array(d).fill(0);
  let b = 0;
  for (let e = 0; e < EPOCHS; e++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const row2 = z4[i];
      let s = b;
      for (let j = 0; j < d; j++) s += w[j] * row2[j];
      const err = sigmoid(s) - y[i];
      for (let j = 0; j < d; j++) gw[j] = gw[j] + err * row2[j];
      gb += err;
    }
    for (let j = 0; j < d; j++)
      w[j] = w[j] - LEARNING_RATE * (gw[j] / n + L2 * w[j]);
    b -= LEARNING_RATE * (gb / n);
  }
  return { version: MODEL_VERSION, mean, std, weights: w, bias: b };
}
function predict(m, row2) {
  let s = m.bias;
  for (let j = 0; j < row2.length; j++) {
    s += m.weights[j] * ((row2[j] - m.mean[j]) / m.std[j]);
  }
  return sigmoid(s);
}
function costPerTrade(costs, price) {
  return 2 * costs.slippage + 2 * costs.feeRate * price;
}
function evaluateNextCandle(f, costs, confidence = CONFIDENCE) {
  const ds = buildDataset(f);
  const n = ds.x.length;
  const cut = Math.floor(n * (1 - TEST_SHARE));
  if (cut < 50 || n - cut < 50) throw new RangeError("not enough history to train and test");
  const model = train(ds.x.slice(0, cut), ds.y.slice(0, cut));
  let correct = 0;
  let ups = 0;
  const nets = [];
  let wins = 0;
  const lastPrice = f.candles.at(-1)?.close ?? 0;
  const cost = costPerTrade(costs, lastPrice);
  for (let k = cut; k < n; k++) {
    const p = predict(model, ds.x[k]);
    const y = ds.y[k];
    ups += y;
    if ((p >= 0.5 ? 1 : 0) === y) correct++;
    if (p >= confidence || p <= 1 - confidence) {
      const side = p >= confidence ? 1 : -1;
      const net = side * ds.move[k] - cost;
      nets.push(net);
      if (net > 0) wins++;
    }
  }
  const testRows = n - cut;
  const trades = nets.length;
  const meanNet = trades ? nets.reduce((s, v) => s + v, 0) / trades : 0;
  const sd = trades > 1 ? Math.sqrt(nets.reduce((s, v) => s + (v - meanNet) ** 2, 0) / (trades - 1)) : 0;
  const half = trades > 1 ? 1.96 * sd / Math.sqrt(trades) : Number.POSITIVE_INFINITY;
  const meanNetCI = [meanNet - half, meanNet + half];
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
      accepted: trades >= MIN_TEST_TRADES && meanNetCI[0] > 0
    },
    model: full,
    pUp: lastRow === null ? null : predict(full, lastRow)
  };
}

// server/research.ts
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
Deno.serve(async (req) => {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "server not configured" }, 500);
  const rows = await (await fetch(`${url}/rest/v1/sama_trading_bot_state?id=eq.1&select=cron_secret`, {
    headers: { apikey: key, authorization: `Bearer ${key}` }
  })).json();
  if (req.headers.get("x-cron-secret") !== rows[0]?.cron_secret)
    return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const tf = body.tf ?? "1h";
  const step = INTERVALS[tf];
  const costs = costsFor(DEFAULT_PLATFORM);
  const t0 = Date.now();
  const snap = await loadSnapshot(
    binanceSource((u, i) => fetch(u, i)),
    { now: () => Date.now() },
    PARAMS_V1,
    tf,
    body.total ?? FULL_HISTORY[tf]
  );
  const t1 = Date.now();
  const report = evaluateStrategy(snap.candles, PARAMS_V1, costs, {
    stepMs: step,
    sensitivity: body.sensitivity ?? true
  });
  const trades = [
    ...report.train.result.trades,
    ...report.validation.result.trades,
    ...report.test.result.trades
  ];
  const lessons = learn(trades.map((t) => ({ signal: t.signal, r: t.r })));
  const model = evaluateNextCandle(
    computeFeatures(snap.candles, PARAMS_V1, step),
    costs
  ).evaluation;
  const first = snap.candles[0];
  const last = snap.candles.at(-1);
  const s = (p) => ({
    trades: p.stats.trades,
    winRate: p.stats.winRate,
    expectancyR: p.stats.expectancyR,
    profitFactor: p.stats.profitFactor,
    totalR: p.stats.totalR,
    maxDdPct: p.stats.maxDrawdownPct,
    streak: p.stats.longestLosingStreak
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
      (g) => `${g.dimension}/${g.key} n=${g.n} win=${g.winRateEstimate.toFixed(3)} meanR=${g.meanR.toFixed(3)} ci=[${g.meanRCI[0].toFixed(2)},${g.meanRCI[1].toFixed(2)}] ${g.verdict}`
    ),
    hours: (() => {
      const by = /* @__PURE__ */ new Map();
      for (const t of trades) {
        const h = new Date(t.signal.issuedAt + 1).getUTCHours();
        by.set(h, [...by.get(h) ?? [], t.r]);
      }
      return [...by.entries()].sort((a, b) => a[0] - b[0]).map(
        ([h, rs]) => `${h}:${rs.length}/${(rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(2)}`
      );
    })(),
    model: {
      acc: model.accuracy,
      base: model.baseline,
      trades: model.trades,
      meanNet: model.meanNet,
      ci: model.meanNetCI,
      accepted: model.accepted
    },
    ms: { fetch: t1 - t0, compute: Date.now() - t1 }
  });
});
