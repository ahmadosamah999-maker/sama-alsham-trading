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

// src/analysis/levels.ts
function swingLevels(pivots, atrValue, now, opts = {}) {
  if (pivots.length === 0 || !(atrValue > 0)) return [];
  const h = (opts.bandwidthAtr ?? 0.5) * atrValue;
  const halfLife = opts.halfLifeMs ?? 7 * 864e5;
  const minStrength = opts.minStrength ?? 0.2;
  const weighted = pivots.map((p) => ({
    price: p.price,
    w: 0.5 ** (Math.max(0, now - p.time) / halfLife)
  }));
  const prices = weighted.map((x) => x.price);
  const lo = Math.min(...prices) - 2 * h;
  const hi = Math.max(...prices) + 2 * h;
  const step = h / 10;
  const density = (x) => weighted.reduce((s, p) => s + p.w * Math.exp(-((x - p.price) ** 2) / (2 * h * h)), 0);
  const grid = [];
  for (let x = lo; x <= hi; x += step) grid.push([x, density(x)]);
  const peaks = [];
  for (let i = 1; i < grid.length - 1; i++) {
    const [x, d] = grid[i];
    if (d > grid[i - 1][1] && d >= grid[i + 1][1])
      peaks.push([x, d]);
  }
  const max = Math.max(...peaks.map(([, d]) => d));
  return peaks.map(([x, d]) => ({
    price: x,
    strength: d / max,
    touches: prices.filter((p) => Math.abs(p - x) <= h).length,
    source: "swings"
  })).filter((l) => l.strength >= minStrength).sort((a, b) => a.price - b.price);
}
function previousDayLevels(daily, now) {
  const closed = daily.filter((c) => c.closeTime < now);
  const d = closed.at(-1);
  if (!d) return [];
  return [
    { price: d.high, strength: 0.8, touches: 1, source: "prev_day_high" },
    { price: d.low, strength: 0.8, touches: 1, source: "prev_day_low" }
  ];
}
function roundLevels(price, step = 50) {
  const below = Math.floor(price / step) * step;
  return [below, below + step].map((p) => ({
    price: p,
    strength: 0.5,
    touches: 0,
    source: "round"
  }));
}
var LEVEL_SOURCE_AR = {
  swings: "\u0642\u0645\u0645 \u0648\u0642\u064A\u0639\u0627\u0646",
  prev_day_high: "\u0642\u0645\u0629 \u0623\u0645\u0633",
  prev_day_low: "\u0642\u0627\u0639 \u0623\u0645\u0633",
  round: "\u0631\u0642\u0645 \u0645\u0633\u062A\u062F\u064A\u0631"
};
function nearestLevels(levels, price, mergeWithin, n = 2) {
  const sorted = [...levels].sort((a, b) => a.price - b.price);
  const merged = [];
  for (const l of sorted) {
    const prev = merged.at(-1);
    if (prev && l.price - prev.price <= mergeWithin) {
      const keep = l.strength > prev.strength ? l : prev;
      merged[merged.length - 1] = {
        ...keep,
        strength: Math.min(1, Math.max(l.strength, prev.strength) + 0.1),
        touches: l.touches + prev.touches
      };
    } else merged.push(l);
  }
  return {
    above: merged.filter((l) => l.price > price).slice(0, n),
    below: merged.filter((l) => l.price <= price).reverse().slice(0, n)
  };
}
var stars = (strength) => strength >= 0.75 ? "\u2605\u2605\u2605" : strength >= 0.45 ? "\u2605\u2605" : "\u2605";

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
function upcomingEvents(now, days, events = EVENTS) {
  return events.filter((e) => e.at >= now - NEWS_WINDOW.afterMs && e.at <= now + days * 864e5);
}

// src/analysis/zigzag.ts
var ZIGZAG_K = 2;
function zigzag(candles, k = ZIGZAG_K) {
  if (!(k > 0)) throw new RangeError("k must be > 0");
  const a = atr(candles, 14);
  const pivots = [];
  let dir = null;
  let extIndex = -1;
  let ext = 0;
  let anchor = Number.NaN;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const t = a[i];
    if (t == null) continue;
    const threshold = k * t;
    if (dir === null) {
      if (Number.isNaN(anchor)) {
        anchor = c.close;
        continue;
      }
      if (c.high - anchor >= threshold) {
        dir = "up";
        ext = c.high;
        extIndex = i;
      } else if (anchor - c.low >= threshold) {
        dir = "down";
        ext = c.low;
        extIndex = i;
      }
      continue;
    }
    if (dir === "up") {
      if (c.high > ext) {
        ext = c.high;
        extIndex = i;
      } else if (ext - c.low >= threshold) {
        pivots.push(pivot("high", extIndex, ext, candles, i));
        dir = "down";
        ext = c.low;
        extIndex = i;
      }
    } else if (c.low < ext) {
      ext = c.low;
      extIndex = i;
    } else if (c.high - ext >= threshold) {
      pivots.push(pivot("low", extIndex, ext, candles, i));
      dir = "up";
      ext = c.high;
      extIndex = i;
    }
  }
  return pivots;
}
function pivot(kind, index, price, candles, confirmedAt) {
  return { kind, index, price, time: candles[index].openTime, confirmedAt };
}
var knownAt = (pivots, i) => pivots.filter((p) => p.confirmedAt <= i);
function structureOf(pivots) {
  const highs = pivots.filter((p) => p.kind === "high").slice(-2);
  const lows = pivots.filter((p) => p.kind === "low").slice(-2);
  const lastHigh = highs.at(-1) ?? null;
  const lastLow = lows.at(-1) ?? null;
  const [h1, h2] = highs;
  const [l1, l2] = lows;
  if (!h1 || !h2 || !l1 || !l2) {
    return { structure: "range", lastHigh, lastLow, label: "\u0644\u0627 \u064A\u0648\u062C\u062F \u0647\u064A\u0643\u0644 \u0648\u0627\u0636\u062D \u0628\u0639\u062F" };
  }
  const hh = h2.price > h1.price;
  const hl = l2.price > l1.price;
  if (hh && hl) return { structure: "uptrend", lastHigh, lastLow, label: "\u0642\u0645\u0645 \u0648\u0642\u064A\u0639\u0627\u0646 \u0623\u0639\u0644\u0649 (\u0635\u0627\u0639\u062F)" };
  if (!hh && !hl)
    return { structure: "downtrend", lastHigh, lastLow, label: "\u0642\u0645\u0645 \u0648\u0642\u064A\u0639\u0627\u0646 \u0623\u062F\u0646\u0649 (\u0647\u0627\u0628\u0637)" };
  return {
    structure: "range",
    lastHigh,
    lastLow,
    label: hh ? "\u0642\u0645\u0629 \u0623\u0639\u0644\u0649 \u0648\u0642\u0627\u0639 \u0623\u062F\u0646\u0649 (\u062A\u0648\u0633\u0639)" : "\u0642\u0645\u0629 \u0623\u062F\u0646\u0649 \u0648\u0642\u0627\u0639 \u0623\u0639\u0644\u0649 (\u0627\u0646\u0636\u063A\u0627\u0637)"
  };
}

// src/analysis/market-report.ts
var CONTEXT_TFS = ["5m", "15m", "1h", "4h", "1d"];
var WEIGHT = { "5m": 1, "15m": 2, "1h": 3, "4h": 4, "1d": 5 };
function trendOf(tf, candles) {
  const n = candles.length;
  if (n < 60) return null;
  const closes = candles.map((c2) => c2.close);
  const e21 = ema(closes, 21);
  const e50 = ema(closes, 50);
  const adx = dmi(candles, 14, 14).adx[n - 1];
  const vol = atr(candles, 14)[n - 1];
  const f = e21[n - 1];
  const s = e50[n - 1];
  const sPrev = e50[n - 6];
  const c = closes[n - 1];
  const minSlope = 0.1 * vol;
  let trend = "range";
  if (c > s && f > s && s - sPrev > minSlope) trend = "up";
  else if (c < s && f < s && sPrev - s > minSlope) trend = "down";
  return { tf, trend, strong: adx >= 25, adx };
}
function sessionAt(utcMs) {
  const h = new Date(utcMs).getUTCHours();
  if (h < 7) return "asia";
  if (h < 13) return "london";
  if (h < 16) return "overlap";
  if (h < 21) return "newyork";
  return "late";
}
var SESSION_AR = {
  asia: "\u0622\u0633\u064A\u0627 (\u0633\u064A\u0648\u0644\u0629 \u0623\u0642\u0644)",
  london: "\u0644\u0646\u062F\u0646",
  overlap: "\u062A\u062F\u0627\u062E\u0644 \u0644\u0646\u062F\u0646 \u0648\u0646\u064A\u0648\u064A\u0648\u0631\u0643 (\u0623\u0639\u0644\u0649 \u0633\u064A\u0648\u0644\u0629)",
  newyork: "\u0646\u064A\u0648\u064A\u0648\u0631\u0643",
  late: "\u0622\u062E\u0631 \u0627\u0644\u0644\u064A\u0644 (\u0633\u064A\u0648\u0644\u0629 \u0636\u0639\u064A\u0641\u0629)"
};
function marketReport(tf, set, now) {
  const own = set[tf];
  if (!own || own.length < 120) return null;
  const n = own.length;
  const last = own[n - 1];
  const a = atr(own, 14);
  const atrNow = a[n - 1];
  const pct = trailingPercentile(a, 100)[n - 1];
  const trends = CONTEXT_TFS.flatMap((t) => {
    const c = set[t];
    const tr = c ? trendOf(t, c) : null;
    return tr ? [tr] : [];
  });
  const totalW = trends.reduce((s, t) => s + WEIGHT[t.tf], 0);
  const bias = Math.round(
    100 * trends.reduce(
      (s, t) => s + WEIGHT[t.tf] * (t.trend === "up" ? 1 : t.trend === "down" ? -1 : 0) * (t.strong ? 1 : 0.6),
      0
    ) / totalW
  );
  const pivots = knownAt(zigzag(own), n - 1);
  const levelBase = set["1h"] ?? own;
  const levelAtrs = atr(levelBase, 14);
  const levelAtr = levelAtrs[levelBase.length - 1] ?? atrNow;
  const levels = [
    ...swingLevels(knownAt(zigzag(levelBase), levelBase.length - 1), levelAtr, last.closeTime),
    ...previousDayLevels(set["1d"] ?? [], now),
    ...roundLevels(last.close)
  ];
  return {
    tf,
    at: last.closeTime,
    price: last.close,
    atr: atrNow,
    trends,
    bias,
    structure: structureOf(pivots),
    levels: nearestLevels(levels, last.close, levelAtr * 0.3),
    volatility: pct < 0.3 ? "calm" : pct > 0.8 ? "high" : "normal",
    atrPercentile: pct,
    session: sessionAt(last.closeTime + 1),
    events: upcomingEvents(now, 1)
  };
}
function biasLabel(bias) {
  if (bias >= 60) return "\u0645\u064A\u0644 \u0635\u0627\u0639\u062F \u0642\u0648\u064A";
  if (bias >= 20) return "\u0645\u064A\u0644 \u0635\u0627\u0639\u062F";
  if (bias > -20) return "\u0645\u062D\u0627\u064A\u062F";
  if (bias > -60) return "\u0645\u064A\u0644 \u0647\u0627\u0628\u0637";
  return "\u0645\u064A\u0644 \u0647\u0627\u0628\u0637 \u0642\u0648\u064A";
}

// src/data/source.ts
import { z as z2 } from "npm:zod@4.6.7";

// src/data/binance.ts
import { z } from "npm:zod@4.6.7";
var decimalString = z.string().regex(/^-?\d+(\.\d+)?$/, "expected a decimal string").transform(Number);
var timestamp = z.number().int().nonnegative();
var klineRow = z.tuple(
  [timestamp, decimalString, decimalString, decimalString, decimalString, decimalString, timestamp],
  z.unknown()
);
var klinesResponse = z.array(klineRow);
var serverTimeResponse = z.object({ serverTime: timestamp });
var tickerResponse = z.object({ symbol: z.string(), price: decimalString, time: timestamp });
var filter = z.looseObject({ filterType: z.string() });
var exchangeInfoResponse = z.object({
  symbols: z.array(
    z.looseObject({
      symbol: z.string(),
      status: z.string(),
      filters: z.array(filter)
    })
  )
});
var decimalText = z.string().regex(/^\d+(\.\d+)?$/);

// src/data/source.ts
var row = z2.tuple([z2.number().int(), z2.number(), z2.number(), z2.number(), z2.number(), z2.number()]);
var candlesResponse = z2.object({
  now: z2.number(),
  candles: z2.array(row)
});
var BrokerDataError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "BrokerDataError";
  }
};
function rowsToCandles(rows, interval) {
  const step = INTERVALS[interval];
  const byTime = /* @__PURE__ */ new Map();
  for (const r2 of rows) {
    const p = row.safeParse(r2);
    if (!p.success) throw new BrokerDataError("Unexpected broker candle");
    const [t, open, high, low, close, volume] = p.data;
    byTime.set(t, { openTime: t, closeTime: t + step - 1, open, high, low, close, volume });
  }
  return [...byTime.values()].sort((a, b) => a.openTime - b.openTime);
}
var quoteSchema = z2.object({
  symbol: z2.string().min(1).max(32),
  bid: z2.number().positive(),
  ask: z2.number().positive(),
  digits: z2.number().int().min(0).max(8),
  at: z2.number().int().positive()
});
function parseQuote(raw) {
  const p = quoteSchema.safeParse(raw);
  return p.success && p.data.ask >= p.data.bid ? p.data : null;
}
var QUOTE_STALE_MS = 2 * 6e4;
var spreadOf = (q) => q.ask - q.bid;
var tickSizeOf = (q) => (1 / 10 ** q.digits).toFixed(q.digits);
var freshQuote = (q, now) => q !== null && now - q.at <= QUOTE_STALE_MS ? q : null;
var isQuoteFresh = (q, now) => freshQuote(q, now) !== null;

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
var STRATEGY_STATUS = {
  accepted: false,
  checkedAt: "2026-12-14",
  warning: "\u26A0\uFE0F \u0625\u0634\u0627\u0631\u0629 \u062A\u062C\u0631\u064A\u0628\u064A\u0629: \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0644\u0645 \u062A\u062C\u062A\u0632 \u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0627\u0644\u062F\u0633\u062A\u0648\u0631 \u0639\u0644\u0649 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u062D\u0642\u064A\u0642\u064A\u0629. \u0644\u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A (Demo) \u0641\u0642\u0637\u060C \u0644\u0627 \u0628\u0645\u0627\u0644 \u062D\u0642\u064A\u0642\u064A."
};

// src/app/format.ts
var damascus = new Intl.DateTimeFormat("ar-SY-u-nu-latn", {
  timeZone: "Asia/Damascus",
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false
});
var damascusSec = new Intl.DateTimeFormat("ar-SY-u-nu-latn", {
  timeZone: "Asia/Damascus",
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false
});
var dateTimeSec = (ms) => damascusSec.format(new Date(ms));
var clockFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Damascus",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false
});
var r = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
var dateTime = (ms) => damascus.format(new Date(ms));
var shortFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Damascus",
  day: "2-digit",
  month: "2-digit",
  year: "2-digit"
});
var clock = (ms) => `${clockFmt.format(new Date(ms))} \u062F\u0645\u0634\u0642`;
function esc(s) {
  return String(s).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
  );
}
var stampFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Damascus",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});

// src/app/risk-guard.ts
var GUARD = {
  riskFraction: 5e-3,
  /** Stop for the rest of the UTC day after losing this share of the account in one day. */
  dailyLossLimit: 0.03,
  /** Stop until next Monday (UTC) after losing this share in one week. */
  weeklyLossLimit: 0.06,
  /** Stop until the user reviews and resumes, after this fall from the account's peak. */
  maxDrawdown: 0.1,
  /** Mandatory break after this many losses in a row. */
  lossStreak: 3,
  breakMs: 4 * 36e5
};
var DAY = 864e5;
function startOfUtcDay(t) {
  return t - (t % DAY + DAY) % DAY;
}
function startOfUtcWeek(t) {
  const day = startOfUtcDay(t);
  const weekday = (new Date(day).getUTCDay() + 6) % 7;
  return day - weekday * DAY;
}
function closedResults(journal) {
  return journal.filter(
    (e) => e.r !== null && (e.status === "win" || e.status === "loss" || e.status === "expired")
  ).map((e) => ({ at: e.signal.issuedAt + 1, r: e.r })).sort((a, b) => a.at - b.at);
}
function guardStats(journal, now) {
  const results = closedResults(journal);
  const day = startOfUtcDay(now);
  const week = startOfUtcWeek(now);
  let equity = 1;
  let peak = 1;
  let today = 0;
  let thisWeek = 0;
  let streak = 0;
  for (const x of results) {
    const change = GUARD.riskFraction * x.r;
    if (x.at >= day) today += change;
    if (x.at >= week) thisWeek += change;
    equity *= 1 + change;
    peak = Math.max(peak, equity);
    streak = x.r <= 0 ? streak + 1 : 0;
  }
  return {
    todayPct: today,
    weekPct: thisWeek,
    drawdownPct: (peak - equity) / peak,
    lossStreak: streak
  };
}
function guardState(journal, now, resumedAt = 0) {
  const s = guardStats(journal, now);
  const sinceResume = guardStats(
    journal.filter((e) => e.signal.issuedAt + 1 >= resumedAt),
    now
  );
  if (sinceResume.drawdownPct >= GUARD.maxDrawdown) {
    return {
      active: true,
      rule: "drawdown",
      reason: `\u062A\u0631\u0627\u062C\u0639 \u0627\u0644\u062D\u0633\u0627\u0628 ${(sinceResume.drawdownPct * 100).toFixed(1)}% \u0645\u0646 \u0623\u0639\u0644\u0649 \u0642\u064A\u0645\u0629. \u062A\u0648\u0642\u0641 \u0643\u0627\u0645\u0644 \u062D\u062A\u0649 \u062A\u0631\u0627\u062C\u0639 \u0627\u0644\u0623\u062F\u0627\u0621 \u0648\u062A\u0633\u062A\u0623\u0646\u0641 \u064A\u062F\u0648\u064A\u0627\u064B.`,
      until: null
    };
  }
  if (-s.weekPct >= GUARD.weeklyLossLimit) {
    return {
      active: true,
      rule: "weekly",
      reason: `\u062E\u0633\u0627\u0631\u0629 \u0647\u0630\u0627 \u0627\u0644\u0623\u0633\u0628\u0648\u0639 ${(-s.weekPct * 100).toFixed(1)}% (\u0627\u0644\u062D\u062F ${GUARD.weeklyLossLimit * 100}%). \u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u062D\u062A\u0649 \u0627\u0644\u0623\u0633\u0628\u0648\u0639 \u0627\u0644\u0642\u0627\u062F\u0645.`,
      until: startOfUtcWeek(now) + 7 * DAY
    };
  }
  if (-s.todayPct >= GUARD.dailyLossLimit) {
    return {
      active: true,
      rule: "daily",
      reason: `\u062E\u0633\u0627\u0631\u0629 \u0627\u0644\u064A\u0648\u0645 ${(-s.todayPct * 100).toFixed(1)}% (\u0627\u0644\u062D\u062F ${GUARD.dailyLossLimit * 100}%). \u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u062D\u062A\u0649 \u0627\u0644\u063A\u062F.`,
      until: startOfUtcDay(now) + DAY
    };
  }
  if (s.lossStreak >= GUARD.lossStreak) {
    const results = closedResults(journal);
    const lastLoss = results.at(-1)?.at ?? now;
    const until = lastLoss + GUARD.breakMs;
    if (now < until) {
      return {
        active: true,
        rule: "streak",
        reason: `${s.lossStreak} \u062E\u0633\u0627\u0626\u0631 \u0645\u062A\u062A\u0627\u0644\u064A\u0629. \u0627\u0633\u062A\u0631\u0627\u062D\u0629 \u0625\u0644\u0632\u0627\u0645\u064A\u0629 ${GUARD.breakMs / 36e5} \u0633\u0627\u0639\u0627\u062A: \u0628\u0639\u062F \u0627\u0644\u062E\u0633\u0627\u0626\u0631 \u064A\u0645\u064A\u0644 \u0627\u0644\u0645\u062A\u062F\u0627\u0648\u0644 \u0625\u0644\u0649 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 \u0644\u0627\u0633\u062A\u0631\u062F\u0627\u062F \u0645\u0627 \u062E\u0633\u0631\u0647.`,
        until
      };
    }
  }
  return { active: false };
}

// src/server/labels.ts
var TF_AR = {
  "5m": "5 \u062F\u0642\u0627\u0626\u0642",
  "15m": "15 \u062F\u0642\u064A\u0642\u0629",
  "1h": "\u0633\u0627\u0639\u0629"
};
var STRATEGY_AR = {
  trend_pullback: "\u0627\u0631\u062A\u062F\u0627\u062F \u0641\u064A \u0627\u062A\u062C\u0627\u0647 \u0642\u0648\u064A",
  mean_reversion: "\u0627\u0631\u062A\u062F\u0627\u062F \u0645\u0646 \u062D\u062F Bollinger"
};
var STATUS_AR = {
  win: "\u0648\u0635\u0644\u062A \u0627\u0644\u0647\u062F\u0641",
  loss: "\u0636\u0631\u0628\u062A \u0648\u0642\u0641 \u0627\u0644\u062E\u0633\u0627\u0631\u0629",
  expired: "\u0627\u0646\u062A\u0647\u062A \u0645\u062F\u062A\u0647\u0627"
};

// src/server/commands.ts
var HELP = [
  "<b>\u0623\u0648\u0627\u0645\u0631 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645</b>",
  "/status \u2014 \u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646 \u0639\u0644\u0649 \u0643\u0644 \u0641\u0631\u064A\u0645\u060C \u0648\u0644\u0645\u0627\u0630\u0627 \u0644\u0627 \u062A\u0648\u062C\u062F \u0625\u0634\u0627\u0631\u0629",
  "/price \u2014 \u0633\u0639\u0631 \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u0622\u0646 \u0639\u0646\u062F \u0648\u0633\u064A\u0637\u0643\u060C \u0648\u0627\u0644\u0633\u0628\u0631\u064A\u062F",
  "/balance 1000 \u2014 \u0631\u0635\u064A\u062F\u0643 \u0628\u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0644\u062D\u0633\u0627\u0628 \u062D\u062C\u0645 \u0627\u0644\u0644\u0648\u062A (\u0645\u062E\u0627\u0637\u0631\u0629 0.5%)",
  "/help \u2014 \u0647\u0630\u0647 \u0627\u0644\u0642\u0627\u0626\u0645\u0629",
  "",
  "<i>\u0627\u0644\u0623\u0648\u0627\u0645\u0631 \u062A\u063A\u064A\u0651\u0631 \u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0639\u0631\u0636 \u0641\u0642\u0637. \u0627\u0644\u0646\u0638\u0627\u0645 \u0644\u0627 \u064A\u0646\u0641\u0630 \u0635\u0641\u0642\u0627\u062A \u0623\u0628\u062F\u0627\u064B.</i>"
].join("\n");
var TFS = ["5m", "15m", "1h"];
function handleCommand(text, ctx) {
  const s = ctx.state.settings;
  const [rawCmd = "", arg = ""] = text.trim().split(/\s+/);
  const cmd = rawCmd.toLowerCase().replace(/@.*$/, "");
  const keep = (reply) => ({ settings: s, reply });
  switch (cmd) {
    case "/balance": {
      const v = arg.replace(",", ".");
      if (!/^\d+(\.\d+)?$/.test(v) || Number(v) <= 0 || Number(v) > 1e7) {
        return keep("\u0627\u0643\u062A\u0628 \u0631\u0635\u064A\u062F\u0643 \u0628\u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0647\u0643\u0630\u0627: <code>/balance 1000</code>");
      }
      return {
        settings: { ...s, balance: v },
        reply: `\u2705 \u062D\u064F\u0641\u0638 \u0627\u0644\u0631\u0635\u064A\u062F: <b>${v}$</b>
\u0643\u0644 \u0625\u0634\u0627\u0631\u0629 \u0633\u062A\u062D\u0645\u0644 \u062D\u062C\u0645 \u0627\u0644\u0644\u0648\u062A \u0628\u0645\u062E\u0627\u0637\u0631\u0629 0.5% \u0645\u0646 \u0631\u0635\u064A\u062F\u0643.`
      };
    }
    case "/offset":
      return keep("\u0644\u0645 \u064A\u0639\u062F \u0647\u0630\u0627 \u0645\u0637\u0644\u0648\u0628\u0627\u064B: \u0627\u0644\u0623\u0633\u0639\u0627\u0631 \u062A\u0623\u062A\u064A \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 \u0641\u064A MT4 \u0645\u0628\u0627\u0634\u0631\u0629\u060C \u0628\u0644\u0627 \u0641\u0631\u0642.");
    case "/price":
      return keep(priceText(ctx.quote, ctx.now));
    case "/status":
      return keep(statusText(ctx.state, ctx.now, ctx.quote));
    default:
      return keep(HELP);
  }
}
function feedLine(quote, now) {
  if (quote === null) return "\u26A0\uFE0F \u0644\u0645 \u062A\u0635\u0644 \u0623\u064A \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 \u0628\u0639\u062F: \u062B\u0628\u0651\u062A \u0628\u0631\u0646\u0627\u0645\u062C SamaFeed \u0641\u064A MT4.";
  if (!isQuoteFresh(quote, now))
    return `\u26A0\uFE0F \u0622\u062E\u0631 \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 ${esc(dateTime(quote.at))}: \u0627\u0644\u0643\u0645\u0628\u064A\u0648\u062A\u0631 \u0623\u0648 MT4 \u0645\u063A\u0644\u0642.`;
  return `\u{1F7E2} \u0628\u064A\u0627\u0646\u0627\u062A \u0648\u0633\u064A\u0637\u0643 \u062A\u0635\u0644 (${esc(quote.symbol)})`;
}
function priceText(quote, now) {
  const q = freshQuote(quote, now);
  if (!q) return feedLine(quote, now);
  return [
    `<b>${esc(q.symbol)}</b> \u0639\u0646\u062F \u0648\u0633\u064A\u0637\u0643`,
    `\u0628\u064A\u0639 (Bid): <code>${q.bid.toFixed(q.digits)}</code>`,
    `\u0634\u0631\u0627\u0621 (Ask): <code>${q.ask.toFixed(q.digits)}</code>`,
    `\u0627\u0644\u0633\u0628\u0631\u064A\u062F: ${spreadOf(q).toFixed(q.digits)}$`,
    `\u0627\u0644\u0648\u0642\u062A: ${esc(dateTimeSec(q.at))}`
  ].join("\n");
}
function statusText(state, now, quote) {
  const lines = ["<b>\u{1F4CA} \u062D\u0627\u0644\u0629 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 \u0627\u0644\u0622\u0646</b>", feedLine(quote, now), ""];
  for (const tf of TFS) {
    const d = state.decisions[tf];
    if (!d) {
      lines.push(`\u2022 ${TF_AR[tf]}: \u0644\u0645 \u064A\u064F\u062D\u0644\u064E\u0651\u0644 \u0628\u0639\u062F`);
      continue;
    }
    const icon = d.kind === "signal" ? "\u{1F7E2}" : d.kind === "bad_data" ? "\u26A0\uFE0F" : "\u23F3";
    lines.push(
      `${icon} <b>${TF_AR[tf]}</b> (${esc(dateTime(d.at + 1))}): ${esc(d.reason)}`
    );
  }
  const open = state.journal.filter((e) => e.status === "open").length;
  const guard = guardState(state.journal, now);
  const events = upcomingEvents(now, 1);
  lines.push(
    "",
    `\u0635\u0641\u0642\u0627\u062A \u0645\u0641\u062A\u0648\u062D\u0629: ${open} \xB7 \u0625\u0634\u0627\u0631\u0627\u062A \u0645\u0633\u062C\u0644\u0629: ${state.journal.length}`,
    guard.active ? `\u26D4\uFE0F \u0627\u0644\u062D\u0645\u0627\u064A\u0629: ${esc(guard.reason)}` : "\u0627\u0644\u062D\u0645\u0627\u064A\u0629: \u0644\u0627 \u0642\u064A\u0648\u062F.",
    events.length ? `\u062E\u0628\u0631 \u0642\u0648\u064A \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629: ${events.map((e) => esc(e.title)).join("\u060C ")}` : "\u0644\u0627 \u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629.",
    state.settings.balance === null ? "\u0627\u0644\u0631\u0635\u064A\u062F: \u063A\u064A\u0631 \u0645\u0636\u0628\u0648\u0637 (/balance)" : `\u0627\u0644\u0631\u0635\u064A\u062F: ${state.settings.balance}$`
  );
  if (!STRATEGY_STATUS.accepted)
    lines.push("", "<i>\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u062D\u062A\u0649 \u062A\u062C\u062A\u0627\u0632 \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0627\u0644\u062F\u0633\u062A\u0648\u0631.</i>");
  return lines.join("\n");
}
function publicView(state, now, updatedAt, quote) {
  return {
    version: 3,
    updatedAt,
    now,
    quote,
    decisions: state.decisions,
    reports: state.reports,
    lastBar: state.lastBar,
    journal: state.journal.slice(-100).map((e) => ({
      id: e.id,
      side: e.signal.side,
      strategy: e.signal.strategy,
      issuedAt: e.signal.issuedAt,
      expiresAt: e.signal.expiresAt,
      entryZone: e.signal.entryZone,
      stop: e.signal.stop,
      target: e.signal.target,
      status: e.status,
      r: e.r
    }))
  };
}

// src/server/ingest.ts
import { z as z3 } from "npm:zod@4.6.7";
var MAX_BARS_PER_BATCH = 1e3;
var GOLD_SYMBOL = /^(XAU|GOLD)/i;
var MIN_HISTORY_RATIO = 0.2;
var bar = z3.tuple([
  z3.number().int().positive(),
  // open time, UTC seconds
  z3.number().positive(),
  z3.number().positive(),
  z3.number().positive(),
  z3.number().positive(),
  z3.number().nonnegative()
  // tick volume
]);
var payload = z3.object({
  symbol: z3.string().min(1).max(32),
  digits: z3.number().int().min(0).max(8),
  bid: z3.number().positive(),
  ask: z3.number().positive(),
  /** Quote time, UTC seconds. */
  time: z3.number().int().positive(),
  tf: z3.enum(CONTEXT_TFS),
  bars: z3.array(bar).max(MAX_BARS_PER_BATCH)
});
var ALIGNED = ["5m", "15m", "1h"];
function parseIngest(raw, now) {
  const p = payload.safeParse(raw);
  if (!p.success)
    return { ok: false, error: `bad payload: ${p.error.issues[0]?.message ?? "invalid"}` };
  const d = p.data;
  if (!GOLD_SYMBOL.test(d.symbol))
    return {
      ok: false,
      error: `symbol ${d.symbol} is not gold: attach SamaFeed to the XAUUSD chart`
    };
  if (d.ask < d.bid) return { ok: false, error: "ask below bid" };
  const quoteAt = d.time * 1e3;
  if (Math.abs(quoteAt - now) > 10 * 6e4)
    return {
      ok: false,
      error: "quote time is more than 10 minutes from the server clock: check the computer's clock"
    };
  const step = INTERVALS[d.tf];
  const rows = [];
  for (const [t, open, high, low, close, volume] of d.bars) {
    const ms = t * 1e3;
    if (ALIGNED.includes(d.tf) && ms % step !== 0)
      return {
        ok: false,
        error: `${d.tf} bar at ${t} is not on a UTC boundary: broker time offset not whole hours?`
      };
    if (high < Math.max(open, close) || low > Math.min(open, close) || high < low)
      return { ok: false, error: `invalid OHLC at ${t}` };
    if (ms + step > now + 6e4) return { ok: false, error: `bar at ${t} has not closed yet` };
    const ratio = close / d.bid;
    if (ratio < MIN_HISTORY_RATIO || ratio > 1 / MIN_HISTORY_RATIO)
      return { ok: false, error: `bar at ${t} is far from the current price` };
    rows.push({ tf: d.tf, open_time: ms, open, high, low, close, volume });
  }
  return {
    ok: true,
    batch: {
      quote: { symbol: d.symbol, bid: d.bid, ask: d.ask, digits: d.digits, at: quoteAt },
      tf: d.tf,
      rows
    }
  };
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

// src/app/journal.ts
import { z as z4 } from "npm:zod@4.6.7";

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
function positionSize(input) {
  const balance = dec("balance", input.balance);
  const risk = dec("riskFraction", input.riskFraction);
  const entry = dec("entry", input.entry);
  const stop = dec("stop", input.stop);
  const step = dec("quantityStep", input.quantityStep);
  const fee = dec("feeRate", input.feeRate);
  if (balance.lte(0)) throw new RiskInputError("balance must be > 0");
  if (risk.lte(0) || risk.gt(MAX_RISK_FRACTION)) {
    throw new RiskInputError("riskFraction must be > 0 and <= 0.01");
  }
  if (entry.lte(0) || stop.lte(0)) throw new RiskInputError("prices must be > 0");
  if (step.lte(0)) throw new RiskInputError("quantityStep must be > 0");
  if (fee.lt(0) || fee.gte("0.01")) throw new RiskInputError("feeRate must be in [0, 0.01)");
  if (input.side === "long" && !stop.lt(entry)) {
    throw new RiskInputError("long: stop must be below entry");
  }
  if (input.side === "short" && !stop.gt(entry)) {
    throw new RiskInputError("short: stop must be above entry");
  }
  const maxLoss = balance.mul(risk);
  const perUnit = entry.minus(stop).abs().plus(entry.mul(fee)).plus(stop.mul(fee));
  const raw = maxLoss.div(perUnit);
  const quantity = raw.div(step).floor().mul(step);
  return {
    quantity: quantity.toFixed(),
    lossAtStop: quantity.mul(perUnit).toFixed(),
    notional: quantity.mul(entry).toFixed()
  };
}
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
  for (let k = entryIndex; k <= last; k++) {
    const bar2 = candles[k];
    if (bar2 === void 0) return { kind: "unresolved" };
    const hitStop = long ? bar2.low <= signal.stop : bar2.high >= signal.stop;
    const hitTarget = long ? bar2.high >= signal.target : bar2.low <= signal.target;
    let outcome = null;
    let exitPrice = 0;
    if (hitStop) {
      outcome = "loss";
      exitPrice = long ? signal.stop - costs.slippage : signal.stop + costs.slippage;
    } else if (hitTarget) {
      outcome = "win";
      exitPrice = signal.target;
    } else if (k === last) {
      outcome = "expired";
      exitPrice = long ? bar2.close - costs.slippage : bar2.close + costs.slippage;
    }
    if (outcome !== null) {
      const r2 = Number(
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
          exitTime: bar2.closeTime,
          exitPrice,
          outcome,
          r: r2
        }
      };
    }
  }
  return { kind: "unresolved" };
}

// src/app/journal.ts
function signalStep(s) {
  return s.expiresAt - s.issuedAt - 1;
}
function entryId(s) {
  const step = signalStep(s);
  const tf = step === 36e5 ? "" : `:${step / 6e4}m`;
  return `${s.issuedAt}:${s.strategy}:${s.side}${tf}`;
}
function addSignal(journal, signal, seenAt, costs) {
  const id = entryId(signal);
  if (journal.some((e) => e.id === id)) return [...journal];
  const entry = { id, signal, seenAt, status: "open", r: null, note: "" };
  return [...journal, costs ? { ...entry, costs } : entry];
}
function settle(journal, candles, params, costs, stepMs = 36e5) {
  const indexByOpen = /* @__PURE__ */ new Map();
  for (const [i, c] of candles.entries()) indexByOpen.set(c.openTime, i);
  return journal.map((e) => {
    if (e.status !== "open" || signalStep(e.signal) !== stepMs) return e;
    const idx = indexByOpen.get(e.signal.issuedAt + 1 - stepMs);
    if (idx === void 0) return e;
    const res = resolveSignal(
      candles,
      { ...e.signal, index: idx },
      e.costs ?? costs,
      params.maxBarsInTrade
    );
    if (res.kind === "unresolved") return e;
    if (res.kind === "cancelled") return { ...e, status: "cancelled", note: res.reason };
    const t = res.trade;
    return {
      ...e,
      status: t.outcome,
      r: t.r,
      fill: {
        entryTime: t.entryTime,
        entryPrice: t.entryPrice,
        exitBarOpen: t.exitTime + 1 - stepMs,
        exitTime: t.exitTime,
        exitPrice: t.exitPrice
      }
    };
  });
}
var signalSchema = z4.object({
  strategy: z4.enum(["trend_pullback", "mean_reversion"]),
  strategyVersion: z4.string(),
  side: z4.enum(["long", "short"]),
  index: z4.number().int(),
  issuedAt: z4.number().int(),
  reference: z4.number(),
  entryZone: z4.tuple([z4.number(), z4.number()]),
  stop: z4.number(),
  target: z4.number(),
  rr: z4.number(),
  atr: z4.number(),
  regime: z4.enum([
    "strong_uptrend",
    "strong_downtrend",
    "ranging",
    "high_volatility",
    "unclear",
    "warming_up"
  ]),
  reasons: z4.array(z4.string()),
  expiresAt: z4.number().int()
});
var journalSchema = z4.array(
  z4.object({
    id: z4.string(),
    signal: signalSchema,
    seenAt: z4.number(),
    status: z4.enum(["open", "win", "loss", "expired", "cancelled"]),
    r: z4.number().nullable(),
    note: z4.string(),
    costs: z4.object({ feeRate: z4.number(), slippage: z4.number() }).optional(),
    fill: z4.object({
      entryTime: z4.number(),
      entryPrice: z4.number(),
      exitBarOpen: z4.number(),
      exitTime: z4.number(),
      exitPrice: z4.number()
    }).optional()
  })
);
function parseJournal(text) {
  if (text === null) return [];
  try {
    const parsed = journalSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

// src/app/platform.ts
import Decimal2 from "npm:decimal.js@10.6.0";
import { z as z5 } from "npm:zod@4.6.7";
var OUNCES_PER_LOT = 100;
var OFFSET_MAX_AGE_MS = 24 * 36e5;
var schema = z5.discriminatedUnion("kind", [
  z5.object({
    kind: z5.literal("mt4"),
    spread: z5.number().min(0).max(10),
    offset: z5.number().min(-200).max(200),
    offsetAt: z5.number().int().min(0)
  }),
  z5.object({ kind: z5.literal("binance"), feeRate: z5.number().min(0).max(5e-3) })
]);
function costsFor(p) {
  return p.kind === "mt4" ? { feeRate: 0, slippage: p.spread / 2 } : { feeRate: p.feeRate, slippage: 0.1 };
}
function sizeFor(p, input) {
  if (p.kind === "binance") {
    const r3 = positionSize({
      balance: input.balance,
      riskFraction: input.riskFraction,
      side: input.side,
      entry: String(input.entry),
      stop: String(input.stop),
      quantityStep: input.binanceStep,
      feeRate: String(p.feeRate)
    });
    return { ...r3, lots: null };
  }
  const stop = input.side === "long" ? input.stop - p.spread : input.stop + p.spread;
  if (!(stop > 0)) throw new RiskInputError("stop must stay above zero after the spread");
  const r2 = positionSize({
    balance: input.balance,
    riskFraction: input.riskFraction,
    side: input.side,
    entry: String(input.entry),
    stop: String(stop),
    quantityStep: "1",
    feeRate: "0"
  });
  return { ...r2, lots: new Decimal2(r2.quantity).div(OUNCES_PER_LOT).toFixed(2) };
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
  const bar2 = f.candles[i];
  if (bar2 !== void 0 && isWeekendWindow(bar2.closeTime + 1)) {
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
async function measureClockOffset(source, clock2) {
  const t0 = clock2.now();
  const server = await source.serverTime();
  const t1 = clock2.now();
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
async function loadSnapshot(source, clock2, params, timeframe = "1h", total, onProgress) {
  const offset = await measureClockOffset(source, clock2);
  const raw = await source.history(timeframe, total ?? SOURCES[timeframe].total, onProgress);
  return buildSnapshot(raw, timeframe, params, offset, clock2.now());
}

// src/app/telegram.ts
import { z as z6 } from "npm:zod@4.6.7";
var schema2 = z6.object({
  token: z6.string(),
  chatId: z6.string(),
  enabled: z6.boolean(),
  sent: z6.array(z6.string())
});
var escapeHtml = (t) => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function signalMessage(m) {
  const s = m.signal;
  const side = s.side === "long" ? "\u{1F7E2} \u0634\u0631\u0627\u0621" : "\u{1F534} \u0628\u064A\u0639";
  return [
    `<b>\u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 \xB7 \u0630\u0647\u0628 XAUUSD</b>`,
    `<b>${side}</b> \xB7 \u0641\u0631\u064A\u0645 ${escapeHtml(m.timeframe)}`,
    ...STRATEGY_STATUS.accepted ? [] : [`<b>${escapeHtml(STRATEGY_STATUS.warning)}</b>`],
    `${escapeHtml(m.strategy)}`,
    "",
    `\u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644: <code>${escapeHtml(m.zone[0])} \u2013 ${escapeHtml(m.zone[1])}</code>`,
    `\u0648\u0642\u0641 \u0627\u0644\u062E\u0633\u0627\u0631\u0629: <code>${escapeHtml(m.stop)}</code>`,
    `\u0627\u0644\u0647\u062F\u0641: <code>${escapeHtml(m.target)}</code>`,
    `\u0627\u0644\u0639\u0627\u0626\u062F/\u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629: <code>1:${s.rr.toFixed(2)}</code>`,
    `\u0627\u0644\u0623\u0633\u0639\u0627\u0631: ${escapeHtml(m.platform)}`,
    ...m.size ? [`\u062D\u062C\u0645 \u0627\u0644\u0635\u0641\u0642\u0629: ${escapeHtml(m.size)}`] : [],
    "",
    "<b>\u0627\u0644\u0623\u0633\u0628\u0627\u0628</b>",
    ...s.reasons.map((r2) => `\u2022 ${escapeHtml(r2)}`),
    "",
    `\u0623\u064F\u063A\u0644\u0642\u062A \u0634\u0645\u0639\u0629 \u0627\u0644\u0625\u0634\u0627\u0631\u0629: ${escapeHtml(m.issued)}`,
    ...m.sent ? [`\u0623\u064F\u0631\u0633\u0644\u062A \u0627\u0644\u0631\u0633\u0627\u0644\u0629: ${escapeHtml(m.sent)}`] : [],
    `\u0627\u062F\u062E\u0644 \u0627\u0644\u0622\u0646 \u0628\u0633\u0639\u0631 \u0627\u0644\u0633\u0648\u0642\u060C \u0635\u0627\u0644\u062D\u0629 \u062D\u062A\u0649: ${escapeHtml(m.expires)}`,
    `\u062A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062E\u0627\u0631\u062C \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644.`,
    "",
    "<i>\u062A\u062D\u0644\u064A\u0644 \u0627\u062D\u062A\u0645\u0627\u0644\u064A \u0648\u0644\u064A\u0633 \u0636\u0645\u0627\u0646\u0627\u064B \u0644\u0644\u0631\u0628\u062D. \u062E\u0627\u0637\u0631 \u0628\u0640 0.5% \u0625\u0644\u0649 1% \u0645\u0646 \u0631\u0635\u064A\u062F\u0643 \u0643\u062D\u062F \u0623\u0642\u0635\u0649.</i>"
  ].join("\n");
}
var updates = z6.object({
  ok: z6.literal(true),
  result: z6.array(
    z6.looseObject({ message: z6.looseObject({ chat: z6.object({ id: z6.number() }) }).optional() })
  )
});

// src/core/ticks.ts
import Decimal3 from "npm:decimal.js@10.6.0";
function roundToTick(price, tickSize, direction) {
  const tick = new Decimal3(tickSize);
  if (!tick.isFinite() || tick.lte(0)) throw new RangeError("tickSize must be > 0");
  if (!Number.isFinite(price)) throw new RangeError("price must be finite");
  const steps = new Decimal3(price).div(tick);
  const whole = direction === "down" ? steps.floor() : steps.ceil();
  return whole.mul(tick).toFixed(tick.decimalPlaces());
}
function roundSignalLevels(side, levels, tickSize) {
  const long = side === "long";
  return {
    stop: roundToTick(levels.stop, tickSize, long ? "down" : "up"),
    target: roundToTick(levels.target, tickSize, long ? "down" : "up"),
    zone: [
      roundToTick(levels.zone[0], tickSize, "up"),
      roundToTick(levels.zone[1], tickSize, "down")
    ]
  };
}

// src/server/report.ts
var TF_SHORT = {
  "5m": "5\u062F",
  "15m": "15\u062F",
  "1h": "1\u0633",
  "4h": "4\u0633",
  "1d": "\u064A\u0648\u0645"
};
var TF_TITLE = {
  "5m": "5 \u062F\u0642\u0627\u0626\u0642",
  "15m": "15 \u062F\u0642\u064A\u0642\u0629",
  "1h": "\u0633\u0627\u0639\u0629",
  "4h": "4 \u0633\u0627\u0639\u0627\u062A",
  "1d": "\u064A\u0648\u0645"
};
var arrow = (t) => t.trend === "up" ? "\u25B2" : t.trend === "down" ? "\u25BC" : "\u25C6";
var VOL_AR = { calm: "\u0647\u0627\u062F\u0626", normal: "\u0637\u0628\u064A\u0639\u064A", high: "\u0645\u0631\u062A\u0641\u0639" };
function levelLine(l, price, atr2) {
  const dist = Math.abs(l.price - price);
  return `<code>${l.price.toFixed(2)}</code> ${stars(l.strength)} \xB7 ${LEVEL_SOURCE_AR[l.source]} \xB7 \u064A\u0628\u0639\u062F ${dist.toFixed(2)}$ (${(dist / atr2).toFixed(1)} ATR)`;
}
function reportText(r2, waitingFor) {
  const lines = [
    `<b>\u{1F4CA} \u062A\u062D\u0644\u064A\u0644 \u0627\u0644\u0630\u0647\u0628 \xB7 \u0641\u0631\u064A\u0645 ${TF_TITLE[r2.tf]}</b>`,
    `${esc(dateTimeSec(r2.at + 1))} \xB7 \u0627\u0644\u0633\u0639\u0631 <code>${r2.price.toFixed(2)}</code>`,
    "",
    `<b>${biasLabel(r2.bias)}</b> (${r2.bias >= 0 ? "+" : ""}${r2.bias})`,
    r2.trends.map((t) => `${TF_SHORT[t.tf]} ${arrow(t)}${t.strong ? "" : "\u061F"}`).join("  "),
    `\u0627\u0644\u0647\u064A\u0643\u0644: ${esc(r2.structure.label)}`,
    "",
    "<b>\u0627\u0644\u0645\u0642\u0627\u0648\u0645\u0627\u062A</b>",
    ...r2.levels.above.length ? r2.levels.above.map((l) => `\u2191 ${levelLine(l, r2.price, r2.atr)}`) : ["\u2191 \u0644\u0627 \u0645\u0642\u0627\u0648\u0645\u0629 \u0642\u0631\u064A\u0628\u0629 \u0648\u0627\u0636\u062D\u0629"],
    "<b>\u0627\u0644\u062F\u0639\u0648\u0645</b>",
    ...r2.levels.below.length ? r2.levels.below.map((l) => `\u2193 ${levelLine(l, r2.price, r2.atr)}`) : ["\u2193 \u0644\u0627 \u062F\u0639\u0645 \u0642\u0631\u064A\u0628 \u0648\u0627\u0636\u062D"],
    "",
    `\u0627\u0644\u062A\u0630\u0628\u0630\u0628: ${VOL_AR[r2.volatility]} (ATR ${r2.atr.toFixed(2)}$)`,
    `\u0627\u0644\u062C\u0644\u0633\u0629: ${SESSION_AR[r2.session]}`,
    r2.events.length ? `\u26A0\uFE0F \u062E\u0628\u0631 \u0642\u0648\u064A \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629: ${r2.events.map((e) => `${esc(e.title)} ${esc(dateTime(e.at))}`).join("\u060C ")}` : "\u0644\u0627 \u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629."
  ];
  if (waitingFor) lines.push("", `<b>\u0645\u0627\u0630\u0627 \u0646\u0646\u062A\u0638\u0631:</b> ${esc(waitingFor)}`);
  lines.push("", "<i>\u061F = \u0627\u062A\u062C\u0627\u0647 \u0636\u0639\u064A\u0641 (ADX \u0623\u0642\u0644 \u0645\u0646 25). \u0643\u0644 \u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0645\u0646 \u0634\u0645\u0648\u0639 \u0648\u0633\u064A\u0637\u0643 \u0627\u0644\u0645\u063A\u0644\u0642\u0629.</i>");
  return lines.join("\n");
}

// src/server/runner.ts
var SERVER_TIMEFRAMES = ["5m", "15m", "1h"];
var REPORT_TFS = ["15m", "1h"];
var SERVER_HISTORY = 1500;
var CONTEXT_HISTORY = {
  "5m": 300,
  "15m": 300,
  "1h": 600,
  "4h": 300,
  "1d": 120
};
var CLOSE_GRACE_MS = 5e3;
var FEED_DOWN_MS = 10 * 6e4;
var FALLBACK_SPREAD = 0.35;
var MAX_JOURNAL = 400;
var MAX_SENT = 1e3;
var DAILY_HOUR_UTC = 6;
var WELCOME = [
  "<b>\u2705 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 3.0 \xB7 \u0645\u062D\u0644\u0644 \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u062F\u0627\u0626\u0645</b>",
  "\u064A\u062D\u0644\u0644 \u0634\u0645\u0648\u0639 \u0648\u0633\u064A\u0637\u0643 \u0641\u064A MT4 \u0644\u062D\u0638\u0629 \u0625\u063A\u0644\u0627\u0642\u0647\u0627\u060C \u0639\u0644\u0649 5 \u062F\u0642\u0627\u0626\u0642 \u064815 \u062F\u0642\u064A\u0642\u0629 \u0648\u0633\u0627\u0639\u0629\u060C \u0645\u0639 \u0633\u064A\u0627\u0642 4 \u0633\u0627\u0639\u0627\u062A \u0648\u0627\u0644\u064A\u0648\u0645.",
  "\u064A\u0631\u0633\u0644 \u0647\u0646\u0627: \u0643\u0644 \u0625\u0634\u0627\u0631\u0629 \u0648\u0646\u062A\u064A\u062C\u062A\u0647\u0627 \u0628\u0627\u0644\u062A\u0641\u0635\u064A\u0644\u060C \u0648\u062A\u0642\u0631\u064A\u0631 \u062A\u062D\u0644\u064A\u0644 \u0639\u0646\u062F \u0643\u0644 \u0634\u0645\u0639\u0629 15 \u062F\u0642\u064A\u0642\u0629 \u0648\u0633\u0627\u0639\u0629\u060C \u0648\u062A\u0642\u0631\u064A\u0631\u0627\u064B \u0635\u0628\u0627\u062D\u064A\u0627\u064B.",
  "",
  "\u0627\u0644\u0623\u0648\u0627\u0645\u0631: /status \u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646 \xB7 /price \u0633\u0639\u0631 \u0648\u0633\u064A\u0637\u0643 \xB7 /balance \u0631\u0635\u064A\u062F\u0643 \u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u0644\u0648\u062A \xB7 /help",
  "",
  "<i>\u0645\u0633\u0627\u0639\u062F \u062A\u062D\u0644\u064A\u0644 \u0627\u062D\u062A\u0645\u0627\u0644\u064A\u060C \u0648\u0627\u0644\u0642\u0631\u0627\u0631 \u0644\u0643. \u0627\u0644\u0646\u0638\u0627\u0645 \u0644\u0627 \u064A\u0646\u0641\u0630 \u0635\u0641\u0642\u0627\u062A \u0623\u0628\u062F\u0627\u064B.</i>"
].join("\n");
var EMPTY_SETTINGS = { balance: null };
var EMPTY_STATE = {
  journal: [],
  lastBar: {},
  sent: [],
  lastDaily: "",
  settings: EMPTY_SETTINGS,
  decisions: {},
  reports: {},
  feedDownSince: null
};
var isObject = (v) => typeof v === "object" && v !== null;
function parseSettings(raw) {
  const s = isObject(raw) ? raw : {};
  return { balance: typeof s["balance"] === "string" ? s["balance"] : null };
}
function parseState(raw) {
  if (!isObject(raw)) return EMPTY_STATE;
  const lastBar = {};
  if (isObject(raw["lastBar"])) {
    for (const [k, v] of Object.entries(raw["lastBar"])) if (typeof v === "number") lastBar[k] = v;
  }
  const decisions = {};
  if (isObject(raw["decisions"])) {
    for (const [k, d] of Object.entries(raw["decisions"])) {
      if (isObject(d) && (d["kind"] === "signal" || d["kind"] === "no_trade" || d["kind"] === "bad_data") && typeof d["reason"] === "string" && typeof d["at"] === "number" && typeof d["close"] === "number")
        decisions[k] = { kind: d["kind"], reason: d["reason"], at: d["at"], close: d["close"] };
    }
  }
  const reports = {};
  if (isObject(raw["reports"])) {
    for (const [k, r2] of Object.entries(raw["reports"]))
      if (isObject(r2) && typeof r2["at"] === "number") reports[k] = r2;
  }
  return {
    journal: parseJournal(JSON.stringify(raw["journal"] ?? [])),
    lastBar,
    sent: Array.isArray(raw["sent"]) ? raw["sent"].filter((x) => typeof x === "string") : [],
    lastDaily: typeof raw["lastDaily"] === "string" ? raw["lastDaily"] : "",
    settings: parseSettings(raw["settings"]),
    decisions,
    reports,
    feedDownSince: typeof raw["feedDownSince"] === "number" ? raw["feedDownSince"] : null
  };
}
function lastClosedOpen(now, step) {
  return Math.floor((now - CLOSE_GRACE_MS) / step) * step - step;
}
var tfOfStep = (step) => Object.keys(TF_AR).find((tf) => INTERVALS[tf] === step) ?? null;
var damascusDate = (t) => new Date(t + 3 * 36e5).toISOString().slice(0, 10);
function brokerPlatform(spread) {
  return { kind: "mt4", spread, offset: 0, offsetAt: 0 };
}
function brokerCosts(quote, now) {
  const q = freshQuote(quote, now);
  return costsFor(brokerPlatform(q ? spreadOf(q) : FALLBACK_SPREAD));
}
var spreadAt = (e) => e.costs ? e.costs.slippage * 2 : FALLBACK_SPREAD;
function sizing(e, u) {
  if (u.balance === null) return { error: "\u0623\u0631\u0633\u0644 /balance \u0648\u0631\u0635\u064A\u062F\u0643 \u0644\u0623\u062D\u0633\u0628 \u0644\u0643 \u062D\u062C\u0645 \u0627\u0644\u0644\u0648\u062A." };
  const s = e.signal;
  const entry = s.side === "long" ? s.entryZone[1] : s.entryZone[0];
  try {
    const r2 = sizeFor(brokerPlatform(spreadAt(e)), {
      balance: u.balance,
      riskFraction: "0.005",
      side: s.side,
      entry,
      stop: s.stop,
      binanceStep: "0.001"
    });
    if (r2.lots === null || Number(r2.lots) <= 0)
      return { error: "\u0627\u0644\u0631\u0635\u064A\u062F \u0635\u063A\u064A\u0631 \u062C\u062F\u0627\u064B \u0644\u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u0642\u0629 \u0628\u0645\u062E\u0627\u0637\u0631\u0629 0.5%: \u0644\u0627 \u062A\u062F\u062E\u0644." };
    return { lots: r2.lots, lossAtStop: r2.lossAtStop };
  } catch {
    return { error: "\u062A\u0639\u0630\u0651\u0631 \u062D\u0633\u0627\u0628 \u0627\u0644\u062D\u062C\u0645 \u0644\u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u0642\u0629: \u0644\u0627 \u062A\u062F\u062E\u0644 \u0628\u062D\u062C\u0645 \u0643\u0628\u064A\u0631." };
  }
}
function sizeLine(e, u) {
  const z7 = sizing(e, u);
  return "error" in z7 ? z7.error : `${z7.lots} \u0644\u0648\u062A (\u0645\u062E\u0627\u0637\u0631\u0629 0.5% \u0645\u0646 ${u.balance}$\u060C \u0627\u0644\u062E\u0633\u0627\u0631\u0629 \u0639\u0646\u062F \u0627\u0644\u0648\u0642\u0641 \u2248 ${z7.lossAtStop}$)`;
}
function signalText(e, tickSize, u = EMPTY_SETTINGS, now = 0) {
  const s = e.signal;
  const lv = roundSignalLevels(
    s.side,
    { stop: s.stop, target: s.target, zone: s.entryZone },
    tickSize
  );
  const tf = tfOfStep(signalStep(s));
  return signalMessage({
    signal: s,
    timeframe: tf ? TF_AR[tf] : "",
    strategy: STRATEGY_AR[s.strategy],
    zone: lv.zone,
    stop: lv.stop,
    target: lv.target,
    platform: `\u0633\u0639\u0631 \u0648\u0633\u064A\u0637\u0643 \u0641\u064A MT4 \xB7 \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0648\u0642\u062A \u0627\u0644\u0625\u0634\u0627\u0631\u0629 ${spreadAt(e).toFixed(2)}$`,
    issued: dateTimeSec(s.issuedAt + 1),
    expires: dateTimeSec(s.expiresAt),
    size: sizeLine(e, u),
    sent: dateTimeSec(now)
  });
}
var RESULT_ICON = { win: "\u2705", loss: "\u274C", expired: "\u23F1" };
function resultText(e, u = EMPTY_SETTINGS) {
  const tf = tfOfStep(signalStep(e.signal));
  const tfAr = tf ? TF_AR[tf] : "";
  const side = e.signal.side === "long" ? "\u0627\u0644\u0634\u0631\u0627\u0621" : "\u0627\u0644\u0628\u064A\u0639";
  if (e.status === "cancelled" || e.status === "open") {
    return `\u26AA\uFE0F \u0623\u064F\u0644\u063A\u064A\u062A \u0625\u0634\u0627\u0631\u0629 ${side} \xB7 \u0641\u0631\u064A\u0645 ${tfAr}
\u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062E\u0627\u0631\u062C \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644\u060C \u0641\u0644\u0627 \u062A\u062F\u062E\u0644.`;
  }
  const r2 = e.r ?? 0;
  const lines = [
    `${RESULT_ICON[e.status]} <b>\u0646\u062A\u064A\u062C\u0629 \u0625\u0634\u0627\u0631\u0629 ${side}</b> \xB7 \u0641\u0631\u064A\u0645 ${esc(tfAr)}`,
    `${STATUS_AR[e.status]}: <b>${r2 >= 0 ? "+" : ""}${r2.toFixed(2)}R</b>`
  ];
  const f = e.fill;
  if (f) {
    const minutes = Math.round((f.exitTime + 1 - f.entryTime) / 6e4);
    lines.push(
      "",
      `\u0627\u0644\u062F\u062E\u0648\u0644: <code>${f.entryPrice.toFixed(2)}</code> \xB7 ${esc(dateTimeSec(f.entryTime))}`,
      e.status === "expired" ? `\u0627\u0644\u062E\u0631\u0648\u062C: <code>${f.exitPrice.toFixed(2)}</code> \xB7 ${esc(dateTimeSec(f.exitTime + 1))} (\u0627\u0646\u062A\u0647\u0627\u0621 \u0627\u0644\u0645\u062F\u0629)` : `\u0627\u0644\u062E\u0631\u0648\u062C: <code>${f.exitPrice.toFixed(2)}</code> \xB7 \u062E\u0644\u0627\u0644 \u0627\u0644\u0634\u0645\u0639\u0629 ${esc(clock(f.exitBarOpen))} \u2013 ${esc(clock(f.exitTime + 1))}`,
      `\u0627\u0644\u0645\u062F\u0629: ${minutes} \u062F\u0642\u064A\u0642\u0629`
    );
    const z7 = sizing(e, u);
    if (!("error" in z7)) {
      const dir = e.signal.side === "long" ? 1 : -1;
      const usd = Number(z7.lots) * 100 * (f.exitPrice - f.entryPrice) * dir;
      lines.push(
        `\u0627\u0644\u0646\u062A\u064A\u062C\u0629 \u0628\u062D\u062C\u0645 ${z7.lots} \u0644\u0648\u062A: <b>${usd >= 0 ? "+" : "\u2212"}${Math.abs(usd).toFixed(2)}$</b>`
      );
    }
    lines.push("<i>\u0623\u0633\u0639\u0627\u0631 \u0648\u0633\u064A\u0637\u0643\u060C \u0648\u062A\u0634\u0645\u0644 \u0646\u0635\u0641 \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0639\u0646\u062F \u0627\u0644\u062F\u062E\u0648\u0644 \u0648\u0646\u0635\u0641\u0647 \u0639\u0646\u062F \u0627\u0644\u062E\u0631\u0648\u062C.</i>");
  }
  return lines.join("\n");
}
function dailyReport(state, now, quote) {
  const day = 24 * 36e5;
  const recent = state.journal.filter((e) => e.signal.issuedAt + 1 >= now - day);
  const done = state.journal.filter(
    (e) => e.status !== "open" && e.status !== "cancelled" && e.signal.expiresAt >= now - day
  );
  const sumR = done.reduce((s, e) => s + (e.r ?? 0), 0);
  const events = upcomingEvents(now, 1);
  const guard = guardState(state.journal, now);
  const q = freshQuote(quote, now);
  return [
    "<b>\u2600\uFE0F \u062A\u0642\u0631\u064A\u0631 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 \u0627\u0644\u064A\u0648\u0645\u064A</b>",
    q ? `\u0628\u064A\u0627\u0646\u0627\u062A \u0648\u0633\u064A\u0637\u0643 \u062A\u0635\u0644 \u0627\u0644\u0622\u0646 (${esc(q.symbol)}\u060C \u0633\u0628\u0631\u064A\u062F ${spreadOf(q).toFixed(2)}$).` : "\u26A0\uFE0F \u0644\u0627 \u062A\u0635\u0644 \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 \u0627\u0644\u0622\u0646: \u0634\u063A\u0651\u0644 \u0627\u0644\u0643\u0645\u0628\u064A\u0648\u062A\u0631 \u0648MT4 \u0644\u064A\u0628\u062F\u0623 \u0627\u0644\u062A\u062D\u0644\u064A\u0644.",
    `\u0625\u0634\u0627\u0631\u0627\u062A \u0622\u062E\u0631 24 \u0633\u0627\u0639\u0629: ${recent.length}`,
    `\u0646\u062A\u0627\u0626\u062C \u0645\u063A\u0644\u0642\u0629: ${done.length}${done.length ? ` \xB7 \u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${r(sumR)}` : ""}`,
    events.length ? `\u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u0627\u0644\u064A\u0648\u0645: ${events.map((ev) => `${ev.title} ${dateTime(ev.at)}`).join("\u060C ")}` : "\u0644\u0627 \u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629.",
    guard.active ? `\u26D4\uFE0F \u0627\u0644\u062D\u0645\u0627\u064A\u0629 \u0645\u062A\u0648\u0642\u0641\u0629: ${guard.reason}` : "\u0627\u0644\u062D\u0645\u0627\u064A\u0629: \u0644\u0627 \u0642\u064A\u0648\u062F \u062D\u0627\u0644\u064A\u0627\u064B.",
    "",
    "<i>\u0642\u0644\u0629 \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0637\u0628\u064A\u0639\u064A\u0629: \u0627\u0644\u0646\u0638\u0627\u0645 \u0644\u0627 \u064A\u0631\u0633\u0644 \u0625\u0644\u0627 \u0625\u0630\u0627 \u0627\u062C\u062A\u0645\u0639\u062A \u0643\u0644 \u0627\u0644\u0634\u0631\u0648\u0637.</i>"
  ].join("\n");
}
async function contextSet(source, now) {
  const set = {};
  for (const tf of CONTEXT_TFS) {
    set[tf] = closedCandles(await source.history(tf, CONTEXT_HISTORY[tf]), now);
  }
  return set;
}
async function runOnce(input, deps) {
  const params = deps.params ?? PARAMS_V1;
  const log = [];
  const now = deps.now();
  const quote = deps.quote;
  const costs = brokerCosts(quote, now);
  const tickSize = quote ? tickSizeOf(quote) : "0.01";
  const state = input;
  let journal = [...state.journal];
  const lastBar = { ...state.lastBar };
  const decisions = { ...state.decisions };
  const reports = { ...state.reports };
  const newBars = [];
  const fresh = isQuoteFresh(quote, now);
  for (const tf of fresh ? deps.timeframes ?? SERVER_TIMEFRAMES : []) {
    const step = INTERVALS[tf];
    if ((lastBar[tf] ?? 0) >= lastClosedOpen(now, step)) continue;
    try {
      const snap = await loadSnapshot(deps.source, { now: deps.now }, params, tf, SERVER_HISTORY);
      const lastC = snap.candles.at(-1);
      if (!snap.dataStatus.ok || !lastC) {
        const reason = snap.dataStatus.ok ? "\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0645\u0648\u0639" : snap.dataStatus.reason;
        log.push(`${tf}: ${reason}`);
        decisions[tf] = {
          kind: "bad_data",
          reason,
          at: lastC?.closeTime ?? 0,
          close: lastC?.close ?? 0
        };
        continue;
      }
      if (lastC.openTime < lastClosedOpen(now, step)) {
        log.push(`${tf}: waiting for the newest candle`);
        continue;
      }
      journal = settle(journal, snap.candles, params, costs, step);
      const d = snap.decision;
      decisions[tf] = {
        kind: d.kind,
        reason: d.kind === "signal" ? `${d.signal.side === "long" ? "\u0634\u0631\u0627\u0621" : "\u0628\u064A\u0639"} \xB7 ${STRATEGY_AR[d.signal.strategy]}` : d.reason,
        at: lastC.closeTime,
        close: lastC.close
      };
      if (d.kind === "signal" && !guardState(journal, now).active) {
        journal = addSignal(journal, d.signal, now, costs);
        log.push(`${tf}: signal ${d.signal.side}`);
      }
      lastBar[tf] = lastC.openTime;
      newBars.push(tf);
    } catch (err) {
      log.push(`${tf}: ${String(err)}`);
    }
  }
  const toReport = newBars.filter((tf) => REPORT_TFS.includes(tf));
  if (toReport.length) {
    try {
      const set = await contextSet(deps.source, now);
      for (const tf of toReport) {
        const r2 = marketReport(tf, set, now);
        if (r2) reports[tf] = r2;
      }
    } catch (err) {
      log.push(`report: ${String(err)}`);
    }
  }
  let sent = [...state.sent];
  const deliver = async (key, text) => {
    if (sent.includes(key)) return;
    if (await deps.send(text)) sent.push(key);
    else log.push(`send failed: ${key}`);
  };
  await deliver("welcome:3", WELCOME);
  for (const e of journal) {
    const sigKey = `sig:${e.id}`;
    if (e.status === "open" && e.signal.expiresAt > now)
      await deliver(sigKey, signalText(e, tickSize, state.settings, now));
    if (e.status !== "open" && sent.includes(sigKey))
      await deliver(`res:${e.id}`, resultText(e, state.settings));
  }
  for (const tf of toReport) {
    const r2 = reports[tf];
    if (r2 && r2.at === decisions[tf]?.at) {
      const d = decisions[tf];
      await deliver(`rep:${tf}:${r2.at}`, reportText(r2, d && d.kind !== "signal" ? d.reason : null));
    }
  }
  const guard = guardState(journal, now);
  if (guard.active)
    await deliver(
      `guard:${guard.rule}:${guard.until ?? "manual"}`,
      `\u26D4\uFE0F <b>\u062A\u0648\u0642\u0641 \u0627\u0644\u062D\u0645\u0627\u064A\u0629</b>
${esc(guard.reason)}`
    );
  let feedDownSince = state.feedDownSince;
  if (fresh && feedDownSince !== null) {
    await deliver(
      `feed:up:${feedDownSince}`,
      "\u2705 <b>\u0639\u0627\u062F\u062A \u0628\u064A\u0627\u0646\u0627\u062A \u0648\u0633\u064A\u0637\u0643</b>\n\u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u0648\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u064A\u0639\u0645\u0644\u0627\u0646 \u0645\u0646 \u062C\u062F\u064A\u062F."
    );
    feedDownSince = null;
  } else if (!fresh && feedDownSince === null && quote !== null && now - quote.at > FEED_DOWN_MS && !isWeekendWindow(now)) {
    feedDownSince = quote.at;
    await deliver(
      `feed:down:${quote.at}`,
      `\u26A0\uFE0F <b>\u062A\u0648\u0642\u0641\u062A \u0628\u064A\u0627\u0646\u0627\u062A \u0648\u0633\u064A\u0637\u0643</b> \u0645\u0646\u0630 ${esc(clock(quote.at))}
\u0647\u0644 \u0623\u064F\u063A\u0644\u0642 \u0627\u0644\u0643\u0645\u0628\u064A\u0648\u062A\u0631 \u0623\u0648 MT4\u061F \u0644\u0627 \u062A\u062D\u0644\u064A\u0644 \u0648\u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u062D\u062A\u0649 \u062A\u0639\u0648\u062F.`
    );
  }
  let lastDaily = state.lastDaily;
  const today = damascusDate(now);
  if (lastDaily !== today && new Date(now).getUTCHours() >= DAILY_HOUR_UTC) {
    if (await deps.send(dailyReport({ ...state, journal }, now, quote))) lastDaily = today;
  }
  if (sent.length > MAX_SENT) sent = sent.slice(-MAX_SENT);
  return {
    state: {
      ...state,
      journal: journal.slice(-MAX_JOURNAL),
      lastBar,
      sent,
      lastDaily,
      decisions,
      reports,
      feedDownSince
    },
    log
  };
}

// server/edge.ts
var CORS = { "access-control-allow-origin": "*", "cache-control": "no-store" };
var json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", ...CORS }
});
var PAGE = 1e3;
var MAX_PUBLIC_CANDLES = 2e4;
var LEASE_MS = 5e4;
Deno.serve(async (req) => {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "server not configured" }, 500);
  const headers = {
    apikey: key,
    authorization: `Bearer ${key}`,
    "content-type": "application/json"
  };
  const rest = (path, init = {}) => fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers ?? {} } });
  const patchState = (body, filter2 = "") => rest(`sama_trading_bot_state?id=eq.1${filter2}`, {
    method: "PATCH",
    headers: { prefer: "return=representation" },
    body: JSON.stringify(body)
  });
  const readCandles = async (tf, limit) => {
    const rows2 = [];
    for (let offset = 0; offset < limit; offset += PAGE) {
      const n = Math.min(PAGE, limit - offset);
      const res = await rest(
        `sama_candles?tf=eq.${tf}&select=open_time,open,high,low,close,volume&order=open_time.desc&limit=${n}&offset=${offset}`
      );
      const page = await res.json();
      for (const r2 of page)
        rows2.push([
          r2["open_time"],
          r2["open"],
          r2["high"],
          r2["low"],
          r2["close"],
          r2["volume"]
        ]);
      if (page.length < n) break;
    }
    return rowsToCandles(rows2, tf);
  };
  const source = {
    kind: "broker",
    serverTime: async () => Date.now(),
    history: (tf, total) => readCandles(tf, total),
    latest: (tf, n) => readCandles(tf, n)
  };
  const u = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method === "GET") {
    const tf = u.searchParams.get("candles");
    if (tf !== null) {
      if (!CONTEXT_TFS.includes(tf))
        return json({ error: "unknown timeframe" }, 400);
      const limit = Math.max(
        1,
        Math.min(MAX_PUBLIC_CANDLES, Number(u.searchParams.get("limit")) || 500)
      );
      const candles = await readCandles(tf, limit);
      return json({
        now: Date.now(),
        candles: candles.map((c) => [c.openTime, c.open, c.high, c.low, c.close, c.volume])
      });
    }
    const pub = await (await rest("sama_trading_bot_state?id=eq.1&select=state,broker,updated_at")).json();
    const r2 = pub[0];
    if (!r2) return json({ error: "state row missing" }, 500);
    return json(publicView(parseState(r2.state), Date.now(), r2.updated_at, parseQuote(r2.broker)));
  }
  const rows = await (await rest(
    "sama_trading_bot_state?id=eq.1&select=state,chat_id,cron_secret,bot_token,settings,ingest_key,broker,updated_at"
  )).json();
  const row2 = rows[0];
  if (!row2) return json({ error: "state row missing" }, 500);
  const fromEa = u.searchParams.has("ingest") && req.headers.get("x-sama-key") === row2.ingest_key;
  const fromTelegram = req.headers.get("x-telegram-bot-api-secret-token") === row2.cron_secret;
  const fromCron = req.headers.get("x-cron-secret") === row2.cron_secret;
  if (!fromEa && !fromTelegram && !fromCron) return json({ error: "unauthorized" }, 401);
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || row2.bot_token;
  const send = async (text) => {
    if (!token) return false;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: row2.chat_id,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true
        })
      });
      return (await res.json()).ok === true;
    } catch {
      return false;
    }
  };
  const settings = parseSettings(row2.settings);
  let quote = parseQuote(row2.broker);
  if (fromTelegram) {
    const update = await req.json().catch(() => ({}));
    if (String(update.message?.chat?.id ?? "") !== row2.chat_id) return json({ ok: true });
    const out = handleCommand(update.message?.text ?? "", {
      state: { ...parseState(row2.state), settings },
      now: Date.now(),
      quote
    });
    await send(out.reply);
    if (out.settings !== settings)
      await rest("sama_trading_bot_state?id=eq.1", {
        method: "PATCH",
        body: JSON.stringify({ settings: out.settings })
      });
    return json({ ok: true });
  }
  let stored = 0;
  if (fromEa) {
    const parsed = parseIngest(await req.json().catch(() => null), Date.now());
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const { batch } = parsed;
    if (batch.rows.length) {
      const res = await rest("sama_candles?on_conflict=tf,open_time", {
        method: "POST",
        headers: { prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(batch.rows)
      });
      if (!res.ok) return json({ ok: false, error: `store failed: ${res.status}` }, 500);
      stored = batch.rows.length;
    }
    if (quote === null || batch.quote.at >= quote.at) {
      quote = batch.quote;
      await rest("sama_trading_bot_state?id=eq.1", {
        method: "PATCH",
        body: JSON.stringify({ broker: quote })
      });
    }
    if (!stored) return json({ ok: true, stored });
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const lease = await patchState(
    { lease_until: new Date(Date.now() + LEASE_MS).toISOString() },
    `&or=(lease_until.is.null,lease_until.lt.${encodeURIComponent(nowIso)})`
  );
  if ((await lease.json()).length === 0)
    return json({ ok: true, stored, busy: true });
  const result = await runOnce(
    { ...parseState(row2.state), settings },
    { source, quote, now: () => Date.now(), send }
  );
  await patchState({
    state: result.state,
    last_log: result.log,
    updated_at: (/* @__PURE__ */ new Date()).toISOString(),
    lease_until: null
  });
  return json({ ok: true, stored, log: result.log });
});
