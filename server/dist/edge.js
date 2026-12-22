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
  const f2 = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => {
    const a = f2[i];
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
    const mean2 = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = at(closes, j) - mean2;
      sq += d * d;
    }
    const dev = Math.sqrt(sq / period) * multiplier;
    middle[i] = mean2;
    upper[i] = mean2 + dev;
    lower[i] = mean2 - dev;
    width[i] = mean2 === 0 ? null : 2 * dev / mean2;
  }
  return { middle, upper, lower, width };
}

// src/analysis/day.ts
var DAY_TFS = ["5m", "15m", "30m", "1h"];
var DAY_MS = 864e5;
function dayStartOf(daily, now) {
  const last = daily.at(-1);
  if (last && now - (last.closeTime + 1) < DAY_MS) return last.closeTime + 1;
  return now - now % DAY_MS;
}
function to30m(c15) {
  const out = [];
  const parts = [];
  const step = 30 * 6e4;
  for (const c of c15) {
    const start = c.openTime - c.openTime % step;
    const cur = out.at(-1);
    if (cur && cur.openTime === start) {
      out[out.length - 1] = {
        ...cur,
        high: Math.max(cur.high, c.high),
        low: Math.min(cur.low, c.low),
        close: c.close,
        closeTime: start + step - 1,
        volume: cur.volume + c.volume
      };
      parts[parts.length - 1] = parts.at(-1) + 1;
    } else {
      out.push({ ...c, openTime: start, closeTime: start + step - 1 });
      parts.push(1);
    }
  }
  return out.filter((_, k) => parts[k] === 2);
}
function dirOf(today, range2) {
  const xs = today.slice(-12);
  if (xs.length < 3 || !(range2 > 0)) return "flat";
  const n = xs.length;
  const mx = (n - 1) / 2;
  const my = xs.reduce((s, c) => s + c.close, 0) / n;
  let num2 = 0;
  let den = 0;
  xs.forEach((c, k) => {
    num2 += (k - mx) * (c.close - my);
    den += (k - mx) ** 2;
  });
  const move = num2 / den * (n - 1);
  return move > 0.2 * range2 ? "up" : move < -0.2 * range2 ? "down" : "flat";
}
function reading(tf, all, dayStart, range2) {
  const n = all.length;
  const closes = all.map((c) => c.close);
  const last = closes[n - 1];
  const pick = (xs) => n ? xs[n - 1] ?? null : null;
  const e21 = pick(ema(closes, 21));
  const e50 = pick(ema(closes, 50));
  const hist = pick(macd(closes).histogram);
  const bb = bollinger(closes, 20, 2);
  const up = pick(bb.upper);
  const lo = pick(bb.lower);
  return {
    tf,
    dir: dirOf(
      all.filter((c) => c.openTime >= dayStart),
      range2
    ),
    rsi: pick(rsi(closes, 14)),
    macd: hist === null ? "flat" : hist > 0 ? "up" : hist < 0 ? "down" : "flat",
    ema: last === void 0 || e21 === null || e50 === null ? null : last > e21 && last > e50 ? 1 : last < e21 && last < e50 ? -1 : 0,
    adx: pick(dmi(all, 14, 14).adx),
    bb: last === void 0 || up === null || lo === null || up === lo ? null : (last - lo) / (up - lo),
    atr: pick(atr(all, 14))
  };
}
function dayLevels(today, merge) {
  const raw = [];
  const first = today[0];
  if (!first) return [];
  raw.push({ price: first.open, kind: "open" });
  raw.push({ price: Math.max(...today.map((c) => c.high)), kind: "high" });
  raw.push({ price: Math.min(...today.map((c) => c.low)), kind: "low" });
  for (let k = 2; k < today.length - 2; k++) {
    const c = today[k];
    const around = [today[k - 2], today[k - 1], today[k + 1], today[k + 2]];
    if (around.every((x) => x.high < c.high)) raw.push({ price: c.high, kind: "swing" });
    if (around.every((x) => x.low > c.low)) raw.push({ price: c.low, kind: "swing" });
  }
  raw.sort((a, b) => a.price - b.price);
  const out = [];
  for (const l of raw) {
    const prev = out.at(-1);
    if (prev && l.price - prev.price < merge) {
      if (prev.kind === "swing" && l.kind !== "swing") out[out.length - 1] = l;
    } else out.push(l);
  }
  return out;
}
function dayReport(x) {
  const dayStart = dayStartOf(x.daily, x.now);
  const today = x.c5.filter((c) => c.openTime >= dayStart);
  const first = today[0];
  const last = today.at(-1);
  if (!first || !last || today.length < 6) return null;
  let high = first.high;
  let highAt = first.openTime;
  let low = first.low;
  let lowAt = first.openTime;
  for (const c of today) {
    if (c.high > high) {
      high = c.high;
      highAt = c.openTime;
    }
    if (c.low < low) {
      low = c.low;
      lowAt = c.openTime;
    }
  }
  const range2 = high - low;
  const price = last.close;
  const sets = {
    "5m": x.c5,
    "15m": x.c15,
    "30m": to30m(x.c15),
    "1h": x.c1h
  };
  const readings = DAY_TFS.map((tf) => reading(tf, sets[tf], dayStart, range2));
  const merge = Math.max(range2 * 0.08, 0.5);
  const levels = dayLevels(today, merge).map((l) => l.price);
  const near = 0.15 * (readings[0]?.atr ?? range2 * 0.1);
  const resistances = levels.filter((p) => p > price + near).slice(0, 3);
  const supports = levels.filter((p) => p < price - near).reverse().slice(0, 3);
  const changePct = (price / first.open - 1) * 100;
  const big = readings.filter((r3) => r3.tf === "30m" || r3.tf === "1h");
  const downs = big.filter((r3) => r3.dir === "down").length;
  const ups = big.filter((r3) => r3.dir === "up").length;
  const bias = price < first.open && downs >= 1 && ups === 0 ? "down" : price > first.open && ups >= 1 && downs === 0 ? "up" : "flat";
  return {
    at: last.closeTime,
    price,
    dayStart,
    open: first.open,
    high,
    highAt,
    low,
    lowAt,
    position: range2 > 0 ? (price - low) / range2 : 0.5,
    changePct,
    readings,
    resistances,
    supports,
    bias
  };
}
function goldenAt(day, today5) {
  const c = today5.at(-1);
  const p = today5.at(-2);
  const a = day.readings.find((r3) => r3.tf === "5m")?.atr;
  if (!c || !p || a == null || !(a > 0)) return null;
  const range2 = c.high - c.low;
  const body2 = Math.abs(c.close - c.open);
  const before = today5.slice(0, -1);
  const prevHigh = Math.max(...before.map((x) => x.high));
  const prevLow = Math.min(...before.map((x) => x.low));
  const bigBias = (d) => day.readings.filter((r3) => (r3.tf === "30m" || r3.tf === "1h") && r3.dir === d).length >= 1;
  if (range2 >= 0.8 * a && Math.abs(c.high - prevHigh) <= 0.3 * a && c.close < prevHigh && c.high - Math.max(c.open, c.close) >= 0.5 * range2 && c.close < c.open)
    return {
      side: "short",
      kind: "reject_high",
      stop: Math.max(c.high, prevHigh) + 0.3 * a,
      label: "\u0631\u0641\u0636 \u062B\u0627\u0646\u064D \u0639\u0646\u062F \u0642\u0645\u0629 \u0627\u0644\u064A\u0648\u0645"
    };
  if (range2 >= 0.8 * a && Math.abs(c.low - prevLow) <= 0.3 * a && c.close > prevLow && Math.min(c.open, c.close) - c.low >= 0.5 * range2 && c.close > c.open)
    return {
      side: "long",
      kind: "reject_low",
      stop: Math.min(c.low, prevLow) - 0.3 * a,
      label: "\u0631\u0641\u0636 \u062B\u0627\u0646\u064D \u0639\u0646\u062F \u0642\u0627\u0639 \u0627\u0644\u064A\u0648\u0645"
    };
  if (body2 >= a && p.close >= day.open && c.close < day.open && bigBias("down"))
    return {
      side: "short",
      kind: "break_open_down",
      stop: c.high + 0.3 * a,
      label: "\u0643\u0633\u0631 \u0627\u0641\u062A\u062A\u0627\u062D \u0627\u0644\u064A\u0648\u0645 \u0644\u0644\u0623\u0633\u0641\u0644"
    };
  if (body2 >= a && p.close <= day.open && c.close > day.open && bigBias("up"))
    return {
      side: "long",
      kind: "break_open_up",
      stop: c.low - 0.3 * a,
      label: "\u0643\u0633\u0631 \u0627\u0641\u062A\u062A\u0627\u062D \u0627\u0644\u064A\u0648\u0645 \u0644\u0644\u0623\u0639\u0644\u0649"
    };
  return null;
}

// src/backtest/stats.ts
function wilson(successes, n, z7 = 1.96) {
  if (!Number.isInteger(n) || n < 0 || successes < 0 || successes > n) {
    throw new RangeError("wilson: need 0 <= successes <= n");
  }
  if (n === 0) return [0, 1];
  const p = successes / n;
  const z22 = z7 * z7;
  const denom = 1 + z22 / n;
  const centre = (p + z22 / (2 * n)) / denom;
  const half = z7 * Math.sqrt(p * (1 - p) / n + z22 / (4 * n * n)) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

// src/analysis/deep-day.ts
var H = 36e5;
var LONDON_NY = 3;
var NEWYORK_NY = 8;
var LATE_NY = 16;
var nyDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});
var nyHourFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  hour: "2-digit"
});
var dayKey = (t) => nyDate.format(new Date(t + 7 * H));
var nyHour = (t) => Number(nyHourFmt.format(new Date(t)));
var inAsia = (t) => {
  const h = nyHour(t);
  return h >= 17 || h < LONDON_NY;
};
function factsOf(key, bars) {
  const asia = bars.filter((c) => inAsia(c.openTime));
  const after = bars.filter((c) => !inAsia(c.openTime));
  const asiaHigh = Math.max(...asia.map((c) => c.high));
  const asiaLow = Math.min(...asia.map((c) => c.low));
  return {
    key,
    open: bars[0].open,
    high: Math.max(...bars.map((c) => c.high)),
    low: Math.min(...bars.map((c) => c.low)),
    close: bars.at(-1).close,
    asiaHigh,
    asiaLow,
    brokeAsiaUp: after.some((c) => c.high > asiaHigh),
    brokeAsiaDown: after.some((c) => c.low < asiaLow)
  };
}
function pastDays(c1h, today) {
  const groups = /* @__PURE__ */ new Map();
  for (const c of c1h) {
    const k = dayKey(c.openTime);
    if (k >= today) continue;
    const g = groups.get(k);
    if (g) g.push(c);
    else groups.set(k, [c]);
  }
  const out = [];
  for (const [k, bars] of groups) {
    if (bars.length >= 18) out.push(factsOf(k, bars));
  }
  return out.sort((a, b) => a.key < b.key ? -1 : 1);
}
var rate = (xs) => ({
  hits: xs.filter(Boolean).length,
  n: xs.length
});
function rateText(r3, yes, no) {
  if (r3.n === 0) return "\u0644\u0627 \u0623\u064A\u0627\u0645 \u0645\u0634\u0627\u0628\u0647\u0629 \u0628\u0639\u062F";
  const pct = Math.round(100 * r3.hits / r3.n);
  const base = `${pct}% \u0645\u0646 ${r3.n} \u064A\u0648\u0645\u0627\u064B`;
  if (r3.n < 30) return `${base} (\u0639\u064A\u0646\u0629 \u0635\u063A\u064A\u0631\u0629: \u0644\u0627 \u062D\u0643\u0645)`;
  if (yes === void 0 || no === void 0) return base;
  const [lo, hi] = wilson(r3.hits, r3.n);
  return lo > 0.5 ? `${base}: ${yes}` : hi < 0.5 ? `${base}: ${no}` : `${base}: \u0644\u0627 \u0623\u0641\u0636\u0644\u064A\u0629 \u0648\u0627\u0636\u062D\u0629`;
}
function deepDay(today5, c1h, now) {
  const last = today5.at(-1);
  const first = today5[0];
  if (!first || !last) return null;
  const key = dayKey(first.openTime);
  const past = pastDays(c1h, key);
  const prev = past.at(-1) ?? null;
  const high = Math.max(...today5.map((c) => c.high));
  const low = Math.min(...today5.map((c) => c.low));
  const price = last.close;
  const range2 = high - low;
  const recent = past.slice(-20);
  const adr = recent.length >= 5 ? recent.reduce((s, d) => s + d.high - d.low, 0) / recent.length : null;
  const asia = today5.filter((c) => inAsia(c.openTime));
  const after = today5.filter((c) => !inAsia(c.openTime));
  const asiaHigh = asia.length ? Math.max(...asia.map((c) => c.high)) : null;
  const asiaLow = asia.length ? Math.min(...asia.map((c) => c.low)) : null;
  const h = nyHour(now);
  const session = inAsia(now) ? "asia" : h < NEWYORK_NY ? "london" : h < LATE_NY ? "newyork" : "late";
  const asiaBreak = asiaHigh !== null && asiaLow !== null && session !== "asia" ? { up: after.some((c) => c.high > asiaHigh), down: after.some((c) => c.low < asiaLow) } : null;
  const brokeUp = past.filter((d) => d.brokeAsiaUp);
  const brokeDown = past.filter((d) => d.brokeAsiaDown);
  const pairs = past.slice(1).map((d, k) => ({ d, y: past[k] }));
  const upPrev = pairs.filter(({ d, y }) => d.high > y.high);
  const downPrev = pairs.filter(({ d, y }) => d.low < y.low);
  const sweep = prev && high > prev.high && price < prev.high ? "up" : prev && low < prev.low && price > prev.low ? "down" : null;
  return {
    price,
    open: first.open,
    high,
    low,
    prevHigh: prev?.high ?? null,
    prevLow: prev?.low ?? null,
    asiaHigh,
    asiaLow,
    used: adr ? range2 / adr : null,
    adr,
    bigger: rate(past.map((d) => d.high - d.low > range2)),
    session,
    asiaBreak,
    asiaUpHeld: rate(brokeUp.map((d) => d.close > d.asiaHigh)),
    asiaDownHeld: rate(brokeDown.map((d) => d.close < d.asiaLow)),
    asiaUpLater: rate(past.map((d) => d.brokeAsiaUp)),
    asiaDownLater: rate(past.map((d) => d.brokeAsiaDown)),
    prevUpHeld: rate(upPrev.map(({ d, y }) => d.close > y.high)),
    prevDownHeld: rate(downPrev.map(({ d, y }) => d.close < y.low)),
    sweep,
    days: past.length
  };
}
var p2 = (x) => x.toFixed(2);
var vs = (price, level, word, f2) => {
  const d = price - level;
  const where = d >= 0 ? f2 ? "\u0641\u0648\u0642\u0647\u0627" : "\u0641\u0648\u0642\u0647" : f2 ? "\u062A\u062D\u062A\u0647\u0627" : "\u062A\u062D\u062A\u0647";
  return `${word} ${p2(level)} (\u0627\u0644\u0633\u0639\u0631 ${where} \u0628\u0640 ${p2(Math.abs(d))}$)`;
};
var HOLD = "\u0627\u0644\u0643\u0633\u0631 \u064A\u0635\u0645\u062F \u063A\u0627\u0644\u0628\u0627\u064B";
var FAIL = "\u0627\u0644\u0643\u0633\u0631 \u064A\u0641\u0634\u0644 \u063A\u0627\u0644\u0628\u0627\u064B \u0648\u064A\u0639\u0648\u062F \u0627\u0644\u0633\u0639\u0631";
var SESSION_AR = {
  asia: "\u0622\u0633\u064A\u0627 (\u0647\u0627\u062F\u0626\u0629 \u0639\u0627\u062F\u0629\u064B)",
  london: "\u0644\u0646\u062F\u0646",
  newyork: "\u0646\u064A\u0648\u064A\u0648\u0631\u0643 (\u0627\u0644\u0623\u0642\u0648\u0649 \u062D\u0631\u0643\u0629 \u0639\u0627\u062F\u0629\u064B)",
  late: "\u0622\u062E\u0631 \u0627\u0644\u064A\u0648\u0645 (\u062A\u0647\u062F\u0623 \u0627\u0644\u062D\u0631\u0643\u0629 \u0639\u0627\u062F\u0629\u064B)"
};
function deepDayLines(d) {
  const lines = ["", "\u{1F5FA} <b>\u062E\u0631\u064A\u0637\u0629 \u0627\u0644\u064A\u0648\u0645</b>"];
  if (d.prevHigh !== null && d.prevLow !== null)
    lines.push(
      `\u2022 ${vs(d.price, d.prevHigh, "\u0642\u0645\u0629 \u0623\u0645\u0633", true)}`,
      `\u2022 ${vs(d.price, d.prevLow, "\u0642\u0627\u0639 \u0623\u0645\u0633", false)}`
    );
  lines.push(`\u2022 ${vs(d.price, d.open, "\u0627\u0641\u062A\u062A\u0627\u062D \u0627\u0644\u064A\u0648\u0645", false)}`);
  if (d.asiaHigh !== null && d.asiaLow !== null)
    lines.push(`\u2022 \u0646\u0637\u0627\u0642 \u0622\u0633\u064A\u0627 ${p2(d.asiaLow)}\u2013${p2(d.asiaHigh)} (${p2(d.asiaHigh - d.asiaLow)}$)`);
  lines.push("", "\u{1F4CF} <b>\u0643\u0645 \u062A\u062D\u0631\u0651\u0643 \u0627\u0644\u064A\u0648\u0645</b>");
  if (d.used !== null && d.adr !== null) {
    const pct = Math.round(d.used * 100);
    lines.push(
      `\u2022 ${p2(d.high - d.low)}$ \u0645\u0646 \u0645\u062A\u0648\u0633\u0637 ${p2(d.adr)}$ \u064A\u0648\u0645\u064A\u0627\u064B: <b>${pct}%</b>${pct >= 80 ? " \u26A0\uFE0F \u0645\u0639\u0638\u0645 \u0627\u0644\u062D\u0631\u0643\u0629 \u0627\u0644\u0645\u0639\u062A\u0627\u062F\u0629 \u062A\u0645\u0651\u062A\u060C \u0641\u0627\u0644\u0645\u0637\u0627\u0631\u062F\u0629 \u0627\u0644\u0622\u0646 \u0623\u062E\u0637\u0631" : ""}`
    );
  }
  lines.push(`\u2022 \u0623\u064A\u0627\u0645 \u062A\u062D\u0631\u0651\u0643 \u0641\u064A\u0647\u0627 \u0627\u0644\u0630\u0647\u0628 \u0623\u0643\u062B\u0631 \u0645\u0645\u0627 \u062A\u062D\u0631\u0651\u0643 \u0627\u0644\u064A\u0648\u0645 \u062D\u062A\u0649 \u0627\u0644\u0622\u0646: ${rateText(d.bigger)}`);
  lines.push("", `\u{1F550} <b>\u0627\u0644\u062C\u0644\u0633\u0629 \u0627\u0644\u0622\u0646: ${SESSION_AR[d.session]}</b>`);
  if (d.session === "asia")
    lines.push(
      `\u2022 \u0628\u0639\u062F \u0622\u0633\u064A\u0627 \u0643\u064F\u0633\u0631\u062A \u0642\u0645\u062A\u0647\u0627 \u0641\u064A ${rateText(d.asiaUpLater)}`,
      `\u2022 \u0648\u0643\u064F\u0633\u0631 \u0642\u0627\u0639\u0647\u0627 \u0641\u064A ${rateText(d.asiaDownLater)}`
    );
  else if (d.asiaBreak) {
    const b = d.asiaBreak;
    if (!b.up && !b.down) lines.push("\u2022 \u0627\u0644\u0633\u0639\u0631 \u0645\u0627 \u0632\u0627\u0644 \u062F\u0627\u062E\u0644 \u0646\u0637\u0627\u0642 \u0622\u0633\u064A\u0627: \u0644\u0627 \u0643\u0633\u0631 \u0628\u0639\u062F.");
    if (b.up)
      lines.push(
        "\u2022 \u{1F7E2} \u0643\u064F\u0633\u0631\u062A \u0642\u0645\u0629 \u0622\u0633\u064A\u0627 \u0627\u0644\u064A\u0648\u0645.",
        `  \u21B3 \u0623\u063A\u0644\u0642 \u0627\u0644\u064A\u0648\u0645 \u0641\u0648\u0642\u0647\u0627 \u0641\u064A ${rateText(d.asiaUpHeld, HOLD, FAIL)}`
      );
    if (b.down)
      lines.push(
        "\u2022 \u{1F534} \u0643\u064F\u0633\u0631 \u0642\u0627\u0639 \u0622\u0633\u064A\u0627 \u0627\u0644\u064A\u0648\u0645.",
        `  \u21B3 \u0623\u063A\u0644\u0642 \u0627\u0644\u064A\u0648\u0645 \u062A\u062D\u062A\u0647 \u0641\u064A ${rateText(d.asiaDownHeld, HOLD, FAIL)}`
      );
  }
  if (d.prevHigh !== null && d.prevLow !== null) {
    const prevHigh = d.prevHigh;
    const prevLow = d.prevLow;
    lines.push("", "\u{1FAA4} <b>\u0642\u0645\u0629 \u0623\u0645\u0633 \u0648\u0642\u0627\u0639\u0647</b>");
    if (d.high > prevHigh)
      lines.push(`\u2022 \u0643\u064F\u0633\u0631\u062A \u0642\u0645\u0629 \u0623\u0645\u0633. \u0623\u063A\u0644\u0642 \u0627\u0644\u064A\u0648\u0645 \u0641\u0648\u0642\u0647\u0627 \u0641\u064A ${rateText(d.prevUpHeld, HOLD, FAIL)}`);
    if (d.low < prevLow)
      lines.push(`\u2022 \u0643\u064F\u0633\u0631 \u0642\u0627\u0639 \u0623\u0645\u0633. \u0623\u063A\u0644\u0642 \u0627\u0644\u064A\u0648\u0645 \u062A\u062D\u062A\u0647 \u0641\u064A ${rateText(d.prevDownHeld, HOLD, FAIL)}`);
    if (d.high <= prevHigh && d.low >= prevLow) lines.push("\u2022 \u0627\u0644\u064A\u0648\u0645 \u062F\u0627\u062E\u0644 \u0646\u0637\u0627\u0642 \u0623\u0645\u0633 \u062D\u062A\u0649 \u0627\u0644\u0622\u0646.");
    if (d.sweep === "up")
      lines.push(
        "\u26A0\uFE0F <b>\u0645\u0635\u064A\u062F\u0629 \u0633\u064A\u0648\u0644\u0629 \u0645\u062D\u062A\u0645\u0644\u0629</b>: \u0643\u064F\u0633\u0631\u062A \u0642\u0645\u0629 \u0623\u0645\u0633 \u062B\u0645 \u0639\u0627\u062F \u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A\u0647\u0627. \u0644\u0627 \u062A\u0634\u062A\u0631\u0650 \u0645\u062A\u0623\u062E\u0631\u0627\u064B \u0642\u0628\u0644 \u0623\u0646 \u064A\u062A\u0623\u0643\u062F \u0627\u0644\u0627\u062A\u062C\u0627\u0647."
      );
    if (d.sweep === "down")
      lines.push(
        "\u26A0\uFE0F <b>\u0645\u0635\u064A\u062F\u0629 \u0633\u064A\u0648\u0644\u0629 \u0645\u062D\u062A\u0645\u0644\u0629</b>: \u0643\u064F\u0633\u0631 \u0642\u0627\u0639 \u0623\u0645\u0633 \u062B\u0645 \u0639\u0627\u062F \u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642\u0647. \u0644\u0627 \u062A\u0628\u0639 \u0645\u062A\u0623\u062E\u0631\u0627\u064B \u0642\u0628\u0644 \u0623\u0646 \u064A\u062A\u0623\u0643\u062F \u0627\u0644\u0627\u062A\u062C\u0627\u0647."
      );
  }
  lines.push(
    "",
    `<i>\u0627\u0644\u0646\u0633\u0628 \u0645\u0646 ${d.days} \u064A\u0648\u0645\u0627\u064B \u0645\u0646 \u0634\u0645\u0648\u0639 \u0648\u0633\u064A\u0637\u0643\u060C \u0648\u062A\u0635\u0641 \u0645\u0627 \u062D\u062F\u062B \u0641\u064A \u0627\u0644\u0645\u0627\u0636\u064A \u0648\u0644\u0627 \u062A\u0636\u0645\u0646 \u0627\u0644\u064A\u0648\u0645. \u0623\u0648\u0642\u0627\u062A \u0627\u0644\u062C\u0644\u0633\u0627\u062A \u062A\u0642\u0631\u064A\u0628\u064A\u0629.</i>`
  );
  return lines;
}

// src/analysis/extras.ts
function divergences(pivots, rsi2, macdHist) {
  const out = [];
  const highs = pivots.filter((p) => p.kind === "high").slice(-2);
  const lows = pivots.filter((p) => p.kind === "low").slice(-2);
  const [h1, h2] = highs;
  const [l1, l2] = lows;
  for (const [on, series] of [
    ["RSI", rsi2],
    ["MACD", macdHist]
  ]) {
    if (h1 && h2 && h2.price > h1.price) {
      const a = series[h1.index];
      const b = series[h2.index];
      if (a != null && b != null && b < a) out.push({ kind: "bearish", on });
    }
    if (l1 && l2 && l2.price < l1.price) {
      const a = series[l1.index];
      const b = series[l2.index];
      if (a != null && b != null && b > a) out.push({ kind: "bullish", on });
    }
  }
  return out;
}
var FIB_RATIOS = [0.382, 0.5, 0.618];
function fibonacci(pivots, price) {
  const [a, b] = pivots.slice(-2);
  if (!a || !b) return null;
  const up = b.price > a.price;
  const size = Math.abs(b.price - a.price);
  return {
    from: a.price,
    to: b.price,
    up,
    levels: FIB_RATIOS.map((ratio) => ({
      ratio,
      price: up ? b.price - ratio * size : b.price + ratio * size
    })),
    retraced: (up ? b.price - price : price - b.price) / size
  };
}
function pivotPoints(prevDay) {
  const { high: h, low: l, close: c } = prevDay;
  const p = (h + l + c) / 3;
  return { p, r1: 2 * p - l, s1: 2 * p - h, r2: p + (h - l), s2: p - (h - l) };
}
function sessionVwap(candles) {
  const last = candles.at(-1);
  if (!last) return null;
  const dayStart = last.openTime - last.openTime % 864e5;
  let pv = 0;
  let v = 0;
  for (let k = candles.length - 1; k >= 0; k--) {
    const c = candles[k];
    if (c.openTime < dayStart) break;
    pv += (c.high + c.low + c.close) / 3 * c.volume;
    v += c.volume;
  }
  return v > 0 ? pv / v : null;
}
function usdStrength(eurusd, usdjpy, hours = 24) {
  const move = (c) => {
    const now = c.at(-1);
    const then = c.at(-1 - hours);
    return now && then ? (now.close / then.close - 1) * 100 : null;
  };
  const e = move(eurusd);
  const j = move(usdjpy);
  if (e === null && j === null) return null;
  const parts = [e === null ? null : -e, j].filter((x) => x !== null);
  return { changePct: parts.reduce((s, x) => s + x, 0) / parts.length, hours };
}
function hourlyMove(c, hours = 24) {
  const now = c.at(-1);
  const then = c.at(-1 - hours);
  return now && then ? { changePct: (now.close / then.close - 1) * 100, hours } : null;
}
function extrasLines(x, price) {
  const lines = [];
  for (const d of x.divergences)
    lines.push(
      d.kind === "bearish" ? `\u26A0\uFE0F \u062F\u0627\u064A\u0641\u0631\u062C\u0646\u0633 \u0633\u0644\u0628\u064A \u0639\u0644\u0649 ${d.on}: \u0642\u0645\u0629 \u0633\u0639\u0631\u064A\u0629 \u0623\u0639\u0644\u0649 \u0628\u0632\u062E\u0645 \u0623\u0636\u0639\u0641 (\u0642\u062F \u064A\u0636\u0639\u0641 \u0627\u0644\u0635\u0639\u0648\u062F)` : `\u26A0\uFE0F \u062F\u0627\u064A\u0641\u0631\u062C\u0646\u0633 \u0625\u064A\u062C\u0627\u0628\u064A \u0639\u0644\u0649 ${d.on}: \u0642\u0627\u0639 \u0633\u0639\u0631\u064A \u0623\u062F\u0646\u0649 \u0628\u0632\u062E\u0645 \u0623\u0642\u0648\u0649 (\u0642\u062F \u064A\u0636\u0639\u0641 \u0627\u0644\u0647\u0628\u0648\u0637)`
    );
  if (x.fib) {
    const zone = x.fib.levels.map((l) => `${Math.round(l.ratio * 1e3) / 10}% ${l.price.toFixed(2)}`).join(" \xB7 ");
    lines.push(
      `\u0641\u064A\u0628\u0648\u0646\u0627\u062A\u0634\u064A \u0644\u0622\u062E\u0631 \u0645\u0648\u062C\u0629 ${x.fib.up ? "\u0635\u0627\u0639\u062F\u0629" : "\u0647\u0627\u0628\u0637\u0629"}: ${zone} \xB7 \u0627\u0644\u062A\u0635\u062D\u064A\u062D \u0627\u0644\u0622\u0646 ${Math.round(x.fib.retraced * 100)}%`
    );
  }
  if (x.pivots) {
    const p = x.pivots;
    lines.push(
      `\u0627\u0644\u0628\u064A\u0641\u0648\u062A \u0627\u0644\u064A\u0648\u0645\u064A ${p.p.toFixed(2)} \xB7 \u0645\u0642\u0627\u0648\u0645\u0629 ${p.r1.toFixed(2)} / ${p.r2.toFixed(2)} \xB7 \u062F\u0639\u0645 ${p.s1.toFixed(2)} / ${p.s2.toFixed(2)} \xB7 \u0627\u0644\u0633\u0639\u0631 ${price >= p.p ? "\u0641\u0648\u0642" : "\u062A\u062D\u062A"} \u0627\u0644\u0628\u064A\u0641\u0648\u062A`
    );
  }
  if (x.vwap !== null)
    lines.push(
      `VWAP \u0627\u0644\u064A\u0648\u0645 ${x.vwap.toFixed(2)}: \u0627\u0644\u0633\u0639\u0631 ${price >= x.vwap ? "\u0641\u0648\u0642\u0647 (\u0627\u0644\u0645\u0634\u062A\u0631\u0648\u0646 \u0645\u0633\u064A\u0637\u0631\u0648\u0646)" : "\u062A\u062D\u062A\u0647 (\u0627\u0644\u0628\u0627\u0626\u0639\u0648\u0646 \u0645\u0633\u064A\u0637\u0631\u0648\u0646)"}`
    );
  if (x.usd) {
    const c = x.usd.changePct;
    const word = Math.abs(c) < 0.1 ? "\u0645\u0633\u062A\u0642\u0631" : c > 0 ? "\u064A\u0642\u0648\u0649" : "\u064A\u0636\u0639\u0641";
    const effect = Math.abs(c) < 0.1 ? "\u0644\u0627 \u0636\u063A\u0637 \u0648\u0627\u0636\u062D \u0645\u0646\u0647" : c > 0 ? "\u0636\u063A\u0637 \u0639\u0644\u0649 \u0627\u0644\u0630\u0647\u0628 \u0644\u0644\u0623\u0633\u0641\u0644" : "\u062F\u0639\u0645 \u0644\u0644\u0630\u0647\u0628 \u0644\u0644\u0623\u0639\u0644\u0649";
    lines.push(
      `\u{1F4B5} \u0627\u0644\u062F\u0648\u0644\u0627\u0631 ${word} (${c >= 0 ? "+" : ""}${c.toFixed(2)}% \u0641\u064A ${x.usd.hours} \u0633\u0627\u0639\u0629): ${effect}`
    );
  }
  return lines;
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
  const closed2 = daily.filter((c) => c.closeTime < now);
  const d = closed2.at(-1);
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
  const f2 = e21[n - 1];
  const s = e50[n - 1];
  const sPrev = e50[n - 6];
  const c = closes[n - 1];
  const minSlope = 0.1 * vol;
  let trend = "range";
  if (c > s && f2 > s && s - sPrev > minSlope) trend = "up";
  else if (c < s && f2 < s && sPrev - s > minSlope) trend = "down";
  return { tf, trend, strong: adx >= 25, adx };
}
var hourIn = (zone) => {
  const f2 = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" });
  return (ms) => Number(f2.format(new Date(ms)));
};
var londonHour = hourIn("Europe/London");
var newYorkHour = hourIn("America/New_York");
function sessionAt(utcMs) {
  const lh = londonHour(utcMs);
  const nh = newYorkHour(utcMs);
  const inLondon = lh >= 8 && lh < 17;
  const inNewYork = nh >= 8 && nh < 17;
  if (inLondon && inNewYork) return "overlap";
  if (inLondon) return "london";
  if (inNewYork) return "newyork";
  if (nh >= 17 && nh < 20) return "late";
  return "asia";
}
var SESSION_AR2 = {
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
function gapDuringClosedMarket(prevOpen, nextOpen2, stepMs) {
  if (nextOpen2 - prevOpen <= MAX_HOLIDAY_MS && isSessionReopen(nextOpen2)) return true;
  for (let t = prevOpen + stepMs; t < nextOpen2; t += stepMs) {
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
var nyHour2 = (utcMs) => Number(nyClock.formatToParts(new Date(utcMs)).find((x) => x.type === "hour")?.value);
function marketClose(utcMs) {
  const day = nyWeekday.format(new Date(utcMs));
  if (nyHour2(utcMs) !== 17 || day === "Sat" || day === "Sun") return null;
  const closedAt = Math.floor(utcMs / 36e5) * 36e5;
  let reopensAt = closedAt + 36e5;
  while (nyHour2(reopensAt) !== 18 || ["Fri", "Sat"].includes(nyWeekday.format(new Date(reopensAt))))
    reopensAt += 36e5;
  return { weekend: day === "Fri", closedAt, reopensAt };
}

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
  ).map((e) => ({ at: e.fill ? e.fill.exitTime + 1 : e.signal.expiresAt, r: e.r })).sort((a, b) => a.at - b.at);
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
var EXPOSURE = {
  maxRisk: 0.01,
  defaultRisk: 5e-3,
  breakoutRisk: 25e-4,
  /** Candles in a trade when a signal does not say (the strategy parameters' limit). */
  defaultMaxBars: 24
};
var riskOfSignal = (s) => s.strategy === "breakout" ? EXPOSURE.breakoutRisk : EXPOSURE.defaultRisk;
function stillOpen(e, now) {
  if (e.status !== "open") return false;
  const step = e.signal.expiresAt - (e.signal.issuedAt + 1);
  const life = ((e.signal.maxBars ?? EXPOSURE.defaultMaxBars) + 1) * step;
  return now < e.signal.issuedAt + 1 + life;
}
function exposureBlock(journal, signal, now) {
  const open = journal.filter((e) => stillOpen(e, now));
  if (open.some((e) => e.signal.side !== signal.side))
    return "\u062A\u0648\u062C\u062F \u0625\u0634\u0627\u0631\u0629 \u0645\u0641\u062A\u0648\u062D\u0629 \u0641\u064A \u0627\u0644\u0627\u062A\u062C\u0627\u0647 \u0627\u0644\u0645\u0639\u0627\u0643\u0633: \u0644\u0627 \u062A\u064F\u0641\u062A\u062D \u0635\u0641\u0642\u062A\u0627\u0646 \u0645\u062A\u0639\u0627\u0643\u0633\u062A\u0627\u0646";
  const used = open.reduce((s, e) => s + riskOfSignal(e.signal), 0);
  if (used + riskOfSignal(signal) > EXPOSURE.maxRisk + 1e-9)
    return `\u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 \u0627\u0644\u0645\u0641\u062A\u0648\u062D\u0629 ${(used * 100).toFixed(2)}% + ${(riskOfSignal(signal) * 100).toFixed(2)}% \u062A\u062A\u062C\u0627\u0648\u0632 \u0627\u0644\u062D\u062F 1%`;
  return null;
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

// src/data/backup.ts
var BACKUP_SYMBOL = "GC=F";
var YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/";
var PLAN = {
  "5m": { interval: "5m", range: "5d" },
  "15m": { interval: "15m", range: "1mo" },
  "1h": { interval: "60m", range: "3mo" },
  "4h": { interval: "60m", range: "6mo" },
  "1d": { interval: "1d", range: "2y" }
};
var isBackupTf = (tf) => Object.hasOwn(PLAN, tf);
var backupUrl = (tf) => {
  const p = PLAN[tf];
  return `${YAHOO}${encodeURIComponent(BACKUP_SYMBOL)}?interval=${p.interval}&range=${p.range}`;
};
var num = (x) => typeof x === "number" && Number.isFinite(x) ? x : null;
function parseYahooChart(body2, step) {
  const r3 = body2?.chart?.result?.[0];
  const ts = r3?.timestamp ?? [];
  const q = r3?.indicators?.quote?.[0] ?? {};
  const out = [];
  for (let k = 0; k < ts.length; k++) {
    const t = num(ts[k]);
    const open = num(q["open"]?.[k]);
    const high = num(q["high"]?.[k]);
    const low = num(q["low"]?.[k]);
    const close = num(q["close"]?.[k]);
    if (t === null || open === null || high === null || low === null || close === null) continue;
    const openTime = t * 1e3;
    if (out.length && out.at(-1).openTime >= openTime) continue;
    out.push({
      openTime,
      closeTime: openTime + step - 1,
      open,
      high,
      low,
      close,
      volume: num(q["volume"]?.[k]) ?? 0
    });
  }
  return out;
}
function to4h(c1h, phase) {
  const step = INTERVALS["4h"];
  const out = [];
  for (const c of c1h) {
    const start = c.openTime - ((c.openTime - phase) % step + step) % step;
    const cur = out.at(-1);
    if (cur && cur.openTime === start)
      out[out.length - 1] = {
        ...cur,
        high: Math.max(cur.high, c.high),
        low: Math.min(cur.low, c.low),
        close: c.close,
        volume: cur.volume + c.volume
      };
    else out.push({ ...c, openTime: start, closeTime: start + step - 1 });
  }
  return out;
}
function measureGap(broker, futures) {
  const byTime = new Map(futures.map((c) => [c.openTime, c.close]));
  const gaps = [];
  for (let k = broker.length - 1; k >= 0 && gaps.length < 24; k--) {
    const b = broker[k];
    const f2 = byTime.get(b.openTime);
    if (f2 !== void 0) gaps.push(b.close - f2);
  }
  if (!gaps.length) return null;
  gaps.sort((x, y) => x - y);
  const mid = gaps.length >> 1;
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}
var shift = (cs, gap) => cs.map((c) => ({
  ...c,
  open: c.open + gap,
  high: c.high + gap,
  low: c.low + gap,
  close: c.close + gap
}));
function fillFrom(broker, backup) {
  const last = broker.at(-1)?.openTime ?? Number.NEGATIVE_INFINITY;
  return [...broker, ...backup.filter((c) => c.openTime > last)];
}
async function fetchBackup(fetchFn, tf, phase4h) {
  try {
    const res = await fetchFn(backupUrl(tf), { signal: AbortSignal.timeout(8e3) });
    if (!res.ok) return null;
    const step = tf === "4h" ? INTERVALS["1h"] : INTERVALS[tf];
    const cs = parseYahooChart(await res.json(), step);
    const out = tf === "4h" ? to4h(cs, phase4h) : cs;
    return out.length ? out : null;
  } catch {
    return null;
  }
}
function backupNote(since, gap, now) {
  const mins = Math.max(0, Math.round((now - since) / 6e4));
  const ago2 = mins < 60 ? `${mins} \u062F\u0642\u064A\u0642\u0629` : `${Math.floor(mins / 60)} \u0633\u0627\u0639\u0629 \u0648${mins % 60} \u062F\u0642\u064A\u0642\u0629`;
  const adj = gap === null ? "\u063A\u064A\u0631 \u0645\u0639\u062F\u0651\u0644\u0629 (\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0645\u0648\u0639 \u0645\u0634\u062A\u0631\u0643\u0629 \u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0641\u0631\u0642)" : `\u0645\u0639\u062F\u0651\u0644\u0629 \u0628\u0641\u0631\u0642 ${gap >= 0 ? "+" : ""}${gap.toFixed(2)}$ \u0644\u062A\u0642\u0627\u0631\u0628 \u0633\u0639\u0631 \u0648\u0633\u064A\u0637\u0643`;
  return [
    `\u26A0\uFE0F <b>\u0645\u0635\u062F\u0631 \u0627\u062D\u062A\u064A\u0627\u0637\u064A</b>: MT4 \u0645\u062A\u0648\u0642\u0641 \u0645\u0646\u0630 ${ago2}.`,
    `\u0627\u0644\u0634\u0645\u0648\u0639 \u0627\u0644\u062C\u062F\u064A\u062F\u0629 \u0645\u0646 \u0639\u0642\u0648\u062F \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u0622\u062C\u0644\u0629 (COMEX)\u060C ${adj}.`,
    "<i>\u0644\u0644\u062A\u062D\u0644\u064A\u0644 \u0641\u0642\u0637: \u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u062D\u064A\u0629 \u062D\u062A\u0649 \u064A\u0639\u0648\u062F MT4.</i>",
    ""
  ].join("\n");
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
  for (const r3 of rows) {
    const p = row.safeParse(r3);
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

// src/analysis/candle-patterns.ts
var MIN_RANGE_ATR = 0.6;
var body = (c) => Math.abs(c.close - c.open);
var range = (c) => c.high - c.low;
var upperWick = (c) => c.high - Math.max(c.open, c.close);
var lowerWick = (c) => Math.min(c.open, c.close) - c.low;
var bull = (c) => c.close > c.open;
var bear = (c) => c.close < c.open;
function candlePatternsAt(candles, atr2, i) {
  const c = candles[i];
  const p = candles[i - 1];
  const a = atr2[i];
  if (c === void 0 || p === void 0 || a == null || a <= 0) return [];
  const out = [];
  const add = (kind, side, stage, invalidation, label) => {
    out.push({ family: "candle", kind, side, stage, index: i, invalidation, label });
  };
  const big = range(c) >= MIN_RANGE_ATR * a;
  if (big && body(c) >= 0.5 * a && body(p) > 0) {
    if (bull(c) && bear(p) && c.close >= p.open && c.open <= p.close)
      add("engulfing", "long", "completed", Math.min(c.low, p.low), "\u0627\u0628\u062A\u0644\u0627\u0639 \u0634\u0631\u0627\u0626\u064A");
    else if (bear(c) && bull(p) && c.close <= p.open && c.open >= p.close)
      add("engulfing", "short", "completed", Math.max(c.high, p.high), "\u0627\u0628\u062A\u0644\u0627\u0639 \u0628\u064A\u0639\u064A");
  }
  if (big) {
    const r3 = range(c);
    if (lowerWick(c) >= 2 / 3 * r3 && lowerWick(c) >= 2 * body(c))
      add("pin_bar", "long", "completed", c.low, "\u0645\u0637\u0631\u0642\u0629 (\u0631\u0641\u0636 \u0644\u0644\u0623\u0633\u0641\u0644)");
    else if (upperWick(c) >= 2 / 3 * r3 && upperWick(c) >= 2 * body(c))
      add("pin_bar", "short", "completed", c.high, "\u0634\u0647\u0627\u0628 (\u0631\u0641\u0636 \u0644\u0644\u0623\u0639\u0644\u0649)");
  }
  const q = candles[i - 2];
  const smallMid = body(p) <= 0.3 * a;
  if (q !== void 0 && body(q) >= 0.8 * a && smallMid) {
    const mid = (q.open + q.close) / 2;
    if (bear(q) && bull(c) && body(c) >= 0.5 * a && c.close > mid)
      add("star", "long", "completed", Math.min(p.low, c.low, q.low), "\u0646\u062C\u0645\u0629 \u0627\u0644\u0635\u0628\u0627\u062D");
    else if (bull(q) && bear(c) && body(c) >= 0.5 * a && c.close < mid)
      add("star", "short", "completed", Math.max(p.high, c.high, q.high), "\u0646\u062C\u0645\u0629 \u0627\u0644\u0645\u0633\u0627\u0621");
  }
  if (body(p) >= 0.8 * a && body(c) <= 0.3 * a) {
    if (bear(p)) add("star", "long", "forming", c.low, "\u0646\u062C\u0645\u0629 \u0635\u0628\u0627\u062D \u0645\u062D\u062A\u0645\u0644\u0629 (\u062A\u0646\u062A\u0638\u0631 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629)");
    else add("star", "short", "forming", c.high, "\u0646\u062C\u0645\u0629 \u0645\u0633\u0627\u0621 \u0645\u062D\u062A\u0645\u0644\u0629 (\u062A\u0646\u062A\u0638\u0631 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629)");
  }
  if (c.high <= p.high && c.low >= p.low && range(p) >= MIN_RANGE_ATR * a)
    add("inside_bar", "neutral", "forming", p.low, "\u0634\u0645\u0639\u0629 \u062F\u0627\u062E\u0644\u064A\u0629 (\u0627\u0646\u062A\u0638\u0627\u0631 \u0643\u0633\u0631 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0623\u0645)");
  const mother = candles[i - 2];
  if (mother !== void 0 && p.high <= mother.high && p.low >= mother.low && big) {
    if (c.close > mother.high)
      add("inside_bar_breakout", "long", "completed", p.low, "\u0643\u0633\u0631 \u0634\u0645\u0639\u0629 \u062F\u0627\u062E\u0644\u064A\u0629 \u0644\u0644\u0623\u0639\u0644\u0649");
    else if (c.close < mother.low)
      add("inside_bar_breakout", "short", "completed", p.high, "\u0643\u0633\u0631 \u0634\u0645\u0639\u0629 \u062F\u0627\u062E\u0644\u064A\u0629 \u0644\u0644\u0623\u0633\u0641\u0644");
  }
  if (big && body(c) <= 0.1 * range(c)) add("doji", "neutral", "completed", c.low, "\u062F\u0648\u062C\u064A (\u062A\u0631\u062F\u062F)");
  return out;
}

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
    const bar2 = candles[k];
    if (bar2 === void 0) return { kind: "unresolved" };
    const hitStop = long ? bar2.low <= stop : bar2.high >= stop;
    const hitTarget = long ? bar2.high >= signal.target : bar2.low <= signal.target;
    let outcome = null;
    let exitPrice = 0;
    if (hitStop) {
      const gapped = long ? bar2.open < stop : bar2.open > stop;
      const fill = gapped ? bar2.open : stop;
      exitPrice = long ? fill - costs.slippage : fill + costs.slippage;
      const gain = long ? exitPrice - entryPrice : entryPrice - exitPrice;
      outcome = stop === signal.stop || gain <= 0 ? "loss" : "win";
    } else if (hitTarget) {
      outcome = "win";
      exitPrice = signal.target;
    } else if (k === last) {
      outcome = "expired";
      exitPrice = long ? bar2.close - costs.slippage : bar2.close + costs.slippage;
    }
    if (outcome !== null) {
      const r3 = Number(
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
          r: r3
        }
      };
    }
    if (m) {
      peak = long ? Math.max(peak, bar2.high) : Math.min(peak, bar2.low);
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
function manageStep(signal, entryPrice, risk0, st, bar2) {
  const m = signal.manage;
  const long = signal.side === "long";
  const peak = long ? Math.max(st.peak, bar2.high) : Math.min(st.peak, bar2.low);
  const gain = long ? peak - entryPrice : entryPrice - peak;
  const armed = st.armed || gain >= m.breakevenR * risk0;
  if (!armed) return { stop: st.stop, peak, armed };
  const trail = long ? peak - m.trailAtr * signal.atr : peak + m.trailAtr * signal.atr;
  const stop = long ? Math.max(st.stop, entryPrice, trail) : Math.min(st.stop, entryPrice, trail);
  return { stop, peak, armed };
}
function managedStop(candles, signal, costs) {
  const entryBar = candles[signal.index + 1];
  if (!signal.manage || entryBar === void 0) return null;
  const long = signal.side === "long";
  const entryPrice = long ? entryBar.open + costs.slippage : entryBar.open - costs.slippage;
  const risk = Math.abs(entryPrice - signal.stop);
  let st = {
    stop: signal.stop,
    peak: long ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
    armed: false
  };
  for (let k = signal.index + 1; k < candles.length; k++)
    st = manageStep(signal, entryPrice, risk, st, candles[k]);
  return { ...st, entryPrice, risk };
}

// src/analysis/chart-patterns.ts
var BREAKOUT_FRESH_BARS = 3;
var EQUAL_ATR = 0.6;
var ARABIC = {
  double_top: "\u0642\u0645\u0629 \u0645\u0632\u062F\u0648\u062C\u0629",
  double_bottom: "\u0642\u0627\u0639 \u0645\u0632\u062F\u0648\u062C",
  head_shoulders: "\u0631\u0623\u0633 \u0648\u0643\u062A\u0641\u0627\u0646",
  inverse_head_shoulders: "\u0631\u0623\u0633 \u0648\u0643\u062A\u0641\u0627\u0646 \u0645\u0642\u0644\u0648\u0628",
  ascending_triangle: "\u0645\u062B\u0644\u062B \u0635\u0627\u0639\u062F",
  descending_triangle: "\u0645\u062B\u0644\u062B \u0647\u0627\u0628\u0637",
  symmetric_triangle: "\u0645\u062B\u0644\u062B \u0645\u062A\u0645\u0627\u062B\u0644",
  bull_flag: "\u0639\u0644\u0645 \u0635\u0627\u0639\u062F",
  bear_flag: "\u0639\u0644\u0645 \u0647\u0627\u0628\u0637",
  trend_resume: "\u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0627\u0644\u0627\u062A\u062C\u0627\u0647",
  trend_breakout: "\u0627\u062E\u062A\u0631\u0627\u0642 \u0641\u064A \u0627\u062A\u062C\u0627\u0647"
};
var lineAt = (x1, y1, x2, y2, x) => y1 + (y2 - y1) * (x - x1) / (x2 - x1);
function breakoutAge(candles, from, i, line, above) {
  for (let x = from + 1; x <= i; x++) {
    const c = candles[x].close;
    if (above ? c > line(x) : c < line(x)) return i - x;
  }
  return -1;
}
function chartPatternsAt(candles, pivots, atrNow, i) {
  if (!(atrNow > 0) || candles[i] === void 0) return [];
  const out = [];
  const eq = EQUAL_ATR * atrNow;
  const last = pivots.slice(-5);
  const emit = (kind, side, startIndex, from, line, height, invalidation) => {
    const age = breakoutAge(candles, from, i, line, side === "long");
    if (age > BREAKOUT_FRESH_BARS) return;
    const close = candles[i].close;
    if (age < 0 && (side === "long" ? close < invalidation : close > invalidation)) return;
    const trigger = line(i);
    out.push({
      family: "chart",
      kind,
      side,
      stage: age >= 0 ? "completed" : "forming",
      index: i,
      startIndex,
      trigger,
      target: side === "long" ? trigger + height : trigger - height,
      invalidation,
      label: ARABIC[kind]
    });
  };
  let reversal = false;
  const [a, b, c] = last.slice(-3);
  if (a && b && c) {
    const flat = (y) => () => y;
    if (a.kind === "high" && c.kind === "high" && Math.abs(a.price - c.price) <= eq) {
      const top = Math.max(a.price, c.price);
      const height = top - b.price;
      reversal = height >= 1.5 * atrNow;
      if (reversal)
        emit("double_top", "short", a.index, c.index, flat(b.price), height, top + 0.2 * atrNow);
    }
    if (a.kind === "low" && c.kind === "low" && Math.abs(a.price - c.price) <= eq) {
      const bottom = Math.min(a.price, c.price);
      const height = b.price - bottom;
      reversal = height >= 1.5 * atrNow;
      if (reversal)
        emit(
          "double_bottom",
          "long",
          a.index,
          c.index,
          flat(b.price),
          height,
          bottom - 0.2 * atrNow
        );
    }
  }
  if (last.length === 5) {
    const [s1, t1, h, t2, s2] = last;
    const neck = (x) => lineAt(t1.index, t1.price, t2.index, t2.price, x);
    if (s1.kind === "high" && h.kind === "high" && s2.kind === "high" && h.price - Math.max(s1.price, s2.price) >= 0.5 * atrNow && Math.abs(s1.price - s2.price) <= 1.5 * eq) {
      const height = h.price - neck(h.index);
      reversal ||= height >= 1.5 * atrNow;
      if (height >= 1.5 * atrNow)
        emit("head_shoulders", "short", s1.index, s2.index, neck, height, s2.price + 0.2 * atrNow);
    }
    if (s1.kind === "low" && h.kind === "low" && s2.kind === "low" && Math.min(s1.price, s2.price) - h.price >= 0.5 * atrNow && Math.abs(s1.price - s2.price) <= 1.5 * eq) {
      const height = neck(h.index) - h.price;
      reversal ||= height >= 1.5 * atrNow;
      if (height >= 1.5 * atrNow)
        emit(
          "inverse_head_shoulders",
          "long",
          s1.index,
          s2.index,
          neck,
          height,
          s2.price - 0.2 * atrNow
        );
    }
  }
  const highs = last.filter((p) => p.kind === "high").slice(-2);
  const lows = last.filter((p) => p.kind === "low").slice(-2);
  const [h1, h2] = highs;
  const [l1, l2] = lows;
  if (h1 && h2 && l1 && l2 && !reversal) {
    const upper = (x) => lineAt(h1.index, h1.price, h2.index, h2.price, x);
    const lower = (x) => lineAt(l1.index, l1.price, l2.index, l2.price, x);
    const start = Math.min(h1.index, l1.index);
    const from = Math.max(h2.index, l2.index);
    const height = h1.price - l1.price;
    const flatTop = Math.abs(h2.price - h1.price) <= eq;
    const flatBottom = Math.abs(l2.price - l1.price) <= eq;
    const fallingTop = h1.price - h2.price > eq;
    const risingBottom = l2.price - l1.price > eq;
    const open = upper(i) - lower(i) > 0;
    if (open && height >= 2 * atrNow) {
      let kind = null;
      if (flatTop && risingBottom) kind = "ascending_triangle";
      else if (fallingTop && flatBottom) kind = "descending_triangle";
      else if (fallingTop && risingBottom) kind = "symmetric_triangle";
      if (kind !== null) {
        const close = candles[i].close;
        const sides = kind === "ascending_triangle" ? ["long"] : kind === "descending_triangle" ? ["short"] : [close >= (upper(i) + lower(i)) / 2 ? "long" : "short"];
        for (const side of sides)
          emit(
            kind,
            side,
            start,
            from,
            side === "long" ? upper : lower,
            height,
            side === "long" ? l2.price - 0.2 * atrNow : h2.price + 0.2 * atrNow
          );
      }
    }
  }
  out.push(...flagsAt(candles, atrNow, i));
  return out;
}
var POLE_MAX_BARS = 8;
var POLE_MIN_ATR = 3;
var FLAG_MIN_BARS = 3;
var FLAG_MAX_BARS = 15;
function flagsAt(candles, atrNow, i) {
  const out = [];
  for (let len = FLAG_MIN_BARS; len <= FLAG_MAX_BARS; len++) {
    const fStart = i - len;
    const poleEnd = fStart - 1;
    if (poleEnd - POLE_MAX_BARS < 0) break;
    let fHigh = Number.NEGATIVE_INFINITY;
    let fLow = Number.POSITIVE_INFINITY;
    for (let x = fStart; x < i; x++) {
      const c = candles[x];
      fHigh = Math.max(fHigh, c.high);
      fLow = Math.min(fLow, c.low);
    }
    const end = candles[poleEnd];
    for (let poleLen = 2; poleLen <= POLE_MAX_BARS; poleLen++) {
      const begin = candles[poleEnd - poleLen + 1];
      const up = end.high - begin.low;
      const down = begin.high - end.low;
      const c = candles[i];
      if (up >= POLE_MIN_ATR * atrNow && fHigh <= end.high + 0.2 * atrNow && fLow <= end.high - 0.5 * atrNow && fLow >= end.high - 0.5 * up) {
        const stage = c.close > fHigh ? "completed" : c.close >= fLow ? "forming" : null;
        if (stage)
          out.push({
            family: "chart",
            kind: "bull_flag",
            side: "long",
            stage,
            index: i,
            startIndex: poleEnd - poleLen + 1,
            trigger: fHigh,
            target: fHigh + up,
            invalidation: fLow - 0.2 * atrNow,
            label: ARABIC.bull_flag
          });
        return out;
      }
      if (down >= POLE_MIN_ATR * atrNow && fLow >= end.low - 0.2 * atrNow && fHigh >= end.low + 0.5 * atrNow && fHigh <= end.low + 0.5 * down) {
        const stage = c.close < fLow ? "completed" : c.close <= fHigh ? "forming" : null;
        if (stage)
          out.push({
            family: "chart",
            kind: "bear_flag",
            side: "short",
            stage,
            index: i,
            startIndex: poleEnd - poleLen + 1,
            trigger: fLow,
            target: fLow - down,
            invalidation: fHigh + 0.2 * atrNow,
            label: ARABIC.bear_flag
          });
        return out;
      }
    }
  }
  return out;
}

// src/analysis/momentum.ts
var MOMENTUM = {
  /** EMA50 must have moved at least this many ATR over 5 bars. */
  minSlopeAtr: 0.1,
  /** Pullback zone: within this many ATR of EMA21. */
  zoneAtr: 0.3,
  pullbackBars: 5,
  /** The trigger candle's range, in ATR. */
  minRangeAtr: 0.6,
  /** Never chase: the close at most this far from EMA21, in ATR. */
  maxStretchAtr: 3,
  rr: 2
};
var LABEL = {
  resume: { long: "\u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0627\u0644\u0635\u0639\u0648\u062F (\u0627\u0631\u062A\u062F\u0627\u062F \u062B\u0645 \u0627\u0646\u0637\u0644\u0627\u0642)", short: "\u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0627\u0644\u0647\u0628\u0648\u0637 (\u0627\u0631\u062A\u062F\u0627\u062F \u062B\u0645 \u0627\u0646\u0637\u0644\u0627\u0642)" },
  breakout: { long: "\u0627\u062E\u062A\u0631\u0627\u0642 \u0642\u0645\u0629 \u0641\u064A \u0627\u062A\u062C\u0627\u0647 \u0635\u0627\u0639\u062F", short: "\u0643\u0633\u0631 \u0642\u0627\u0639 \u0641\u064A \u0627\u062A\u062C\u0627\u0647 \u0647\u0627\u0628\u0637" }
};
function momentumAt(candles, atr2, e21, e50, pivots, i) {
  const c = candles[i];
  const p = candles[i - 1];
  const a = atr2[i];
  const f2 = e21[i];
  const s = e50[i];
  const sPrev = e50[i - 5];
  if (!c || !p || a == null || f2 == null || s == null || sPrev == null || a <= 0) return [];
  const up = f2 > s && s - sPrev > MOMENTUM.minSlopeAtr * a && c.close > s;
  const down = f2 < s && sPrev - s > MOMENTUM.minSlopeAtr * a && c.close < s;
  if (!up && !down) return [];
  const long = up;
  const dir = long ? 1 : -1;
  if (Math.abs(c.close - f2) > MOMENTUM.maxStretchAtr * a) return [];
  const out = [];
  const push = (kind, stage, startIndex, trigger, stop) => {
    const risk = Math.abs(c.close - stop);
    out.push({
      family: "chart",
      kind,
      side: long ? "long" : "short",
      stage,
      index: i,
      startIndex,
      trigger,
      target: c.close + dir * MOMENTUM.rr * risk,
      invalidation: stop,
      label: LABEL[kind === "trend_resume" ? "resume" : "breakout"][long ? "long" : "short"]
    });
  };
  const from = i - MOMENTUM.pullbackBars;
  let touched = false;
  let extreme = long ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  let held = true;
  for (let k = Math.max(0, from); k < i; k++) {
    const b = candles[k];
    const ef = e21[k];
    const es = e50[k];
    if (long ? b.low <= ef + MOMENTUM.zoneAtr * a : b.high >= ef - MOMENTUM.zoneAtr * a)
      touched = true;
    if (long ? b.close < es : b.close > es) held = false;
    extreme = long ? Math.min(extreme, b.low) : Math.max(extreme, b.high);
  }
  const strong = c.high - c.low >= MOMENTUM.minRangeAtr * a && (long ? c.close > c.open : c.close < c.open);
  if (touched && held) {
    const stop = long ? Math.min(extreme, c.low) - 0.2 * a : Math.max(extreme, c.high) + 0.2 * a;
    const resumed = long ? c.close > p.high && c.close > f2 : c.close < p.low && c.close < f2;
    if (strong && resumed) push("trend_resume", "completed", from, long ? p.high : p.low, stop);
    else if (!resumed && (long ? c.low <= f2 + MOMENTUM.zoneAtr * a : c.high >= f2 - MOMENTUM.zoneAtr * a))
      push("trend_resume", "forming", from, long ? c.high : c.low, stop);
  }
  const swing = [...pivots].reverse().find((x) => x.kind === (long ? "high" : "low"));
  if (swing && strong) {
    const through = long ? c.close > swing.price && p.close <= swing.price : c.close < swing.price && p.close >= swing.price;
    const firm = long ? c.high - c.close <= 0.3 * (c.high - c.low) : c.close - c.low <= 0.3 * (c.high - c.low);
    if (through && firm) {
      const stop = long ? Math.min(c.low, p.low) - 0.2 * a : Math.max(c.high, p.high) + 0.2 * a;
      push("trend_breakout", "completed", swing.index, swing.price, stop);
    }
  }
  return out;
}

// src/analysis/pattern-stats.ts
var patternKey = (p) => `${p.kind}:${p.side}`;
var CANDLE_RR = 1.5;
var MIN_RR = 1;
var ENTRY_ZONE_ATR = 0.5;
function patternSignal(p, candles, atrNow, stepMs) {
  if (p.stage !== "completed" || p.side === "neutral") return null;
  const c = candles[p.index];
  if (c === void 0 || !(atrNow > 0)) return null;
  const long = p.side === "long";
  const stop = p.family === "candle" ? p.invalidation + (long ? -0.1 : 0.1) * atrNow : p.invalidation;
  const risk = long ? c.close - stop : stop - c.close;
  if (!(risk > 0)) return null;
  const target = p.family === "candle" ? c.close + (long ? 1 : -1) * CANDLE_RR * risk : p.target;
  const reward = long ? target - c.close : c.close - target;
  const rr = reward / risk;
  if (!(rr >= MIN_RR)) return null;
  return {
    strategy: "pattern",
    strategyVersion: "patterns-1",
    side: p.side,
    index: p.index,
    issuedAt: c.closeTime,
    reference: c.close,
    entryZone: [c.close - ENTRY_ZONE_ATR * atrNow, c.close + ENTRY_ZONE_ATR * atrNow],
    stop,
    target,
    rr,
    atr: atrNow,
    regime: "unclear",
    reasons: [p.label],
    expiresAt: c.closeTime + 1 + stepMs,
    pattern: p.label
  };
}
function seriesOf(candles) {
  const closes = candles.map((c) => c.close);
  return { atr: atr(candles, 14), e21: ema(closes, 21), e50: ema(closes, 50) };
}
function patternsAt(candles, series, pivots, i) {
  const a = series.atr[i];
  if (a == null) return [];
  const known = knownAt(pivots, i);
  return [
    ...candlePatternsAt(candles, series.atr, i),
    ...chartPatternsAt(candles, known, a, i),
    ...momentumAt(candles, series.atr, series.e21, series.e50, known, i)
  ];
}
function patternStats(candles, stepMs, costs, maxBars) {
  const series = seriesOf(candles);
  const a = series.atr;
  const pivots = zigzag(candles);
  const results = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  for (let i = 0; i < candles.length; i++) {
    for (const p of patternsAt(candles, series, pivots, i)) {
      const id = p.family === "chart" ? `${patternKey(p)}:${p.startIndex}` : `${patternKey(p)}:${i}`;
      if (p.stage !== "completed" || seen.has(id)) continue;
      seen.add(id);
      const s = patternSignal(p, candles, a[i], stepMs);
      if (s === null) continue;
      const res = resolveSignal(candles, s, costs, maxBars);
      if (res.kind !== "trade") continue;
      const key = patternKey(p);
      const bucket = results.get(key) ?? { label: p.label, rs: [] };
      bucket.rs.push(res.trade.r);
      results.set(key, bucket);
    }
  }
  const out = /* @__PURE__ */ new Map();
  for (const [key, { label, rs }] of results) {
    const wins = rs.filter((r3) => r3 > 0).length;
    out.set(key, {
      key,
      label,
      trades: rs.length,
      wins,
      winRate: wins / rs.length,
      winRateCI: wilson(wins, rs.length),
      expectancyR: rs.reduce((s, r3) => s + r3, 0) / rs.length
    });
  }
  return out;
}

// src/server/candle-analysis.ts
var ASK_TF_AR = {
  "5m": "5 \u062F\u0642\u0627\u0626\u0642",
  "15m": "15 \u062F\u0642\u064A\u0642\u0629",
  "30m": "30 \u062F\u0642\u064A\u0642\u0629",
  "1h": "\u0633\u0627\u0639\u0629",
  "4h": "4 \u0633\u0627\u0639\u0627\u062A",
  "1d": "\u064A\u0648\u0645"
};
var p22 = (x) => x.toFixed(2);
function readCandle(c, atr2) {
  const range2 = c.high - c.low;
  if (!(range2 > 0)) return { side: "balanced", text: "\u0634\u0645\u0639\u0629 \u0628\u0644\u0627 \u062D\u0631\u0643\u0629 \u062A\u0642\u0631\u064A\u0628\u0627\u064B." };
  const body2 = Math.abs(c.close - c.open);
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  const bull2 = c.close > c.open;
  if (body2 <= 0.1 * range2)
    return { side: "balanced", text: "\u062A\u0631\u062F\u062F: \u0644\u0627 \u0627\u0644\u0645\u0634\u062A\u0631\u0648\u0646 \u0648\u0644\u0627 \u0627\u0644\u0628\u0627\u0626\u0639\u0648\u0646 \u062D\u0633\u0645\u0648\u0627 \u0627\u0644\u0634\u0645\u0639\u0629." };
  if (lower >= 0.5 * range2 && lower > upper)
    return {
      side: "buyers",
      text: "\u0631\u0641\u0636 \u0644\u0644\u0623\u0633\u0641\u0644: \u0627\u0644\u0628\u0627\u0626\u0639\u0648\u0646 \u062F\u0641\u0639\u0648\u0627 \u0627\u0644\u0633\u0639\u0631 \u062B\u0645 \u0623\u0639\u0627\u062F\u0647 \u0627\u0644\u0645\u0634\u062A\u0631\u0648\u0646 (\u0630\u064A\u0644 \u0633\u0641\u0644\u064A \u0637\u0648\u064A\u0644)."
    };
  if (upper >= 0.5 * range2 && upper > lower)
    return {
      side: "sellers",
      text: "\u0631\u0641\u0636 \u0644\u0644\u0623\u0639\u0644\u0649: \u0627\u0644\u0645\u0634\u062A\u0631\u0648\u0646 \u062F\u0641\u0639\u0648\u0627 \u0627\u0644\u0633\u0639\u0631 \u062B\u0645 \u0623\u0639\u0627\u062F\u0647 \u0627\u0644\u0628\u0627\u0626\u0639\u0648\u0646 (\u0630\u064A\u0644 \u0639\u0644\u0648\u064A \u0637\u0648\u064A\u0644)."
    };
  const strong = body2 >= 0.7 * range2 && range2 >= atr2;
  if (bull2)
    return {
      side: "buyers",
      text: strong ? "\u0634\u0645\u0639\u0629 \u0635\u0639\u0648\u062F \u0642\u0648\u064A\u0629: \u0627\u0644\u0645\u0634\u062A\u0631\u0648\u0646 \u0645\u0633\u064A\u0637\u0631\u0648\u0646 \u0645\u0646 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D \u0625\u0644\u0649 \u0627\u0644\u0625\u063A\u0644\u0627\u0642." : "\u0634\u0645\u0639\u0629 \u0635\u0639\u0648\u062F \u0639\u0627\u062F\u064A\u0629: \u0623\u0641\u0636\u0644\u064A\u0629 \u0644\u0644\u0645\u0634\u062A\u0631\u064A\u0646."
    };
  return {
    side: "sellers",
    text: strong ? "\u0634\u0645\u0639\u0629 \u0647\u0628\u0648\u0637 \u0642\u0648\u064A\u0629: \u0627\u0644\u0628\u0627\u0626\u0639\u0648\u0646 \u0645\u0633\u064A\u0637\u0631\u0648\u0646 \u0645\u0646 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D \u0625\u0644\u0649 \u0627\u0644\u0625\u063A\u0644\u0627\u0642." : "\u0634\u0645\u0639\u0629 \u0647\u0628\u0648\u0637 \u0639\u0627\u062F\u064A\u0629: \u0623\u0641\u0636\u0644\u064A\u0629 \u0644\u0644\u0628\u0627\u0626\u0639\u064A\u0646."
  };
}
function openCandle(last, live) {
  if (live.price === void 0) return null;
  const start = last.closeTime + 1;
  const step = last.closeTime + 1 - last.openTime;
  const sub = (live.sub ?? []).filter((c) => c.openTime >= start && c.closeTime < start + step);
  const first = sub[0];
  const fromFeed = live.forming && live.forming[0] === start ? live.forming[1] : null;
  const open = fromFeed ?? (first ? first.open : last.close);
  return {
    start,
    end: start + step,
    open,
    exact: fromFeed !== null || first !== void 0,
    high: Math.max(live.price, open, ...sub.map((c) => c.high)),
    low: Math.min(live.price, open, ...sub.map((c) => c.low)),
    price: live.price
  };
}
function candleAnalysis(tf, candles, live = {}, context = {}) {
  const n = candles.length;
  const c = candles[n - 1];
  if (!c || n < 60) return `\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0645\u0648\u0639 ${ASK_TF_AR[tf]} \u0643\u0627\u0641\u064A\u0629 \u0628\u0639\u062F \u0644\u0644\u062A\u062D\u0644\u064A\u0644.`;
  const closes = candles.map((x) => x.close);
  const market = readMarket(candles);
  const series = seriesOf(candles);
  const a = series.atr[n - 1];
  const e21 = series.e21[n - 1];
  const e50 = series.e50[n - 1];
  const r3 = rsi(closes, 14)[n - 1] ?? null;
  const hist = macd(closes).histogram[n - 1] ?? null;
  const adx = dmi(candles, 14, 14).adx[n - 1] ?? null;
  const bb = bollinger(closes, 20, 2);
  const up = bb.upper[n - 1] ?? null;
  const lo = bb.lower[n - 1] ?? null;
  const read = readCandle(c, a);
  const range2 = c.high - c.low;
  const size = range2 >= 1.5 * a ? "\u0643\u0628\u064A\u0631\u0629" : range2 <= 0.5 * a ? "\u0635\u063A\u064A\u0631\u0629" : "\u0639\u0627\u062F\u064A\u0629";
  const pivots = knownAt(zigzag(candles), n - 1);
  const highAbove = [...pivots].reverse().find((p) => p.kind === "high" && p.price > c.close);
  const lowBelow = [...pivots].reverse().find((p) => p.kind === "low" && p.price < c.close);
  const patterns = [
    ...candlePatternsAt(candles, series.atr, n - 1).map((p) => p.label),
    ...patternsAt(candles, series, zigzag(candles), n - 1).filter((p) => p.family === "chart").map((p) => `${p.label} (${p.stage === "completed" ? "\u0645\u0643\u062A\u0645\u0644" : "\u064A\u062A\u0643\u0648\u0651\u0646"})`)
  ];
  const dir = c.close > e21 && e21 > e50 ? "up" : c.close < e21 && e21 < e50 ? "down" : "flat";
  const trend = dir === "up" ? "\u{1F7E2} \u0635\u0627\u0639\u062F: \u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642 EMA21 \u0648EMA50" : dir === "down" ? "\u{1F534} \u0647\u0627\u0628\u0637: \u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A EMA21 \u0648EMA50" : "\u26AA \u0639\u0631\u0636\u064A: \u0627\u0644\u0633\u0639\u0631 \u0628\u064A\u0646 \u0627\u0644\u0645\u062A\u0648\u0633\u0637\u0627\u062A";
  const withTrend = read.side === "buyers" && dir === "up" || read.side === "sellers" && dir === "down";
  const against = read.side === "buyers" && dir === "down" || read.side === "sellers" && dir === "up";
  const verdict2 = withTrend ? "\u0627\u0644\u0634\u0645\u0639\u0629 \u0645\u0639 \u0627\u0644\u0627\u062A\u062C\u0627\u0647: \u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0627\u0644\u062D\u0631\u0643\u0629 \u0623\u0631\u062C\u062D." : against ? "\u0627\u0644\u0634\u0645\u0639\u0629 \u0636\u062F \u0627\u0644\u0627\u062A\u062C\u0627\u0647: \u0625\u0634\u0627\u0631\u0629 \u0627\u0646\u0639\u0643\u0627\u0633 \u0645\u062D\u062A\u0645\u0644\u0629\u060C \u062A\u062D\u062A\u0627\u062C \u062A\u0623\u0643\u064A\u062F\u0627\u064B \u0645\u0646 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629." : "\u0644\u0627 \u0623\u0641\u0636\u0644\u064A\u0629 \u0648\u0627\u0636\u062D\u0629: \u0627\u0646\u062A\u0638\u0631 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629.";
  const oc = openCandle(c, live);
  const nowLines = [];
  if (oc) {
    const delta = oc.price - oc.open;
    const minutes = (ms) => Math.max(0, Math.round(ms / 6e4));
    const t = live.now ?? oc.start;
    nowLines.push(
      `\u23F3 <b>\u0634\u0645\u0639\u0629 ${ASK_TF_AR[tf]} \u0627\u0644\u062D\u0627\u0644\u064A\u0629</b> \xB7 \u0628\u062F\u0623\u062A ${esc(clock(oc.start).slice(0, 5))} \xB7 \u0645\u0636\u0649 ${minutes(t - oc.start)} \u062F \u0648\u0628\u0642\u064A ${minutes(oc.end - t)} \u062F`,
      `\u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D ${oc.exact ? "" : "\u2248 "}${p22(oc.open)} \xB7 \u0627\u0644\u0633\u0639\u0631 \u0627\u0644\u0622\u0646 <code>${p22(oc.price)}</code>`,
      `\u0627\u0644\u0623\u0639\u0644\u0649 \u062D\u062A\u0649 \u0627\u0644\u0622\u0646 ${p22(oc.high)} \xB7 \u0627\u0644\u0623\u0642\u0644 \u062D\u062A\u0649 \u0627\u0644\u0622\u0646 ${p22(oc.low)}`,
      `${delta > 0 ? "\u{1F7E2} \u0635\u0627\u0639\u062F\u0629" : delta < 0 ? "\u{1F534} \u0647\u0627\u0628\u0637\u0629" : "\u26AA \u0628\u0644\u0627 \u062A\u063A\u064A\u064A\u0631"} \u062D\u062A\u0649 \u0627\u0644\u0622\u0646 (${delta >= 0 ? "+" : "\u2212"}${p22(Math.abs(delta))}$)`,
      ""
    );
  }
  const bbText = up === null || lo === null ? null : c.close >= up ? "\u0641\u0648\u0642 \u0627\u0644\u062D\u062F \u0627\u0644\u0639\u0644\u0648\u064A (\u0627\u0646\u062F\u0641\u0627\u0639 \u0642\u0648\u064A \u0623\u0648 \u062A\u0634\u0628\u0639)" : c.close <= lo ? "\u062A\u062D\u062A \u0627\u0644\u062D\u062F \u0627\u0644\u0633\u0641\u0644\u064A (\u0627\u0646\u062F\u0641\u0627\u0639 \u0642\u0648\u064A \u0623\u0648 \u062A\u0634\u0628\u0639)" : "\u062F\u0627\u062E\u0644 \u0627\u0644\u0646\u0637\u0627\u0642";
  return [
    ...summaryBox(tf, candles, live.price ?? c.close, context),
    `\u{1F50D} <b>\u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0646\u064A\u0629</b> \xB7 \u23F1 ${ASK_TF_AR[tf]}`,
    "",
    ...nowLines,
    `\u{1F56F} <b>\u0622\u062E\u0631 \u0634\u0645\u0639\u0629 ${ASK_TF_AR[tf]} \u0645\u063A\u0644\u0642\u0629</b> \xB7 ${esc(dateTimeSec(c.closeTime + 1))}`,
    `\u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D ${p22(c.open)} \xB7 \u0627\u0644\u0623\u0639\u0644\u0649 ${p22(c.high)} \xB7 \u0627\u0644\u0623\u0642\u0644 ${p22(c.low)} \xB7 \u0627\u0644\u0625\u063A\u0644\u0627\u0642 <code>${p22(c.close)}</code>`,
    `${c.close >= c.open ? "\u{1F7E2} \u062E\u0636\u0631\u0627\u0621" : "\u{1F534} \u062D\u0645\u0631\u0627\u0621"} \xB7 ${size} (${p22(range2)}$\u060C ${(range2 / a).toFixed(1)} ATR)`,
    "",
    `\u{1F50D} <b>\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0634\u0645\u0639\u0629:</b> ${read.side === "buyers" ? "\u{1F7E2}" : read.side === "sellers" ? "\u{1F534}" : "\u26AA"} ${esc(read.text)}`,
    ...patterns.length ? [`\u0627\u0644\u0623\u0646\u0645\u0627\u0637: ${esc(patterns.join("\u060C "))}`] : [],
    "",
    "\u{1F4C8} <b>\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A</b>",
    `\u0627\u0644\u0627\u062A\u062C\u0627\u0647 ${esc(trend)}`,
    ...r3 === null ? [] : [`RSI ${r3.toFixed(0)}${r3 >= 70 ? " (\u062A\u0634\u0628\u0639 \u0634\u0631\u0627\u0621)" : r3 <= 30 ? " (\u062A\u0634\u0628\u0639 \u0628\u064A\u0639)" : ""}`],
    ...hist === null ? [] : [`MACD ${hist > 0 ? "\u{1F7E2} \u0632\u062E\u0645 \u0635\u0627\u0639\u062F" : "\u{1F534} \u0632\u062E\u0645 \u0647\u0627\u0628\u0637"}`],
    ...adx === null ? [] : [`ADX ${adx.toFixed(0)}: ${adx >= 25 ? "\u0627\u062A\u062C\u0627\u0647 \u0642\u0648\u064A" : "\u0627\u062A\u062C\u0627\u0647 \u0636\u0639\u064A\u0641"}`],
    ...bbText ? [`Bollinger: ${bbText}`] : [],
    ...[
      bigPictureLine(context.daily, c.close),
      ...driverLines(context),
      chaseWarning(candles, a)
    ].filter((x) => x !== null),
    "",
    `\u{1F7E5} \u0623\u0642\u0631\u0628 \u0645\u0642\u0627\u0648\u0645\u0629: ${highAbove ? p22(highAbove.price) : "\u0644\u0627 \u0642\u0645\u0629 \u0623\u0639\u0644\u0649 (\u0627\u0644\u0633\u0639\u0631 \u0639\u0646\u062F \u0642\u0645\u0645 \u062C\u062F\u064A\u062F\u0629)"}`,
    `\u{1F7E9} \u0623\u0642\u0631\u0628 \u062F\u0639\u0645: ${lowBelow ? p22(lowBelow.price) : "\u0644\u0627 \u0642\u0627\u0639 \u0623\u062F\u0646\u0649 (\u0627\u0644\u0633\u0639\u0631 \u0639\u0646\u062F \u0642\u064A\u0639\u0627\u0646 \u062C\u062F\u064A\u062F\u0629)"}`,
    `\u0642\u0645\u0629 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629 ${p22(candles[n - 2].high)} \xB7 \u0642\u0627\u0639\u0647\u0627 ${p22(candles[n - 2].low)}`,
    "",
    `\u{1F4A1} <b>\u0627\u0644\u062E\u0644\u0627\u0635\u0629:</b> ${esc(verdict2)}`,
    ...market ? ["", "\u{1F500} <b>\u0627\u0644\u0633\u064A\u0646\u0627\u0631\u064A\u0648\u0647\u0627\u0646</b>", ...scenarioLines(market)] : []
  ].join("\n");
}
function scenarioLines(m) {
  const R = m.resistance;
  const S = m.support;
  const lv = (x, word) => x === null ? `${word} \u062C\u062F\u064A\u062F\u0629 (\u0644\u0627 \u0645\u0633\u062A\u0648\u0649 \u0623\u0642\u0631\u0628)` : p22(x);
  return m.dir === "down" ? [
    `1\uFE0F\u20E3 <b>\u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0627\u0644\u0647\u0628\u0648\u0637</b>: \u0625\u0630\u0627 \u0623\u063A\u0644\u0642\u062A \u0634\u0645\u0639\u0629 \u062A\u062D\u062A ${lv(S, "\u0642\u064A\u0639\u0627\u0646")}\u060C \u0641\u0627\u0644\u0647\u0628\u0648\u0637 \u0645\u0631\u062C\u0651\u062D \u0623\u0646 \u064A\u0633\u062A\u0645\u0631. \u064A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0623\u063A\u0644\u0642 \u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642 ${lv(R, "\u0642\u0645\u0645")}.`,
    `2\uFE0F\u20E3 <b>\u0627\u0646\u0639\u0643\u0627\u0633 \u0644\u0644\u0635\u0639\u0648\u062F</b>: \u0625\u0630\u0627 \u0623\u063A\u0644\u0642\u062A \u0634\u0645\u0639\u0629 \u0641\u0648\u0642 ${lv(R, "\u0642\u0645\u0645")}\u060C \u0641\u0642\u062F \u064A\u0646\u0639\u0643\u0633 \u0627\u0644\u0627\u062A\u062C\u0627\u0647. \u064A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0639\u0627\u062F \u062A\u062D\u062A ${lv(S, "\u0642\u064A\u0639\u0627\u0646")}.`
  ] : m.dir === "up" ? [
    `1\uFE0F\u20E3 <b>\u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0627\u0644\u0635\u0639\u0648\u062F</b>: \u0625\u0630\u0627 \u0623\u063A\u0644\u0642\u062A \u0634\u0645\u0639\u0629 \u0641\u0648\u0642 ${lv(R, "\u0642\u0645\u0645")}\u060C \u0641\u0627\u0644\u0635\u0639\u0648\u062F \u0645\u0631\u062C\u0651\u062D \u0623\u0646 \u064A\u0633\u062A\u0645\u0631. \u064A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0623\u063A\u0644\u0642 \u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A ${lv(S, "\u0642\u064A\u0639\u0627\u0646")}.`,
    `2\uFE0F\u20E3 <b>\u0627\u0646\u0639\u0643\u0627\u0633 \u0644\u0644\u0647\u0628\u0648\u0637</b>: \u0625\u0630\u0627 \u0623\u063A\u0644\u0642\u062A \u0634\u0645\u0639\u0629 \u062A\u062D\u062A ${lv(S, "\u0642\u064A\u0639\u0627\u0646")}\u060C \u0641\u0642\u062F \u064A\u0646\u0639\u0643\u0633 \u0627\u0644\u0627\u062A\u062C\u0627\u0647. \u064A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0639\u0627\u062F \u0641\u0648\u0642 ${lv(R, "\u0642\u0645\u0645")}.`
  ] : [
    `1\uFE0F\u20E3 <b>\u0643\u0633\u0631 \u0644\u0644\u0623\u0639\u0644\u0649</b>: \u0625\u063A\u0644\u0627\u0642 \u0641\u0648\u0642 ${lv(R, "\u0642\u0645\u0645")} \u064A\u0641\u062A\u062D \u0627\u0644\u0637\u0631\u064A\u0642 \u0644\u0644\u0635\u0639\u0648\u062F. \u064A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0639\u0627\u062F \u062A\u062D\u062A ${lv(S, "\u0642\u064A\u0639\u0627\u0646")}.`,
    `2\uFE0F\u20E3 <b>\u0643\u0633\u0631 \u0644\u0644\u0623\u0633\u0641\u0644</b>: \u0625\u063A\u0644\u0627\u0642 \u062A\u062D\u062A ${lv(S, "\u0642\u064A\u0639\u0627\u0646")} \u064A\u0641\u062A\u062D \u0627\u0644\u0637\u0631\u064A\u0642 \u0644\u0644\u0647\u0628\u0648\u0637. \u064A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0639\u0627\u062F \u0641\u0648\u0642 ${lv(R, "\u0642\u0645\u0645")}.`
  ];
}
function readMarket(candles) {
  const n = candles.length;
  const c = candles[n - 1];
  if (!c || n < 60) return null;
  const closes = candles.map((x) => x.close);
  const series = seriesOf(candles);
  const a = series.atr[n - 1];
  const e21 = series.e21[n - 1];
  const e50 = series.e50[n - 1];
  const r3 = rsi(closes, 14)[n - 1] ?? null;
  const hist = macd(closes).histogram[n - 1] ?? null;
  const d = dmi(candles, 14, 14);
  const adx = d.adx[n - 1] ?? null;
  const pdi = d.plusDI[n - 1] ?? null;
  const mdi = d.minusDI[n - 1] ?? null;
  const mid = bollinger(closes, 20, 2).middle[n - 1] ?? null;
  const reasons = [];
  const votes = [];
  const vote = (v, up2, down2) => {
    votes.push(v);
    if (v !== "flat") reasons.push(v === "up" ? up2 : down2);
  };
  vote(
    c.close > e21 ? "up" : c.close < e21 ? "down" : "flat",
    "\u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642 \u0645\u062A\u0648\u0633\u0637 21",
    "\u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A \u0645\u062A\u0648\u0633\u0637 21"
  );
  vote(
    e21 > e50 ? "up" : e21 < e50 ? "down" : "flat",
    "\u0627\u0644\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0642\u0635\u064A\u0631 \u0641\u0648\u0642 \u0627\u0644\u0637\u0648\u064A\u0644 (21 \u0641\u0648\u0642 50)",
    "\u0627\u0644\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0642\u0635\u064A\u0631 \u062A\u062D\u062A \u0627\u0644\u0637\u0648\u064A\u0644 (21 \u062A\u062D\u062A 50)"
  );
  if (r3 !== null)
    vote(r3 > 55 ? "up" : r3 < 45 ? "down" : "flat", "RSI \u064A\u0645\u064A\u0644 \u0644\u0644\u0635\u0639\u0648\u062F", "RSI \u064A\u0645\u064A\u0644 \u0644\u0644\u0647\u0628\u0648\u0637");
  if (hist !== null)
    vote(hist > 0 ? "up" : hist < 0 ? "down" : "flat", "MACD \u0632\u062E\u0645\u0647 \u0635\u0627\u0639\u062F", "MACD \u0632\u062E\u0645\u0647 \u0647\u0627\u0628\u0637");
  if (pdi !== null && mdi !== null)
    vote(
      pdi - mdi > 2 ? "up" : mdi - pdi > 2 ? "down" : "flat",
      "\u0636\u063A\u0637 \u0627\u0644\u0634\u0631\u0627\u0621 \u0623\u0642\u0648\u0649 \u0645\u0646 \u0627\u0644\u0628\u064A\u0639 (DI)",
      "\u0636\u063A\u0637 \u0627\u0644\u0628\u064A\u0639 \u0623\u0642\u0648\u0649 \u0645\u0646 \u0627\u0644\u0634\u0631\u0627\u0621 (DI)"
    );
  if (mid !== null)
    vote(
      c.close > mid ? "up" : c.close < mid ? "down" : "flat",
      "\u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642 \u0645\u0646\u062A\u0635\u0641 Bollinger",
      "\u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A \u0645\u0646\u062A\u0635\u0641 Bollinger"
    );
  const up = votes.filter((v) => v === "up").length;
  const down = votes.filter((v) => v === "down").length;
  const total = votes.length;
  const agreement2 = up >= total - 1 && down === 0 ? "\u062A\u0648\u0627\u0641\u0642 \u0635\u0639\u0648\u062F\u064A" : down >= total - 1 && up === 0 ? "\u062A\u0648\u0627\u0641\u0642 \u0647\u0628\u0648\u0637\u064A" : up >= 4 && down <= 1 ? "\u0645\u064A\u0644 \u0635\u0639\u0648\u062F\u064A" : down >= 4 && up <= 1 ? "\u0645\u064A\u0644 \u0647\u0628\u0648\u0637\u064A" : "\u062A\u0639\u0627\u0631\u0636 \u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A";
  const strength = adx === null ? null : adx >= 25 ? "\u0642\u0648\u064A" : adx >= 20 ? "\u0645\u062A\u0648\u0633\u0637" : "\u0636\u0639\u064A\u0641";
  if (adx !== null) reasons.push(`ADX ${adx.toFixed(0)}: \u0627\u0644\u0627\u062A\u062C\u0627\u0647 ${strength}`);
  const read = readCandle(c, a);
  const diGap = pdi !== null && mdi !== null ? pdi - mdi : 0;
  const control = diGap > 5 || diGap > 0 && read.side === "buyers" ? { side: "up", text: diGap > 12 ? "\u0627\u0644\u0645\u0634\u062A\u0631\u0648\u0646 \u0623\u0642\u0648\u0649 \u0628\u0648\u0636\u0648\u062D" : "\u0627\u0644\u0645\u0634\u062A\u0631\u0648\u0646 \u0644\u062F\u064A\u0647\u0645 \u0623\u0641\u0636\u0644\u064A\u0629 \u0628\u0633\u064A\u0637\u0629" } : diGap < -5 || diGap < 0 && read.side === "sellers" ? {
    side: "down",
    text: diGap < -12 ? "\u0627\u0644\u0628\u0627\u0626\u0639\u0648\u0646 \u0623\u0642\u0648\u0649 \u0628\u0648\u0636\u0648\u062D" : "\u0627\u0644\u0628\u0627\u0626\u0639\u0648\u0646 \u0644\u062F\u064A\u0647\u0645 \u0623\u0641\u0636\u0644\u064A\u0629 \u0628\u0633\u064A\u0637\u0629"
  } : { side: "flat", text: "\u062A\u0648\u0627\u0632\u0646 \u0628\u064A\u0646 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0646 \u0648\u0627\u0644\u0628\u0627\u0626\u0639\u064A\u0646" };
  const pivots = knownAt(zigzag(candles), n - 1);
  const highAbove = [...pivots].reverse().find((p) => p.kind === "high" && p.price > c.close);
  const lowBelow = [...pivots].reverse().find((p) => p.kind === "low" && p.price < c.close);
  const beyondHigh = highAbove ? pivots.filter((p) => p.kind === "high" && p.price > highAbove.price).sort((x, y) => x.price - y.price)[0] : void 0;
  const beyondLow = lowBelow ? pivots.filter((p) => p.kind === "low" && p.price < lowBelow.price).sort((x, y) => y.price - x.price)[0] : void 0;
  let inside = 0;
  let tested = 0;
  for (let k = Math.max(15, n - 500); k < n; k++) {
    const prev = candles[k - 1];
    const cur = candles[k];
    const w = series.atr[k - 1];
    tested++;
    if (cur.high <= prev.close + w && cur.low >= prev.close - w) inside++;
  }
  return {
    close: c.close,
    atr: a,
    dir: c.close > e21 && e21 > e50 ? "up" : c.close < e21 && e21 < e50 ? "down" : "flat",
    strength,
    adx,
    control,
    votes: { up, down, flat: total - up - down, total },
    agreement: agreement2,
    reasons,
    resistance: highAbove?.price ?? null,
    support: lowBelow?.price ?? null,
    resistance2: beyondHigh?.price ?? null,
    support2: beyondLow?.price ?? null,
    rangeHit: tested ? { pct: Math.round(100 * inside / tested), n: tested } : null,
    wide: c.high - c.low >= 2 * a
  };
}
var DIR_AR = { up: "\u{1F7E2} \u0635\u0627\u0639\u062F", down: "\u{1F534} \u0647\u0627\u0628\u0637", flat: "\u26AA \u0639\u0631\u0636\u064A" };
function simpleAnalysis(tf, candles, live = {}, system = {}, context = {}) {
  const m = readMarket(candles);
  const c = candles.at(-1);
  if (!m || !c) return `\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0645\u0648\u0639 ${ASK_TF_AR[tf]} \u0643\u0627\u0641\u064A\u0629 \u0628\u0639\u062F \u0644\u0644\u062A\u062D\u0644\u064A\u0644.`;
  const oc = openCandle(c, live);
  const price = oc ? oc.price : m.close;
  const at2 = oc ? live.now ?? oc.start : c.closeTime + 1;
  const step = c.closeTime + 1 - c.openTime;
  const nextClose = c.closeTime + 1 + step;
  const weak = m.strength === "\u0636\u0639\u064A\u0641";
  const sig = system.signal;
  const decision = sig ? `${sig.side === "long" ? "\u{1F7E2} \u0634\u0631\u0627\u0621" : "\u{1F534} \u0628\u064A\u0639"} (\u0625\u0634\u0627\u0631\u0629 \u0627\u0644\u0646\u0638\u0627\u0645 \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u0641\u0631\u064A\u0645)` : "\u23F3 \u0627\u0646\u062A\u0638\u0627\u0631";
  const chase = chaseWarning(candles, m.atr);
  const big = bigPictureLine(context.daily, price);
  const drivers = driverLines(context);
  const why = [];
  if (!sig) {
    if (m.agreement === "\u062A\u0639\u0627\u0631\u0636 \u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A") why.push("\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0645\u062A\u0639\u0627\u0631\u0636\u0629.");
    if (m.dir === "flat") why.push("\u0627\u0644\u0633\u0639\u0631 \u064A\u062A\u062D\u0631\u0643 \u0628\u0634\u0643\u0644 \u0639\u0631\u0636\u064A.");
    else if (weak) why.push("\u0627\u0644\u0627\u062A\u062C\u0627\u0647 \u0636\u0639\u064A\u0641.");
    if (m.wide) why.push("\u0627\u0644\u062A\u0642\u0644\u0628\u0627\u062A \u0645\u0631\u062A\u0641\u0639\u0629: \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0636\u0639\u0641 \u0627\u0644\u0645\u0639\u062A\u0627\u062F.");
    if (oc) why.push("\u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062D\u0627\u0644\u064A\u0629 \u0644\u0645 \u062A\u064F\u063A\u0644\u0642 \u0628\u0639\u062F\u060C \u0641\u062D\u0631\u0643\u062A\u0647\u0627 \u063A\u064A\u0631 \u0645\u0624\u0643\u062F\u0629.");
    if (chase) why.push("\u0627\u0644\u062D\u0631\u0643\u0629 \u0645\u0645\u062A\u062F\u0629: \u0627\u0644\u062F\u062E\u0648\u0644 \u0627\u0644\u0622\u0646 \u0645\u0637\u0627\u0631\u062F\u0629 \u0645\u062A\u0623\u062E\u0631\u0629.");
    if (system.reason) why.push(`\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0646\u0638\u0627\u0645: ${system.reason}`);
    if (!why.length) why.push("\u0644\u0627 \u062A\u0648\u062C\u062F \u0641\u0631\u0635\u0629 \u062A\u0633\u062A\u0648\u0641\u064A \u0634\u0631\u0648\u0637 \u0627\u0644\u0646\u0638\u0627\u0645 \u0627\u0644\u0622\u0646.");
  }
  return [
    ...summaryBox(tf, candles, price, context),
    `\u{1F4B0} <code>${p22(price)}</code> \xB7 ${esc(clock(at2))} \xB7 ${DIR_AR[m.dir]}${weak ? " \u0636\u0639\u064A\u0641" : ""}`,
    `\u{1F916} <b>\u0627\u0644\u0642\u0631\u0627\u0631: ${decision}</b>`,
    ...sig ? [`\u{1F4CC} \u0627\u0644\u0648\u0642\u0641 ${p22(sig.stop)}: \u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0635\u0641\u0642\u0629 \u0641\u064A \u0631\u0633\u0627\u0644\u0629 \u0627\u0644\u0625\u0634\u0627\u0631\u0629.`] : [`\u{1F4CC} ${esc(why[0])}`],
    ...chase ? [chase] : [],
    ...big ? [big] : [],
    ...drivers,
    "",
    `\u23F3 \u0635\u0627\u0644\u062D \u062D\u062A\u0649 ${esc(clock(nextClose))} \xB7 <i>\u062A\u062D\u0644\u064A\u0644 \u0641\u0642\u0637\u060C \u0644\u064A\u0633 \u062A\u0648\u0635\u064A\u0629. \u0644\u0644\u0645\u0632\u064A\u062F: \xAB\u{1F50D} \u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644\xBB.</i>`
  ].join("\n");
}
function bigPictureLine(daily, price) {
  if (!daily || daily.length < 200) return null;
  const avg = daily.slice(-200).reduce((s, c) => s + c.close, 0) / 200;
  const pct = (price - avg) / avg * 100;
  return price >= avg ? `\u{1F9ED} \u0627\u0644\u0635\u0648\u0631\u0629 \u0627\u0644\u0643\u0628\u064A\u0631\u0629: \u{1F7E2} \u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642 \u0645\u062A\u0648\u0633\u0637 200 \u064A\u0648\u0645 (${p22(avg)}\u060C +${pct.toFixed(1)}%): \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0643\u0628\u064A\u0631 \u0635\u0627\u0639\u062F.` : `\u{1F9ED} \u0627\u0644\u0635\u0648\u0631\u0629 \u0627\u0644\u0643\u0628\u064A\u0631\u0629: \u{1F534} \u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A \u0645\u062A\u0648\u0633\u0637 200 \u064A\u0648\u0645 (${p22(avg)}\u060C ${pct.toFixed(1)}%): \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0643\u0628\u064A\u0631 \u0647\u0627\u0628\u0637.`;
}
function driverLines(ctx) {
  const lines = [];
  const u = ctx.usd;
  if (u) {
    const c = u.changePct;
    const sign = `${c >= 0 ? "+" : ""}${c.toFixed(2)}% \u0641\u064A ${u.hours} \u0633\u0627\u0639\u0629`;
    lines.push(
      c >= 0.15 ? `\u{1F4B5} \u0645\u062D\u0631\u0651\u0643 \u0627\u0644\u064A\u0648\u0645: \u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u064A\u0642\u0648\u0649 (${sign}): \u0636\u063A\u0637 \u0639\u0644\u0649 \u0627\u0644\u0630\u0647\u0628 \u0639\u0627\u062F\u0629\u064B.` : c <= -0.15 ? `\u{1F4B5} \u0645\u062D\u0631\u0651\u0643 \u0627\u0644\u064A\u0648\u0645: \u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u064A\u0636\u0639\u0641 (${sign}): \u062F\u0639\u0645 \u0644\u0644\u0630\u0647\u0628 \u0639\u0627\u062F\u0629\u064B.` : `\u{1F4B5} \u0645\u062D\u0631\u0651\u0643 \u0627\u0644\u064A\u0648\u0645: \u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0645\u0633\u062A\u0642\u0631 (${sign}).`
    );
  }
  const next = ctx.now === void 0 ? void 0 : ctx.events?.find((e) => e.at > ctx.now);
  if (next && ctx.now !== void 0) {
    const h = (next.at - ctx.now) / 36e5;
    lines.push(
      `\u{1F4C5} \u062E\u0628\u0631 \u0642\u0648\u064A ${h < 1 ? `\u0628\u0639\u062F ${Math.max(1, Math.round(h * 60))} \u062F\u0642\u064A\u0642\u0629` : `\u0628\u0639\u062F ${Math.round(h)} \u0633\u0627\u0639\u0629`}: ${esc(next.title)} (${esc(clock(next.at))}).`
    );
  }
  return lines;
}
function chaseWarning(candles, atr2) {
  const n = candles.length;
  if (n < 7 || !(atr2 > 0)) return null;
  const move = candles[n - 1].close - candles[n - 7].close;
  const last3 = candles.slice(-3);
  const allWith = last3.every((c) => move > 0 ? c.close > c.open : c.close < c.open);
  if (Math.abs(move) < 3 * atr2 || !allWith) return null;
  return `\u{1F3C3} \u0627\u0644\u062D\u0631\u0643\u0629 \u0645\u0645\u062A\u062F\u0629: ${move > 0 ? "\u0635\u0639\u062F" : "\u0646\u0632\u0644"} ${p22(Math.abs(move))}$ (${(Math.abs(move) / atr2).toFixed(1)} ATR) \u0641\u064A 6 \u0634\u0645\u0648\u0639 \u0628\u0644\u0627 \u0627\u0633\u062A\u0631\u0627\u062D\u0629. \u0644\u0627 \u062A\u0637\u0627\u0631\u062F: \u0627\u0646\u062A\u0638\u0631 \u0627\u0633\u062A\u0631\u0627\u062D\u0629 \u0623\u0648 \u0627\u0631\u062A\u062F\u0627\u062F\u0627\u064B.`;
}
function summaryBox(tf, candles, price, context = {}) {
  const m = readMarket(candles);
  if (!m) return [];
  const head = m.dir === "up" ? "\u{1F7E2} <b>\u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646: \u0635\u0627\u0639\u062F</b>" : m.dir === "down" ? "\u{1F534} <b>\u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646: \u0646\u0627\u0632\u0644</b>" : `\u26AA <b>\u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646: \u0639\u0631\u0636\u064A</b>${m.agreement.startsWith("\u0645\u064A\u0644") ? ` \xB7 ${m.agreement === "\u0645\u064A\u0644 \u0635\u0639\u0648\u062F\u064A" ? "\u064A\u0645\u064A\u0644 \u0644\u0644\u0635\u0639\u0648\u062F" : "\u064A\u0645\u064A\u0644 \u0644\u0644\u0646\u0632\u0648\u0644"}` : ""}`;
  const strength = m.strength ? ` \xB7 \u0642\u0648\u0629 ${m.strength === "\u0642\u0648\u064A" ? "\u0642\u0648\u064A\u0629" : m.strength === "\u0645\u062A\u0648\u0633\u0637" ? "\u0645\u062A\u0648\u0633\u0637\u0629" : "\u0636\u0639\u064A\u0641\u0629"}` : "";
  const up = m.resistance === null ? `\u{1F4C8} \u0627\u0644\u0633\u0639\u0631 \u0639\u0646\u062F \u0642\u0645\u0645 \u062C\u062F\u064A\u062F\u0629: \u0627\u0644\u0635\u0639\u0648\u062F \u0645\u0633\u062A\u0645\u0631 \u0645\u0627 \u062F\u0627\u0645 \u0641\u0648\u0642 ${p22(price - m.atr)}` : `\u{1F4C8} \u0641\u0648\u0642 ${p22(m.resistance)} \u2190 \u0635\u0639\u0648\u062F \u0646\u062D\u0648 ${p22(m.resistance2 ?? m.resistance + m.atr)}`;
  const down = m.support === null ? `\u{1F4C9} \u0627\u0644\u0633\u0639\u0631 \u0639\u0646\u062F \u0642\u064A\u0639\u0627\u0646 \u062C\u062F\u064A\u062F\u0629: \u0627\u0644\u0646\u0632\u0648\u0644 \u0645\u0633\u062A\u0645\u0631 \u0645\u0627 \u062F\u0627\u0645 \u062A\u062D\u062A ${p22(price + m.atr)}` : `\u{1F4C9} \u062A\u062D\u062A ${p22(m.support)} \u2190 \u0646\u0632\u0648\u0644 \u0646\u062D\u0648 ${p22(m.support2 ?? m.support - m.atr)}`;
  const warn = [];
  const next = context.now === void 0 ? void 0 : context.events?.find((e) => e.at > context.now);
  if (next && context.now !== void 0 && next.at - context.now <= 4 * 36e5) {
    const h = (next.at - context.now) / 36e5;
    warn.push(
      `\u26A0\uFE0F \u062E\u0628\u0631 \u0642\u0648\u064A ${h < 1 ? `\u0628\u0639\u062F ${Math.max(1, Math.round(h * 60))} \u062F\u0642\u064A\u0642\u0629` : `\u0628\u0639\u062F ${Math.round(h)} \u0633\u0627\u0639\u0629`}: ${esc(next.title)}`
    );
  }
  if (chaseWarning(candles, m.atr)) warn.push("\u26A0\uFE0F \u0627\u0644\u062D\u0631\u0643\u0629 \u0645\u0645\u062A\u062F\u0629: \u0644\u0627 \u062A\u0637\u0627\u0631\u062F");
  return [
    `\u{1F9ED} <b>\u0627\u0644\u062E\u0644\u0627\u0635\u0629 \xB7 ${ASK_TF_AR[tf]}</b>`,
    "\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501",
    `${head}${strength}`,
    m.dir === "down" ? down : up,
    m.dir === "down" ? up : down,
    `\u{1F4CF} \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629 \u063A\u0627\u0644\u0628\u0627\u064B \u0628\u064A\u0646 ${p22(price - m.atr)} \u0648${p22(price + m.atr)} (\u0627\u0644\u062D\u0631\u0643\u0629 \u0627\u0644\u0645\u0639\u062A\u0627\u062F\u0629 \xB1${p22(m.atr)}$)${m.rangeHit ? `
   \u0628\u0642\u064A\u062A \u062F\u0627\u062E\u0644 \u0647\u0630\u0627 \u0627\u0644\u0646\u0637\u0627\u0642 \u0641\u064A ${m.rangeHit.pct}% \u0645\u0646 \u0622\u062E\u0631 ${m.rangeHit.n} \u0634\u0645\u0639\u0629` : ""}`,
    ...warn,
    ...context.council ?? [],
    "\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501",
    "<i>\u0627\u0644\u0645\u064A\u0644 \u064A\u0635\u0641 \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646\u060C \u0648\u0644\u0627 \u064A\u0636\u0645\u0646 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629.</i>",
    ""
  ];
}

// src/server/ai.ts
var AI_LABEL = { groq: "\u{1F916} Groq", gemini: "\u2728 Gemini" };
var AI_MODELS = {
  groq: ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
  gemini: ["gemini-3.5-flash", "gemini-4-hydrogen", "gemini-flash-latest"]
};
var AI_DEADLINE_MS = 28e3;
var AI_MODEL_MS = 15e3;
var AI_TFS = ["5m", "15m", "1h", "4h", "1d"];
var DIR = { up: "\u0635\u0627\u0639\u062F", down: "\u0646\u0627\u0632\u0644", flat: "\u0639\u0631\u0636\u064A" };
var n2 = (x) => x === null ? "\u0644\u0627 \u064A\u0648\u062C\u062F" : x.toFixed(2);
function marketBrief(sets, price, context = {}) {
  const lines = [];
  for (const tf of AI_TFS) {
    const c = sets[tf] ?? [];
    const m = readMarket(c);
    const last = c.at(-1);
    if (!m || !last) continue;
    const v = m.votes;
    lines.push(
      [
        `[${ASK_TF_AR[tf]}] \u0622\u062E\u0631 \u0625\u063A\u0644\u0627\u0642 ${last.close.toFixed(2)} (${clock(last.closeTime + 1)})`,
        `\u0627\u0644\u0627\u062A\u062C\u0627\u0647 ${DIR[m.dir]}\u060C \u0627\u0644\u0642\u0648\u0629 ${m.strength ?? "\u063A\u064A\u0631 \u0645\u062D\u0633\u0648\u0628\u0629"}${m.adx === null ? "" : ` (ADX ${m.adx.toFixed(0)})`}`,
        `${m.control.text}`,
        `\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A: ${v.up} \u0635\u0627\u0639\u062F\u0629\u060C ${v.down} \u0647\u0627\u0628\u0637\u0629\u060C ${v.flat} \u0645\u062D\u0627\u064A\u062F\u0629 \u0645\u0646 ${v.total} (${m.agreement})`,
        `\u0645\u0642\u0627\u0648\u0645\u0629 ${n2(m.resistance)} \u062B\u0645 ${n2(m.resistance2)}\u060C \u062F\u0639\u0645 ${n2(m.support)} \u062B\u0645 ${n2(m.support2)}`,
        `\u0627\u0644\u062D\u0631\u0643\u0629 \u0627\u0644\u0645\u0639\u062A\u0627\u062F\u0629 \u0644\u0644\u0634\u0645\u0639\u0629 \xB1${m.atr.toFixed(2)}$${m.wide ? "\u060C \u0648\u0622\u062E\u0631 \u0634\u0645\u0639\u0629 \u0643\u0627\u0646\u062A \u0623\u0643\u0628\u0631 \u0645\u0646 \u0636\u0639\u0641\u0647\u0627" : ""}`,
        chaseWarning(c, m.atr) ?? ""
      ].filter(Boolean).join(" \xB7 ")
    );
  }
  if (!lines.length) return null;
  const extra = [
    bigPictureLine(context.daily, price),
    ...driverLines({ ...context, events: (context.events ?? []).slice(0, 3) })
  ].filter((x) => x !== null);
  return [`\u0633\u0639\u0631 \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u0622\u0646 ${price.toFixed(2)}`, ...lines, ...extra].join("\n");
}
var AI_RULES = [
  "\u0623\u0646\u062A \u0645\u062D\u0644\u0644 \u0641\u0646\u064A \u0644\u0633\u0639\u0631 \u0627\u0644\u0630\u0647\u0628 (XAUUSD) \u062A\u0643\u062A\u0628 \u0644\u0645\u062A\u062F\u0627\u0648\u0644 \u0639\u0627\u062F\u064A \u0628\u0627\u0644\u0644\u063A\u0629 \u0627\u0644\u0639\u0631\u0628\u064A\u0629 \u0627\u0644\u0628\u0633\u064A\u0637\u0629.",
  "\u062D\u0644\u0651\u0644 \u0641\u0642\u0637 \u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0645\u0639\u0637\u0627\u0629 \u0644\u0643\u060C \u0648\u0644\u0627 \u062A\u062E\u062A\u0631\u0639 \u0623\u064A \u0633\u0639\u0631 \u0623\u0648 \u0645\u0624\u0634\u0631 \u0623\u0648 \u062E\u0628\u0631 \u063A\u064A\u0631 \u0645\u0630\u0643\u0648\u0631.",
  "\u0644\u0627 \u062A\u0643\u062A\u0628 \u0646\u0633\u0628\u0629 \u0627\u062D\u062A\u0645\u0627\u0644 \u0648\u0644\u0627 \u062A\u0639\u062F \u0628\u0631\u0628\u062D\u060C \u0648\u0644\u0627 \u062A\u0642\u0644 \xAB\u0627\u062F\u062E\u0644 \u0627\u0644\u0622\u0646\xBB. \u0627\u0644\u0633\u0648\u0642 \u0642\u062F \u064A\u062E\u0627\u0644\u0641 \u0623\u064A \u062A\u062D\u0644\u064A\u0644.",
  "\u0627\u0643\u062A\u0628 \u0646\u0635\u0627\u064B \u0639\u0627\u062F\u064A\u0627\u064B \u0628\u0644\u0627 Markdown \u0648\u0628\u0644\u0627 \u062C\u062F\u0627\u0648\u0644\u060C \u0648\u0627\u0633\u062A\u062E\u062F\u0645 \u0641\u0642\u0637 \u0647\u0630\u0647 \u0627\u0644\u0631\u0645\u0648\u0632: \u{1F7E2} \u0644\u0644\u0635\u0639\u0648\u062F\u060C \u{1F534} \u0644\u0644\u0646\u0632\u0648\u0644\u060C \u26AA \u0644\u0644\u0645\u062D\u0627\u064A\u062F.",
  "\u0627\u0644\u0637\u0648\u0644 \u0623\u0642\u0644 \u0645\u0646 1500 \u062D\u0631\u0641\u060C \u0628\u0647\u0630\u0627 \u0627\u0644\u062A\u0631\u062A\u064A\u0628 \u0648\u0628\u0647\u0630\u0647 \u0627\u0644\u0639\u0646\u0627\u0648\u064A\u0646:",
  "\u0627\u0644\u062E\u0644\u0627\u0635\u0629: \u0633\u0637\u0631 \u0648\u0627\u062D\u062F \u0639\u0646 \u062D\u0627\u0644 \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646.",
  "\u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A: \u0633\u0637\u0631 \u0644\u0643\u0644 \u0641\u0631\u064A\u0645\u060C \u0648\u0627\u0630\u0643\u0631 \u0625\u0646 \u0643\u0627\u0646\u062A \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A \u0645\u062A\u0641\u0642\u0629 \u0623\u0648 \u0645\u062A\u0639\u0627\u0631\u0636\u0629.",
  "\u0627\u0644\u0645\u0633\u062A\u0648\u064A\u0627\u062A: \u0623\u0647\u0645 \u0645\u0642\u0627\u0648\u0645\u0629 \u0648\u0623\u0647\u0645 \u062F\u0639\u0645.",
  "\u0627\u0644\u0633\u064A\u0646\u0627\u0631\u064A\u0648 \u0627\u0644\u0623\u0648\u0644 \u0648\u0627\u0644\u0633\u064A\u0646\u0627\u0631\u064A\u0648 \u0627\u0644\u062B\u0627\u0646\u064A: \u0645\u0627\u0630\u0627 \u064A\u062D\u062F\u062B \u0641\u0648\u0642 \u0627\u0644\u0645\u0642\u0627\u0648\u0645\u0629 \u0648\u062A\u062D\u062A \u0627\u0644\u062F\u0639\u0645.",
  "\u0627\u0646\u062A\u0628\u0647: \u0627\u0644\u0623\u062E\u0628\u0627\u0631\u060C \u0623\u0648 \u0627\u0644\u062D\u0631\u0643\u0629 \u0627\u0644\u0645\u0645\u062A\u062F\u0629\u060C \u0623\u0648 \u0627\u0644\u062A\u0639\u0627\u0631\u0636 \u0628\u064A\u0646 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A."
].join("\n");
async function callOne(name, model, key, brief, rules, fetchFn, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    if (name === "groq") {
      const res2 = await fetchFn("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal: ctrl.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: rules },
            { role: "user", content: brief }
          ],
          temperature: 0.3,
          max_completion_tokens: 2e3,
          ...model.startsWith("openai/") ? { reasoning_effort: "low" } : {}
        })
      });
      if (!res2.ok) throw new Error(`${model}: ${res2.status}`);
      const j2 = await res2.json();
      return j2.choices?.[0]?.message?.content?.trim() ?? "";
    }
    const res = await fetchFn(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        signal: ctrl.signal,
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: rules }] },
          contents: [{ role: "user", parts: [{ text: brief }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 4096 }
        })
      }
    );
    if (!res.ok) throw new Error(`${model}: ${res.status}`);
    const j = await res.json();
    return (j.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  } finally {
    clearTimeout(timer);
  }
}
async function askAi(name, key, brief, {
  fetchFn = fetch,
  modelMs = AI_MODEL_MS,
  deadlineMs = AI_DEADLINE_MS,
  clock: clock2 = Date.now,
  rules = AI_RULES
} = {}) {
  if (!key) return { ok: false, error: "no key" };
  const errors = [];
  const end = clock2() + deadlineMs;
  for (const model of AI_MODELS[name]) {
    const left = end - clock2();
    if (left < 2e3) {
      errors.push("out of time");
      break;
    }
    try {
      const text = await callOne(name, model, key, brief, rules, fetchFn, Math.min(modelMs, left));
      if (text) return { ok: true, text, model };
      errors.push(`${model}: empty`);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { ok: false, error: errors.join("; ") };
}
var MAX_TEXT = 3300;
function aiReply(name, result) {
  if (!result.ok)
    return `${AI_LABEL[name]}
\u26A0\uFE0F \u0627\u0644\u0645\u0633\u0627\u0639\u062F \u0644\u0645 \u064A\u0631\u062F \u0627\u0644\u0622\u0646 (${esc(result.error.slice(0, 200))}). \u062C\u0631\u0651\u0628 \u0628\u0639\u062F \u0642\u0644\u064A\u0644\u060C \u0623\u0648 \u0627\u0633\u062A\u062E\u062F\u0645 \u0623\u0632\u0631\u0627\u0631 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A.`;
  const text = result.text.length > MAX_TEXT ? `${result.text.slice(0, MAX_TEXT)}\u2026` : result.text;
  return [
    `${AI_LABEL[name]} <b>\xB7 \u062A\u062D\u0644\u064A\u0644 \u0643\u0644 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A</b>`,
    "",
    esc(text),
    "",
    `<i>\u0631\u0623\u064A \u0630\u0643\u0627\u0621 \u0627\u0635\u0637\u0646\u0627\u0639\u064A (${esc(result.model)}) \u0645\u0628\u0646\u064A \u0639\u0644\u0649 \u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0646\u0638\u0627\u0645\u060C \u063A\u064A\u0631 \u0645\u062E\u062A\u0628\u0631\u060C \u0648\u0644\u064A\u0633 \u062A\u0648\u0635\u064A\u0629.</i>`
  ].join("\n");
}
var AI_VOTE_RULES = [
  "\u0623\u0646\u062A \u0645\u062D\u0644\u0644 \u0641\u0646\u064A \u0644\u0633\u0639\u0631 \u0627\u0644\u0630\u0647\u0628. \u0644\u0643\u0644 \u0641\u0631\u064A\u0645\u060C \u0642\u0631\u0651\u0631: \u0647\u0644 \u0633\u062A\u063A\u0644\u0642 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u0641\u0631\u064A\u0645 \u0623\u0639\u0644\u0649 \u0645\u0646 \u0627\u0641\u062A\u062A\u0627\u062D\u0647\u0627 (up) \u0623\u0645 \u0623\u062F\u0646\u0649 (down)\u061F",
  "\u0625\u0630\u0627 \u0644\u0645 \u064A\u0643\u0646 \u0644\u062F\u064A\u0643 \u0631\u0623\u064A\u060C \u0627\u0643\u062A\u0628 flat. \u0627\u0639\u062A\u0645\u062F \u0641\u0642\u0637 \u0639\u0644\u0649 \u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0645\u0639\u0637\u0627\u0629.",
  "\u0623\u062C\u0628 \u0628\u0633\u0637\u0631 \u0648\u0627\u062D\u062F \u0641\u0642\u0637 \u0628\u0627\u0644\u0625\u0646\u062C\u0644\u064A\u0632\u064A\u0629 \u0628\u0647\u0630\u0627 \u0627\u0644\u0634\u0643\u0644 \u0628\u0627\u0644\u0636\u0628\u0637\u060C \u062F\u0648\u0646 \u0623\u064A \u0643\u0644\u0645\u0629 \u0623\u062E\u0631\u0649:",
  "VOTES 5m:up 15m:down 1h:flat 4h:up 1d:down"
].join("\n");
function parseVotes(text) {
  const out = {};
  for (const m of text.matchAll(/\b(5m|15m|1h|4h|1d)\s*[:=]\s*(up|down|flat)\b/gi))
    out[m[1].toLowerCase()] = m[2].toLowerCase();
  return out;
}
var VOTER_LABEL = {
  ...AI_LABEL,
  trend: "\u{1F4C8} \u0645\u062D\u0644\u0644 \u0627\u0644\u0627\u062A\u062C\u0627\u0647",
  now: "\u26A1 \u0645\u062D\u0644\u0644 \u0627\u0644\u0644\u062D\u0638\u0629",
  macro: "\u{1F4B5} \u0645\u062D\u0644\u0644 \u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0648\u0627\u0644\u0641\u0636\u0629",
  stat: "\u{1F4CA} \u0627\u0644\u0625\u062D\u0635\u0627\u0626\u064A",
  liquidity: "\u{1FAA4} \u0645\u062D\u0644\u0644 \u0627\u0644\u0633\u064A\u0648\u0644\u0629"
};
var MAX_VOTES = 3e3;
function parseAiVotes(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (v) => typeof v === "object" && v !== null && Object.hasOwn(VOTER_LABEL, v.ai) && AI_TFS.includes(v.tf) && (v.dir === "up" || v.dir === "down" || v.dir === "flat") && typeof v.at === "number" && typeof v.start === "number"
  );
}
function nextOpen(at2, step, lastOpen) {
  let s = lastOpen === void 0 ? Math.floor(at2 / step) * step : lastOpen;
  while (s <= at2) s += step;
  return s;
}
function scoreVotes(votes, candles, steps, now) {
  const out = [];
  for (const v of votes) {
    if (v.hit !== void 0) {
      out.push(v);
      continue;
    }
    const wait = Math.max(4 * steps[v.tf], 4 * 864e5);
    const c = candles[v.tf]?.find((k) => k.openTime >= v.start && k.openTime < v.start + wait);
    if (c) {
      out.push({
        ...v,
        hit: v.dir === "flat" ? null : v.dir === "up" ? c.close > c.open : c.close < c.open
      });
      continue;
    }
    if (now < v.start + wait) out.push(v);
  }
  return out.slice(-MAX_VOTES);
}
function voteBoardLines(votes) {
  const lines = [
    "",
    "\u{1F916}\u2728\u{1F465} <b>\u0622\u0631\u0627\u0621 \u0627\u0644\u0645\u0633\u0627\u0639\u062F\u064A\u0646 \u0648\u0627\u0644\u0645\u062C\u0644\u0633: \u0647\u0644 \u0623\u0635\u0627\u0628\u0648\u0627 \u0644\u0648\u0646 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629\u061F</b> (\u0627\u0644\u0635\u062F\u0641\u0629 = 50%)"
  ];
  const voters = Object.keys(VOTER_LABEL).filter(
    (ai) => ai === "groq" || ai === "gemini" || votes.some((v) => v.ai === ai)
  );
  for (const ai of voters) {
    const parts = [];
    for (const tf of AI_TFS) {
      const done = votes.filter((v) => v.ai === ai && v.tf === tf && typeof v.hit === "boolean");
      if (!done.length) continue;
      const hits = done.filter((v) => v.hit).length;
      const p = hits / done.length;
      const half = 1.96 * Math.sqrt(p * (1 - p) / done.length);
      const mark = done.length < 30 ? "\u23F3" : p - half > 0.5 ? "\u2705" : p + half < 0.5 ? "\u274C" : "\u26AA";
      parts.push(`${ASK_TF_AR[tf]} ${Math.round(p * 100)}% \u0645\u0646 ${done.length} ${mark}`);
    }
    lines.push(`${VOTER_LABEL[ai]}: ${parts.length ? parts.join(" \xB7 ") : "\u0644\u0627 \u0622\u0631\u0627\u0621 \u0645\u0642\u0627\u0633\u0629 \u0628\u0639\u062F"}`);
  }
  lines.push(
    "<i>\u23F3 \u0623\u0642\u0644 \u0645\u0646 30 \u0631\u0623\u064A\u0627\u064B \xB7 \u2705 \u0623\u0641\u0636\u0644 \u0645\u0646 \u0627\u0644\u0635\u062F\u0641\u0629 \u0628\u062B\u0642\u0629 \xB7 \u274C \u0623\u0633\u0648\u0623 \u0645\u0646 \u0627\u0644\u0635\u062F\u0641\u0629 \xB7 \u26AA \u0644\u0627 \u064A\u062E\u062A\u0644\u0641 \u0639\u0646 \u0627\u0644\u0635\u062F\u0641\u0629. \u0622\u0631\u0627\u0621 \u0627\u0644\u0645\u0633\u0627\u0639\u062F\u064A\u0646 \u062A\u064F\u062C\u0645\u0639 \u0643\u0644 15 \u062F\u0642\u064A\u0642\u0629 \u0648\u0622\u0631\u0627\u0621 \u0627\u0644\u0645\u062C\u0644\u0633 \u0643\u0644 \u0633\u0627\u0639\u0629\u060C \u0628\u0635\u0645\u062A\u060C \u0648\u0644\u0627 \u062A\u064F\u0631\u0633\u0644 \u0643\u0625\u0634\u0627\u0631\u0627\u062A.</i>"
  );
  return lines;
}

// src/server/auth.ts
var MIN_SECRET_LENGTH = 16;
function secretMatches(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string") return false;
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}

// src/server/commands.ts
import Decimal3 from "npm:decimal.js@10.6.0";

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

// src/server/council.ts
var AI_MEMBERS = ["trend", "now", "macro"];
var RULE_MEMBERS = ["stat", "liquidity"];
var MEMBERS = [...AI_MEMBERS, ...RULE_MEMBERS];
var MEMBER_LABEL = {
  trend: "\u{1F4C8} \u0645\u062D\u0644\u0644 \u0627\u0644\u0627\u062A\u062C\u0627\u0647",
  now: "\u26A1 \u0645\u062D\u0644\u0644 \u0627\u0644\u0644\u062D\u0638\u0629",
  macro: "\u{1F4B5} \u0645\u062D\u0644\u0644 \u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0648\u0627\u0644\u0641\u0636\u0629",
  stat: "\u{1F4CA} \u0627\u0644\u0625\u062D\u0635\u0627\u0626\u064A",
  liquidity: "\u{1FAA4} \u0645\u062D\u0644\u0644 \u0627\u0644\u0633\u064A\u0648\u0644\u0629"
};
var MEMBER = {
  trend: {
    label: MEMBER_LABEL.trend,
    ai: "groq",
    tfs: ["4h", "1d"],
    role: "\u0623\u0646\u062A \u0645\u062D\u0644\u0644 \u0627\u0644\u0627\u062A\u062C\u0627\u0647 \u0627\u0644\u0643\u0628\u064A\u0631 \u0641\u064A \u0641\u0631\u064A\u0642 \u062A\u062F\u0627\u0648\u0644 \u0627\u0644\u0630\u0647\u0628. \u062A\u0631\u0649 \u0641\u0642\u0637 \u0641\u0631\u064A\u0645\u064A 4 \u0633\u0627\u0639\u0627\u062A \u0648\u0627\u0644\u064A\u0648\u0645 \u0648\u0645\u062A\u0648\u0633\u0637 200 \u064A\u0648\u0645. \u0623\u062C\u0628: \u0625\u0644\u0649 \u0623\u064A\u0646 \u064A\u0630\u0647\u0628 \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0643\u0628\u064A\u0631\u060C \u0648\u0645\u0627 \u0627\u0644\u0645\u0633\u062A\u0648\u0649 \u0627\u0644\u0630\u064A \u064A\u063A\u064A\u0651\u0631 \u0631\u0623\u064A\u0643\u061F"
  },
  now: {
    label: MEMBER_LABEL.now,
    ai: "groq",
    tfs: ["5m", "15m"],
    role: "\u0623\u0646\u062A \u0645\u062D\u0644\u0644 \u0627\u0644\u0644\u062D\u0638\u0629 \u0641\u064A \u0641\u0631\u064A\u0642 \u062A\u062F\u0627\u0648\u0644 \u0627\u0644\u0630\u0647\u0628. \u062A\u0631\u0649 \u0641\u0642\u0637 \u0641\u0631\u064A\u0645\u064A 5 \u062F\u0642\u0627\u0626\u0642 \u064815 \u062F\u0642\u064A\u0642\u0629. \u0623\u062C\u0628: \u0645\u0627\u0630\u0627 \u064A\u062D\u062F\u062B \u0627\u0644\u0622\u0646\u060C \u0648\u0647\u0644 \u0627\u0644\u062D\u0631\u0643\u0629 \u0645\u0645\u062A\u062F\u0629 \u0623\u0648 \u062A\u062A\u0639\u0628\u060C \u0648\u0645\u0627 \u0627\u0644\u0645\u0633\u062A\u0648\u0649 \u0627\u0644\u0623\u0642\u0631\u0628 \u0627\u0644\u0645\u0647\u0645\u061F"
  },
  macro: {
    label: MEMBER_LABEL.macro,
    ai: "groq",
    tfs: ["1h"],
    role: "\u0623\u0646\u062A \u0645\u062D\u0644\u0644 \u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0648\u0627\u0644\u0641\u0636\u0629 \u0641\u064A \u0641\u0631\u064A\u0642 \u062A\u062F\u0627\u0648\u0644 \u0627\u0644\u0630\u0647\u0628. \u062A\u0631\u0649 \u0642\u0648\u0629 \u0627\u0644\u062F\u0648\u0644\u0627\u0631\u060C \u0648\u062D\u0631\u0643\u0629 \u0627\u0644\u0641\u0636\u0629 (\u062A\u0633\u0628\u0642 \u0627\u0644\u0630\u0647\u0628 \u0623\u062D\u064A\u0627\u0646\u0627\u064B)\u060C \u0648\u0627\u0644\u0623\u062E\u0628\u0627\u0631 \u0627\u0644\u0642\u0648\u064A\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629\u060C \u0648\u0642\u0631\u0627\u0621\u0629 \u0641\u0631\u064A\u0645 \u0627\u0644\u0633\u0627\u0639\u0629. \u0623\u062C\u0628: \u0647\u0644 \u064A\u062F\u0639\u0645 \u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0648\u0627\u0644\u0641\u0636\u0629 \u0648\u0627\u0644\u0623\u062E\u0628\u0627\u0631 \u0635\u0639\u0648\u062F \u0627\u0644\u0630\u0647\u0628 \u0623\u0645 \u0646\u0632\u0648\u0644\u0647 \u0627\u0644\u064A\u0648\u0645\u060C \u0648\u0647\u0644 \u064A\u0648\u062C\u062F \u062E\u0628\u0631 \u0642\u062F \u064A\u0642\u0644\u0628 \u0627\u0644\u0633\u0648\u0642\u061F"
  }
};
function memberBrief(m, sets, price, context) {
  const only = (tfs) => Object.fromEntries(tfs.map((tf) => [tf, sets[tf] ?? []]));
  if (m === "trend") return marketBrief(only(MEMBER.trend.tfs), price, { daily: context.daily });
  if (m === "now") return marketBrief(only(MEMBER.now.tfs), price, {});
  const brief = marketBrief(only(MEMBER.macro.tfs), price, {
    usd: context.usd,
    events: context.events,
    now: context.now
  });
  const ag = context.silver;
  return brief && ag ? `${brief}
\u0627\u0644\u0641\u0636\u0629: ${ag.changePct >= 0 ? "+" : ""}${ag.changePct.toFixed(2)}% \u0641\u064A \u0622\u062E\u0631 ${ag.hours} \u0633\u0627\u0639\u0629.` : brief;
}
var votesLine = (tfs) => `VOTES ${tfs.map((tf) => `${tf}:up`).join(" ")}`;
function memberRules(m) {
  return [
    MEMBER[m].role,
    "\u062D\u0644\u0651\u0644 \u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0645\u0639\u0637\u0627\u0629 \u0641\u0642\u0637\u060C \u0648\u0644\u0627 \u062A\u062E\u062A\u0631\u0639 \u0634\u064A\u0626\u0627\u064B. \u0644\u0627 \u0646\u0633\u0628 \u0627\u062D\u062A\u0645\u0627\u0644 \u0648\u0644\u0627 \u0648\u0639\u0648\u062F. \u0639\u0631\u0628\u064A\u0629 \u0628\u0633\u064A\u0637\u0629.",
    "\u0627\u0643\u062A\u0628 \u062B\u0644\u0627\u062B\u0629 \u0623\u0633\u0637\u0631 \u0642\u0635\u064A\u0631\u0629 \u0639\u0644\u0649 \u0627\u0644\u0623\u0643\u062B\u0631\u060C \u0628\u0644\u0627 Markdown\u060C \u062B\u0645 \u0633\u0637\u0631\u0627\u064B \u0623\u062E\u064A\u0631\u0627\u064B \u0628\u0627\u0644\u0625\u0646\u062C\u0644\u064A\u0632\u064A\u0629 \u0628\u0647\u0630\u0627 \u0627\u0644\u0634\u0643\u0644 (up \u0623\u0648 down \u0623\u0648 flat \u0644\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629):",
    votesLine(MEMBER[m].tfs)
  ].join("\n");
}
function memberVoteRules(m) {
  return [
    MEMBER[m].role,
    "\u0644\u0643\u0644 \u0641\u0631\u064A\u0645: \u0647\u0644 \u0633\u062A\u063A\u0644\u0642 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629 \u0623\u0639\u0644\u0649 \u0645\u0646 \u0627\u0641\u062A\u062A\u0627\u062D\u0647\u0627 (up) \u0623\u0645 \u0623\u062F\u0646\u0649 (down)\u061F \u0628\u0644\u0627 \u0631\u0623\u064A: flat.",
    "\u0623\u062C\u0628 \u0628\u0633\u0637\u0631 \u0648\u0627\u062D\u062F \u0641\u0642\u0637 \u0628\u0627\u0644\u0625\u0646\u062C\u0644\u064A\u0632\u064A\u0629 \u0628\u0647\u0630\u0627 \u0627\u0644\u0634\u0643\u0644 \u0628\u0627\u0644\u0636\u0628\u0637\u060C \u062F\u0648\u0646 \u0623\u064A \u0643\u0644\u0645\u0629 \u0623\u062E\u0631\u0649:",
    votesLine(MEMBER[m].tfs)
  ].join("\n");
}
function riskCheck(f2) {
  const why = [];
  if (!f2.feedFresh) why.push("\u0627\u0644\u0623\u0633\u0639\u0627\u0631 \u0644\u0627 \u062A\u0635\u0644 \u0645\u0646 MT4 \u0627\u0644\u0622\u0646: \u0644\u0627 \u0642\u0631\u0627\u0631 \u0639\u0644\u0649 \u0623\u0633\u0639\u0627\u0631 \u0642\u062F\u064A\u0645\u0629.");
  if (f2.weekend) why.push("\u0627\u0644\u0633\u0648\u0642 \u064A\u063A\u0644\u0642 \u0623\u0648 \u0641\u064A \u0627\u0633\u062A\u0631\u0627\u062D\u062A\u0647.");
  if (f2.guard) why.push(`\u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u062D\u0633\u0627\u0628: ${f2.guard}`);
  if (f2.newsSoon) why.push(`\u062E\u0628\u0631 \u0642\u0648\u064A \u062E\u0644\u0627\u0644 \u0633\u0627\u0639\u062A\u064A\u0646: ${f2.newsSoon}.`);
  if (f2.shock) why.push("\u062D\u0631\u0643\u0629 \u0645\u0641\u0627\u062C\u0626\u0629 \u0642\u0628\u0644 \u0642\u0644\u064A\u0644: \u0627\u0646\u062A\u0638\u0631 \u0647\u062F\u0648\u0621 \u0627\u0644\u0633\u0648\u0642.");
  if (f2.atr15 !== null && f2.spread > 0.25 * f2.atr15)
    why.push(
      `\u0627\u0644\u0633\u0628\u0631\u064A\u062F ${f2.spread.toFixed(2)}$ \u0643\u0628\u064A\u0631 \u0645\u0642\u0627\u0631\u0646\u0629 \u0628\u062D\u0631\u0643\u0629 \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u0645\u0639\u062A\u0627\u062F\u0629 (${f2.atr15.toFixed(2)}$).`
    );
  const ok = [`\u0627\u0644\u0633\u0628\u0631\u064A\u062F ${f2.spread.toFixed(2)}$`, `\u0635\u0641\u0642\u0627\u062A \u0645\u0641\u062A\u0648\u062D\u0629: ${f2.openTrades}`].join(" \xB7 ");
  return why.length ? {
    veto: true,
    lines: ["\u26D4\uFE0F <b>\u0627\u0639\u062A\u0631\u0627\u0636</b>: \u0644\u0627 \u062A\u062F\u062E\u0644 \u0627\u0644\u0622\u0646.", ...why.map((w) => `\u2022 ${esc(w)}`), ok]
  } : { veto: false, lines: ["\u2705 \u0644\u0627 \u0627\u0639\u062A\u0631\u0627\u0636 \u0645\u0646 \u0627\u0644\u0642\u0648\u0627\u0639\u062F.", ok] };
}
function memberRecord(votes, m) {
  const done = votes.filter((v) => v.ai === m && typeof v.hit === "boolean");
  return { n: done.length, p: done.length ? done.filter((v) => v.hit).length / done.length : 0.5 };
}
function memberWeight(votes, m) {
  const r3 = memberRecord(votes, m);
  return r3.n >= 30 ? r3.p : 0.5;
}
function isExpelled(votes, m) {
  const r3 = memberRecord(votes, m);
  return r3.n >= 100 && wilson(Math.round(r3.p * r3.n), r3.n)[1] < 0.5;
}
var activeMembers = (votes) => MEMBERS.filter((m) => !isExpelled(votes, m));
var expelledText = (m, votes) => `\u{1F6AA} <b>\u0627\u0633\u062A\u064F\u0628\u0639\u062F ${MEMBER_LABEL[m]} \u0645\u0646 \u0627\u0644\u0645\u062C\u0644\u0633</b>: ${recordText(memberRecord(votes, m))}\u060C \u0648\u0647\u0630\u0627 \u0623\u0642\u0644 \u0645\u0646 \u0627\u0644\u0646\u0635\u0641 \u0628\u0648\u0636\u0648\u062D. \u0644\u0645 \u064A\u0639\u062F \u0635\u0648\u062A\u0647 \u064A\u064F\u062D\u0633\u0628.`;
var recordText = (r3) => r3.n < 30 ? `\u0633\u062C\u0644 \u0642\u0644\u064A\u0644 (${r3.n} \u0631\u0623\u064A\u0627\u064B)` : `\u0623\u0635\u0627\u0628 ${Math.round(r3.p * 100)}% \u0645\u0646 ${r3.n} \u0631\u0623\u064A\u0627\u064B`;
function edgeOf(r3) {
  if (r3.n < 30) return null;
  const [lo, hi] = wilson(r3.hits, r3.n);
  return lo > 0.5 ? "yes" : hi < 0.5 ? "no" : null;
}
function statVote(d) {
  if (!d) return null;
  const found = [];
  const check = (r3, way, what) => {
    const e = edgeOf(r3);
    if (!e) return;
    const pct = Math.round(100 * r3.hits / r3.n);
    found.push(
      e === "yes" ? { dir: way, why: `${what}: \u0635\u0645\u062F \u0627\u0644\u0643\u0633\u0631 \u062D\u062A\u0649 \u0627\u0644\u0625\u063A\u0644\u0627\u0642 \u0641\u064A ${pct}% \u0645\u0646 ${r3.n} \u064A\u0648\u0645\u0627\u064B` } : {
        dir: way === "up" ? "down" : "up",
        why: `${what}: \u0641\u0634\u0644 \u0627\u0644\u0643\u0633\u0631 \u0641\u064A ${100 - pct}% \u0645\u0646 ${r3.n} \u064A\u0648\u0645\u0627\u064B`
      }
    );
  };
  const b = d.asiaBreak;
  if (b?.up && !b.down) check(d.asiaUpHeld, "up", "\u0643\u064F\u0633\u0631\u062A \u0642\u0645\u0629 \u0622\u0633\u064A\u0627");
  if (b?.down && !b.up) check(d.asiaDownHeld, "down", "\u0643\u064F\u0633\u0631 \u0642\u0627\u0639 \u0622\u0633\u064A\u0627");
  if (d.prevHigh !== null && d.prevLow !== null) {
    if (d.high > d.prevHigh && d.low >= d.prevLow) check(d.prevUpHeld, "up", "\u0643\u064F\u0633\u0631\u062A \u0642\u0645\u0629 \u0623\u0645\u0633");
    if (d.low < d.prevLow && d.high <= d.prevHigh) check(d.prevDownHeld, "down", "\u0643\u064F\u0633\u0631 \u0642\u0627\u0639 \u0623\u0645\u0633");
  }
  const first = found[0];
  if (!first || found.some((f2) => f2.dir !== first.dir)) return null;
  return { dir: first.dir, why: found.map((f2) => f2.why).join("\u061B ") };
}
function liquidityVote(d) {
  if (!d) return null;
  if (d.sweep === "up") return { dir: "down", why: "\u0643\u064F\u0633\u0631\u062A \u0642\u0645\u0629 \u0623\u0645\u0633 \u062B\u0645 \u0639\u0627\u062F \u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A\u0647\u0627" };
  if (d.sweep === "down") return { dir: "up", why: "\u0643\u064F\u0633\u0631 \u0642\u0627\u0639 \u0623\u0645\u0633 \u062B\u0645 \u0639\u0627\u062F \u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642\u0647" };
  const b = d.asiaBreak;
  if (b?.up && !b.down && d.asiaHigh !== null && d.price < d.asiaHigh)
    return { dir: "down", why: "\u0643\u064F\u0633\u0631\u062A \u0642\u0645\u0629 \u0622\u0633\u064A\u0627 \u062B\u0645 \u0639\u0627\u062F \u0627\u0644\u0633\u0639\u0631 \u062F\u0627\u062E\u0644 \u0646\u0637\u0627\u0642\u0647\u0627" };
  if (b?.down && !b.up && d.asiaLow !== null && d.price > d.asiaLow)
    return { dir: "up", why: "\u0643\u064F\u0633\u0631 \u0642\u0627\u0639 \u0622\u0633\u064A\u0627 \u062B\u0645 \u0639\u0627\u062F \u0627\u0644\u0633\u0639\u0631 \u062F\u0627\u062E\u0644 \u0646\u0637\u0627\u0642\u0647\u0627" };
  return null;
}
var ruleVotes = (d) => ({
  stat: statVote(d),
  liquidity: liquidityVote(d)
});
var DEVIL_RULES = [
  "\u0623\u0646\u062A \xAB\u0645\u062D\u0627\u0645\u064A \u0627\u0644\u0634\u064A\u0637\u0627\u0646\xBB \u0641\u064A \u0641\u0631\u064A\u0642 \u062A\u062F\u0627\u0648\u0644 \u0627\u0644\u0630\u0647\u0628. \u0645\u0647\u0645\u062A\u0643 \u0627\u0644\u0648\u062D\u064A\u062F\u0629: \u0623\u0642\u0648\u0649 \u0633\u0628\u0628 \u064A\u062C\u0639\u0644 \u0631\u0623\u064A \u0627\u0644\u0623\u063A\u0644\u0628\u064A\u0629 \u0627\u0644\u0645\u0630\u0643\u0648\u0631 \u062E\u0637\u0623 \u0627\u0644\u0622\u0646.",
  "\u0627\u0639\u062A\u0645\u062F \u0641\u0642\u0637 \u0639\u0644\u0649 \u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0645\u0639\u0637\u0627\u0629\u060C \u0648\u0644\u0627 \u062A\u062E\u062A\u0631\u0639 \u0634\u064A\u0626\u0627\u064B. \u0644\u0627 \u0646\u0633\u0628 \u0627\u062D\u062A\u0645\u0627\u0644.",
  "\u0633\u0637\u0631\u0627\u0646 \u0623\u0648 \u062B\u0644\u0627\u062B\u0629 \u0628\u0627\u0644\u0639\u0631\u0628\u064A\u0629 \u0627\u0644\u0628\u0633\u064A\u0637\u0629\u060C \u0628\u0644\u0627 Markdown\u060C \u0648\u0633\u0637\u0631 \u0623\u062E\u064A\u0631: \xAB\u064A\u062A\u063A\u064A\u0631 \u0631\u0623\u064A\u064A \u0625\u0630\u0627: \u2026\xBB \u0628\u0645\u0633\u062A\u0648\u0649 \u0633\u0639\u0631 \u0645\u0646 \u0627\u0644\u0623\u0631\u0642\u0627\u0645."
].join("\n");
function devilBrief(majority, market) {
  return [`\u0631\u0623\u064A \u0627\u0644\u0623\u063A\u0644\u0628\u064A\u0629 \u0627\u0644\u0622\u0646: ${majority}`, "", market].join("\n");
}
var CHIEF_RULES = [
  "\u0623\u0646\u062A \u0631\u0626\u064A\u0633 \u0641\u0631\u064A\u0642 \u062A\u062F\u0627\u0648\u0644 \u0627\u0644\u0630\u0647\u0628. \u0623\u0645\u0627\u0645\u0643 \u0622\u0631\u0627\u0621 \u0627\u0644\u0645\u062D\u0644\u0644\u064A\u0646 (\u064A\u0631\u0649 \u0643\u0644 \u0645\u0646\u0647\u0645 \u062C\u0632\u0621\u0627\u064B \u0645\u062E\u062A\u0644\u0641\u0627\u064B \u0645\u0646 \u0627\u0644\u0633\u0648\u0642)\u060C \u0648\u062D\u0643\u0645 \u0627\u0644\u0625\u062D\u0635\u0627\u0626\u064A \u0648\u0645\u062D\u0644\u0644 \u0627\u0644\u0633\u064A\u0648\u0644\u0629 (\u0642\u0648\u0627\u0639\u062F \u062B\u0627\u0628\u062A\u0629)\u060C \u0648\u0627\u0639\u062A\u0631\u0627\u0636 \u0645\u062D\u0627\u0645\u064A \u0627\u0644\u0634\u064A\u0637\u0627\u0646\u060C \u0648\u062D\u0643\u0645 \u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u060C \u0648\u0633\u062C\u0644 \u0623\u062F\u0627\u0621 \u0643\u0644 \u0639\u0636\u0648.",
  "\u0625\u0630\u0627 \u0627\u0639\u062A\u0631\u0636 \u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631 \u0641\u0627\u0644\u0642\u0631\u0627\u0631 \u0627\u0646\u062A\u0638\u0627\u0631 \u0645\u0647\u0645\u0627 \u0642\u0627\u0644 \u0627\u0644\u0623\u0639\u0636\u0627\u0621.",
  "\u0623\u0639\u0637\u0650 \u0648\u0632\u0646\u0627\u064B \u0623\u0643\u0628\u0631 \u0644\u0645\u0646 \u0633\u062C\u0644\u0647 \u0623\u0641\u0636\u0644 \u0645\u0646 50% \u0639\u0644\u0649 30 \u0631\u0623\u064A\u0627\u064B \u0623\u0648 \u0623\u0643\u062B\u0631\u060C \u0648\u062A\u062C\u0627\u0647\u0644 \u0633\u062C\u0644 \u0623\u0642\u0644 \u0645\u0646 \u0630\u0644\u0643.",
  "\u0644\u0627 \u0646\u0633\u0628 \u0627\u062D\u062A\u0645\u0627\u0644\u060C \u0648\u0644\u0627 \u0648\u0639\u0648\u062F\u060C \u0648\u0644\u0627 \xAB\u0627\u062F\u062E\u0644 \u0627\u0644\u0622\u0646\xBB. \u0639\u0631\u0628\u064A\u0629 \u0628\u0633\u064A\u0637\u0629\u060C \u0628\u0644\u0627 Markdown\u060C \u0623\u0642\u0644 \u0645\u0646 800 \u062D\u0631\u0641\u060C \u0628\u0647\u0630\u0627 \u0627\u0644\u0634\u0643\u0644:",
  "\u0627\u0644\u0642\u0631\u0627\u0631: \u{1F7E2} \u0645\u064A\u0644 \u0644\u0644\u0635\u0639\u0648\u062F\u060C \u0623\u0648 \u{1F534} \u0645\u064A\u0644 \u0644\u0644\u0646\u0632\u0648\u0644\u060C \u0623\u0648 \u23F3 \u0627\u0646\u062A\u0638\u0627\u0631.",
  "\u0627\u0644\u0633\u0628\u0628: \u0633\u0637\u0631\u0627\u0646.",
  "\u0627\u0644\u0631\u062F \u0639\u0644\u0649 \u0645\u062D\u0627\u0645\u064A \u0627\u0644\u0634\u064A\u0637\u0627\u0646: \u0633\u0637\u0631.",
  "\u0645\u0627 \u0627\u0644\u0630\u064A \u064A\u063A\u064A\u0651\u0631 \u0627\u0644\u0642\u0631\u0627\u0631: \u0633\u0637\u0631 \u0628\u0645\u0633\u062A\u0648\u0649 \u0633\u0639\u0631 \u0645\u0646 \u0627\u0644\u0622\u0631\u0627\u0621."
].join("\n");
var ruleLine = (v) => v ? `${v.dir === "up" ? "\u0635\u0627\u0639\u062F" : "\u0646\u0627\u0632\u0644"}: ${v.why}` : "\u0644\u0627 \u0631\u0623\u064A: \u0644\u0627 \u0623\u0641\u0636\u0644\u064A\u0629 \u0648\u0627\u0636\u062D\u0629 \u0627\u0644\u0622\u0646.";
function chiefBrief(answers, risk, votes, extras = {}) {
  return [
    ...answers.map(
      (a) => `${MEMBER_LABEL[a.member]} (${recordText(memberRecord(votes, a.member))}):
${a.result.ok ? a.result.text : "\u0644\u0645 \u064A\u0631\u062F."}`
    ),
    ...Object.entries(extras.rules ?? {}).map(
      ([m, v]) => `${MEMBER_LABEL[m]} (${recordText(memberRecord(votes, m))}): ${ruleLine(v)}`
    ),
    ...extras.devil?.ok ? [`\u{1F608} \u0645\u062D\u0627\u0645\u064A \u0627\u0644\u0634\u064A\u0637\u0627\u0646:
${extras.devil.text}`] : [],
    `\u{1F6E1}\uFE0F \u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631: ${risk.veto ? "\u0627\u0639\u062A\u0631\u0627\u0636" : "\u0644\u0627 \u0627\u0639\u062A\u0631\u0627\u0636"}. ${risk.lines.slice(1).join(" ")}`.replace(
      /<[^>]+>/g,
      ""
    )
  ].join("\n\n");
}
var DIR_AR2 = { up: "\u{1F7E2} \u0635\u0627\u0639\u062F", down: "\u{1F534} \u0646\u0627\u0632\u0644", flat: "\u26AA \u0644\u0627 \u0631\u0623\u064A" };
function leanOf(text) {
  const ups = (text.match(/:\s*up\b/gi) ?? []).length;
  const downs = (text.match(/:\s*down\b/gi) ?? []).length;
  return ups > downs ? "up" : downs > ups ? "down" : "flat";
}
var stripVotes = (text) => text.replace(/VOTES[^\n]*/gi, "").trim();
function agreement(leans, votes) {
  let wUp = 0;
  let wDown = 0;
  let wAll = 0;
  for (const { m, lean } of leans) {
    const w = memberWeight(votes, m);
    wAll += w;
    if (lean === "up") wUp += w;
    if (lean === "down") wDown += w;
  }
  const side = wUp > wDown ? "up" : wDown > wUp ? "down" : null;
  const count = leans.filter((l) => l.lean === side).length;
  return {
    side,
    pct: side && wAll > 0 ? Math.round(100 * Math.max(wUp, wDown) / wAll) : 0,
    count
  };
}
function councilText(answers, risk, chief, votes, extras = {}) {
  const lines = ["\u{1F465} <b>\u0645\u062C\u0644\u0633 \u0633\u0645\u0627</b>", ""];
  const leans = [];
  for (const a of answers) {
    const rec = recordText(memberRecord(votes, a.member));
    const lean = a.result.ok ? leanOf(a.result.text) : "flat";
    leans.push({ m: a.member, lean });
    lines.push(
      `<b>${MEMBER_LABEL[a.member]}</b> \xB7 ${a.result.ok ? DIR_AR2[lean] : "\u26A0\uFE0F \u0644\u0645 \u064A\u0631\u062F"} \xB7 <i>${esc(rec)}</i>`,
      a.result.ok ? esc(stripVotes(a.result.text).slice(0, 600)) : "",
      ""
    );
  }
  for (const [m, v] of Object.entries(extras.rules ?? {})) {
    const lean = v ? v.dir : "flat";
    leans.push({ m, lean });
    lines.push(
      `<b>${MEMBER_LABEL[m]}</b> (\u0642\u0648\u0627\u0639\u062F \u062B\u0627\u0628\u062A\u0629) \xB7 ${DIR_AR2[lean]} \xB7 <i>${esc(recordText(memberRecord(votes, m)))}</i>`,
      esc(v ? v.why : "\u0644\u0627 \u0623\u0641\u0636\u0644\u064A\u0629 \u0648\u0627\u0636\u062D\u0629 \u0641\u064A \u062A\u0627\u0631\u064A\u062E \u0648\u0633\u064A\u0637\u0643 \u0627\u0644\u0622\u0646\u060C \u0641\u0644\u0627 \u064A\u0635\u0648\u0651\u062A."),
      ""
    );
  }
  if (extras.devil)
    lines.push(
      "<b>\u{1F608} \u0645\u062D\u0627\u0645\u064A \u0627\u0644\u0634\u064A\u0637\u0627\u0646</b> (\u0644\u0627 \u064A\u0635\u0648\u0651\u062A)",
      extras.devil.ok ? esc(extras.devil.text.slice(0, 500)) : "\u26A0\uFE0F \u0644\u0645 \u064A\u0631\u062F.",
      ""
    );
  lines.push("<b>\u{1F6E1}\uFE0F \u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631</b> (\u0642\u0648\u0627\u0639\u062F \u062B\u0627\u0628\u062A\u0629)", ...risk.lines, "");
  const up = leans.filter((l) => l.lean === "up").length;
  const down = leans.filter((l) => l.lean === "down").length;
  const ag = agreement(leans, votes);
  lines.push(
    `\u{1F5F3} \u0627\u0644\u062A\u0635\u0648\u064A\u062A: ${up} \u0635\u0627\u0639\u062F \xB7 ${down} \u0646\u0627\u0632\u0644 \xB7 ${leans.length - up - down} \u0628\u0644\u0627 \u0631\u0623\u064A`,
    ag.side ? `\u21B3 \u0627\u062A\u0641\u0627\u0642 \u0645\u0648\u0632\u0648\u0646 \u0628\u0627\u0644\u0623\u062F\u0627\u0621: ${ag.pct}% \u0639\u0644\u0649 ${ag.side === "up" ? "\u0627\u0644\u0635\u0639\u0648\u062F" : "\u0627\u0644\u0646\u0632\u0648\u0644"}` : "\u21B3 \u0644\u0627 \u0627\u062A\u0641\u0627\u0642"
  );
  lines.push(
    "",
    "<b>\u{1F454} \u0627\u0644\u0631\u0626\u064A\u0633</b>",
    risk.veto ? "\u0627\u0644\u0642\u0631\u0627\u0631: \u23F3 \u0627\u0646\u062A\u0638\u0627\u0631\u060C \u0644\u0623\u0646 \u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631 \u0627\u0639\u062A\u0631\u0636." : chief.ok ? esc(stripVotes(chief.text).slice(0, 900)) : "\u26A0\uFE0F \u0627\u0644\u0631\u0626\u064A\u0633 \u0644\u0645 \u064A\u0631\u062F \u0627\u0644\u0622\u0646. \u0627\u0642\u0631\u0623 \u0622\u0631\u0627\u0621 \u0627\u0644\u0623\u0639\u0636\u0627\u0621 \u0623\u0639\u0644\u0627\u0647.",
    "",
    "<i>\u0622\u0631\u0627\u0621 \u0645\u0628\u0646\u064A\u0629 \u0639\u0644\u0649 \u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0646\u0638\u0627\u0645\u060C \u062A\u064F\u0642\u0627\u0633 \u0646\u062A\u0627\u0626\u062C\u0647\u0627 \u0641\u064A /board\u060C \u0648\u0644\u064A\u0633\u062A \u062A\u0648\u0635\u064A\u0629.</i>"
  );
  return lines.filter((l, i, all) => !(l === "" && all[i - 1] === "")).join("\n");
}
function latestLeans(votes, now) {
  const sitting = activeMembers(votes);
  const fresh = votes.filter(
    (v) => v.at <= now && now - v.at < 2 * 36e5 && sitting.includes(v.ai)
  );
  if (!fresh.length) return null;
  const at2 = Math.max(...fresh.map((v) => v.at));
  const leans = [];
  for (const m of sitting) {
    const mine = fresh.filter((v) => v.ai === m && v.at === at2);
    if (!mine.length) continue;
    const u = mine.filter((v) => v.dir === "up").length;
    const d = mine.filter((v) => v.dir === "down").length;
    leans.push({ m, lean: u > d ? "up" : d > u ? "down" : "flat" });
  }
  return { at: at2, leans };
}
function weightedMajority(votes, now) {
  const l = latestLeans(votes, now);
  if (!l) return null;
  const ag = agreement(l.leans, votes);
  return ag.side && ag.pct > 50 ? ag.side : null;
}
function councilLine(votes, now) {
  const l = latestLeans(votes, now);
  if (!l) return [];
  const parts = l.leans.map(({ m, lean }) => {
    const rec = memberRecord(votes, m);
    return `${MEMBER_LABEL[m].split(" ")[0]} ${DIR_AR2[lean]}${rec.n >= 30 ? ` (\u0623\u0635\u0627\u0628 ${Math.round(rec.p * 100)}%)` : ""}`;
  });
  const ag = agreement(l.leans, votes);
  return [
    `\u{1F465} <b>\u0627\u0644\u0645\u062C\u0644\u0633</b> (${esc(clock(l.at))}): ${parts.join(" \xB7 ")}`,
    ag.side ? `\u21B3 \u0627\u062A\u0641\u0627\u0642 ${ag.pct}% \u0639\u0644\u0649 \u0627\u0644${ag.side === "up" ? "\u0635\u0639\u0648\u062F" : "\u0646\u0632\u0648\u0644"} (${ag.count} \u0645\u0646 ${l.leans.length})` : "\u21B3 \u0627\u0644\u0645\u062C\u0644\u0633 \u0645\u0646\u0642\u0633\u0645: \u0644\u0627 \u0627\u062A\u0641\u0627\u0642"
  ];
}

// src/server/day-report.ts
var TF_AR = {
  "5m": "5\u062F",
  "15m": "15\u062F",
  "30m": "30\u062F",
  "1h": "1\u0633"
};
var ARROW = { up: "\u{1F7E2}", down: "\u{1F534}", flat: "\u26AA" };
var p23 = (x) => x.toFixed(2);
function storyOf(d) {
  const t = (ms) => clock(ms).slice(0, 5);
  const first = d.highAt <= d.lowAt ? `\u0635\u0639\u062F \u0645\u0646 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D ${p23(d.open)} \u0625\u0644\u0649 ${p23(d.high)} (${t(d.highAt)})\u060C \u062B\u0645 \u0647\u0628\u0637 \u0625\u0644\u0649 ${p23(d.low)} (${t(d.lowAt)})` : `\u0647\u0628\u0637 \u0645\u0646 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D ${p23(d.open)} \u0625\u0644\u0649 ${p23(d.low)} (${t(d.lowAt)})\u060C \u062B\u0645 \u0635\u0639\u062F \u0625\u0644\u0649 ${p23(d.high)} (${t(d.highAt)})`;
  return `${first}\u060C \u0648\u0627\u0644\u0633\u0639\u0631 \u0627\u0644\u0622\u0646 ${d.price >= d.open ? "\u0641\u0648\u0642" : "\u062A\u062D\u062A"} \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D.`;
}
function adviceOf(d) {
  const r15 = d.readings.find((r3) => r3.tf === "15m");
  const zone = (xs) => xs.length >= 2 ? `${p23(Math.min(xs[0], xs[1]))}\u2013${p23(Math.max(xs[0], xs[1]))}` : xs[0] !== void 0 ? p23(xs[0]) : "";
  let advice;
  if (d.bias === "down")
    advice = `\u0627\u0644\u064A\u0648\u0645 \u0647\u0627\u0628\u0637: \u0644\u0627 \u0634\u0631\u0627\u0621.${d.resistances.length ? ` \u0628\u064A\u0639 \u0639\u0646\u062F \u0627\u0631\u062A\u062F\u0627\u062F \u0625\u0644\u0649 ${zone(d.resistances)}.` : ""}`;
  else if (d.bias === "up")
    advice = `\u0627\u0644\u064A\u0648\u0645 \u0635\u0627\u0639\u062F: \u0644\u0627 \u0628\u064A\u0639.${d.supports.length ? ` \u0634\u0631\u0627\u0621 \u0639\u0646\u062F \u062A\u0631\u0627\u062C\u0639 \u0625\u0644\u0649 ${zone(d.supports)}.` : ""}`;
  else {
    const s = d.supports[0];
    const r3 = d.resistances[0];
    advice = s !== void 0 && r3 !== void 0 ? `\u0645\u062A\u0630\u0628\u0630\u0628 \u0628\u064A\u0646 ${p23(s)} \u0648${p23(r3)}: \u0627\u0646\u062A\u0638\u0631 \u0625\u063A\u0644\u0627\u0642 \u0634\u0645\u0639\u0629 15 \u062F\u0642\u064A\u0642\u0629 \u062E\u0627\u0631\u062C \u0623\u062D\u062F\u0647\u0645\u0627.` : "\u0645\u062A\u0630\u0628\u0630\u0628: \u0627\u0646\u062A\u0638\u0631 \u0627\u062A\u062C\u0627\u0647\u0627\u064B \u0648\u0627\u0636\u062D\u0627\u064B.";
  }
  let warn = null;
  if (d.bias === "down" && d.position <= 0.2)
    warn = `\u0642\u0627\u0639 \u0627\u0644\u064A\u0648\u0645 ${p23(d.low)} \u0642\u0631\u064A\u0628: \u0627\u0644\u0627\u0631\u062A\u062F\u0627\u062F \u0645\u0646\u0647 \u0648\u0627\u0631\u062F\u060C \u0644\u0627 \u062A\u0628\u0639 \u0641\u064A \u0627\u0644\u0642\u0627\u0639.`;
  else if (d.bias === "up" && d.position >= 0.8)
    warn = `\u0642\u0645\u0629 \u0627\u0644\u064A\u0648\u0645 ${p23(d.high)} \u0642\u0631\u064A\u0628\u0629: \u0627\u0644\u062A\u0631\u0627\u062C\u0639 \u0645\u0646\u0647\u0627 \u0648\u0627\u0631\u062F\u060C \u0644\u0627 \u062A\u0634\u062A\u0631\u0650 \u0641\u064A \u0627\u0644\u0642\u0645\u0629.`;
  else if (r15?.rsi != null && r15.rsi <= 30)
    warn = `RSI \u0639\u0644\u0649 15\u062F ${r15.rsi.toFixed(0)}: \u062A\u0634\u0628\u0639 \u0628\u064A\u0639\u060C \u0627\u0644\u0647\u0628\u0648\u0637 \u0642\u062F \u064A\u062A\u0648\u0642\u0641.`;
  else if (r15?.rsi != null && r15.rsi >= 70)
    warn = `RSI \u0639\u0644\u0649 15\u062F ${r15.rsi.toFixed(0)}: \u062A\u0634\u0628\u0639 \u0634\u0631\u0627\u0621\u060C \u0627\u0644\u0635\u0639\u0648\u062F \u0642\u062F \u064A\u062A\u0648\u0642\u0641.`;
  return { advice, warn };
}
function indicatorLines(d) {
  const rs = d.readings;
  const by = (tf) => rs.find((r3) => r3.tf === tf);
  const list = (f2) => rs.filter(f2).map((r3) => TF_AR[r3.tf]).join(" \u0648");
  const lines = [
    `RSI: ${rs.map((r3) => `${TF_AR[r3.tf]} ${r3.rsi === null ? "\u2014" : r3.rsi.toFixed(0)}`).join(" \xB7 ")}`,
    `MACD: ${rs.map((r3) => `${TF_AR[r3.tf]} ${ARROW[r3.macd]}`).join(" \xB7 ")}`
  ];
  const above = list((r3) => r3.ema === 1);
  const below = list((r3) => r3.ema === -1);
  if (above) lines.push(`EMA21/50: \u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0642\u0647\u0645\u0627 \u0639\u0644\u0649 ${above}`);
  if (below) lines.push(`EMA21/50: \u0627\u0644\u0633\u0639\u0631 \u062A\u062D\u062A\u0647\u0645\u0627 \u0639\u0644\u0649 ${below}`);
  const h = by("1h");
  if (h?.adx != null)
    lines.push(`ADX 1\u0633 ${h.adx.toFixed(0)}: ${h.adx >= 25 ? "\u0627\u062A\u062C\u0627\u0647 \u0642\u0648\u064A" : "\u0627\u062A\u062C\u0627\u0647 \u0636\u0639\u064A\u0641"}`);
  const q = by("15m");
  if (q?.bb != null)
    lines.push(
      `Bollinger 15\u062F: ${q.bb >= 0.85 ? "\u0642\u0631\u0628 \u0627\u0644\u062D\u062F \u0627\u0644\u0639\u0644\u0648\u064A" : q.bb <= 0.15 ? "\u0642\u0631\u0628 \u0627\u0644\u062D\u062F \u0627\u0644\u0633\u0641\u0644\u064A" : "\u0641\u064A \u0627\u0644\u0645\u0646\u062A\u0635\u0641"}`
    );
  if (q?.atr != null) lines.push(`ATR 15\u062F ${q.atr.toFixed(2)}$ (\u0645\u062A\u0648\u0633\u0637 \u062D\u0631\u0643\u0629 \u0627\u0644\u0634\u0645\u0639\u0629)`);
  return lines;
}
function dayText(d, notes = [], html = []) {
  const red = d.price < d.open;
  const { advice, warn } = adviceOf(d);
  const where = d.position <= 0.25 ? "\u0642\u0631\u0628 \u0642\u0627\u0639 \u0627\u0644\u064A\u0648\u0645" : d.position >= 0.75 ? "\u0642\u0631\u0628 \u0642\u0645\u0629 \u0627\u0644\u064A\u0648\u0645" : "\u0641\u064A \u0645\u0646\u062A\u0635\u0641 \u0646\u0637\u0627\u0642 \u0627\u0644\u064A\u0648\u0645";
  return [
    `\u{1F4CA} <b>\u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u064A\u0648\u0645 \xB7 ${esc(clock(d.at + 1).slice(0, 5))} \xB7 \u0627\u0644\u0633\u0639\u0631 <code>${p23(d.price)}</code></b>`,
    `\u{1F56F} \u0634\u0645\u0639\u0629 \u0627\u0644\u064A\u0648\u0645: ${red ? "\u{1F534} \u062D\u0645\u0631\u0627\u0621" : "\u{1F7E2} \u062E\u0636\u0631\u0627\u0621"} ${d.changePct >= 0 ? "+" : ""}${d.changePct.toFixed(2)}% \u0645\u0646\u0630 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D (${d.price - d.open >= 0 ? "+" : "\u2212"}${p23(Math.abs(d.price - d.open))}$)`,
    `\u{1F4CD} \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D ${p23(d.open)} \xB7 \u0627\u0644\u0623\u0639\u0644\u0649 ${p23(d.high)} \xB7 \u0627\u0644\u0623\u0642\u0644 ${p23(d.low)}`,
    `\u0627\u0644\u0633\u0639\u0631 ${where} (${Math.round(d.position * 100)}% \u0645\u0646 \u0627\u0644\u0645\u062F\u0649)`,
    "",
    `\u{1F4D6} <b>\u0642\u0635\u0629 \u0627\u0644\u064A\u0648\u0645:</b> ${esc(storyOf(d))}`,
    "",
    "\u{1F9ED} <b>\u0627\u0644\u0627\u062A\u062C\u0627\u0647</b> (\u0634\u0645\u0648\u0639 \u0627\u0644\u064A\u0648\u0645) \xB7 \u{1F7E2} \u0635\u0627\u0639\u062F \xB7 \u{1F534} \u0647\u0627\u0628\u0637 \xB7 \u26AA \u0645\u062D\u0627\u064A\u062F",
    d.readings.map((r3) => `${TF_AR[r3.tf]} ${ARROW[r3.dir]}`).join(" \xB7 "),
    "",
    "\u{1F4C8} <b>\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A</b>",
    ...indicatorLines(d).map((l) => esc(l)),
    ...notes.map((n) => esc(n)),
    "",
    `\u{1F7E5} \u0645\u0642\u0627\u0648\u0645\u0627\u062A \u0627\u0644\u064A\u0648\u0645: ${d.resistances.length ? d.resistances.map(p23).join(" \xB7 ") : "\u0644\u0627 \u0645\u0642\u0627\u0648\u0645\u0629 \u0641\u0648\u0642 \u0627\u0644\u0633\u0639\u0631 \u0627\u0644\u064A\u0648\u0645 (\u0642\u0645\u0629 \u062C\u062F\u064A\u062F\u0629)"}`,
    `\u{1F7E9} \u062F\u0639\u0648\u0645 \u0627\u0644\u064A\u0648\u0645: ${d.supports.length ? d.supports.map(p23).join(" \xB7 ") : "\u0644\u0627 \u062F\u0639\u0645 \u062A\u062D\u062A \u0627\u0644\u0633\u0639\u0631 \u0627\u0644\u064A\u0648\u0645 (\u0642\u0627\u0639 \u062C\u062F\u064A\u062F)"}`,
    "",
    `\u{1F4A1} <b>\u0627\u0644\u062E\u0644\u0627\u0635\u0629:</b> ${esc(advice)}`,
    ...warn ? [`\u26A0\uFE0F <b>\u0627\u062D\u0630\u0631:</b> ${esc(warn)}`] : [],
    ...html
  ].join("\n");
}

// src/server/insights.ts
import Decimal2 from "npm:decimal.js@10.6.0";

// src/analysis/practice.ts
var PRACTICE = {
  /** Move in USD within the window that counts as a clear move. */
  moveUsd: 10,
  /** Window of the move, in 15m candles (one hour). */
  windowBars: 4,
  /** Stop distance limits, USD. */
  minStop: 4,
  maxStop: 15,
  /** Extra room beyond the candle extreme for the stop, USD. */
  stopPad: 1,
  /** Target in multiples of the stop distance. */
  targetR: 1.5,
  /** Time limit, 15m candles (two hours). */
  maxBars: 8,
  /** Entry must happen on the next open within this many USD of the close. */
  entryRoom: 2,
  /** Rejection wick: at least this share of the candle's range. */
  wickShare: 0.5,
  /** "Touched today's high/low": within this many USD of it. */
  touchUsd: 1
};
var PRACTICE_AR = {
  move: "\u062D\u0631\u0643\u0629 \u0642\u0648\u064A\u0629",
  extreme: "\u0627\u0631\u062A\u062F\u0627\u062F \u0645\u0646 \u0637\u0631\u0641 \u0627\u0644\u064A\u0648\u0645"
};
function ideaSignal(c, i, side, rawStop, kind, stepMs) {
  const k = c[i];
  const dist = Math.abs(k.close - rawStop);
  if (dist > PRACTICE.maxStop) return null;
  const risk = Math.max(dist, PRACTICE.minStop);
  const long = side === "long";
  const stop = long ? k.close - risk : k.close + risk;
  const target = long ? k.close + PRACTICE.targetR * risk : k.close - PRACTICE.targetR * risk;
  return {
    strategy: "pattern",
    strategyVersion: `practice-${kind}`,
    side,
    index: i,
    issuedAt: k.closeTime,
    reference: k.close,
    entryZone: [k.close - PRACTICE.entryRoom, k.close + PRACTICE.entryRoom],
    stop,
    target,
    rr: PRACTICE.targetR,
    atr: risk,
    regime: "unclear",
    reasons: [],
    expiresAt: k.closeTime + 1 + stepMs,
    pattern: PRACTICE_AR[kind],
    maxBars: PRACTICE.maxBars
  };
}
function moveIdea(c, i, stepMs) {
  if (i < PRACTICE.windowBars - 1) return null;
  const k = c[i];
  const win = c.slice(i - PRACTICE.windowBars + 1, i + 1);
  const hi = Math.max(...win.map((x) => x.high));
  const lo = Math.min(...win.map((x) => x.low));
  const prev = c[i - 1];
  const down = hi - k.close;
  const up = k.close - lo;
  if (down >= PRACTICE.moveUsd && down >= up && k.close < k.open) {
    const stopAt = Math.max(k.high, prev?.high ?? k.high) + PRACTICE.stopPad;
    const s = ideaSignal(c, i, "short", stopAt, "move", stepMs);
    return s ? { kind: "move", signal: s, from: hi, move: down } : null;
  }
  if (up >= PRACTICE.moveUsd && up > down && k.close > k.open) {
    const stopAt = Math.min(k.low, prev?.low ?? k.low) - PRACTICE.stopPad;
    const s = ideaSignal(c, i, "long", stopAt, "move", stepMs);
    return s ? { kind: "move", signal: s, from: lo, move: up } : null;
  }
  return null;
}
function extremeIdea(c, i, dayHigh, dayLow, stepMs) {
  const k = c[i];
  const range2 = k.high - k.low;
  if (range2 <= 0) return null;
  const upper = k.high - Math.max(k.open, k.close);
  const lower = Math.min(k.open, k.close) - k.low;
  if (k.high >= dayHigh - PRACTICE.touchUsd && upper / range2 >= PRACTICE.wickShare && k.close < k.high) {
    const s = ideaSignal(c, i, "short", k.high + PRACTICE.stopPad, "extreme", stepMs);
    return s ? { kind: "extreme", signal: s, from: k.high, move: k.high - k.close } : null;
  }
  if (k.low <= dayLow + PRACTICE.touchUsd && lower / range2 >= PRACTICE.wickShare && k.close > k.low) {
    const s = ideaSignal(c, i, "long", k.low - PRACTICE.stopPad, "extreme", stepMs);
    return s ? { kind: "extreme", signal: s, from: k.low, move: k.close - k.low } : null;
  }
  return null;
}

// src/learning/failure.ts
var SHOCK_ATR = 2.5;
function failureReasons(e, candles, stepMs, maxBars, events = EVENTS) {
  const f2 = e.fill;
  if (e.status !== "loss" || !f2) return [];
  const s = e.signal;
  const long = s.side === "long";
  const out = [];
  const atr2 = s.atr;
  const slip = long ? s.stop - f2.exitPrice : f2.exitPrice - s.stop;
  if (slip > 0.25 * atr2)
    out.push({
      key: "gap_stop",
      text: `\u0641\u062C\u0648\u0629 \u0633\u0639\u0631\u064A\u0629 \u062A\u062C\u0627\u0648\u0632\u062A \u0627\u0644\u0648\u0642\u0641: \u062E\u0631\u062C\u062A \u0639\u0644\u0649 ${f2.exitPrice.toFixed(2)} \u0628\u062F\u0644 ${s.stop.toFixed(2)}`
    });
  const during = candles.filter((c) => c.openTime >= f2.entryTime && c.openTime <= f2.exitBarOpen);
  const biggest = during.reduce(
    (m, c) => m === null || c.high - c.low > m.high - m.low ? c : m,
    null
  );
  if (biggest && biggest.high - biggest.low >= SHOCK_ATR * atr2)
    out.push({
      key: "shock",
      text: `\u062D\u0631\u0643\u0629 \u0645\u0641\u0627\u062C\u0626\u0629 \u0639\u0646\u064A\u0641\u0629 \u0623\u062B\u0646\u0627\u0621 \u0627\u0644\u0635\u0641\u0642\u0629: \u0634\u0645\u0639\u0629 \u0628\u0637\u0648\u0644 ${(biggest.high - biggest.low).toFixed(2)}$ (${((biggest.high - biggest.low) / atr2).toFixed(1)} ATR)`
    });
  const ev = events.find((x) => x.at >= f2.entryTime - 30 * 6e4 && x.at <= f2.exitTime + 1);
  if (ev) out.push({ key: "news", text: `\u062E\u0628\u0631 \u0642\u0648\u064A \u0623\u062B\u0646\u0627\u0621 \u0627\u0644\u0635\u0641\u0642\u0629: ${ev.title}` });
  if (f2.exitBarOpen - f2.entryTime < 2 * stepMs)
    out.push({
      key: "instant_reversal",
      text: "\u0627\u0646\u0639\u0643\u0633 \u0627\u0644\u0633\u0639\u0631 \u0641\u0648\u0631 \u0627\u0644\u062F\u062E\u0648\u0644 (\u062E\u0644\u0627\u0644 \u0634\u0645\u0639\u062A\u064A\u0646): \u062A\u0648\u0642\u064A\u062A \u0627\u0644\u062F\u062E\u0648\u0644 \u0636\u0639\u064A\u0641"
    });
  const after = candles.filter(
    (c) => c.openTime > f2.exitBarOpen && c.openTime <= f2.exitBarOpen + maxBars * stepMs
  );
  if (after.some((c) => long ? c.high >= s.target : c.low <= s.target))
    out.push({
      key: "tight_stop",
      text: "\u0627\u0644\u0641\u0643\u0631\u0629 \u0643\u0627\u0646\u062A \u0635\u062D\u064A\u062D\u0629: \u0628\u0644\u063A \u0627\u0644\u0633\u0639\u0631 \u0627\u0644\u0647\u062F\u0641 \u0628\u0639\u062F \u0636\u0631\u0628 \u0627\u0644\u0648\u0642\u0641. \u0627\u0644\u0648\u0642\u0641 \u0643\u0627\u0646 \u0642\u0631\u064A\u0628\u0627\u064B \u0645\u0646 \u0627\u0644\u0636\u062C\u064A\u062C"
    });
  if (s.grade === "C") out.push({ key: "weak_grade", text: "\u0627\u0644\u0625\u0634\u0627\u0631\u0629 \u0643\u0627\u0646\u062A \u0628\u062F\u0631\u062C\u0629 C (\u0636\u0639\u064A\u0641\u0629)" });
  for (const x of (s.factors ?? []).filter((x2) => x2.weight < 0).slice(0, 2))
    out.push({ key: "factor", text: `\u0643\u0627\u0646 \u0636\u062F\u0647\u0627 \u0639\u0646\u062F \u0627\u0644\u0625\u0631\u0633\u0627\u0644: ${x.text}` });
  if (out.length === 0)
    out.push({
      key: "normal",
      text: "\u062E\u0633\u0627\u0631\u0629 \u0637\u0628\u064A\u0639\u064A\u0629 \u0636\u0645\u0646 \u0627\u0644\u0627\u062D\u062A\u0645\u0627\u0644: \u0644\u0627 \u062E\u0628\u0631 \u0648\u0644\u0627 \u0641\u062C\u0648\u0629 \u0648\u0644\u0627 \u0633\u0628\u0628 \u0648\u0627\u0636\u062D \u0636\u062F\u0647\u0627 \u0639\u0646\u062F \u0627\u0644\u0625\u0631\u0633\u0627\u0644"
    });
  return out;
}
var MIN_LESSON_TRADES = 8;
var LESSON_GAP = 0.2;
function learnedWeights(journal) {
  const done = journal.filter((e) => e.status === "win" || e.status === "loss");
  const losses = done.filter((e) => e.status === "loss");
  const wins = done.filter((e) => e.status === "win");
  const keys = new Set(
    done.flatMap((e) => (e.signal.factors ?? []).filter((x) => x.weight < 0).map((x) => x.key))
  );
  const has = (e, k) => (e.signal.factors ?? []).some((x) => x.key === k && x.weight < 0);
  const stats = [];
  const weights = {};
  for (const k of keys) {
    const inLosses = losses.length ? losses.filter((e) => has(e, k)).length / losses.length : 0;
    const inWins = wins.length ? wins.filter((e) => has(e, k)).length / wins.length : 0;
    stats.push({ key: k, inLosses, inWins, losses: losses.length, wins: wins.length });
    if (losses.length >= MIN_LESSON_TRADES && wins.length >= MIN_LESSON_TRADES && inLosses - inWins >= LESSON_GAP)
      weights[k] = -1;
  }
  return { weights, stats };
}
function topFailures(journal, limit = 3) {
  const counts = /* @__PURE__ */ new Map();
  for (const e of journal.filter((x) => x.status === "loss"))
    for (const w of e.why ?? []) counts.set(w.key, (counts.get(w.key) ?? 0) + 1);
  return [...counts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}
var FAILURE_AR = {
  gap_stop: "\u0641\u062C\u0648\u0629 \u062A\u062C\u0627\u0648\u0632\u062A \u0627\u0644\u0648\u0642\u0641",
  shock: "\u062D\u0631\u0643\u0629 \u0645\u0641\u0627\u062C\u0626\u0629",
  news: "\u062E\u0628\u0631 \u0627\u0642\u062A\u0635\u0627\u062F\u064A",
  instant_reversal: "\u0627\u0646\u0639\u0643\u0627\u0633 \u0641\u0648\u0631\u064A",
  tight_stop: "\u0648\u0642\u0641 \u0642\u0631\u064A\u0628",
  weak_grade: "\u0625\u0634\u0627\u0631\u0629 \u0636\u0639\u064A\u0641\u0629 (C)",
  factor: "\u0639\u0627\u0645\u0644 \u0636\u062F \u0639\u0646\u062F \u0627\u0644\u0625\u0631\u0633\u0627\u0644",
  normal: "\u062E\u0633\u0627\u0631\u0629 \u0637\u0628\u064A\u0639\u064A\u0629"
};

// src/server/filters.ts
var FLAG_AR = {
  council_against: "\u0627\u0644\u0645\u062C\u0644\u0633 \u0636\u062F\u0647\u0627 \u0628\u0623\u063A\u0644\u0628\u064A\u0629",
  wide_spread: "\u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0623\u0643\u0628\u0631 \u0645\u0646 10% \u0645\u0646 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629",
  after_open: "\u0623\u0648\u0644 15 \u062F\u0642\u064A\u0642\u0629 \u0628\u0639\u062F \u0627\u0641\u062A\u062A\u0627\u062D \u0627\u0644\u0633\u0648\u0642"
};
var FLAGS = Object.keys(FLAG_AR);
var councilMajority = (votes, now) => weightedMajority(votes, now);
function signalFlags(sig, ctx) {
  const flags = [];
  const lean = councilMajority(ctx.votes, ctx.now);
  if (lean && lean !== (sig.side === "long" ? "up" : "down")) flags.push("council_against");
  const risk = Math.abs(sig.reference - sig.stop);
  if (risk > 0 && ctx.spread > 0.1 * risk) flags.push("wide_spread");
  const at2 = sig.issuedAt + 1;
  const before = at2 - 15 * 6e4;
  if (isWeekendWindow(before) || isBrokerBreak(before)) flags.push("after_open");
  return flags;
}
var closed = (e) => e.r !== null && e.status !== "open" && e.status !== "cancelled";
var mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
var r2 = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
function filterBoardLines(entries) {
  const done = entries.filter((e) => closed(e) && e.flags !== void 0);
  const lines = ["", "\u{1F52C} <b>\u0641\u0644\u0627\u062A\u0631 \u0642\u064A\u062F \u0627\u0644\u0642\u064A\u0627\u0633</b> (\u0644\u0627 \u062A\u0645\u0646\u0639 \u0634\u064A\u0626\u0627\u064B \u0628\u0639\u062F)"];
  if (!done.length) return [...lines, "\u0644\u0627 \u0635\u0641\u0642\u0627\u062A \u0645\u063A\u0644\u0642\u0629 \u0645\u064F\u0639\u0644\u064E\u0651\u0645\u0629 \u0628\u0639\u062F."];
  for (const f2 of FLAGS) {
    const marked = done.filter((e) => e.flags?.includes(f2)).map((e) => e.r);
    const clean = done.filter((e) => !e.flags?.includes(f2)).map((e) => e.r);
    const part = (xs) => xs.length ? `${xs.length} \xB7 ${r2(mean(xs))}` : "0";
    const judge = marked.length < 30 || clean.length < 30 ? "\u23F3 \u0623\u0642\u0644 \u0645\u0646 30 \u0635\u0641\u0642\u0629 \u0641\u064A \u0623\u062D\u062F \u0627\u0644\u062C\u0627\u0646\u0628\u064A\u0646: \u0644\u0627 \u062D\u0643\u0645" : mean(marked) < mean(clean) ? "\u{1F4C9} \u0627\u0644\u0645\u064F\u0639\u0644\u064E\u0651\u0645\u0629 \u0623\u0633\u0648\u0623: \u0645\u0631\u0634\u062D \u0644\u0644\u062A\u0641\u0639\u064A\u0644\u060C \u0648\u0627\u0644\u0642\u0631\u0627\u0631 \u0644\u0643" : "\u26AA \u0644\u0627 \u0641\u0631\u0642 \u0644\u0635\u0627\u0644\u062D \u0627\u0644\u0641\u0644\u062A\u0631";
    lines.push(`\u2022 ${FLAG_AR[f2]}: \u0645\u064F\u0639\u0644\u064E\u0651\u0645\u0629 ${part(marked)} \xB7 \u063A\u064A\u0631\u0647\u0627 ${part(clean)}`, `  \u21B3 ${judge}`);
  }
  return lines;
}

// src/server/labels.ts
var TF_AR2 = {
  "5m": "5 \u062F\u0642\u0627\u0626\u0642",
  "15m": "15 \u062F\u0642\u064A\u0642\u0629",
  "1h": "\u0633\u0627\u0639\u0629"
};
var STRATEGY_AR = {
  trend_pullback: "\u0627\u0631\u062A\u062F\u0627\u062F \u0641\u064A \u0627\u062A\u062C\u0627\u0647 \u0642\u0648\u064A",
  mean_reversion: "\u0627\u0631\u062A\u062F\u0627\u062F \u0645\u0646 \u062D\u062F Bollinger",
  pattern: "\u0646\u0645\u0637 \u0641\u0646\u064A",
  breakout: "\u0627\u062E\u062A\u0631\u0627\u0642 \u0645\u0639 \u0648\u0642\u0641 \u0645\u062A\u062D\u0631\u0643",
  day_setup: "\u062A\u0646\u0628\u064A\u0647 \u0645\u0646 \u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0627\u0644\u064A\u0648\u0645"
};
var STATUS_AR = {
  win: "\u0648\u0635\u0644\u062A \u0627\u0644\u0647\u062F\u0641",
  loss: "\u0636\u0631\u0628\u062A \u0648\u0642\u0641 \u0627\u0644\u062E\u0633\u0627\u0631\u0629",
  expired: "\u0627\u0646\u062A\u0647\u062A \u0645\u062F\u062A\u0647\u0627"
};

// src/server/insights.ts
var HOUR = 36e5;
var DAY2 = 24 * HOUR;
var DAMASCUS = 3 * HOUR;
var HELD_KEEP_MS = 7 * DAY2;
var MAX_HELD = 300;
function parseHeld(raw) {
  if (!Array.isArray(raw)) return [];
  const tfs = /* @__PURE__ */ new Set(["5m", "15m", "30m", "1h", "4h", "1d"]);
  return raw.filter(
    (h) => typeof h === "object" && h !== null && typeof h.at === "number" && tfs.has(h.tf) && (h.side === "long" || h.side === "short") && (h.tier === "green" || h.tier === "yellow" || h.tier === "hot") && typeof h.price === "number" && typeof h.why === "string"
  );
}
function keepHeld(held, added, now) {
  return [...held, ...added].filter((h) => h.at >= now - HELD_KEEP_MS).slice(-MAX_HELD);
}
function heldReasonAr(why) {
  if (why.startsWith("grade")) return "\u0627\u0644\u0623\u062F\u0644\u0629 \u0644\u0635\u0627\u0644\u062D\u0647\u0627 \u063A\u064A\u0631 \u0643\u0627\u0641\u064A\u0629 (\u062F\u0631\u062C\u0629 \u0636\u0639\u064A\u0641\u0629)";
  if (why === "market closing or closed") return "\u0627\u0644\u0633\u0648\u0642 \u064A\u063A\u0644\u0642 \u0623\u0648 \u0641\u064A \u0627\u0633\u062A\u0631\u0627\u062D\u062A\u0647 \u0627\u0644\u064A\u0648\u0645\u064A\u0629";
  if (why.startsWith("news ")) return `\u062E\u0628\u0631 \u0642\u0648\u064A \u0642\u0631\u064A\u0628: ${why.slice(5)}`;
  if (why === "shock") return "\u062D\u0631\u0643\u0629 \u0645\u0641\u0627\u062C\u0626\u0629 \u0642\u0628\u0644 \u0642\u0644\u064A\u0644: \u062A\u0648\u0642\u0641 \u0645\u0624\u0642\u062A";
  if (why === "shadow") return "\u062A\u064F\u0642\u0627\u0633 \u0641\u064A \u0627\u0644\u0638\u0644: \u0647\u0630\u0627 \u0627\u0644\u0646\u0648\u0639 \u0644\u0645 \u064A\u062B\u0628\u062A \u0631\u0628\u062D\u0647 \u0628\u0639\u062F";
  if (why === "daily" || why === "weekly" || why === "drawdown") return "\u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u062D\u0633\u0627\u0628 \u0645\u0646 \u0627\u0644\u062E\u0633\u0627\u0626\u0631";
  return why;
}
var SIDE_AR = { long: "\u{1F7E2} \u0634\u0631\u0627\u0621", short: "\u{1F534} \u0628\u064A\u0639" };
var TIER_AR = { green: "\u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0623\u0635\u0644\u064A\u0629", yellow: "\u0646\u0645\u0637", hot: "\u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0627\u0644\u064A\u0648\u0645" };
var damascusDayStart = (now) => now - (now + DAMASCUS) % DAY2;
function whyText(state, now) {
  const today = state.held.filter((h) => h.at >= damascusDayStart(now)).reverse();
  const lines = ["\u{1F50D} <b>\u0644\u0645\u0627\u0630\u0627 \u0644\u0627 \u062A\u0648\u062C\u062F \u0625\u0634\u0627\u0631\u0629\u061F</b>", ""];
  if (today.length) {
    lines.push(`\u0648\u062C\u062F \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u0627\u0644\u064A\u0648\u0645 ${today.length} \u0625\u0634\u0627\u0631\u0629 \u0645\u0631\u0634\u062D\u0629 \u0648\u0623\u0648\u0642\u0641\u0647\u0627:`);
    for (const h of today.slice(0, 10))
      lines.push(
        `\u2022 ${esc(clock(h.at))} \xB7 ${TF_AR2[h.tf]} \xB7 ${SIDE_AR[h.side]} \u0639\u0646\u062F ${h.price.toFixed(2)} (${TIER_AR[h.tier]})`,
        `  \u21B3 ${esc(heldReasonAr(h.why))}`
      );
    if (today.length > 10) lines.push(`\u2026 \u0648${today.length - 10} \u063A\u064A\u0631\u0647\u0627.`);
  } else {
    lines.push("\u0644\u0645 \u064A\u062C\u062F \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u0627\u0644\u064A\u0648\u0645 \u0623\u064A \u0625\u0634\u0627\u0631\u0629 \u0645\u0631\u0634\u062D\u0629: \u0627\u0644\u0633\u0648\u0642 \u0644\u0645 \u064A\u0639\u0637\u0650 \u0625\u0639\u062F\u0627\u062F\u0627\u064B \u0645\u0646\u0627\u0633\u0628\u0627\u064B \u0628\u0639\u062F.");
  }
  const waiting = ["15m", "1h"].map(
    (tf) => state.decisions[tf] ? `\u2022 ${TF_AR2[tf]}: ${esc(state.decisions[tf].reason)}` : ""
  ).filter(Boolean);
  if (waiting.length) lines.push("", "<b>\u0622\u062E\u0631 \u0642\u0631\u0627\u0621\u0629 \u0644\u0644\u0642\u0648\u0627\u0639\u062F</b>", ...waiting);
  lines.push(
    "",
    "<i>\u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u064A\u0648\u0642\u0641 \u0623\u064A \u0625\u0634\u0627\u0631\u0629 \u0644\u0627 \u064A\u063A\u0637\u064A \u0631\u0628\u062D\u0647\u0627 \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0645\u0646 \u0623\u0633\u0648\u0623 \u0633\u0639\u0631 \u062F\u062E\u0648\u0644\u060C \u0623\u0648 \u0648\u0642\u0641\u0647\u0627 \u0642\u0631\u064A\u0628 \u062C\u062F\u0627\u064B\u060C \u0623\u0648 \u0642\u0628\u0644 \u062E\u0628\u0631 \u0642\u0648\u064A. \u0647\u0630\u0627 \u0645\u0642\u0635\u0648\u062F: \u0625\u0634\u0627\u0631\u0629 \u0623\u0642\u0644 \u0623\u0641\u0636\u0644 \u0645\u0646 \u0625\u0634\u0627\u0631\u0629 \u062E\u0627\u0633\u0631\u0629.</i>"
  );
  return lines.join("\n");
}
function lotOf(entry, stop, riskUsd, spread, commissionPerLot = 0) {
  const perLot = entry.minus(stop).abs().plus(spread).times(100).plus(commissionPerLot);
  return { lots: riskUsd.div(perLot).times(100).floor().div(100), perLot };
}
var CHECK_HELP = [
  "\u{1F9ED} <b>\u0627\u0641\u062D\u0635 \u0635\u0641\u0642\u062A\u0643 \u0642\u0628\u0644 \u0627\u0644\u062F\u062E\u0648\u0644</b>",
  "\u0627\u0643\u062A\u0628: <code>/check \u0634\u0631\u0627\u0621 \u0627\u0644\u062F\u062E\u0648\u0644 \u0627\u0644\u0648\u0642\u0641 \u0627\u0644\u0647\u062F\u0641</code>",
  "\u0645\u062B\u0627\u0644: <code>/check \u0634\u0631\u0627\u0621 3670 3660 3690</code>",
  "\u0623\u0648: <code>/check \u0628\u064A\u0639 3670 3680</code> (\u0627\u0644\u0647\u062F\u0641 \u0627\u062E\u062A\u064A\u0627\u0631\u064A)",
  "<i>\u062A\u062D\u0644\u064A\u0644 \u0641\u0642\u0637: \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u0644\u0627 \u064A\u0646\u0641\u0630 \u0635\u0641\u0642\u0627\u062A.</i>"
].join("\n");
function checkText(args, state, now, spread) {
  const sideWord = (args[0] ?? "").toLowerCase();
  const side = ["\u0634\u0631\u0627\u0621", "buy", "long"].includes(sideWord) ? "long" : ["\u0628\u064A\u0639", "sell", "short"].includes(sideWord) ? "short" : null;
  const num2 = (x) => {
    const v = Number((x ?? "").replace(",", "."));
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const entry = num2(args[1]);
  const stop = num2(args[2]);
  const target = args[3] === void 0 ? null : num2(args[3]);
  if (!side || entry === null || stop === null || args[3] !== void 0 && target === null)
    return CHECK_HELP;
  const long = side === "long";
  if (long ? stop >= entry : stop <= entry)
    return `\u26A0\uFE0F \u0627\u0644\u0648\u0642\u0641 \u0641\u064A \u0627\u0644\u062C\u0647\u0629 \u0627\u0644\u062E\u0637\u0623: \u0641\u064A ${long ? "\u0627\u0644\u0634\u0631\u0627\u0621 \u064A\u0643\u0648\u0646 \u0627\u0644\u0648\u0642\u0641 \u062A\u062D\u062A \u0627\u0644\u062F\u062E\u0648\u0644" : "\u0627\u0644\u0628\u064A\u0639 \u064A\u0643\u0648\u0646 \u0627\u0644\u0648\u0642\u0641 \u0641\u0648\u0642 \u0627\u0644\u062F\u062E\u0648\u0644"}.`;
  if (target !== null && (long ? target <= entry : target >= entry))
    return `\u26A0\uFE0F \u0627\u0644\u0647\u062F\u0641 \u0641\u064A \u0627\u0644\u062C\u0647\u0629 \u0627\u0644\u062E\u0637\u0623: \u0641\u064A ${long ? "\u0627\u0644\u0634\u0631\u0627\u0621 \u064A\u0643\u0648\u0646 \u0627\u0644\u0647\u062F\u0641 \u0641\u0648\u0642 \u0627\u0644\u062F\u062E\u0648\u0644" : "\u0627\u0644\u0628\u064A\u0639 \u064A\u0643\u0648\u0646 \u0627\u0644\u0647\u062F\u0641 \u062A\u062D\u062A \u0627\u0644\u062F\u062E\u0648\u0644"}.`;
  const risk = Math.abs(entry - stop);
  const lines = [
    `\u{1F9ED} <b>\u0641\u062D\u0635 \u0635\u0641\u0642\u062A\u0643: ${SIDE_AR[side]} ${entry.toFixed(2)} \xB7 \u0627\u0644\u0648\u0642\u0641 ${stop.toFixed(2)}${target === null ? "" : ` \xB7 \u0627\u0644\u0647\u062F\u0641 ${target.toFixed(2)}`}</b>`,
    ""
  ];
  const good = [];
  const bad = [];
  const day = state.day && now - state.day.report.at < 2 * HOUR ? state.day.report : null;
  if (!day) {
    bad.push("\u0644\u0627 \u064A\u0648\u062C\u062F \u062A\u062D\u0644\u064A\u0644 \u062D\u062F\u064A\u062B \u0644\u0644\u064A\u0648\u0645: \u062A\u0623\u0643\u062F \u0623\u0646 MT4 \u064A\u0639\u0645\u0644.");
  } else {
    const p = day.price;
    const away = Math.abs(entry - p);
    if (away > 2 * risk)
      lines.push(
        `\u2139\uFE0F \u0627\u0644\u062F\u062E\u0648\u0644 \u064A\u0628\u0639\u062F ${away.toFixed(2)}$ \u0639\u0646 \u0627\u0644\u0633\u0639\u0631 \u0627\u0644\u0622\u0646 (${p.toFixed(2)}): \u0647\u0630\u0627 \u0623\u0645\u0631 \u0645\u0639\u0644\u0651\u0642.`
      );
    const want = long ? "up" : "down";
    if (day.bias === want) good.push(`\u0645\u0639 \u0627\u062A\u062C\u0627\u0647 \u0627\u0644\u064A\u0648\u0645 (${long ? "\u0635\u0627\u0639\u062F" : "\u0647\u0627\u0628\u0637"}).`);
    else if (day.bias === "flat") lines.push("\u26AA \u0627\u062A\u062C\u0627\u0647 \u0627\u0644\u064A\u0648\u0645 \u063A\u064A\u0631 \u0648\u0627\u0636\u062D.");
    else bad.push(`\u0636\u062F \u0627\u062A\u062C\u0627\u0647 \u0627\u0644\u064A\u0648\u0645 (${day.bias === "up" ? "\u0635\u0627\u0639\u062F" : "\u0647\u0627\u0628\u0637"}).`);
    const agree = day.readings.filter((r3) => r3.dir === want).length;
    lines.push(`\u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A \u0645\u0639\u0643: ${agree} \u0645\u0646 ${day.readings.length}.`);
    const levels = (long ? day.resistances : day.supports).filter(
      (l) => long ? l > entry : l < entry
    );
    const next = levels[0];
    if (next === void 0) good.push("\u0644\u0627 \u0645\u0633\u062A\u0648\u0649 \u0642\u0631\u064A\u0628 \u0645\u0646 \u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0627\u0644\u064A\u0648\u0645 \u064A\u0639\u064A\u0642 \u0627\u0644\u0635\u0641\u0642\u0629.");
    else {
      const inR = Math.abs(next - entry) / risk;
      const msg = `\u0623\u0642\u0631\u0628 ${long ? "\u0645\u0642\u0627\u0648\u0645\u0629" : "\u062F\u0639\u0645"} ${next.toFixed(2)}\u060C \u0639\u0644\u0649 \u0628\u064F\u0639\u062F ${inR.toFixed(1)}R.`;
      if (inR < 1) bad.push(`${msg} \u0642\u0631\u064A\u0628 \u062C\u062F\u0627\u064B: \u0642\u062F \u064A\u0631\u062A\u062F \u0627\u0644\u0633\u0639\u0631 \u0642\u0628\u0644 \u0623\u0646 \u062A\u0631\u0628\u062D \u0645\u0627 \u062A\u062E\u0627\u0637\u0631 \u0628\u0647.`);
      else if (target !== null && (long ? next < target : next > target))
        lines.push(`\u26AA ${msg} \u064A\u0642\u0639 \u0642\u0628\u0644 \u0647\u062F\u0641\u0643.`);
      else good.push(msg);
    }
  }
  if (risk < 3 * spread)
    bad.push(`\u0627\u0644\u0648\u0642\u0641 \u0642\u0631\u064A\u0628 \u062C\u062F\u0627\u064B: ${risk.toFixed(2)}$ \u0623\u0642\u0644 \u0645\u0646 3 \u0623\u0636\u0639\u0627\u0641 \u0627\u0644\u0633\u0628\u0631\u064A\u062F (${spread.toFixed(2)}$).`);
  if (target !== null) {
    const rr = (Math.abs(target - entry) - spread) / (risk + spread);
    const be = rr > 0 ? 1 / (1 + rr) : 1;
    const msg = `\u0627\u0644\u0639\u0627\u0626\u062F \u0625\u0644\u0649 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 \u0628\u0639\u062F \u0627\u0644\u0633\u0628\u0631\u064A\u062F ${rr.toFixed(2)}:1\u060C \u0648\u062A\u062D\u062A\u0627\u062C \u0623\u0646 \u062A\u0646\u062C\u062D ${Math.round(be * 100)}% \u0645\u0646 \u0645\u062B\u0644\u0647\u0627 \u0644\u062A\u062A\u0639\u0627\u062F\u0644.`;
    if (rr < 1) bad.push(msg);
    else good.push(msg);
  }
  const soon = upcomingEvents(now, 1).filter((e) => e.at - now <= 2 * HOUR);
  if (soon.length)
    bad.push(
      `\u062E\u0628\u0631 \u0642\u0648\u064A \u062E\u0644\u0627\u0644 \u0633\u0627\u0639\u062A\u064A\u0646: ${soon.map((e) => `${e.title} (${clock(e.at)})`).join("\u060C ")}.`
    );
  const guard = guardState(state.journal, now);
  if (guard.active) bad.push(`\u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u062D\u0633\u0627\u0628: ${guard.reason}`);
  lines.push(...good.map((g) => `\u2705 ${esc(g)}`), ...bad.map((b) => `\u274C ${esc(b)}`));
  const balance = state.settings.balance;
  if (balance !== null) {
    const riskUsd = new Decimal2(balance).times(0.01);
    const { lots, perLot } = lotOf(new Decimal2(entry), new Decimal2(stop), riskUsd, spread);
    lines.push(
      "",
      lots.lt(0.01) ? `\u{1F9EE} \u0631\u0635\u064A\u062F\u0643 ${balance}$ \u0644\u0627 \u064A\u0643\u0641\u064A \u0644\u0623\u0635\u063A\u0631 \u062D\u062C\u0645 0.01 \u0644\u0648\u062A \u0628\u0645\u062E\u0627\u0637\u0631\u0629 1% \u0645\u0639 \u0647\u0630\u0627 \u0627\u0644\u0648\u0642\u0641.` : `\u{1F9EE} \u0627\u0644\u062D\u062C\u0645 \u0644\u0645\u062E\u0627\u0637\u0631\u0629 1% \u0645\u0646 ${balance}$: <b>${lots.toFixed(2)} \u0644\u0648\u062A</b> (\u0627\u0644\u062E\u0633\u0627\u0631\u0629 \u0639\u0646\u062F \u0627\u0644\u0648\u0642\u0641 ${lots.times(perLot).toFixed(2)}$)`
    );
  } else lines.push("", "\u{1F9EE} \u0627\u062D\u0641\u0638 \u0631\u0635\u064A\u062F\u0643 \u0628\u0640 <code>/balance 1000</code> \u0644\u064A\u0638\u0647\u0631 \u062D\u062C\u0645 \u0627\u0644\u0644\u0648\u062A.");
  const verdict2 = bad.length === 0 ? "\u{1F7E2} \u0644\u0627 \u0645\u0648\u0627\u0646\u0639 \u0648\u0627\u0636\u062D\u0629 \u0641\u064A \u0627\u0644\u062A\u062D\u0644\u064A\u0644." : bad.length === 1 ? "\u26AA \u0635\u0641\u0642\u0629 \u0645\u0645\u0643\u0646\u0629 \u0645\u0639 \u062A\u062D\u0641\u0651\u0638: \u0627\u0646\u062A\u0628\u0647 \u0644\u0644\u0646\u0642\u0637\u0629 \u0627\u0644\u0645\u0639\u0644\u0651\u0645\u0629 \u274C." : "\u{1F534} \u0635\u0641\u0642\u0629 \u0636\u0639\u064A\u0641\u0629: \u0623\u0643\u062B\u0631 \u0645\u0646 \u0633\u0628\u0628 \u0636\u062F\u0647\u0627.";
  lines.push("", `<b>\u0627\u0644\u062E\u0644\u0627\u0635\u0629: ${verdict2}</b>`, "<i>\u062A\u062D\u0644\u064A\u0644 \u0641\u0642\u0637\u060C \u0644\u064A\u0633 \u062A\u0648\u0635\u064A\u0629. \u0627\u0644\u0642\u0631\u0627\u0631 \u0644\u0643.</i>");
  return lines.join("\n");
}
function weeklyDue(now) {
  const local = new Date(now + DAMASCUS);
  if (local.getUTCDay() !== 6 || local.getUTCHours() < 10) return null;
  return `week:${local.toISOString().slice(0, 10)}`;
}
var settled = (e) => e.status === "win" || e.status === "loss" || e.status === "expired";
function weeklyReport(state, now) {
  const from = now - 7 * DAY2;
  const week = state.journal.filter((e) => e.signal.issuedAt + 1 >= from);
  const done = week.filter(settled);
  const line = (label, list) => {
    const d = list.filter(settled);
    if (!list.length) return `${label}: \u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A`;
    const wins = d.filter((e) => (e.r ?? 0) > 0).length;
    const total = d.reduce((s, e) => s + (e.r ?? 0), 0);
    const open = list.filter((e) => e.status === "open").length;
    return `${label}: ${list.length} \u0625\u0634\u0627\u0631\u0629 \xB7 \u0623\u064F\u063A\u0644\u0642\u062A ${d.length}${d.length ? ` \xB7 \u0631\u0628\u062D\u062A ${wins} \xB7 \u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${r(total)}` : ""}${open ? ` \xB7 \u0645\u0641\u062A\u0648\u062D\u0629 ${open}` : ""}`;
  };
  const tier = (t) => week.filter((e) => (e.signal.tier ?? "green") === t);
  const sum = done.reduce((s, e) => s + (e.r ?? 0), 0);
  const held = state.held.filter((h) => h.at >= from);
  const reasons = /* @__PURE__ */ new Map();
  for (const h of held) {
    const k = heldReasonAr(h.why).replace(/:.*$/, "");
    reasons.set(k, (reasons.get(k) ?? 0) + 1);
  }
  const top = topFailures(week, 2);
  const shadowDone = state.shadow.filter((e) => e.signal.issuedAt + 1 >= from && settled(e));
  const shadowSum = shadowDone.reduce((s, e) => s + (e.r ?? 0), 0);
  const shadowWins = shadowDone.filter((e) => (e.r ?? 0) > 0).length;
  const all = state.journal.filter(settled);
  const allSum = all.reduce((s, e) => s + (e.r ?? 0), 0);
  return [
    "\u{1F4D2} <b>\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0623\u0633\u0628\u0648\u0639</b>",
    "",
    `\u0623\u0631\u0633\u0644 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C ${week.length} \u0625\u0634\u0627\u0631\u0629\u060C \u0648\u0623\u064F\u063A\u0644\u0642\u062A ${done.length}.`,
    done.length ? `\u0627\u0644\u0646\u062A\u064A\u062C\u0629: <b>${r(sum)}</b> (\u2248 ${(sum * 0.5).toFixed(2)}% \u0645\u0646 \u0627\u0644\u062D\u0633\u0627\u0628 \u0628\u0645\u062E\u0627\u0637\u0631\u0629 0.5% \u0644\u0644\u0635\u0641\u0642\u0629).` : "\u0644\u0627 \u0646\u062A\u0627\u0626\u062C \u0645\u063A\u0644\u0642\u0629 \u0647\u0630\u0627 \u0627\u0644\u0623\u0633\u0628\u0648\u0639.",
    "",
    line("\u2B50 \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0623\u0635\u0644\u064A\u0629", tier("green")),
    line("\u{1F538} \u0627\u0644\u0623\u0646\u0645\u0627\u0637", tier("yellow")),
    line("\u{1F525} \u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0627\u0644\u064A\u0648\u0645", tier("hot")),
    ...top.length ? [
      "",
      "<b>\u0623\u0643\u062B\u0631 \u0623\u0633\u0628\u0627\u0628 \u0627\u0644\u062E\u0633\u0627\u0631\u0629</b>",
      ...top.map(
        (t) => `\u2022 ${FAILURE_AR[t.key] ?? t.key} (${t.count})`
      )
    ] : [],
    "",
    held.length ? `\u0623\u0648\u0642\u0641\u062A \u0627\u0644\u0628\u0648\u0627\u0628\u0629 ${held.length} \u0625\u0634\u0627\u0631\u0629 \u0645\u0631\u0634\u062D\u0629: ${[...reasons].map(([k, n]) => `${esc(k)} (${n})`).join("\u060C ")}.` : "\u0644\u0645 \u062A\u0648\u0642\u0641 \u0627\u0644\u0628\u0648\u0627\u0628\u0629 \u0623\u064A \u0625\u0634\u0627\u0631\u0629 \u0647\u0630\u0627 \u0627\u0644\u0623\u0633\u0628\u0648\u0639.",
    shadowDone.length ? `\u{1F47B} \u0644\u0648 \u0623\u064F\u0631\u0633\u0644\u062A \u0627\u0644\u0645\u0648\u0642\u0648\u0641\u0629: ${shadowDone.length} \u0635\u0641\u0642\u0629 \u0623\u064F\u063A\u0644\u0642\u062A \xB7 \u0631\u0628\u062D\u062A ${shadowWins} \xB7 \u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${r(shadowSum)} (${shadowSum < 0 ? "\u0627\u0644\u0628\u0648\u0627\u0628\u0629 \u062D\u0645\u062A\u0643" : "\u0627\u0644\u0628\u0648\u0627\u0628\u0629 \u0641\u0648\u0651\u062A\u062A \u0631\u0628\u062D\u0627\u064B"}).` : "\u{1F47B} \u0644\u0627 \u0646\u062A\u0627\u0626\u062C \u0628\u0639\u062F \u0644\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u0645\u0648\u0642\u0648\u0641\u0629.",
    "",
    "<b>\u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629</b>",
    ...ideaLines(state.ideas, from),
    "",
    all.length ? `\u0645\u0646\u0630 \u0627\u0644\u0628\u062F\u0627\u064A\u0629: ${all.length} \u0635\u0641\u0642\u0629 \u0645\u063A\u0644\u0642\u0629 \xB7 \u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${r(allSum)}.` : "\u0645\u0646\u0630 \u0627\u0644\u0628\u062F\u0627\u064A\u0629: \u0644\u0627 \u0635\u0641\u0642\u0627\u062A \u0645\u063A\u0644\u0642\u0629 \u0628\u0639\u062F.",
    "",
    boardText(state),
    "<i>\u0646\u062D\u062A\u0627\u062C \u0639\u0634\u0631\u0627\u062A \u0627\u0644\u0635\u0641\u0642\u0627\u062A \u0642\u0628\u0644 \u0623\u064A \u062D\u0643\u0645: \u0623\u0633\u0628\u0648\u0639 \u0648\u0627\u062D\u062F \u0644\u0627 \u064A\u062B\u0628\u062A \u0634\u064A\u0626\u0627\u064B.</i>"
  ].join("\n");
}
function newsWithin(now, ms) {
  return upcomingEvents(now, 1).find((v) => v.at - now <= ms)?.title ?? null;
}
var ideaKind = (e) => e.signal.strategyVersion === "practice-extreme" ? "extreme" : "move";
function ideaText(e, newsSoon) {
  const s = e.signal;
  const long = s.side === "long";
  const [from = "", move = ""] = e.note.split("|");
  const kind = ideaKind(e);
  const why = kind === "move" ? `\u0627\u0644\u0630\u0647\u0628 ${long ? "\u0635\u0639\u062F" : "\u0646\u0632\u0644"} ${move}$ \u062E\u0644\u0627\u0644 \u0633\u0627\u0639\u0629 (${from} \u2190 ${s.reference.toFixed(2)})\u060C \u0648\u0627\u0644\u0634\u0645\u0639\u0629 \u0623\u063A\u0644\u0642\u062A \u0645\u0639 \u0627\u0644\u062D\u0631\u0643\u0629.` : `\u0644\u0645\u0633 ${long ? "\u0642\u0627\u0639" : "\u0642\u0645\u0629"} \u0627\u0644\u064A\u0648\u0645 (${from}) \u062B\u0645 \u0627\u0631\u062A\u062F \u0628\u0630\u064A\u0644 \u0648\u0627\u0636\u062D.`;
  const risk = Math.abs(s.reference - s.stop);
  const spread = e.costs ? 2 * e.costs.slippage : 0.35;
  return [
    `\u{1F9EA} <b>\u0627\u0642\u062A\u0631\u0627\u062D \u062A\u062C\u0631\u064A\u0628\u064A: ${long ? "\u{1F7E2} \u0634\u0631\u0627\u0621" : "\u{1F534} \u0628\u064A\u0639"}</b> \xB7 ${PRACTICE_AR[kind]}`,
    why,
    "",
    `\u0627\u0644\u062F\u062E\u0648\u0644 \u0642\u0631\u0628 <code>${s.reference.toFixed(2)}</code>`,
    `\u0627\u0644\u0648\u0642\u0641 <code>${s.stop.toFixed(2)}</code> (${risk.toFixed(2)}$) \xB7 \u0627\u0644\u0647\u062F\u0641 <code>${s.target.toFixed(2)}</code>`,
    `\u0644\u0643\u0644 0.01 \u0644\u0648\u062A: \u062E\u0633\u0627\u0631\u0629 \u2248 ${(risk + spread).toFixed(2)}$ \u0639\u0646\u062F \u0627\u0644\u0648\u0642\u0641\u060C \u0648\u0631\u0628\u062D \u2248 ${(Math.abs(s.target - s.reference) - spread).toFixed(2)}$ \u0639\u0646\u062F \u0627\u0644\u0647\u062F\u0641.`,
    `\u23F3 \u0635\u0627\u0644\u062D \u0644\u0644\u062F\u062E\u0648\u0644 \u062D\u062A\u0649 ${esc(clock(s.expiresAt))}\u060C \u0648\u0627\u0644\u0645\u062F\u0629 \u0627\u0644\u0642\u0635\u0648\u0649 \u0633\u0627\u0639\u062A\u0627\u0646.`,
    `\u{1F6AB} \u064A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u0628\u0639\u064A\u062F\u0627\u064B \u0639\u0646 \u0627\u0644\u062F\u062E\u0648\u0644\u060C \u0648\u0627\u0644\u0641\u0643\u0631\u0629 \u062E\u0627\u0637\u0626\u0629 \u0625\u0630\u0627 \u0644\u0645\u0633 \u0627\u0644\u0633\u0639\u0631 ${s.stop.toFixed(2)}.`,
    ...newsSoon ? [`\u26A0\uFE0F \u062E\u0628\u0631 \u0642\u0648\u064A \u0642\u0631\u064A\u0628: ${esc(newsSoon)}`] : [],
    "",
    "<i>\u0644\u0644\u062A\u062C\u0631\u0628\u0629 \u0641\u0642\u0637: \u0641\u0643\u0631\u0629 \u0628\u0633\u064A\u0637\u0629 \u063A\u064A\u0631 \u0645\u062E\u062A\u0628\u0631\u0629\u060C \u0648\u0644\u064A\u0633\u062A \u062A\u0648\u0635\u064A\u0629. \u0633\u0623\u062E\u0628\u0631\u0643 \u0628\u0646\u062A\u064A\u062C\u062A\u0647\u0627.</i>"
  ].join("\n");
}
function ideaResultText(e) {
  const s = e.signal;
  const head = `\u{1F9EA} \u0646\u062A\u064A\u062C\u0629 \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A (${s.side === "long" ? "\u0634\u0631\u0627\u0621" : "\u0628\u064A\u0639"} ${s.reference.toFixed(2)})`;
  if (e.status === "cancelled" || !e.fill)
    return `${head}
\u26AA \u0644\u0645 \u064A\u064F\u062F\u062E\u0644: \u0627\u0641\u062A\u062A\u062D \u0627\u0644\u0633\u0639\u0631 \u0628\u0639\u064A\u062F\u0627\u064B \u0639\u0646 \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644.`;
  const usd = (e.fill.exitPrice - e.fill.entryPrice) * (s.side === "long" ? 1 : -1);
  const icon = e.status === "win" ? "\u2705 \u0648\u0635\u0644 \u0627\u0644\u0647\u062F\u0641" : e.status === "loss" ? "\u274C \u0636\u0631\u0628 \u0627\u0644\u0648\u0642\u0641" : "\u23F1 \u0627\u0646\u062A\u0647\u062A \u0627\u0644\u0645\u062F\u0629";
  return [
    head,
    `${icon}: ${usd >= 0 ? "+" : ""}${usd.toFixed(2)}$ \u0644\u0643\u0644 0.01 \u0644\u0648\u062A (${r(e.r ?? 0)})`,
    `\u0627\u0644\u062F\u062E\u0648\u0644 ${e.fill.entryPrice.toFixed(2)} \xB7 \u0627\u0644\u062E\u0631\u0648\u062C ${e.fill.exitPrice.toFixed(2)}`
  ].join("\n");
}
function ideaLines(ideas, from) {
  const week = ideas.filter((e) => e.signal.issuedAt + 1 >= from);
  if (!week.length) return ["\u{1F9EA} \u0644\u0627 \u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u0647\u0630\u0627 \u0627\u0644\u0623\u0633\u0628\u0648\u0639."];
  return ["move", "extreme"].map((k) => {
    const list = week.filter((e) => ideaKind(e) === k);
    const done = list.filter(settled);
    const wins = done.filter((e) => (e.r ?? 0) > 0).length;
    const usd = done.reduce(
      (sum, e) => sum + (e.fill ? (e.fill.exitPrice - e.fill.entryPrice) * (e.signal.side === "long" ? 1 : -1) : 0),
      0
    );
    return done.length ? `\u{1F9EA} ${PRACTICE_AR[k]}: ${done.length} \u0635\u0641\u0642\u0629 \xB7 \u0631\u0628\u062D\u062A ${wins} (${Math.round(100 * wins / done.length)}%) \xB7 ${usd >= 0 ? "+" : ""}${usd.toFixed(2)}$ \u0644\u0643\u0644 0.01 \u0644\u0648\u062A` : `\u{1F9EA} ${PRACTICE_AR[k]}: \u0644\u0627 \u0646\u062A\u0627\u0626\u062C \u0628\u0639\u062F`;
  });
}
var STATUS_ICON = {
  open: "\u23F3 \u0645\u0641\u062A\u0648\u062D\u0629",
  win: "\u2705 \u0631\u0628\u062D\u062A",
  loss: "\u274C \u062E\u0633\u0631\u062A",
  expired: "\u23F1 \u0627\u0646\u062A\u0647\u062A \u0627\u0644\u0645\u062F\u0629",
  cancelled: "\u26AA \u0644\u0645 \u062A\u064F\u062F\u062E\u0644"
};
function signalsText(state, now) {
  const start = damascusDayStart(now);
  const row3 = (e, tag) => `\u2022 ${esc(clock(e.signal.issuedAt + 1))} \xB7 ${tag} ${SIDE_AR[e.signal.side]} ${e.signal.reference.toFixed(2)} \u2192 ${STATUS_ICON[e.status]}${e.r === null || e.status === "open" ? "" : ` (${r(e.r)})`}`;
  const sent = state.journal.filter((e) => e.signal.issuedAt + 1 >= start);
  const ideas = state.ideas.filter((e) => e.signal.issuedAt + 1 >= start);
  return [
    "\u{1F3AF} <b>\u0625\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u064A\u0648\u0645</b>",
    ...sent.length ? sent.map((e) => row3(e, "")) : ["\u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u0631\u0633\u0645\u064A\u0629 \u0627\u0644\u064A\u0648\u0645."],
    "",
    "\u{1F9EA} <b>\u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u0627\u0644\u064A\u0648\u0645</b>",
    ...ideas.length ? ideas.map((e) => row3(e, "\u{1F9EA}")) : ["\u0644\u0627 \u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u0627\u0644\u064A\u0648\u0645."],
    "",
    whyText(state, now),
    "",
    "\u{1F4CB} \u0623\u062F\u0627\u0621 \u0643\u0644 \u0646\u0648\u0639 \u0639\u0644\u0649 \u0627\u0644\u0645\u062F\u0649 \u0627\u0644\u0637\u0648\u064A\u0644: /board"
  ].join("\n");
}
function familyStats(entries) {
  const rs = entries.filter((e) => settled(e) && e.r !== null).sort((a, b) => a.signal.issuedAt - b.signal.issuedAt).map((e) => e.r);
  const n = rs.length;
  const mean2 = n ? rs.reduce((s, r3) => s + r3, 0) / n : 0;
  const sd = n > 1 ? Math.sqrt(rs.reduce((s, r3) => s + (r3 - mean2) ** 2, 0) / (n - 1)) : 0;
  const half = n > 1 ? 1.96 * sd / Math.sqrt(n) : 0;
  const gain = rs.filter((r3) => r3 > 0).reduce((s, r3) => s + r3, 0);
  const loss = -rs.filter((r3) => r3 < 0).reduce((s, r3) => s + r3, 0);
  let sum = 0;
  let peak = 0;
  let maxDD = 0;
  for (const r3 of rs) {
    sum += r3;
    peak = Math.max(peak, sum);
    maxDD = Math.max(maxDD, peak - sum);
  }
  return {
    n,
    mean: mean2,
    ci: n > 1 ? [mean2 - half, mean2 + half] : null,
    pf: loss > 0 ? gain / loss : null,
    maxDD
  };
}
function verdict(s) {
  if (s.n < 30) return "\u23F3 \u0639\u064A\u0646\u0629 \u0642\u0644\u064A\u0644\u0629";
  if (s.ci !== null && s.ci[1] < 0 || s.n >= 200 && s.mean < 0) return "\u274C \u064A\u064F\u0642\u062A\u0631\u062D \u0625\u064A\u0642\u0627\u0641\u0647 \u0646\u0647\u0627\u0626\u064A\u0627\u064B";
  if (s.n >= 300 && s.ci !== null && s.ci[0] > 0) return "\u2705 \u0645\u0631\u0634\u0651\u062D \u0644\u0644\u0625\u0631\u0633\u0627\u0644 (\u0628\u0642\u0631\u0627\u0631\u0643)";
  return "\u{1F504} \u0642\u064A\u062F \u0627\u0644\u0642\u064A\u0627\u0633";
}
var tierOf = (e) => e.signal.tier ?? "green";
function families(state) {
  const passed = state.shadow.filter((e) => e.note === "shadow");
  const held = state.shadow.filter((e) => e.note !== "shadow");
  return [
    ["\u{1F4E8} \u{1F7E1} \u0627\u0644\u0623\u0646\u0645\u0627\u0637 \u0627\u0644\u0645\u0631\u0633\u0644\u0629", state.journal.filter((e) => tierOf(e) === "yellow")],
    ["\u{1F4E8} \u{1F7E2}\u{1F525} \u0623\u064F\u0631\u0633\u0644\u062A \u0642\u0628\u0644 \u0627\u0644\u0638\u0644", state.journal.filter((e) => tierOf(e) !== "yellow")],
    ["\u{1F47B} \u{1F7E2} \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0623\u0635\u0644\u064A\u0629 (\u0638\u0644)", passed.filter((e) => tierOf(e) === "green")],
    ["\u{1F47B} \u{1F525} \u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0627\u0644\u064A\u0648\u0645 (\u0638\u0644)", passed.filter((e) => tierOf(e) === "hot")],
    ["\u{1F6AB} \u0645\u0627 \u0623\u0648\u0642\u0641\u062A\u0647 \u0627\u0644\u0628\u0648\u0627\u0628\u0629", held],
    ["\u{1F9EA} \u062D\u0631\u0643\u0629 \u0642\u0648\u064A\u0629", state.ideas.filter((e) => ideaKind(e) === "move")],
    ["\u{1F9EA} \u0627\u0631\u062A\u062F\u0627\u062F \u0645\u0646 \u0637\u0631\u0641 \u0627\u0644\u064A\u0648\u0645", state.ideas.filter((e) => ideaKind(e) === "extreme")]
  ];
}
var sR = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
function boardText(state) {
  const lines = ["\u{1F4CB} <b>\u0644\u0648\u062D\u0629 \u0623\u062F\u0627\u0621 \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A</b> (\u0627\u0644\u0635\u0641\u0642\u0627\u062A \u0627\u0644\u0645\u063A\u0644\u0642\u0629\u060C \u0628\u0639\u062F \u0627\u0644\u0633\u0628\u0631\u064A\u062F)", ""];
  for (const [name, list] of families(state)) {
    const s = familyStats(list);
    if (s.n === 0) {
      lines.push(`${name}: \u0644\u0627 \u0635\u0641\u0642\u0627\u062A \u0645\u063A\u0644\u0642\u0629 \u0628\u0639\u062F`);
      continue;
    }
    lines.push(
      `<b>${name}</b>: ${s.n} \u0635\u0641\u0642\u0629 \xB7 \u0645\u062A\u0648\u0633\u0637 ${sR(s.mean)}${s.ci ? ` (\u0628\u064A\u0646 ${sR(s.ci[0])} \u0648${sR(s.ci[1])})` : ""} \xB7 PF ${s.pf === null ? "\u2014" : s.pf.toFixed(2)} \xB7 \u0623\u0633\u0648\u0623 \u062A\u0631\u0627\u062C\u0639 ${s.maxDD.toFixed(1)}R`,
      `\u21B3 ${verdict(s)}`
    );
  }
  lines.push(...filterBoardLines([...state.journal, ...state.shadow]));
  lines.push(...voteBoardLines(state.aiVotes));
  lines.push(
    "",
    "<i>\u0627\u0644\u0642\u0627\u0639\u062F\u0629 \u0645\u0643\u062A\u0648\u0628\u0629 \u0645\u0633\u0628\u0642\u0627\u064B: \u0623\u0642\u0644 \u0645\u0646 30 \u0635\u0641\u0642\u0629 \u0644\u0627 \u062D\u0643\u0645. \u0646\u0648\u0639 \u064A\u0628\u0642\u0649 \u062E\u0627\u0633\u0631\u0627\u064B \u0628\u0639\u062F 200 \u0635\u0641\u0642\u0629\u060C \u0623\u0648 \u0645\u062C\u0627\u0644\u0647 \u0643\u0644\u0647 \u062A\u062D\u062A \u0627\u0644\u0635\u0641\u0631\u060C \u064A\u062A\u0648\u0642\u0641 \u0646\u0647\u0627\u0626\u064A\u0627\u064B. \u0646\u0648\u0639 \u064A\u062A\u062C\u0627\u0648\u0632 300 \u0635\u0641\u0642\u0629 \u0648\u0645\u062C\u0627\u0644\u0647 \u0643\u0644\u0647 \u0641\u0648\u0642 \u0627\u0644\u0635\u0641\u0631 \u064A\u064F\u0642\u062A\u0631\u062D \u0644\u0644\u0625\u0631\u0633\u0627\u0644\u060C \u0648\u0627\u0644\u0642\u0631\u0627\u0631 \u0644\u0643.</i>"
  );
  return lines.join("\n");
}

// src/server/commands.ts
var AI_PER_HOUR = 20;
var AI_GAP_MS = 2e4;
function aiAllowance(s, now) {
  const recent = (s.aiAt ?? []).filter((t) => t <= now && now - t < 36e5);
  const last = recent.at(-1);
  if (last !== void 0 && now - last < AI_GAP_MS)
    return {
      ok: false,
      reply: `\u23F3 \u0637\u0644\u0628 \u0633\u0627\u0628\u0642 \u0645\u0627 \u0632\u0627\u0644 \u0642\u064A\u062F \u0627\u0644\u062A\u0646\u0641\u064A\u0630. \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0628\u0639\u062F ${Math.ceil((AI_GAP_MS - (now - last)) / 1e3)} \u062B\u0627\u0646\u064A\u0629.`
    };
  if (recent.length >= AI_PER_HOUR)
    return {
      ok: false,
      reply: `\u26D4\uFE0F \u0628\u0644\u063A\u062A ${AI_PER_HOUR} \u0637\u0644\u0628\u0627\u064B \u0644\u0644\u0630\u0643\u0627\u0621 \u0627\u0644\u0627\u0635\u0637\u0646\u0627\u0639\u064A \u0641\u064A \u0633\u0627\u0639\u0629: \u062D\u0645\u0627\u064A\u0629 \u0644\u0645\u0641\u062A\u0627\u062D\u064A\u0643 \u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u0647\u0644\u0627\u0643. \u064A\u0639\u0648\u062F \u0628\u0639\u062F ${Math.ceil((36e5 - (now - recent[0])) / 6e4)} \u062F\u0642\u064A\u0642\u0629. \u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u0627\u0644\u0639\u0627\u062F\u064A \u064A\u0639\u0645\u0644 \u062F\u0627\u0626\u0645\u0627\u064B.`
    };
  return { ok: true, aiAt: [...recent, now] };
}
var BUTTONS = {
  "5m": "\u{1F56F} 5 \u062F\u0642\u0627\u0626\u0642",
  "15m": "\u{1F56F} 15 \u062F\u0642\u064A\u0642\u0629",
  "30m": "\u{1F56F} 30 \u062F\u0642\u064A\u0642\u0629",
  "1h": "\u{1F56F} \u0633\u0627\u0639\u0629",
  "4h": "\u{1F56F} 4 \u0633\u0627\u0639\u0627\u062A",
  "1d": "\u{1F56F} \u064A\u0648\u0645",
  day: "\u{1F4CA} \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u064A\u0648\u0645",
  price: "\u{1F4B0} \u0627\u0644\u0633\u0639\u0631",
  calc: "\u{1F9EE} \u0627\u0644\u062D\u0627\u0633\u0628\u0629",
  why: "\u{1F50D} \u0644\u0645\u0627\u0630\u0627 \u0644\u0627 \u0625\u0634\u0627\u0631\u0629\u061F",
  check: "\u{1F9ED} \u0627\u0641\u062D\u0635 \u0635\u0641\u0642\u062A\u064A",
  status: "\u{1FA7A} \u0627\u0644\u062D\u0627\u0644\u0629",
  detail: "\u{1F50D} \u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644",
  signals: "\u{1F3AF} \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A",
  market: "\u{1F4C8} \u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642",
  groq: "\u{1F916} Groq",
  gemini: "\u2728 Gemini",
  council: "\u{1F465} \u0627\u0644\u0645\u062C\u0644\u0633",
  more: "\u2630 \u0627\u0644\u0645\u0632\u064A\u062F",
  back: "\u21A9\uFE0F \u0631\u062C\u0648\u0639"
};
var OLD_LABELS = { "\u{1F50D} \u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0646\u064A\u0629": "/detail" };
var row2 = (...keys) => keys.map((k) => ({ text: BUTTONS[k] }));
var KEYBOARD = {
  keyboard: [row2("5m", "15m", "1h"), row2("detail", "council", "more")],
  resize_keyboard: true,
  is_persistent: true
};
var MORE_KEYBOARD = {
  keyboard: [
    row2("4h", "1d", "day"),
    row2("price", "signals", "status"),
    row2("calc", "check", "groq", "gemini"),
    row2("back")
  ],
  resize_keyboard: true,
  is_persistent: true
};
var MENU = [
  { command: "scan", description: "\u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u064A\u0648\u0645: \u0627\u0644\u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0648\u0627\u0644\u0627\u062A\u062C\u0627\u0647 \u0648\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A" },
  { command: "m5", description: "\u062A\u062D\u0644\u064A\u0644 \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 5 \u062F\u0642\u0627\u0626\u0642" },
  { command: "m15", description: "\u062A\u062D\u0644\u064A\u0644 \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 15 \u062F\u0642\u064A\u0642\u0629" },
  { command: "m30", description: "\u062A\u062D\u0644\u064A\u0644 \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 30 \u062F\u0642\u064A\u0642\u0629" },
  { command: "h1", description: "\u062A\u062D\u0644\u064A\u0644 \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 \u0633\u0627\u0639\u0629" },
  { command: "h4", description: "\u062A\u062D\u0644\u064A\u0644 \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 4 \u0633\u0627\u0639\u0627\u062A" },
  { command: "d1", description: "\u062A\u062D\u0644\u064A\u0644 \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 \u064A\u0648\u0645\u064A\u0629" },
  { command: "price", description: "\u0633\u0639\u0631 \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u0622\u0646 \u0639\u0646\u062F \u0648\u0633\u064A\u0637\u0643" },
  { command: "calc", description: "\u062D\u0627\u0633\u0628\u0629 \u0627\u0644\u0644\u0648\u062A \u0648\u0627\u0644\u062E\u0633\u0627\u0631\u0629" },
  { command: "signals", description: "\u0625\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u064A\u0648\u0645\u060C \u0648\u0627\u0644\u0645\u0648\u0642\u0648\u0641\u0629 \u0648\u0633\u0628\u0628\u0647\u0627" },
  { command: "council", description: "\u{1F465} \u0645\u062C\u0644\u0633 \u0633\u0645\u0627: \u0623\u0631\u0628\u0639\u0629 \u0622\u0631\u0627\u0621 \u0648\u0642\u0631\u0627\u0631 \u0648\u0627\u062D\u062F" },
  { command: "groq", description: "\u{1F916} \u0645\u0633\u0627\u0639\u062F Groq \u064A\u062D\u0644\u0644 \u0643\u0644 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A" },
  { command: "gemini", description: "\u2728 \u0645\u0633\u0627\u0639\u062F Gemini \u064A\u062D\u0644\u0644 \u0643\u0644 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A" },
  { command: "ideas", description: "\u062A\u0634\u063A\u064A\u0644 \u0623\u0648 \u0625\u064A\u0642\u0627\u0641 \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u{1F9EA}" },
  { command: "board", description: "\u0644\u0648\u062D\u0629 \u0623\u062F\u0627\u0621 \u0643\u0644 \u0646\u0648\u0639 \u0645\u0646 \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A" },
  { command: "detail", description: "\u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0646\u064A\u0629 \u0644\u0622\u062E\u0631 \u0641\u0631\u064A\u0645 \u0637\u0644\u0628\u062A\u0647" },
  { command: "why", description: "\u0644\u0645\u0627\u0630\u0627 \u0644\u0627 \u062A\u0648\u062C\u062F \u0625\u0634\u0627\u0631\u0629\u061F \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u0645\u0648\u0642\u0648\u0641\u0629 \u0627\u0644\u064A\u0648\u0645 \u0648\u0633\u0628\u0628\u0647\u0627" },
  { command: "check", description: "\u0627\u0641\u062D\u0635 \u0635\u0641\u0642\u0629 \u062A\u0646\u0648\u064A \u062F\u062E\u0648\u0644\u0647\u0627" },
  { command: "status", description: "\u062D\u0627\u0644\u0629 \u0627\u0644\u0646\u0638\u0627\u0645" },
  { command: "help", description: "\u0643\u0644 \u0627\u0644\u0623\u0648\u0627\u0645\u0631" }
];
var SLASH_TF = {
  "/m5": "5m",
  "/m15": "15m",
  "/m30": "30m",
  "/h1": "1h",
  "/h4": "4h",
  "/d1": "1d"
};
var HELP = [
  "<b>\u0623\u0648\u0627\u0645\u0631 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645</b>",
  "/status \u2014 \u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646 \u0639\u0644\u0649 \u0643\u0644 \u0641\u0631\u064A\u0645\u060C \u0648\u0644\u0645\u0627\u0630\u0627 \u0644\u0627 \u062A\u0648\u062C\u062F \u0625\u0634\u0627\u0631\u0629",
  "/price \u2014 \u0633\u0639\u0631 \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u0622\u0646 \u0639\u0646\u062F \u0648\u0633\u064A\u0637\u0643\u060C \u0648\u0627\u0644\u0633\u0628\u0631\u064A\u062F",
  "/scan \u2014 \u062A\u062D\u0644\u064A\u0644 \xAB\u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u064A\u0648\u0645\xBB \u0627\u0644\u0622\u0646: \u0627\u0644\u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0648\u0627\u0644\u0627\u062A\u062C\u0627\u0647 \u0648\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0648\u0627\u0644\u062E\u0644\u0627\u0635\u0629",
  "/m5 /m15 /m30 /h1 /h4 /d1 \u2014 \u062A\u062D\u0644\u064A\u0644 \u0622\u062E\u0631 \u0634\u0645\u0639\u0629 \u0645\u063A\u0644\u0642\u0629 \u0639\u0644\u0649 \u0627\u0644\u0641\u0631\u064A\u0645 (\u0623\u0648 \u0627\u0644\u0623\u0632\u0631\u0627\u0631 \u0623\u0633\u0641\u0644 \u0627\u0644\u0645\u062D\u0627\u062F\u062B\u0629)",
  "/calc 3697 3712 10000 1 \u2014 \u062D\u0627\u0633\u0628\u0629 \u0627\u0644\u0644\u0648\u062A \u0648\u0627\u0644\u062E\u0633\u0627\u0631\u0629 (\u0627\u0644\u062F\u062E\u0648\u0644\u060C \u0627\u0644\u0648\u0642\u0641\u060C \u0627\u0644\u0631\u0635\u064A\u062F\u060C \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629%)",
  "/balance 10000 \u2014 \u0627\u062D\u0641\u0638 \u0631\u0635\u064A\u062F\u0643 \u0644\u062A\u0633\u062A\u062E\u062F\u0645\u0647 \u0627\u0644\u062D\u0627\u0633\u0628\u0629",
  "/signals \u2014 \u0625\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u064A\u0648\u0645 \u0648\u0646\u062A\u0627\u0626\u062C\u0647\u0627\u060C \u0648\u0627\u0644\u0645\u0648\u0642\u0648\u0641\u0629 \u0648\u0633\u0628\u0628\u0647\u0627",
  "/groq \u0648 /gemini \u2014 \u0645\u0633\u0627\u0639\u062F\u0627 \u0630\u0643\u0627\u0621 \u0627\u0635\u0637\u0646\u0627\u0639\u064A \u064A\u0643\u062A\u0628\u0627\u0646 \u062A\u062D\u0644\u064A\u0644\u0627\u064B \u0644\u0643\u0644 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A (\u0631\u0623\u064A \u063A\u064A\u0631 \u0645\u062E\u062A\u0628\u0631)",
  "/council \u2014 \u0645\u062C\u0644\u0633 \u0633\u0645\u0627: \u0645\u062D\u0644\u0644 \u0627\u0644\u0627\u062A\u062C\u0627\u0647 \u0648\u0627\u0644\u0644\u062D\u0638\u0629 \u0648\u0627\u0644\u0627\u0642\u062A\u0635\u0627\u062F \u0648\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u060C \u0648\u0627\u0644\u0631\u0626\u064A\u0633 \u064A\u0643\u062A\u0628 \u0627\u0644\u0642\u0631\u0627\u0631",
  "/ideas \u2014 \u062A\u0634\u063A\u064A\u0644 \u0623\u0648 \u0625\u064A\u0642\u0627\u0641 \u0631\u0633\u0627\u0626\u0644 \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u{1F9EA}",
  "/board \u2014 \u0644\u0648\u062D\u0629 \u0623\u062F\u0627\u0621 \u0643\u0644 \u0646\u0648\u0639: \u0639\u062F\u062F \u0627\u0644\u0635\u0641\u0642\u0627\u062A\u060C \u0645\u062A\u0648\u0633\u0637\u0647\u0627\u060C \u0648\u062D\u0643\u0645 \u0627\u0644\u0625\u064A\u0642\u0627\u0641",
  "/detail \u2014 \u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0646\u064A\u0629 (\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0648\u0642\u064A\u0645\u0647\u0627) \u0644\u0622\u062E\u0631 \u0641\u0631\u064A\u0645 \u0637\u0644\u0628\u062A\u0647",
  "/why \u2014 \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u062A\u064A \u0623\u0648\u0642\u0641\u0647\u0627 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u0627\u0644\u064A\u0648\u0645\u060C \u0648\u0644\u0645\u0627\u0630\u0627",
  "/check \u0634\u0631\u0627\u0621 3670 3660 3690 \u2014 \u0627\u0641\u062D\u0635 \u0635\u0641\u0642\u0629 \u062A\u0646\u0648\u064A \u062F\u062E\u0648\u0644\u0647\u0627 (\u0627\u0644\u0627\u062A\u062C\u0627\u0647\u060C \u0627\u0644\u0645\u0633\u062A\u0648\u064A\u0627\u062A\u060C \u0627\u0644\u0623\u062E\u0628\u0627\u0631\u060C \u0627\u0644\u0639\u0627\u0626\u062F)",
  "/help \u2014 \u0647\u0630\u0647 \u0627\u0644\u0642\u0627\u0626\u0645\u0629",
  "",
  "<i>\u0627\u0644\u0623\u0648\u0627\u0645\u0631 \u062A\u063A\u064A\u0651\u0631 \u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0639\u0631\u0636 \u0641\u0642\u0637. \u0627\u0644\u0646\u0638\u0627\u0645 \u0644\u0627 \u064A\u0646\u0641\u0630 \u0635\u0641\u0642\u0627\u062A \u0623\u0628\u062F\u0627\u064B.</i>"
].join("\n");
var TFS = ["5m", "15m", "1h"];
var spreadNow = (ctx) => ctx.quote && isQuoteFresh(ctx.quote, ctx.now) ? Number(spreadOf(ctx.quote).toFixed(2)) : 0.35;
function handleCommand(text, ctx) {
  const s = ctx.state.settings;
  text = OLD_LABELS[text.trim()] ?? text;
  const button = Object.keys(BUTTONS).find(
    (k) => BUTTONS[k] === text.trim()
  );
  if (button === "day" || button === "market") text = "/scan";
  else if (button === "signals") text = "/signals";
  else if (button === "detail") text = "/detail";
  else if (button === "groq") text = "/groq";
  else if (button === "gemini") text = "/gemini";
  else if (button === "council") text = "/council";
  else if (button === "price") text = "/price";
  else if (button === "calc") text = "/calc";
  else if (button === "why") text = "/why";
  else if (button === "check") text = "/check";
  else if (button === "status") text = "/status";
  else if (button === "more")
    return {
      settings: s,
      reply: "\u2630 <b>\u0627\u0644\u0645\u0632\u064A\u062F</b>: \u0641\u0631\u064A\u0645\u0627\u062A \u0623\u0643\u0628\u0631\u060C \u0627\u0644\u0633\u0639\u0631\u060C \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A\u060C \u0627\u0644\u062D\u0627\u0644\u0629\u060C \u0627\u0644\u062D\u0627\u0633\u0628\u0629\u060C \u0648\u0627\u0644\u0645\u0633\u0627\u0639\u062F\u0627\u0646.",
      keyboard: "more"
    };
  else if (button === "back")
    return { settings: s, reply: "\u21A9\uFE0F \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629.", keyboard: "main" };
  else if (button) return { settings: { ...s, lastTf: button }, reply: "", analyze: button };
  const [rawCmd = "", arg = ""] = text.trim().split(/\s+/);
  const cmd = rawCmd.toLowerCase().replace(/@.*$/, "");
  const keep = (reply) => ({ settings: s, reply });
  const tf = SLASH_TF[cmd];
  if (tf) return { settings: { ...s, lastTf: tf }, reply: "", analyze: tf };
  switch (cmd) {
    case "/balance": {
      const v = arg.replace(",", ".");
      if (!/^\d+(\.\d+)?$/.test(v) || Number(v) <= 0 || Number(v) > 1e7) {
        return keep("\u0627\u0643\u062A\u0628 \u0631\u0635\u064A\u062F\u0643 \u0628\u0627\u0644\u062F\u0648\u0644\u0627\u0631 \u0647\u0643\u0630\u0627: <code>/balance 1000</code>");
      }
      return {
        settings: { ...s, balance: v },
        reply: `\u2705 \u062D\u064F\u0641\u0638 \u0627\u0644\u0631\u0635\u064A\u062F: <b>${v}$</b>
\u062A\u0633\u062A\u062E\u062F\u0645\u0647 \u0627\u0644\u062D\u0627\u0633\u0628\u0629: <code>/calc \u0627\u0644\u062F\u062E\u0648\u0644 \u0627\u0644\u0648\u0642\u0641</code>`
      };
    }
    case "/scan":
      return keep(
        ctx.state.day ? dayText(ctx.state.day.report, ctx.state.day.notes, [
          ...ctx.state.day.deep ?? [],
          ...(() => {
            const c = councilLine(ctx.state.aiVotes, ctx.now);
            return c.length ? ["", ...c] : [];
          })()
        ]) : "\u0644\u0627 \u064A\u0648\u062C\u062F \u062A\u062D\u0644\u064A\u0644 \u0644\u0644\u064A\u0648\u0645 \u0628\u0639\u062F: \u064A\u0638\u0647\u0631 \u0628\u0639\u062F \u0623\u0648\u0644 \u0646\u0635\u0641 \u0633\u0627\u0639\u0629 \u0645\u0646 \u0628\u064A\u0627\u0646\u0627\u062A \u0648\u0633\u064A\u0637\u0643."
      );
    case "/calc":
      return keep(calcText(text.trim().split(/\s+/).slice(1), s.balance, spreadNow(ctx)));
    case "/why":
      return keep(whyText(ctx.state, ctx.now));
    case "/ideas": {
      const on = s.ideas === false;
      const { ideas: _old, ...rest } = s;
      return {
        settings: on ? rest : { ...rest, ideas: false },
        reply: on ? "\u{1F9EA} \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 <b>\u062A\u0639\u0645\u0644</b>: \u0633\u062A\u0635\u0644\u0643 \u0639\u0646\u062F \u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0627\u0644\u0648\u0627\u0636\u062D\u0629\u060C \u0625\u0644\u0627 \u0642\u0628\u0644 \u062E\u0628\u0631 \u0642\u0648\u064A \u0623\u0648 \u0628\u0639\u062F \u0635\u062F\u0645\u0629. \u0644\u0644\u0625\u064A\u0642\u0627\u0641: /ideas" : "\u{1F9EA} \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 <b>\u0645\u0648\u0642\u0648\u0641\u0629</b>: \u0644\u0646 \u062A\u0635\u0644\u0643\u060C \u0644\u0643\u0646\u0647\u0627 \u062A\u064F\u0633\u062C\u064E\u0651\u0644 \u0648\u062A\u064F\u0642\u0627\u0633 \u0641\u064A \u0627\u0644\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0623\u0633\u0628\u0648\u0639\u064A. \u0644\u0644\u062A\u0634\u063A\u064A\u0644: /ideas"
      };
    }
    case "/signals":
      return keep(signalsText(ctx.state, ctx.now));
    case "/council": {
      const allow = aiAllowance(s, ctx.now);
      if (!allow.ok) return keep(allow.reply);
      return {
        settings: { ...s, aiAt: allow.aiAt },
        reply: "\u23F3 \u{1F465} \u0645\u062C\u0644\u0633 \u0633\u0645\u0627 \u064A\u062C\u062A\u0645\u0639: \u0645\u062D\u0644\u0644 \u0627\u0644\u0627\u062A\u062C\u0627\u0647 \u0648\u0645\u062D\u0644\u0644 \u0627\u0644\u0644\u062D\u0638\u0629 \u0648\u0645\u062D\u0644\u0644 \u0627\u0644\u0627\u0642\u062A\u0635\u0627\u062F \u0648\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u060C \u062B\u0645 \u0627\u0644\u0631\u0626\u064A\u0633\u2026 \u064A\u0635\u0644\u0643 \u0642\u0631\u0627\u0631\u0647 \u062E\u0644\u0627\u0644 \u0646\u0635\u0641 \u062F\u0642\u064A\u0642\u0629.",
        council: true
      };
    }
    case "/groq":
    case "/gemini": {
      const ai = cmd === "/groq" ? "groq" : "gemini";
      const allow = aiAllowance(s, ctx.now);
      if (!allow.ok) return keep(allow.reply);
      return {
        settings: { ...s, aiAt: allow.aiAt },
        reply: `\u23F3 ${AI_LABEL[ai]} \u064A\u0642\u0631\u0623 \u0643\u0644 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A \u0645\u0646 5 \u062F\u0642\u0627\u0626\u0642 \u0625\u0644\u0649 \u0627\u0644\u064A\u0648\u0645\u2026 \u064A\u0635\u0644\u0643 \u062A\u062D\u0644\u064A\u0644\u0647 \u062E\u0644\u0627\u0644 \u062F\u0642\u064A\u0642\u0629.`,
        ai
      };
    }
    case "/board":
      return keep(boardText(ctx.state));
    case "/detail":
      return { settings: s, reply: "", analyze: s.lastTf ?? "15m", detail: true };
    case "/check":
      return keep(checkText(text.trim().split(/\s+/).slice(1), ctx.state, ctx.now, spreadNow(ctx)));
    case "/offset":
      return keep("\u0644\u0645 \u064A\u0639\u062F \u0647\u0630\u0627 \u0645\u0637\u0644\u0648\u0628\u0627\u064B: \u0627\u0644\u0623\u0633\u0639\u0627\u0631 \u062A\u0623\u062A\u064A \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 \u0641\u064A MT4 \u0645\u0628\u0627\u0634\u0631\u0629\u060C \u0628\u0644\u0627 \u0641\u0631\u0642.");
    case "/price":
      return keep(priceText(ctx.quote, ctx.now));
    case "/status":
      return keep(statusText(ctx.state, ctx.now, ctx.quote, ctx.feed ?? null));
    default:
      return keep(HELP);
  }
}
var CALC_HELP = [
  "\u{1F9EE} <b>\u062D\u0627\u0633\u0628\u0629 \u0627\u0644\u0644\u0648\u062A \u0648\u0627\u0644\u062E\u0633\u0627\u0631\u0629</b>",
  "\u0627\u0643\u062A\u0628: <code>/calc \u0627\u0644\u062F\u062E\u0648\u0644 \u0627\u0644\u0648\u0642\u0641 \u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629%</code>",
  "\u0645\u062B\u0627\u0644: <code>/calc 3697 3712 10000 1</code>",
  "\u0627\u0644\u0631\u0635\u064A\u062F \u0627\u062E\u062A\u064A\u0627\u0631\u064A \u0625\u0630\u0627 \u062D\u0641\u0638\u062A\u0647 \u0628\u0640 /balance. \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 1% \u0625\u0630\u0627 \u0644\u0645 \u062A\u0643\u062A\u0628\u0647\u0627\u060C \u0648\u0644\u0627 \u062A\u062A\u062C\u0627\u0648\u0632 1%."
].join("\n");
var CALC_MAX_RISK_PCT = 1;
var OZ_PER_LOT = 100;
function calcText(args, savedBalance, spread = 0.35, commissionPerLot = 0) {
  const dec2 = (x) => {
    if (x === void 0) return null;
    try {
      const d = new Decimal3(x.replace(",", "."));
      return d.isFinite() && d.gt(0) ? d : null;
    } catch {
      return null;
    }
  };
  const entry = dec2(args[0]);
  const stop = dec2(args[1]);
  const balance = dec2(args[2] ?? savedBalance ?? void 0);
  const riskPct = args[3] === void 0 ? new Decimal3(CALC_MAX_RISK_PCT) : dec2(args[3]);
  if (!entry || !stop || !balance || !riskPct || entry.eq(stop)) return CALC_HELP;
  if (riskPct.gt(CALC_MAX_RISK_PCT))
    return `\u26A0\uFE0F \u0627\u0644\u062D\u0627\u0633\u0628\u0629 \u0644\u0627 \u062A\u062A\u062C\u0627\u0648\u0632 ${CALC_MAX_RISK_PCT}% \u0645\u0646 \u0627\u0644\u0631\u0635\u064A\u062F \u0641\u064A \u0627\u0644\u0635\u0641\u0642\u0629 \u0627\u0644\u0648\u0627\u062D\u062F\u0629: \u0635\u0641\u0642\u0627\u062A \u0645\u062A\u062A\u0627\u0644\u064A\u0629 \u0628\u0645\u062E\u0627\u0637\u0631\u0629 \u0623\u0643\u0628\u0631 \u062A\u0645\u062D\u0648 \u0627\u0644\u062D\u0633\u0627\u0628. \u0627\u0643\u062A\u0628 \u0645\u062E\u0627\u0637\u0631\u0629 \u0628\u064A\u0646 0.25 \u0648${CALC_MAX_RISK_PCT}.`;
  const dist = entry.minus(stop).abs();
  const riskUsd = balance.times(riskPct).div(100);
  const { lots, perLot } = lotOf(entry, stop, riskUsd, spread, commissionPerLot);
  const long = stop.lt(entry);
  const at2 = (r3) => (long ? entry.plus(dist.times(r3)) : entry.minus(dist.times(r3))).toFixed(2);
  if (lots.lt(0.01))
    return `\u26A0\uFE0F \u0627\u0644\u0631\u0635\u064A\u062F ${balance.toString()}$ \u0628\u0645\u062E\u0627\u0637\u0631\u0629 ${riskPct.toString()}% (${riskUsd.toFixed(2)}$) \u0644\u0627 \u064A\u0643\u0641\u064A \u0644\u0623\u0635\u063A\u0631 \u062D\u062C\u0645 0.01 \u0644\u0648\u062A \u0645\u0639 \u0648\u0642\u0641 \u064A\u0628\u0639\u062F ${dist.toFixed(2)}$ \u0648\u0627\u0644\u0633\u0628\u0631\u064A\u062F. \u0642\u0631\u0651\u0628 \u0627\u0644\u0648\u0642\u0641 \u0623\u0648 \u0644\u0627 \u062A\u062F\u062E\u0644.`;
  const loss = lots.times(perLot);
  const gain = (r3) => lots.times(dist.times(r3).minus(spread).times(OZ_PER_LOT)).minus(lots.times(commissionPerLot));
  return [
    `\u{1F9EE} <b>${long ? "\u{1F7E2} \u0634\u0631\u0627\u0621" : "\u{1F534} \u0628\u064A\u0639"} \xB7 \u0627\u0644\u062F\u062E\u0648\u0644 ${entry.toFixed(2)} \xB7 \u0627\u0644\u0648\u0642\u0641 ${stop.toFixed(2)}</b>`,
    `\u0627\u0644\u062D\u062C\u0645: <b>${lots.toFixed(2)} \u0644\u0648\u062A</b> (\u0645\u062E\u0627\u0637\u0631\u0629 ${riskPct.toString()}% \u0645\u0646 ${balance.toString()}$)`,
    `\u0627\u0644\u062E\u0633\u0627\u0631\u0629 \u0639\u0646\u062F \u0627\u0644\u0648\u0642\u0641: <b>${loss.toFixed(2)}$</b> (\u0645\u0639 \u0627\u0644\u0633\u0628\u0631\u064A\u062F ${spread.toFixed(2)}$)`,
    `\u0627\u0644\u0631\u0628\u062D \u0639\u0646\u062F 1R (${at2(1)}): +${gain(1).toFixed(2)}$`,
    `\u0627\u0644\u0631\u0628\u062D \u0639\u0646\u062F 2R (${at2(2)}): +${gain(2).toFixed(2)}$`,
    `<i>\u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 \u0627\u0644\u0622\u0646${commissionPerLot ? ` \u0648\u0627\u0644\u0639\u0645\u0648\u0644\u0629 ${commissionPerLot}$ \u0644\u0644\u0648\u062A` : ""}. \u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 \u0644\u0644\u0645\u062E\u0627\u0637\u0631\u0629 ${CALC_MAX_RISK_PCT}%.</i>`
  ].join("\n");
}
function ago(ms) {
  const s = Math.round(ms / 1e3);
  if (s < 60) return `${s} \u062B\u0627\u0646\u064A\u0629`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} \u062F\u0642\u064A\u0642\u0629`;
  return `${Math.floor(m / 60)} \u0633\u0627\u0639\u0629 \u0648${m % 60} \u062F\u0642\u064A\u0642\u0629`;
}
var STATUS_FRESH_MS = 3 * 6e4;
function marketClosedText(close, price) {
  const opens = new Intl.DateTimeFormat("ar-SY-u-nu-latn", {
    timeZone: "Asia/Damascus",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(new Date(close.reopensAt));
  return [
    close.weekend ? "\u{1F512} <b>\u0623\u063A\u0644\u0642 \u0633\u0648\u0642 \u0627\u0644\u0630\u0647\u0628 \u0644\u0639\u0637\u0644\u0629 \u0646\u0647\u0627\u064A\u0629 \u0627\u0644\u0623\u0633\u0628\u0648\u0639</b>" : "\u{1F512} <b>\u0623\u063A\u0644\u0642 \u0633\u0648\u0642 \u0627\u0644\u0630\u0647\u0628</b> (\u0627\u0633\u062A\u0631\u0627\u062D\u0629 \u064A\u0648\u0645\u064A\u0629 \u0644\u0645\u062F\u0629 \u0633\u0627\u0639\u0629)",
    ...price === null ? [] : [`\u0622\u062E\u0631 \u0633\u0639\u0631: ${price.toFixed(2)}`],
    `\u064A\u0641\u062A\u062D: ${opens} \u0628\u062A\u0648\u0642\u064A\u062A \u062F\u0645\u0634\u0642.`,
    "\u0644\u0627 \u062A\u062D\u0644\u064A\u0644 \u0648\u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u062D\u062A\u0649 \u064A\u0641\u062A\u062D."
  ].join("\n");
}
function feedDownText(since, status, now) {
  const at2 = esc(clock(since));
  if (status && now - status.seenAt < STATUS_FRESH_MS)
    return status.connected ? `\u26AA <b>MT4 \u0645\u062A\u0635\u0644 \u0644\u0643\u0646 \u0644\u0627 \u062A\u0635\u0644 \u0623\u0633\u0639\u0627\u0631 \u062C\u062F\u064A\u062F\u0629</b> \u0645\u0646\u0630 ${at2}
SamaFeed \u064A\u0639\u0645\u0644. \u0642\u062F \u064A\u0643\u0648\u0646 \u0627\u0644\u0630\u0647\u0628 \u0645\u062A\u0648\u0642\u0641\u0627\u064B \u0639\u0646\u062F \u0648\u0633\u064A\u0637\u0643 \u0627\u0644\u0622\u0646\u060C \u0623\u0648 \u0627\u0644\u0631\u0633\u0645 \u0644\u064A\u0633 \u0631\u0633\u0645 \u0627\u0644\u0630\u0647\u0628.` : `\u{1F534} <b>MT4 \u0645\u0641\u062A\u0648\u062D \u0644\u0643\u0646\u0647 \u063A\u064A\u0631 \u0645\u062A\u0635\u0644 \u0628\u0633\u064A\u0631\u0641\u0631 \u0627\u0644\u0648\u0633\u064A\u0637</b> \u0645\u0646\u0630 ${at2}
SamaFeed \u064A\u0639\u0645\u0644 \u0648\u064A\u0646\u062A\u0638\u0631. \u0627\u0636\u063A\u0637 \u0645\u0624\u0634\u0631 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0623\u0633\u0641\u0644 \u064A\u0645\u064A\u0646 MT4 \u0648\u0627\u062E\u062A\u0631 \u0633\u064A\u0631\u0641\u0631 \u0627\u0644\u0648\u0633\u064A\u0637\u060C \u0623\u0648 \u0623\u0639\u062F \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0645\u0646 File \u062B\u0645 Login.`;
  return `\u{1F534} <b>MT4 \u0644\u0627 \u064A\u0631\u0633\u0644 \u0634\u064A\u0626\u0627\u064B</b> \u0645\u0646\u0630 ${at2}
\u0627\u0644\u0633\u0628\u0628 \u0623\u062D\u062F \u062B\u0644\u0627\u062B\u0629: MT4 \u0645\u063A\u0644\u0642\u060C \u0623\u0648 SamaFeed \u0644\u064A\u0633 \u0639\u0644\u0649 \u0631\u0633\u0645 \u0627\u0644\u0630\u0647\u0628\u060C \u0623\u0648 \u0632\u0631 AutoTrading \u0645\u0637\u0641\u0623 (\u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0623\u062E\u0636\u0631).
\u{1F4E1} \u0623\u0632\u0631\u0627\u0631 \u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u062A\u0639\u0645\u0644 \u0645\u0646 \u0645\u0635\u062F\u0631 \u0627\u062D\u062A\u064A\u0627\u0637\u064A\u060C \u0648\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u062D\u064A\u0629 \u0645\u062A\u0648\u0642\u0641\u0629 \u062D\u062A\u0649 \u064A\u0639\u0648\u062F MT4.`;
}
function feedLine(quote, now, status = null) {
  if (quote === null) return "\u{1F534} \u0644\u0645 \u062A\u0635\u0644 \u0623\u064A \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 \u0628\u0639\u062F: \u062B\u0628\u0651\u062A \u0628\u0631\u0646\u0627\u0645\u062C SamaFeed \u0641\u064A MT4.";
  const age = Math.max(0, now - quote.at);
  if (!isQuoteFresh(quote, now))
    return `${feedDownText(quote.at, status, now)}
(\u0622\u062E\u0631 \u0633\u0639\u0631 \u0642\u0628\u0644 ${ago(age)})`;
  return `\u{1F7E2} <b>MT4 \u0645\u062A\u0635\u0644</b>: \u0622\u062E\u0631 \u0633\u0639\u0631 \u0642\u0628\u0644 ${ago(age)} (${esc(quote.symbol)})`;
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
function statusText(state, now, quote, feed = null) {
  const lines = ["<b>\u{1F4CA} \u062D\u0627\u0644\u0629 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 \u0627\u0644\u0622\u0646</b>", feedLine(quote, now, feed), ""];
  for (const tf of TFS) {
    const d = state.decisions[tf];
    if (!d) {
      lines.push(`\u2022 ${TF_AR2[tf]}: \u0644\u0645 \u064A\u064F\u062D\u0644\u064E\u0651\u0644 \u0628\u0639\u062F`);
      continue;
    }
    const icon = d.kind === "signal" ? "\u{1F7E2}" : d.kind === "bad_data" ? "\u26A0\uFE0F" : "\u23F3";
    lines.push(
      `${icon} <b>${TF_AR2[tf]}</b> (${esc(dateTime(d.at + 1))}): ${esc(d.reason)}`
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
    state.settings.balance === null ? "\u0627\u0644\u0631\u0635\u064A\u062F: \u063A\u064A\u0631 \u0645\u0636\u0628\u0648\u0637 (/balance)" : `\u0627\u0644\u0631\u0635\u064A\u062F: ${state.settings.balance}$`,
    state.settings.ideas === false ? "\u{1F9EA} \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629: \u0645\u0648\u0642\u0648\u0641\u0629 (/ideas \u0644\u0644\u062A\u0634\u063A\u064A\u0644)" : "\u{1F9EA} \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629: \u062A\u0639\u0645\u0644 (/ideas \u0644\u0644\u0625\u064A\u0642\u0627\u0641)",
    "\u2B50 \u{1F7E2} \u0648\u{1F525} \u062A\u064F\u0642\u0627\u0633 \u0641\u064A \u0627\u0644\u0638\u0644 \u0648\u0644\u0627 \u062A\u064F\u0631\u0633\u0644 \u062D\u062A\u0649 \u062A\u062B\u0628\u062A\u061B \u062A\u0635\u0644\u0643 \u{1F7E1} \u0641\u0642\u0637."
  );
  if (!STRATEGY_STATUS.accepted)
    lines.push("", "<i>\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u062D\u062A\u0649 \u062A\u062C\u062A\u0627\u0632 \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0627\u0644\u062F\u0633\u062A\u0648\u0631.</i>");
  return lines.join("\n");
}
function publicView(state, now, updatedAt, quote) {
  return {
    version: 4,
    shockUntil: state.shockUntil,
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
      r: e.r,
      tier: e.signal.tier ?? "green",
      grade: e.signal.grade ?? null,
      pattern: e.signal.pattern ?? null,
      why: (e.why ?? []).map((w) => w.text)
    }))
  };
}

// src/server/ingest.ts
import { z as z3 } from "npm:zod@4.6.7";
var MAX_BARS_PER_BATCH = 1e3;
var SATURDAY_GUARD_MS = 14 * 864e5;
var GOLD_SYMBOL = /^(XAU|GOLD)/i;
var FX_SYMBOL = /^(EURUSD|USDJPY|XAGUSD)/i;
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
  bars: z3.array(bar).max(MAX_BARS_PER_BATCH),
  /** The candles open right now: [open time UTC seconds, open price] per timeframe. */
  forming: z3.partialRecord(
    z3.enum(["5m", "15m", "30m", "1h", "4h", "1d"]),
    z3.tuple([z3.number().int().positive(), z3.number().positive()])
  ).optional()
});
var ALIGNED = ["5m", "15m", "1h"];
function parseIngest(raw, now) {
  const p = payload.safeParse(raw);
  if (!p.success)
    return { ok: false, error: `bad payload: ${p.error.issues[0]?.message ?? "invalid"}` };
  const d = p.data;
  const fxMatch = FX_SYMBOL.exec(d.symbol);
  const fx = fxMatch ? fxMatch[1].toUpperCase() : null;
  if (!GOLD_SYMBOL.test(d.symbol) && fx === null)
    return {
      ok: false,
      error: `symbol ${d.symbol} is not gold: attach SamaFeed to the XAUUSD chart`
    };
  if (fx !== null && d.tf !== "1h") return { ok: false, error: `${d.symbol}: only 1h candles` };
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
    if (new Date(ms).getUTCDay() === 6) {
      if (ms < now - SATURDAY_GUARD_MS) continue;
      return {
        ok: false,
        error: `bar at ${t} falls on Saturday: MT4's clock offset is wrong (market closed?)`
      };
    }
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
      rows,
      fx,
      forming: d.forming ? Object.fromEntries(
        Object.entries(d.forming).map(([k, v]) => [k, [v[0] * 1e3, v[1]]])
      ) : null
    }
  };
}
var statusPayload = z3.object({
  symbol: z3.string().min(1).max(32),
  status: z3.object({ connected: z3.boolean(), idleSec: z3.number().int().nonnegative() })
});
function parseStatus(raw, now) {
  const p = statusPayload.safeParse(raw);
  if (!p.success || !GOLD_SYMBOL.test(p.data.symbol)) return null;
  return { ...p.data.status, seenAt: now };
}
function readStatus(raw) {
  const s = raw?.status;
  return s && typeof s.connected === "boolean" && typeof s.idleSec === "number" && typeof s.seenAt === "number" ? { connected: s.connected, idleSec: s.idleSec, seenAt: s.seenAt } : null;
}

// src/analysis/breakout.ts
var BREAKOUT = {
  n: 20,
  stopAtr: 1.5,
  targetR: 6,
  maxBars: 48,
  manage: { breakevenR: 1, trailAtr: 2 },
  /** Share of the account risked per signal (half the usual: the rules are not accepted). */
  riskFraction: "0.0025",
  /** Research record 2012-2022: [trades, wins, average R]. */
  record: [1515, 401, 0.127]
};
var BREAKOUT_AR = {
  donchian: "\u0627\u062E\u062A\u0631\u0627\u0642 \u0642\u0645\u0629/\u0642\u0627\u0639 \u0622\u062E\u0631 20 \u0633\u0627\u0639\u0629",
  london: "\u0627\u062E\u062A\u0631\u0627\u0642 \u0646\u0637\u0627\u0642 \u0622\u0633\u064A\u0627 \u0639\u0646\u062F \u0627\u0641\u062A\u062A\u0627\u062D \u0644\u0646\u062F\u0646",
  prev_day: "\u0627\u062E\u062A\u0631\u0627\u0642 \u0642\u0645\u0629/\u0642\u0627\u0639 \u0627\u0644\u064A\u0648\u0645 \u0627\u0644\u0633\u0627\u0628\u0642"
};
var DAY3 = 864e5;
function breakoutAt(h1, atr2, i, dailyUp, prevDay) {
  const c = h1[i];
  const prev = h1[i - 1];
  const at2 = atr2[i];
  if (!c || !prev || at2 == null || dailyUp === null || i < BREAKOUT.n) return null;
  const ok = (long) => long === dailyUp;
  let hi = Number.NEGATIVE_INFINITY;
  let lo = Number.POSITIVE_INFINITY;
  for (let k = i - BREAKOUT.n; k < i; k++) {
    hi = Math.max(hi, h1[k].high);
    lo = Math.min(lo, h1[k].low);
  }
  if (c.close > hi && ok(true)) return { side: "long", rule: "donchian" };
  if (c.close < lo && ok(false)) return { side: "short", rule: "donchian" };
  const closeHour = new Date(c.closeTime + 1).getUTCHours();
  if (closeHour >= 7 && closeHour <= 12) {
    const dayStart = c.openTime - c.openTime % DAY3;
    let rh = Number.NEGATIVE_INFINITY;
    let rl = Number.POSITIVE_INFINITY;
    let count = 0;
    for (let k = i; k >= 0 && h1[k].openTime >= dayStart; k--) {
      const b = h1[k];
      if (new Date(b.openTime).getUTCHours() <= 6) {
        rh = Math.max(rh, b.high);
        rl = Math.min(rl, b.low);
        count++;
      }
    }
    const width = rh - rl;
    if (count >= 5 && width >= 0.5 * at2 && width <= 3 * at2) {
      if (c.close > rh && prev.close <= rh && ok(true)) return { side: "long", rule: "london" };
      if (c.close < rl && prev.close >= rl && ok(false)) return { side: "short", rule: "london" };
    }
  }
  if (prevDay) {
    if (c.close > prevDay.high && prev.close <= prevDay.high && ok(true))
      return { side: "long", rule: "prev_day" };
    if (c.close < prevDay.low && prev.close >= prevDay.low && ok(false))
      return { side: "short", rule: "prev_day" };
  }
  return null;
}

// src/analysis/quality.ts
function worstEntry(s) {
  return s.side === "long" ? s.entryZone[1] : s.entryZone[0];
}
function effectiveRR(s, halfSpread) {
  const e = worstEntry(s);
  const risk = Math.abs(e - s.stop) + 2 * halfSpread;
  const reward = Math.abs(s.target - e) - halfSpread;
  return risk > 0 ? Math.max(0, reward) / risk : 0;
}
function minStopDistance(spread, atr2) {
  return Math.max(3 * spread, 0.5 * atr2);
}
var MIN_EFFECTIVE_RR = 1;
function qualityBlock(s, spread) {
  const dist = Math.abs(worstEntry(s) - s.stop);
  if (dist < minStopDistance(spread, s.atr))
    return `\u0627\u0644\u0648\u0642\u0641 \u0642\u0631\u064A\u0628 \u062C\u062F\u0627\u064B (${dist.toFixed(2)}$): \u0623\u0642\u0644 \u0645\u0646 3 \u0623\u0636\u0639\u0627\u0641 \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0623\u0648 \u0646\u0635\u0641 ATR`;
  const rr = effectiveRR(s, spread / 2);
  if (rr < MIN_EFFECTIVE_RR) return `\u0627\u0644\u0639\u0627\u0626\u062F \u0628\u0639\u062F \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0648\u0645\u0646 \u0623\u0633\u0648\u0623 \u062F\u062E\u0648\u0644 1:${rr.toFixed(2)} \u0641\u0642\u0637`;
  return null;
}

// src/analysis/pattern-prior.ts
var GREEN_PRIOR = {
  "5m": { trend_pullback: [1243, 429, -0.216], mean_reversion: [128, 42, -0.294] },
  "15m": { trend_pullback: [512, 194, -0.05], mean_reversion: [57, 15, -0.346] },
  "1h": { trend_pullback: [105, 26, -0.306], mean_reversion: [14, 3, -0.386] }
};
var PATTERN_PRIOR = {
  "5m": {
    "ascending_triangle:long": [240, 95, -0.172],
    "bear_flag:short": [2321, 834, -0.212],
    "bull_flag:long": [2652, 947, -0.224],
    "descending_triangle:short": [211, 83, -0.169],
    "double_bottom:long": [13, 8, 0.242],
    "double_top:short": [11, 3, -0.364],
    "engulfing:long": [14574, 5714, -0.233],
    "engulfing:short": [14561, 5561, -0.249],
    "head_shoulders:short": [335, 115, -0.233],
    "inside_bar_breakout:long": [7384, 2871, -0.248],
    "inside_bar_breakout:short": [7313, 2752, -0.272],
    "inverse_head_shoulders:long": [347, 123, -0.236],
    "pin_bar:long": [12466, 4991, -0.283],
    "pin_bar:short": [12096, 4596, -0.333],
    "star:long": [1672, 682, -0.178],
    "star:short": [1634, 684, -0.142],
    "symmetric_triangle:long": [863, 306, -0.2],
    "symmetric_triangle:short": [823, 266, -0.238],
    "trend_breakout:long": [2754, 976, -0.202],
    "trend_breakout:short": [2473, 820, -0.254],
    "trend_resume:long": [14194, 5333, -0.168],
    "trend_resume:short": [13079, 4602, -0.204]
  },
  "15m": {
    "ascending_triangle:long": [78, 33, -0.111],
    "bear_flag:short": [827, 279, -0.206],
    "bull_flag:long": [919, 343, -0.107],
    "descending_triangle:short": [54, 29, 0.161],
    "double_bottom:long": [7, 4, 0.053],
    "double_top:short": [5, 2, 0.136],
    "engulfing:long": [4519, 1815, -0.137],
    "engulfing:short": [4580, 1760, -0.176],
    "head_shoulders:short": [111, 52, -0.095],
    "inside_bar_breakout:long": [2241, 862, -0.179],
    "inside_bar_breakout:short": [2197, 837, -0.184],
    "inverse_head_shoulders:long": [88, 40, 0.052],
    "pin_bar:long": [4063, 1602, -0.182],
    "pin_bar:short": [3789, 1438, -0.217],
    "star:long": [477, 183, -0.152],
    "star:short": [467, 191, -0.097],
    "symmetric_triangle:long": [219, 93, -0.015],
    "symmetric_triangle:short": [218, 79, -0.173],
    "trend_breakout:long": [915, 368, -0.065],
    "trend_breakout:short": [767, 268, -0.135],
    "trend_resume:long": [4519, 1817, -0.049],
    "trend_resume:short": [3925, 1437, -0.125]
  },
  "1h": {
    "ascending_triangle:long": [21, 13, 0.308],
    "bear_flag:short": [253, 92, -0.06],
    "bull_flag:long": [304, 108, -0.067],
    "descending_triangle:short": [11, 5, -0.097],
    "engulfing:long": [1043, 432, -0.058],
    "engulfing:short": [1038, 397, -0.125],
    "head_shoulders:short": [27, 13, 0.011],
    "inside_bar_breakout:long": [561, 225, -0.075],
    "inside_bar_breakout:short": [480, 165, -0.202],
    "inverse_head_shoulders:long": [27, 9, -0.213],
    "pin_bar:long": [1011, 408, -0.075],
    "pin_bar:short": [801, 309, -0.139],
    "star:long": [71, 34, 0.085],
    "star:short": [87, 33, -0.154],
    "symmetric_triangle:long": [69, 29, 0.078],
    "symmetric_triangle:short": [50, 21, 0.123],
    "trend_breakout:long": [242, 87, -0.098],
    "trend_breakout:short": [146, 53, -0.106],
    "trend_resume:long": [1141, 481, 8e-3],
    "trend_resume:short": [909, 313, -0.113]
  }
};
var MIN_PRIOR_TRADES = 20;
var MIN_PRIOR_EXPECTANCY = 0.05;
function priorOf(tf, key) {
  return PATTERN_PRIOR[tf][key] ?? null;
}
function greenPriorOf(tf, strategy) {
  return GREEN_PRIOR[tf][strategy] ?? null;
}
function successOdds(prior, recent = void 0) {
  const n = (prior?.[0] ?? 0) + (recent?.trades ?? 0);
  if (n === 0) return null;
  const wins = (prior?.[1] ?? 0) + (recent?.wins ?? 0);
  const sumR = (prior ? prior[0] * prior[2] : 0) + (recent ? recent.trades * (recent.expectancyR ?? 0) : 0);
  return { p: (wins + 1) / (n + 2), n, r: sumR / n };
}

// src/analysis/grade.ts
var YELLOW_TFS = ["15m", "1h"];
var TREND_TFS = ["15m"];
var isTrendKind = (kind) => kind === "trend_resume" || kind === "trend_breakout";
var GRADE_MIN = { A: 4, B: 2, C: 0 };
var MIN_PATTERN_TRADES = 10;
var MIN_SIGNAL_RR = 1.2;
var f = (key, text, weight) => ({ key, text, weight });
function gradeSetup(g) {
  const long = g.side === "long";
  const risk = Math.abs(g.entry - g.stop);
  const reward = Math.abs(g.target - g.entry);
  const rr = risk > 0 ? reward / risk : 0;
  const factors = [];
  if (rr >= 2) factors.push(f("rr", `\u0627\u0644\u0639\u0627\u0626\u062F \u0625\u0644\u0649 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 ${rr.toFixed(1)} (\u0645\u0645\u062A\u0627\u0632)`, 1));
  else if (rr < 1.5) factors.push(f("rr", `\u0627\u0644\u0639\u0627\u0626\u062F \u0625\u0644\u0649 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 ${rr.toFixed(1)} \u0641\u0642\u0637`, -1));
  const r3 = g.report;
  if (r3) {
    const b = long ? r3.bias : -r3.bias;
    if (b >= 60) factors.push(f("bias", `\u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A \u0627\u0644\u0623\u0643\u0628\u0631 \u0645\u0639\u0643 \u0628\u0642\u0648\u0629 (${signed(r3.bias)})`, 2));
    else if (b >= 20) factors.push(f("bias", `\u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A \u0627\u0644\u0623\u0643\u0628\u0631 \u0645\u0639\u0643 (${signed(r3.bias)})`, 1));
    else if (b <= -60) factors.push(f("bias", `\u0636\u062F \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A \u0627\u0644\u0623\u0643\u0628\u0631 \u0628\u0642\u0648\u0629 (${signed(r3.bias)})`, -2));
    else if (b <= -20) factors.push(f("bias", `\u0636\u062F \u0627\u062A\u062C\u0627\u0647 \u0627\u0644\u0641\u0631\u064A\u0645\u0627\u062A \u0627\u0644\u0623\u0643\u0628\u0631 (${signed(r3.bias)})`, -1));
    const s = r3.structure.structure;
    if (s === (long ? "uptrend" : "downtrend"))
      factors.push(f("structure", `\u0627\u0644\u0647\u064A\u0643\u0644 \u0645\u0639\u0643: ${r3.structure.label}`, 1));
    else if (s === (long ? "downtrend" : "uptrend"))
      factors.push(f("structure", `\u0627\u0644\u0647\u064A\u0643\u0644 \u0636\u062F\u0643: ${r3.structure.label}`, -1));
    const behind = long ? r3.levels.below[0] : r3.levels.above[0];
    if (behind && Math.abs(g.entry - behind.price) <= r3.atr && behind.strength >= 0.5)
      factors.push(
        f(
          "level_behind",
          `${long ? "\u062F\u0639\u0645" : "\u0645\u0642\u0627\u0648\u0645\u0629"} \u0642\u0648\u064A \u0642\u0631\u064A\u0628 \u062E\u0644\u0641 \u0627\u0644\u062F\u062E\u0648\u0644 (${behind.price.toFixed(2)})`,
          1
        )
      );
    const ahead = (long ? r3.levels.above : r3.levels.below).find(
      (l) => l.strength >= 0.5 && (long ? l.price > g.entry && l.price < g.target : l.price < g.entry && l.price > g.target)
    );
    if (ahead)
      factors.push(
        f(
          "level_ahead",
          `${long ? "\u0645\u0642\u0627\u0648\u0645\u0629" : "\u062F\u0639\u0645"} \u0642\u0648\u064A \u0642\u0628\u0644 \u0627\u0644\u0647\u062F\u0641 (${ahead.price.toFixed(2)})`,
          -1
        )
      );
    if (r3.volatility === "high")
      factors.push(f("volatility", "\u062A\u0630\u0628\u0630\u0628 \u0645\u0631\u062A\u0641\u0639: \u062D\u0631\u0643\u0629 \u0639\u0634\u0648\u0627\u0626\u064A\u0629 \u0623\u0643\u0628\u0631", -1));
    if (r3.session === "overlap") factors.push(f("session", "\u062A\u062F\u0627\u062E\u0644 \u0644\u0646\u062F\u0646 \u0648\u0646\u064A\u0648\u064A\u0648\u0631\u0643: \u0623\u0639\u0644\u0649 \u0633\u064A\u0648\u0644\u0629", 1));
    else if (r3.session === "asia" || r3.session === "late")
      factors.push(f("session", "\u062C\u0644\u0633\u0629 \u0633\u064A\u0648\u0644\u0629 \u0636\u0639\u064A\u0641\u0629", -1));
  }
  if (g.eventSoon) factors.push(f("news", `\u062E\u0628\u0631 \u0642\u0648\u064A \u0642\u0631\u064A\u0628: ${g.eventSoon}`, -2));
  const pr = g.prior;
  if (pr) {
    const [n, w, e] = pr;
    const line = `\u0633\u062C\u0644 \u0627\u0644\u0646\u0645\u0637 \u0639\u0644\u0649 \u0627\u0644\u0630\u0647\u0628 2019\u20132022: ${Math.round(100 * w / n)}% \u0646\u062C\u0627\u062D \u0645\u0646 ${n} \u0635\u0641\u0642\u0629\u060C ${signed(e, 2)}R \u0644\u0644\u0635\u0641\u0642\u0629 \u0628\u0639\u062F \u0627\u0644\u062A\u0643\u0627\u0644\u064A\u0641`;
    if (n >= MIN_PRIOR_TRADES && e >= MIN_PRIOR_EXPECTANCY) factors.push(f("prior", line, 1));
    else if (e < 0) factors.push(f("prior", `${line}: \u062E\u0627\u0633\u0631 \u0639\u0644\u0649 \u0627\u0644\u0645\u062F\u0649 \u0627\u0644\u0637\u0648\u064A\u0644`, -2));
    else factors.push(f("prior", line, 0));
  }
  const st = g.stat;
  if (st) {
    const line = `\u0639\u0644\u0649 \u0634\u0645\u0648\u0639 \u0648\u0633\u064A\u0637\u0643 \u0627\u0644\u0623\u062E\u064A\u0631\u0629: ${Math.round(st.winRate * 100)}% \u0646\u062C\u0627\u062D \u0645\u0646 ${st.trades} \u0635\u0641\u0642\u0629\u060C ${signed(st.expectancyR, 2)}R \u0644\u0644\u0635\u0641\u0642\u0629`;
    if (st.trades < MIN_PATTERN_TRADES) factors.push(f("history", `${line} (\u0639\u064A\u0646\u0629 \u0635\u063A\u064A\u0631\u0629)`, 0));
    else if (st.expectancyR > 0.1) factors.push(f("history", line, 1));
    else if (st.expectancyR < 0) factors.push(f("history", line, -1));
    else factors.push(f("history", line, 0));
  }
  for (const [key, extra] of Object.entries(g.learned ?? {})) {
    const hit = factors.find((x) => x.key === key && x.weight < 0);
    if (hit && extra < 0)
      factors.push(
        f(`learned:${key}`, `\u062F\u0631\u0633 \u0645\u0646 \u062E\u0633\u0627\u0626\u0631\u0643 \u0627\u0644\u0633\u0627\u0628\u0642\u0629: \xAB${hit.text}\xBB \u062A\u0643\u0631\u0651\u0631 \u0641\u064A \u0627\u0644\u0635\u0641\u0642\u0627\u062A \u0627\u0644\u062E\u0627\u0633\u0631\u0629`, extra)
      );
  }
  const score = factors.reduce((s, x) => s + x.weight, 0);
  const grade = score >= GRADE_MIN.A ? "A" : score >= GRADE_MIN.B ? "B" : score >= GRADE_MIN.C ? "C" : null;
  return { score, grade, factors };
}
function signed(x, digits = 0) {
  return `${x >= 0 ? "+" : ""}${x.toFixed(digits)}`;
}
function shouldSend(tier, graded, rr, stat = void 0) {
  if (graded.grade === null || rr < MIN_SIGNAL_RR) return false;
  if (tier === "green") return true;
  const liveOk = stat === void 0 || stat.trades < MIN_PATTERN_TRADES || stat.expectancyR >= 0;
  return (graded.grade === "A" || graded.grade === "B") && liveOk;
}
function withGrade(s, tier, graded) {
  return { ...s, tier, grade: graded.grade ?? "C", factors: graded.factors };
}

// src/analysis/setups.ts
function readPatterns(x) {
  const n = x.candles.length;
  const series = seriesOf(x.candles);
  const atrNow = series.atr[n - 1];
  if (atrNow == null) return { views: [], setups: [] };
  const found = patternsAt(x.candles, series, zigzag(x.candles), n - 1);
  const views = [];
  for (const p of found) {
    views.push({
      label: p.label,
      family: p.family,
      side: p.side,
      stage: p.stage,
      trigger: p.family === "chart" ? p.trigger : null,
      target: p.family === "chart" ? p.target : null,
      invalidation: p.invalidation,
      prior: priorOf(x.tf, patternKey(p))
    });
  }
  const completed = found.filter((p) => p.stage === "completed" && p.side !== "neutral");
  if (completed.length === 0) return { views, setups: [] };
  const live = patternStats(x.candles, x.stepMs, x.costs, x.maxBars);
  const setups = [];
  for (const p of completed) {
    const s = patternSignal(p, x.candles, atrNow, x.stepMs);
    if (s === null) continue;
    const key = patternKey(p);
    const prior = priorOf(x.tf, key);
    const stat = live.get(key);
    const graded = gradeSetup({
      side: s.side,
      entry: s.reference,
      stop: s.stop,
      target: s.target,
      report: x.report,
      stat,
      prior,
      learned: x.learned,
      eventSoon: x.eventSoon
    });
    const where = isTrendKind(p.kind) ? TREND_TFS : YELLOW_TFS;
    setups.push({
      signal: { ...withGrade(s, "yellow", graded), odds: successOdds(prior, stat) ?? void 0 },
      graded,
      send: where.includes(x.tf) && shouldSend("yellow", graded, s.rr, stat)
    });
  }
  return { views, setups };
}
function gradeGreen(s, tf, report, learned, eventSoon2) {
  const graded = gradeSetup({
    side: s.side,
    entry: s.reference,
    stop: s.stop,
    target: s.target,
    report,
    learned,
    eventSoon: eventSoon2
  });
  const odds = successOdds(greenPriorOf(tf, s.strategy)) ?? void 0;
  return {
    signal: { ...withGrade(s, "green", graded), odds },
    graded,
    send: shouldSend("green", graded, s.rr)
  };
}
function breakoutSetup(candles, i, b, atrNow, stepMs, report, learned, eventSoon2) {
  const c = candles[i];
  const long = b.side === "long";
  const risk = BREAKOUT.stopAtr * atrNow;
  const stop = long ? c.close - risk : c.close + risk;
  const target = long ? c.close + BREAKOUT.targetR * risk : c.close - BREAKOUT.targetR * risk;
  const graded = gradeSetup({
    side: b.side,
    entry: c.close,
    stop,
    target,
    report,
    learned,
    eventSoon: eventSoon2
  });
  const signal = {
    strategy: "breakout",
    strategyVersion: "T16",
    side: b.side,
    index: i,
    issuedAt: c.closeTime,
    reference: c.close,
    entryZone: [c.close - 0.5 * atrNow, c.close + 0.5 * atrNow],
    stop,
    target,
    rr: BREAKOUT.targetR,
    atr: atrNow,
    regime: "unclear",
    reasons: [
      BREAKOUT_AR[b.rule],
      `\u0641\u064A \u0627\u062A\u062C\u0627\u0647 \u0627\u0644\u0641\u0631\u064A\u0645 \u0627\u0644\u064A\u0648\u0645\u064A (${long ? "\u0641\u0648\u0642" : "\u062A\u062D\u062A"} \u0645\u062A\u0648\u0633\u0637 50 \u064A\u0648\u0645\u0627\u064B)`
    ],
    expiresAt: c.closeTime + 1 + stepMs,
    pattern: "\u0627\u062E\u062A\u0631\u0627\u0642 \u0645\u0639 \u0648\u0642\u0641 \u0645\u062A\u062D\u0631\u0643",
    tier: "yellow",
    grade: graded.grade ?? "C",
    factors: graded.factors,
    manage: BREAKOUT.manage,
    maxBars: BREAKOUT.maxBars,
    odds: successOdds([BREAKOUT.record[0], BREAKOUT.record[1], BREAKOUT.record[2]]) ?? void 0
  };
  return { signal, graded, send: true };
}
function goldenSetup(candles, g, atrNow, stepMs, report, learned, eventSoon2) {
  const i = candles.length - 1;
  const c = candles[i];
  const long = g.side === "long";
  const risk = long ? c.close - g.stop : g.stop - c.close;
  if (!(risk > 0)) return null;
  const target = c.close + (long ? 2 : -2) * risk;
  const graded = gradeSetup({
    side: g.side,
    entry: c.close,
    stop: g.stop,
    target,
    report,
    learned,
    eventSoon: eventSoon2
  });
  return {
    signal: {
      strategy: "day_setup",
      strategyVersion: "day-1",
      side: g.side,
      index: i,
      issuedAt: c.closeTime,
      reference: c.close,
      entryZone: [c.close - 0.5 * atrNow, c.close + 0.5 * atrNow],
      stop: g.stop,
      target,
      rr: 2,
      atr: atrNow,
      regime: "unclear",
      reasons: [g.label],
      expiresAt: c.closeTime + 1 + stepMs,
      pattern: g.label,
      tier: "hot",
      grade: graded.grade ?? "C",
      factors: graded.factors,
      maxBars: 24
    },
    graded,
    send: true
  };
}

// src/analysis/shock.ts
var SHOCK = { gapAtr: 2, spikeAtr: 3, burstAtr: 4, burstBars: 3 };
var SHOCK_PAUSE_MS = 30 * 6e4;
function shockAt(candles, atr2, i) {
  const c = candles[i];
  const p = candles[i - 1];
  const before = atr2[i - 1];
  if (c === void 0 || p === void 0 || before == null || before <= 0) return null;
  const make = (kind, signedMove, base2) => ({
    kind,
    index: i,
    at: c.closeTime,
    direction: signedMove >= 0 ? "up" : "down",
    move: Math.abs(signedMove),
    atrMultiple: Math.abs(signedMove) / base2
  });
  const gap = c.open - p.close;
  if (Math.abs(gap) >= SHOCK.gapAtr * before) return make("gap", gap, before);
  const span = c.high - c.low;
  if (span >= SHOCK.spikeAtr * before) {
    const dir = c.close - (c.high + c.low) / 2;
    return { ...make("spike", dir >= 0 ? span : -span, before) };
  }
  const k = i - SHOCK.burstBars;
  const start = candles[k];
  const base = atr2[k];
  if (start !== void 0 && base != null && base > 0) {
    const move = c.close - start.close;
    if (Math.abs(move) >= SHOCK.burstAtr * base) return make("burst", move, base);
  }
  return null;
}
var SHOCK_AR = {
  gap: "\u0641\u062C\u0648\u0629 \u0633\u0639\u0631\u064A\u0629",
  spike: "\u0634\u0645\u0639\u0629 \u0639\u0646\u064A\u0641\u0629",
  burst: "\u0627\u0646\u062F\u0641\u0627\u0639 \u0633\u0631\u064A\u0639"
};

// src/app/journal.ts
import { z as z4 } from "npm:zod@4.6.7";
function signalStep(s) {
  return s.expiresAt - s.issuedAt - 1;
}
function entryId(s) {
  const step = signalStep(s);
  const tf = step === 36e5 ? "" : `:${step / 6e4}m`;
  const setup = s.strategy === "pattern" || s.strategy === "day_setup" || s.strategy === "breakout" ? `:${s.pattern ?? ""}@${s.stop.toFixed(2)}` : "";
  return `${s.issuedAt}:${s.strategy}:${s.side}${tf}${setup}`;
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
      e.signal.maxBars ?? params.maxBarsInTrade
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
  strategy: z4.enum(["trend_pullback", "mean_reversion", "pattern", "breakout", "day_setup"]),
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
  expiresAt: z4.number().int(),
  pattern: z4.string().optional(),
  tier: z4.enum(["green", "yellow", "hot"]).optional(),
  grade: z4.enum(["A", "B", "C"]).optional(),
  factors: z4.array(z4.object({ key: z4.string(), text: z4.string(), weight: z4.number() })).optional(),
  odds: z4.object({ p: z4.number(), n: z4.number(), r: z4.number().optional() }).optional(),
  manage: z4.object({ breakevenR: z4.number(), trailAtr: z4.number() }).optional(),
  maxBars: z4.number().int().positive().optional()
});
var entrySchema = z4.object({
  id: z4.string(),
  signal: signalSchema,
  seenAt: z4.number(),
  status: z4.enum(["open", "win", "loss", "expired", "cancelled"]),
  r: z4.number().nullable(),
  note: z4.string(),
  costs: z4.object({ feeRate: z4.number(), slippage: z4.number() }).optional(),
  why: z4.array(z4.object({ key: z4.string(), text: z4.string() })).optional(),
  flags: z4.array(z4.string()).optional(),
  lastStop: z4.number().optional(),
  fill: z4.object({
    entryTime: z4.number(),
    entryPrice: z4.number(),
    exitBarOpen: z4.number(),
    exitTime: z4.number(),
    exitPrice: z4.number()
  }).optional()
});
function parseJournalReport(text) {
  if (text === null) return { entries: [], dropped: 0 };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { entries: [], dropped: 1 };
  }
  if (!Array.isArray(raw)) return { entries: [], dropped: 1 };
  const entries = [];
  let dropped = 0;
  for (const item of raw) {
    const r3 = entrySchema.safeParse(item);
    if (r3.success) entries.push(r3.data);
    else dropped++;
  }
  return { entries, dropped };
}
function capJournal(journal, max) {
  const over = journal.length - max;
  if (over <= 0) return { kept: [...journal], removed: [] };
  const removed = [];
  const kept = [];
  for (const e of journal) {
    if (removed.length < over && e.status !== "open") removed.push(e);
    else kept.push(e);
  }
  return { kept, removed };
}

// src/app/platform.ts
import Decimal4 from "npm:decimal.js@10.6.0";
import { z as z5 } from "npm:zod@4.6.7";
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

// src/analysis/regime.ts
function regimeAt(f2, i, p) {
  const c = f2.candles[i];
  const adx = f2.adx[i];
  const pdi = f2.plusDI[i];
  const mdi = f2.minusDI[i];
  const e50 = f2.ema50[i];
  const e200 = f2.ema200[i];
  const pct = f2.atrPercentile[i];
  const slope = slopeDirection(f2.ema50, i, p.slopeBars);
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
function decideAt(f2, i, p) {
  const regime = regimeAt(f2, i, p);
  const bar2 = f2.candles[i];
  if (bar2 !== void 0 && isWeekendWindow(bar2.closeTime + 1)) {
    return noTrade(regime, "\u0639\u0637\u0644\u0629 \u0633\u0648\u0642 \u0627\u0644\u0630\u0647\u0628: \u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A");
  }
  if (regime === "warming_up") return noTrade(regime, "\u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0628\u0639\u062F");
  if (regime === "high_volatility") return noTrade(regime, "\u062A\u0630\u0628\u0630\u0628 \u0623\u0639\u0644\u0649 \u0645\u0646 \u0627\u0644\u0637\u0628\u064A\u0639\u064A: \u0644\u0627 \u062A\u062F\u0627\u0648\u0644");
  if (regime === "unclear") return noTrade(regime, "\u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642 \u063A\u064A\u0631 \u0648\u0627\u0636\u062D\u0629: \u0644\u0627 \u062A\u062F\u0627\u0648\u0644");
  const c = f2.candles[i];
  const atr2 = f2.atr14[i];
  const rsi2 = f2.rsi14[i];
  const hist = f2.macdHist[i];
  const adx = f2.adx[i];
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
    expiresAt: c.closeTime + 1 + f2.stepMs
  };
  if (regime === "strong_uptrend" || regime === "strong_downtrend") {
    const long2 = regime === "strong_uptrend";
    const h4 = f2.h4Trend[i];
    if (h4 !== (long2 ? "up" : "down")) {
      return noTrade(regime, "\u0627\u062A\u062C\u0627\u0647 H4 \u0644\u0627 \u064A\u0624\u0643\u062F \u0627\u062A\u062C\u0627\u0647 H1");
    }
    const e21 = f2.ema21[i];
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
  const lower = f2.bbLower[i];
  const upper = f2.bbUpper[i];
  const middle = f2.bbMiddle[i];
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
var TIER_AR2 = {
  green: "\u2B50 \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0623\u0635\u0644\u064A\u0629",
  yellow: "\u{1F538} \u0646\u0645\u0637 \u0641\u0646\u064A",
  hot: "\u{1F525} \u0645\u0646 \u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0627\u0644\u064A\u0648\u0645 (\u0644\u0645 \u064A\u064F\u062E\u062A\u0628\u0631)"
};
var GRADE_AR = { A: "A \u0642\u0648\u064A\u0629", B: "B \u062C\u064A\u062F\u0629", C: "C \u0636\u0639\u064A\u0641\u0629" };
var breakEven = (rr) => 1 / (1 + rr);
function signalMessage(m) {
  const s = m.signal;
  const buy = s.side === "long";
  const family = s.strategy === "breakout" ? "\u{1F538} \u0627\u062E\u062A\u0631\u0627\u0642 (\u0633\u0642\u0637 \u0641\u064A 3 \u0641\u062D\u0648\u0635)" : s.tier ? TIER_AR2[s.tier] : "";
  const pros = (s.factors ?? []).filter((f2) => f2.weight > 0);
  const cons = (s.factors ?? []).filter((f2) => f2.weight < 0);
  const notes = (s.factors ?? []).filter((f2) => f2.weight === 0);
  const rr = m.effectiveRR ?? s.rr;
  const odds = s.odds?.r !== void 0 ? `\u{1F4CA} \u0633\u062C\u0644 \u0647\u0630\u0627 \u0627\u0644\u0646\u0648\u0639: \u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0635\u0641\u0642\u0629 <b>${s.odds.r >= 0 ? "+" : ""}${s.odds.r.toFixed(2)}R</b> \u0639\u0644\u0649 ${s.odds.n} \u0635\u0641\u0642\u0629${s.odds.n < 300 ? " (\u0639\u064A\u0646\u0629 \u0635\u063A\u064A\u0631\u0629: \u0644\u0627 \u062A\u062B\u0628\u062A \u0634\u064A\u0626\u0627\u064B \u0628\u0639\u062F)" : ""}${s.odds.r < 0 ? " \xB7 \u26A0\uFE0F \u062E\u0627\u0633\u0631 \u0641\u064A \u0627\u0644\u0627\u062E\u062A\u0628\u0627\u0631" : ""}` : s.odds ? `\u{1F4CA} \u0633\u062C\u0644 \u0647\u0630\u0627 \u0627\u0644\u0646\u0648\u0639: ${s.odds.n} \u0635\u0641\u0642\u0629 \u0633\u0627\u0628\u0642\u0629\u060C \u0628\u0644\u0627 \u0645\u062A\u0648\u0633\u0637 \u0645\u062D\u0633\u0648\u0628` : `\u{1F4CA} \u0633\u062C\u0644 \u0647\u0630\u0627 \u0627\u0644\u0646\u0648\u0639: \u0644\u0627 \u064A\u0648\u062C\u062F \u0628\u0639\u062F (\u0627\u0644\u062A\u0639\u0627\u062F\u0644 \u064A\u062D\u062A\u0627\u062C ${Math.round(breakEven(rr) * 100)}% \u0635\u0641\u0642\u0627\u062A \u0631\u0627\u0628\u062D\u0629)`;
  const details = [
    `${escapeHtml(s.pattern ?? m.strategy)} \xB7 \u0641\u0631\u064A\u0645 ${escapeHtml(m.timeframe)}`,
    `\u0627\u0644\u0639\u0627\u0626\u062F/\u0627\u0644\u0645\u062E\u0627\u0637\u0631\u0629 1:${s.rr.toFixed(2)} \u0645\u0646 \u0633\u0639\u0631 \u0627\u0644\u0625\u0634\u0627\u0631\u0629 \xB7 1:${rr.toFixed(2)} \u0645\u0646 \u0623\u0633\u0648\u0623 \u062F\u062E\u0648\u0644 \u0628\u0639\u062F \u0627\u0644\u0633\u0628\u0631\u064A\u062F`,
    ...s.reasons.map((r3) => `\u2022 ${escapeHtml(r3)}`),
    ...notes.map((f2) => `\u2022 ${escapeHtml(f2.text)}`),
    ...(m.context ?? []).map((c) => escapeHtml(c)),
    `\u0627\u0644\u0623\u0633\u0639\u0627\u0631: ${escapeHtml(m.platform)}`,
    `\u0623\u064F\u063A\u0644\u0642\u062A \u0634\u0645\u0639\u0629 \u0627\u0644\u0625\u0634\u0627\u0631\u0629: ${escapeHtml(m.issued)}`,
    ...m.sent ? [`\u0623\u064F\u0631\u0633\u0644\u062A: ${escapeHtml(m.sent)}`] : [],
    "\u062A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062E\u0627\u0631\u062C \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644."
  ];
  return [
    // Calm, honest wording: every family is experimental until it passes the tests.
    `\u{1F9EA} <b>\u0625\u0634\u0627\u0631\u0629 \u062A\u062C\u0631\u064A\u0628\u064A\u0629: ${buy ? "\u{1F7E2} \u0634\u0631\u0627\u0621" : "\u{1F534} \u0628\u064A\u0639"} \u0627\u0644\u0630\u0647\u0628</b>`,
    [
      s.tier ? TIER_AR2[s.tier] : "",
      s.grade ? `\u0627\u0644\u062F\u0631\u062C\u0629 ${GRADE_AR[s.grade]}` : "",
      `\u0641\u0631\u064A\u0645 ${escapeHtml(m.timeframe)}`
    ].filter(Boolean).join(" \xB7 "),
    "",
    `\u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644: <code>${escapeHtml(m.zone[0])}</code> \u2013 <code>${escapeHtml(m.zone[1])}</code>`,
    `\u{1F6D1} \u0648\u0642\u0641 \u0627\u0644\u062E\u0633\u0627\u0631\u0629: <code>${escapeHtml(m.stop)}</code>`,
    `\u{1F3AF} \u0627\u0644\u0647\u062F\u0641: <code>${escapeHtml(m.target)}</code>${s.manage ? " (\u0628\u0639\u064A\u062F: \u063A\u0627\u0644\u0628\u0627\u064B \u062A\u064F\u063A\u0644\u0642 \u0628\u0627\u0644\u0648\u0642\u0641 \u0627\u0644\u0645\u062A\u062D\u0631\u0643)" : ""}`,
    ...s.manage ? [
      `\u{1F501} \u0648\u0642\u0641 \u0645\u062A\u062D\u0631\u0643: \u0639\u0646\u062F \u0631\u0628\u062D ${s.manage.breakevenR}R \u0627\u0646\u0642\u0644 \u0627\u0644\u0648\u0642\u0641 \u0625\u0644\u0649 \u0633\u0639\u0631 \u0627\u0644\u062F\u062E\u0648\u0644\u060C \u062B\u0645 \u0623\u0631\u0633\u0644 \u0644\u0643 \u0643\u0644 \u062A\u062D\u0631\u064A\u0643 \u062C\u062F\u064A\u062F.`
    ] : [],
    odds,
    ...m.size ? [`\u{1F4B0} ${escapeHtml(m.size)}`] : [],
    `\u23F3 \u0635\u0627\u0644\u062D\u0629 \u0644\u0644\u062F\u062E\u0648\u0644 \u062D\u062A\u0649 ${escapeHtml(m.expires)}`,
    `\u{1F6AB} \u062A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062E\u0627\u0631\u062C \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644\u060C \u0648\u0627\u0644\u0641\u0643\u0631\u0629 \u062E\u0627\u0637\u0626\u0629 \u0625\u0630\u0627 \u0644\u0645\u0633 \u0627\u0644\u0633\u0639\u0631 ${escapeHtml(m.stop)}.`,
    "",
    "<b>\u0644\u0645\u0627\u0630\u0627\u061F</b>",
    ...pros.map((f2) => `\u2705 ${escapeHtml(f2.text)}`),
    ...cons.map((f2) => `\u26A0\uFE0F ${escapeHtml(f2.text)}`),
    ...pros.length + cons.length ? [] : [`\u2022 ${escapeHtml(s.reasons[0] ?? m.strategy)}`],
    "",
    `<blockquote expandable>${details.join("\n")}</blockquote>`,
    ...STRATEGY_STATUS.accepted ? [] : [
      "<i>\u062A\u062C\u0631\u064A\u0628\u064A\u0629\u060C \u0644\u064A\u0633\u062A \u062A\u0648\u0635\u064A\u0629: \u0644\u0645 \u062A\u062B\u0628\u062A \u0623\u064A \u0645\u0646 \u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0631\u0628\u062D\u0627\u064B \u0628\u0639\u062F. \u0627\u0644\u0642\u0631\u0627\u0631 \u0644\u0643\u060C \u0648\u0644\u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A.</i>"
    ]
  ].join("\n");
}
var updates = z6.object({
  ok: z6.literal(true),
  result: z6.array(
    z6.looseObject({ message: z6.looseObject({ chat: z6.object({ id: z6.number() }) }).optional() })
  )
});

// src/core/ticks.ts
import Decimal5 from "npm:decimal.js@10.6.0";
function roundToTick(price, tickSize, direction) {
  const tick = new Decimal5(tickSize);
  if (!tick.isFinite() || tick.lte(0)) throw new RangeError("tickSize must be > 0");
  if (!Number.isFinite(price)) throw new RangeError("price must be finite");
  const steps = new Decimal5(price).div(tick);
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

// src/server/runner.ts
var SERVER_TIMEFRAMES = ["5m", "15m", "1h"];
var SERVER_HISTORY = 1500;
var CONTEXT_HISTORY = {
  "5m": 300,
  "15m": 300,
  "1h": 600,
  "4h": 300,
  "1d": 120
};
var CLOSE_GRACE_MS = 5e3;
function deepKept(fresh, day, prev) {
  if (fresh) return { deep: fresh };
  const old = prev?.report.dayStart === day.dayStart ? prev.deep : void 0;
  return old ? { deep: old } : {};
}
function ruleMemberVotes(facts, votes, now, lastOpen) {
  const rv = ruleVotes(facts);
  return RULE_MEMBERS.flatMap((m) => {
    const v = rv[m];
    return v && !isExpelled(votes, m) ? [
      {
        ai: m,
        tf: "1h",
        dir: v.dir,
        at: now,
        start: nextOpen(now, AI_STEPS["1h"], lastOpen)
      }
    ] : [];
  });
}
var DEEP_HOURS = 2600;
var FEED_DOWN_MS = 10 * 6e4;
var MARKET_QUIET_MS = 2 * 6e4;
var FALLBACK_SPREAD = 0.35;
var BREAKOUT_LIVE = false;
var AI_STEPS = {
  "5m": 5 * 6e4,
  "15m": 15 * 6e4,
  "30m": 30 * 6e4,
  "1h": 36e5,
  "4h": 4 * 36e5,
  "1d": 864e5
};
var LIVE_TIERS = ["yellow"];
var GREEN_TFS = ["15m"];
var MAX_SHADOW = 500;
var MAX_JOURNAL = 1e3;
var MAX_SENT = 1e3;
var DAILY_HOUR_UTC = 6;
var WELCOME = [
  "<b>\u2705 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 1.0 \xB7 \u0645\u062D\u0644\u0644 \u0627\u0644\u0630\u0647\u0628 \u0627\u0644\u062F\u0627\u0626\u0645</b>",
  "\u064A\u062D\u0644\u0644 \u0634\u0645\u0648\u0639 \u0648\u0633\u064A\u0637\u0643 \u0641\u064A MT4 \u0644\u062D\u0638\u0629 \u0625\u063A\u0644\u0627\u0642\u0647\u0627\u060C \u0639\u0644\u0649 5 \u062F\u0642\u0627\u0626\u0642 \u064815 \u062F\u0642\u064A\u0642\u0629 \u0648\u0633\u0627\u0639\u0629\u060C \u0645\u0639 \u0633\u064A\u0627\u0642 4 \u0633\u0627\u0639\u0627\u062A \u0648\u0627\u0644\u064A\u0648\u0645.",
  "\u0627\u0644\u062C\u062F\u064A\u062F: \u0623\u0646\u0645\u0627\u0637 \u0627\u0644\u0634\u0645\u0648\u0639 \u0648\u0627\u0644\u0631\u0633\u0645 (\u062A\u062A\u0643\u0648\u0651\u0646 / \u0645\u0643\u062A\u0645\u0644\u0629) \u0645\u0639 \u0633\u062C\u0644\u0647\u0627 \u0627\u0644\u062A\u0627\u0631\u064A\u062E\u064A\u060C \u0625\u0634\u0627\u0631\u0627\u062A \u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u0628\u062F\u0631\u062C\u0629 A/B/C \u0648\u0623\u0633\u0628\u0627\u0628 \u0645\u0639\u0647\u0627 \u0648\u0636\u062F\u0647\u0627\u060C \u062A\u062D\u0644\u064A\u0644 \u0633\u0628\u0628 \u0643\u0644 \u062E\u0633\u0627\u0631\u0629\u060C \u0648\u062A\u0646\u0628\u064A\u0647 \u0641\u0648\u0631\u064A \u26A1\uFE0F \u0639\u0646\u062F \u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0627\u0644\u0645\u0641\u0627\u062C\u0626\u0629.",
  "\u064A\u0631\u0633\u0644 \u0647\u0646\u0627: \u0643\u0644 \u0625\u0634\u0627\u0631\u0629 \u0648\u0646\u062A\u064A\u062C\u062A\u0647\u0627 \u0628\u0627\u0644\u062A\u0641\u0635\u064A\u0644\u060C \u0648\u062A\u0642\u0631\u064A\u0631 \u062A\u062D\u0644\u064A\u0644 \u0639\u0646\u062F \u0643\u0644 \u0634\u0645\u0639\u0629 15 \u062F\u0642\u064A\u0642\u0629 \u0648\u0633\u0627\u0639\u0629\u060C \u0648\u062A\u0642\u0631\u064A\u0631\u0627\u064B \u0635\u0628\u0627\u062D\u064A\u0627\u064B.",
  "",
  "\u0627\u0644\u0623\u0648\u0627\u0645\u0631: /status \u062D\u0627\u0644\u0629 \u0627\u0644\u0633\u0648\u0642 \u0627\u0644\u0622\u0646 \xB7 /price \u0633\u0639\u0631 \u0648\u0633\u064A\u0637\u0643 \xB7 /balance \u0631\u0635\u064A\u062F\u0643 \u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u0644\u0648\u062A \xB7 /help",
  "",
  "<i>\u0645\u0633\u0627\u0639\u062F \u062A\u062D\u0644\u064A\u0644 \u0627\u062D\u062A\u0645\u0627\u0644\u064A\u060C \u0648\u0627\u0644\u0642\u0631\u0627\u0631 \u0644\u0643. \u0627\u0644\u0646\u0638\u0627\u0645 \u0644\u0627 \u064A\u0646\u0641\u0630 \u0635\u0641\u0642\u0627\u062A \u0623\u0628\u062F\u0627\u064B.</i>"
].join("\n");
var BAD_KEY_TEXT = [
  "\u26A0\uFE0F <b>\u0648\u0635\u0644\u062A \u0623\u0633\u0639\u0627\u0631 \u0628\u0645\u0641\u062A\u0627\u062D \u062E\u0627\u0637\u0626 \u0623\u0648 \u0641\u0627\u0631\u063A</b>\u060C \u0648\u0631\u064F\u0641\u0636\u062A.",
  "\u0625\u0646 \u0643\u0627\u0646 \u0647\u0630\u0627 \u062C\u0647\u0627\u0632\u0643: \u0627\u0641\u062A\u062D \u062E\u0635\u0627\u0626\u0635 SamaFeed \u062B\u0645 Inputs\u060C \u0648\u0627\u0636\u063A\u0637 Load \u0648\u0627\u062E\u062A\u0631 <code>sama.set</code>.",
  "\u0625\u0646 \u0644\u0645 \u064A\u0643\u0646 \u062C\u0647\u0627\u0632\u0643: \u0627\u0637\u0644\u0628 \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0645\u0641\u062A\u0627\u062D\u060C \u0641\u0642\u062F \u064A\u0643\u0648\u0646 \u0623\u062D\u062F \u0622\u062E\u0631 \u064A\u062D\u0627\u0648\u0644 \u0627\u0644\u0625\u0631\u0633\u0627\u0644."
].join("\n");
var KEYS_KEY = "keys:7";
var KEYS_TEXT = [
  "\u2328\uFE0F <b>\u0623\u0632\u0631\u0627\u0631 \u0623\u0628\u0633\u0637</b>",
  "\u{1F56F} 5 \u062F \xB7 15 \u062F \xB7 \u0633\u0627\u0639\u0629: \u0627\u0644\u062E\u0644\u0627\u0635\u0629 \u0648\u0627\u0644\u0642\u0631\u0627\u0631 \u0641\u064A \u0634\u0627\u0634\u0629 \u0648\u0627\u062D\u062F\u0629.",
  "\u{1F50D} \u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644: \u0627\u0644\u0645\u0624\u0634\u0631\u0627\u062A \u0648\u0627\u0644\u0645\u0633\u062A\u0648\u064A\u0627\u062A \u0648\u0627\u0644\u0633\u064A\u0646\u0627\u0631\u064A\u0648\u0647\u0627\u062A \u0644\u0622\u062E\u0631 \u0641\u0631\u064A\u0645.",
  "\u{1F465} \u0627\u0644\u0645\u062C\u0644\u0633: \u062E\u0645\u0633\u0629 \u0623\u0639\u0636\u0627\u0621 \u0648\u0645\u062D\u0627\u0645\u064A \u0627\u0644\u0634\u064A\u0637\u0627\u0646 \u0648\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062E\u0627\u0637\u0631\u060C \u062B\u0645 \u0627\u0644\u0642\u0631\u0627\u0631.",
  "\u2630 \u0627\u0644\u0645\u0632\u064A\u062F: 4 \u0633\u0627\u0639\u0627\u062A\u060C \u064A\u0648\u0645\u060C \u0627\u0644\u0633\u0639\u0631\u060C \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A\u060C \u0627\u0644\u062D\u0627\u0644\u0629\u060C \u0627\u0644\u062D\u0627\u0633\u0628\u0629\u060C \u0648\u0627\u0644\u0645\u0633\u0627\u0639\u062F\u0627\u0646.",
  "\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u062A\u0635\u0644\u0643 \u0648\u062D\u062F\u0647\u0627 \u0643\u0645\u0627 \u0647\u064A\u060C \u0648\u0644\u0645 \u064A\u062A\u063A\u064A\u0631 \u0641\u064A\u0647\u0627 \u0634\u064A\u0621."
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
  feedDownSince: null,
  shockUntil: 0,
  day: null,
  held: [],
  shadow: [],
  ideas: [],
  aiVotes: []
};
var isObject = (v) => typeof v === "object" && v !== null;
function parseSettings(raw) {
  const s = isObject(raw) ? raw : {};
  const tfs = ["5m", "15m", "30m", "1h", "4h", "1d"];
  const lastTf = tfs.find((t) => t === s["lastTf"]);
  return {
    balance: typeof s["balance"] === "string" ? s["balance"] : null,
    ...lastTf ? { lastTf } : {},
    ...s["ideas"] === false ? { ideas: false } : {},
    ...Array.isArray(s["aiAt"]) ? { aiAt: s["aiAt"].filter((t) => typeof t === "number").slice(-50) } : {}
  };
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
    for (const [k, r3] of Object.entries(raw["reports"]))
      if (isObject(r3) && typeof r3["at"] === "number") reports[k] = r3;
  }
  return {
    journal: journalOf(raw["journal"]).entries,
    journalDropped: journalOf(raw["journal"]).dropped,
    lastBar,
    sent: Array.isArray(raw["sent"]) ? raw["sent"].filter((x) => typeof x === "string") : [],
    lastDaily: typeof raw["lastDaily"] === "string" ? raw["lastDaily"] : "",
    settings: parseSettings(raw["settings"]),
    decisions,
    reports,
    feedDownSince: typeof raw["feedDownSince"] === "number" ? raw["feedDownSince"] : null,
    shockUntil: typeof raw["shockUntil"] === "number" ? raw["shockUntil"] : 0,
    // Written only by this server; kept as it is (display only).
    day: isObject(raw["day"]) && isObject(raw["day"]["report"]) && Array.isArray(raw["day"]["notes"]) ? raw["day"] : null,
    held: parseHeld(raw["held"]),
    shadow: journalOf(raw["shadow"]).entries,
    ideas: journalOf(raw["ideas"]).entries,
    aiVotes: parseAiVotes(raw["aiVotes"])
  };
}
var journalOf = (raw) => parseJournalReport(JSON.stringify(raw ?? []));
function sendBlock(setup, tf, ctx) {
  const sig = setup.signal;
  if (!setup.send || setup.graded.grade === null) return `grade (score ${setup.graded.score})`;
  const at2 = sig.issuedAt + 1;
  if (isWeekendWindow(at2) || isBrokerBreak(at2)) return "market closing or closed";
  const ev = blockingEvent(at2, INTERVALS[tf], ctx.events);
  if (ev) return `news ${ev.title}`;
  const guard = guardState(ctx.journal, ctx.now);
  if (guard.active) return guard.rule;
  if (at2 < ctx.shockUntil) return "shock";
  const block = exposureBlock(ctx.journal, sig, ctx.now) ?? qualityBlock(sig, ctx.spread);
  if (block) return block;
  return (ctx.live ?? LIVE_TIERS).includes(sig.tier ?? "green") ? null : "shadow";
}
function lastClosedOpen(now, step) {
  return Math.floor((now - CLOSE_GRACE_MS) / step) * step - step;
}
var tfOfStep = (step) => Object.keys(TF_AR2).find((tf) => INTERVALS[tf] === step) ?? null;
var damascusDate = (t) => new Date(t + 3 * 36e5).toISOString().slice(0, 10);
function brokerPlatform(spread) {
  return { kind: "mt4", spread, offset: 0, offsetAt: 0 };
}
function brokerCosts(quote, now) {
  const q = freshQuote(quote, now);
  return costsFor(brokerPlatform(q ? spreadOf(q) : FALLBACK_SPREAD));
}
var spreadAt = (e) => e.costs ? e.costs.slippage * 2 : FALLBACK_SPREAD;
function perLotLine(e) {
  const s = e.signal;
  const entry = s.side === "long" ? s.entryZone[1] : s.entryZone[0];
  const loss = Math.abs(entry - s.stop) + spreadAt(e);
  const risk = s.strategy === "breakout" ? ` \xB7 \u062E\u0627\u0637\u0631 \u0628\u0640 ${Number(BREAKOUT.riskFraction) * 100}% \u0641\u0642\u0637` : "";
  return `\u0643\u0644 0.01 \u0644\u0648\u062A = ${loss.toFixed(2)}$ \u062E\u0633\u0627\u0631\u0629 \u0639\u0646\u062F \u0627\u0644\u0648\u0642\u0641 \xB7 \u0627\u062D\u0633\u0628 \u062D\u062C\u0645\u0643 \u0628\u0640 /calc${risk}`;
}
function signalText(e, tickSize, _u = EMPTY_SETTINGS, now = 0, context = []) {
  const s = e.signal;
  const lv = roundSignalLevels(
    s.side,
    { stop: s.stop, target: s.target, zone: s.entryZone },
    tickSize
  );
  const tf = tfOfStep(signalStep(s));
  return signalMessage({
    signal: s,
    timeframe: tf ? TF_AR2[tf] : "",
    strategy: STRATEGY_AR[s.strategy],
    zone: lv.zone,
    stop: lv.stop,
    target: lv.target,
    platform: `\u0633\u0639\u0631 \u0648\u0633\u064A\u0637\u0643 \u0641\u064A MT4 \xB7 \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0648\u0642\u062A \u0627\u0644\u0625\u0634\u0627\u0631\u0629 ${spreadAt(e).toFixed(2)}$`,
    issued: dateTimeSec(s.issuedAt + 1),
    expires: dateTimeSec(s.expiresAt),
    size: perLotLine(e),
    effectiveRR: effectiveRR(e.signal, spreadAt(e) / 2),
    sent: dateTimeSec(now),
    context
  });
}
var RESULT_ICON = { win: "\u2705", loss: "\u274C", expired: "\u23F1" };
function resultText(e, _u = EMPTY_SETTINGS) {
  const tf = tfOfStep(signalStep(e.signal));
  const tfAr = tf ? TF_AR2[tf] : "";
  const side = e.signal.side === "long" ? "\u0627\u0644\u0634\u0631\u0627\u0621" : "\u0627\u0644\u0628\u064A\u0639";
  if (e.status === "cancelled" || e.status === "open") {
    return `\u26AA\uFE0F \u0623\u064F\u0644\u063A\u064A\u062A \u0625\u0634\u0627\u0631\u0629 ${side} \xB7 \u0641\u0631\u064A\u0645 ${tfAr}
\u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062E\u0627\u0631\u062C \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644\u060C \u0641\u0644\u0627 \u062A\u062F\u062E\u0644.`;
  }
  const r3 = e.r ?? 0;
  const tier = e.signal.tier ? { green: "\u2B50 ", yellow: "\u{1F538} ", hot: "\u{1F525} " }[e.signal.tier] : "";
  const lines = [
    `${RESULT_ICON[e.status]} <b>${STATUS_AR[e.status]} ${r3 >= 0 ? "+" : ""}${r3.toFixed(2)}R</b> \xB7 \u0646\u062A\u064A\u062C\u0629 \u0625\u0634\u0627\u0631\u0629 ${side}`,
    `${tier}\u0641\u0631\u064A\u0645 ${esc(tfAr)}${e.signal.grade ? ` \xB7 \u0627\u0644\u062F\u0631\u062C\u0629 ${e.signal.grade}` : ""}${e.signal.pattern ? ` \xB7 ${esc(e.signal.pattern)}` : ""}`
  ];
  const f2 = e.fill;
  if (f2) {
    const minutes = Math.round((f2.exitTime + 1 - f2.entryTime) / 6e4);
    lines.push(
      "",
      `\u0627\u0644\u062F\u062E\u0648\u0644: <code>${f2.entryPrice.toFixed(2)}</code> \xB7 ${esc(dateTimeSec(f2.entryTime))}`,
      e.status === "expired" ? `\u0627\u0644\u062E\u0631\u0648\u062C: <code>${f2.exitPrice.toFixed(2)}</code> \xB7 ${esc(dateTimeSec(f2.exitTime + 1))} (\u0627\u0646\u062A\u0647\u0627\u0621 \u0627\u0644\u0645\u062F\u0629)` : `\u0627\u0644\u062E\u0631\u0648\u062C: <code>${f2.exitPrice.toFixed(2)}</code> \xB7 \u062E\u0644\u0627\u0644 \u0627\u0644\u0634\u0645\u0639\u0629 ${esc(clock(f2.exitBarOpen))} \u2013 ${esc(clock(f2.exitTime + 1))}`,
      `\u0627\u0644\u0645\u062F\u0629: ${minutes} \u062F\u0642\u064A\u0642\u0629`
    );
    const usd = (f2.exitPrice - f2.entryPrice) * (e.signal.side === "long" ? 1 : -1);
    lines.push(`\u0644\u0643\u0644 0.01 \u0644\u0648\u062A: <b>${usd >= 0 ? "+" : "\u2212"}${Math.abs(usd).toFixed(2)}$</b>`);
    lines.push("<i>\u0623\u0633\u0639\u0627\u0631 \u0648\u0633\u064A\u0637\u0643\u060C \u0648\u062A\u0634\u0645\u0644 \u0646\u0635\u0641 \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u0639\u0646\u062F \u0627\u0644\u062F\u062E\u0648\u0644 \u0648\u0646\u0635\u0641\u0647 \u0639\u0646\u062F \u0627\u0644\u062E\u0631\u0648\u062C.</i>");
  }
  if (e.why?.length)
    lines.push("", "<b>\u{1F50D} \u0644\u0645\u0627\u0630\u0627 \u062E\u0633\u0631\u062A</b>", ...e.why.map((w) => `\u2022 ${esc(w.text)}`));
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
  const tierLine = (tier, icon) => {
    const all = state.journal.filter(
      (e) => (e.signal.tier ?? "green") === tier && (e.status === "win" || e.status === "loss" || e.status === "expired")
    );
    if (!all.length) return `${icon} \u0644\u0627 \u0646\u062A\u0627\u0626\u062C \u0628\u0639\u062F`;
    const wins = all.filter((e) => (e.r ?? 0) > 0).length;
    const total = all.reduce((s2, e) => s2 + (e.r ?? 0), 0);
    return `${icon} ${all.length} \u0635\u0641\u0642\u0629 \xB7 \u0646\u062C\u0627\u062D ${Math.round(100 * wins / all.length)}% \xB7 \u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${r(total)}`;
  };
  const top = topFailures(state.journal);
  const lessons = Object.keys(learnedWeights(state.journal).weights);
  return [
    "<b>\u2600\uFE0F \u062A\u0642\u0631\u064A\u0631 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 \u0627\u0644\u064A\u0648\u0645\u064A</b>",
    q ? `\u0628\u064A\u0627\u0646\u0627\u062A \u0648\u0633\u064A\u0637\u0643 \u062A\u0635\u0644 \u0627\u0644\u0622\u0646 (${esc(q.symbol)}\u060C \u0633\u0628\u0631\u064A\u062F ${spreadOf(q).toFixed(2)}$).` : "\u26A0\uFE0F \u0644\u0627 \u062A\u0635\u0644 \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0646 \u0648\u0633\u064A\u0637\u0643 \u0627\u0644\u0622\u0646: \u0634\u063A\u0651\u0644 \u0627\u0644\u0643\u0645\u0628\u064A\u0648\u062A\u0631 \u0648MT4 \u0644\u064A\u0628\u062F\u0623 \u0627\u0644\u062A\u062D\u0644\u064A\u0644.",
    `\u0625\u0634\u0627\u0631\u0627\u062A \u0622\u062E\u0631 24 \u0633\u0627\u0639\u0629: ${recent.length}`,
    `\u0646\u062A\u0627\u0626\u062C \u0645\u063A\u0644\u0642\u0629: ${done.length}${done.length ? ` \xB7 \u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${r(sumR)}` : ""}`,
    events.length ? `\u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u0627\u0644\u064A\u0648\u0645: ${events.map((ev) => `${ev.title} ${dateTime(ev.at)}`).join("\u060C ")}` : "\u0644\u0627 \u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629.",
    guard.active ? `\u26D4\uFE0F \u0627\u0644\u062D\u0645\u0627\u064A\u0629 \u0645\u062A\u0648\u0642\u0641\u0629: ${guard.reason}` : "\u0627\u0644\u062D\u0645\u0627\u064A\u0629: \u0644\u0627 \u0642\u064A\u0648\u062F \u062D\u0627\u0644\u064A\u0627\u064B.",
    "",
    "<b>\u0627\u0644\u0633\u062C\u0644 \u0627\u0644\u0643\u0627\u0645\u0644</b> (\u0643\u0644 \u0646\u0648\u0639 \u0648\u062D\u062F\u0647)",
    tierLine("green", "\u2B50"),
    tierLine("yellow", "\u{1F538}"),
    tierLine("hot", "\u{1F525}"),
    ...top.length ? [
      `\u0623\u0643\u062B\u0631 \u0623\u0633\u0628\u0627\u0628 \u0627\u0644\u062E\u0633\u0627\u0631\u0629: ${top.map((t) => `${FAILURE_AR[t.key] ?? t.key} (${t.count})`).join("\u060C ")}`
    ] : [],
    ...lessons.length ? [`\u062F\u0631\u0648\u0633 \u0645\u0637\u0628\u0651\u0642\u0629 \u0627\u0644\u0622\u0646: ${lessons.length} \u0639\u0627\u0645\u0644 \u0635\u0627\u0631 \u0648\u0632\u0646\u0647 \u0636\u062F \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0623\u0643\u0628\u0631`] : [],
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
function eventSoon(now) {
  const ev = upcomingEvents(now, 1).find((e) => e.at >= now && e.at <= now + 4 * 36e5);
  return ev ? `${ev.title} ${clock(ev.at)}` : null;
}
function contextLines(r3) {
  if (!r3) return [];
  const above = r3.levels.above[0];
  const below = r3.levels.below[0];
  return [
    `\u0627\u0644\u0645\u064A\u0644 \u0627\u0644\u0639\u0627\u0645: ${biasLabel(r3.bias)} (${r3.bias >= 0 ? "+" : ""}${r3.bias}) \xB7 \u0627\u0644\u0647\u064A\u0643\u0644: ${r3.structure.label}`,
    `\u0627\u0644\u062C\u0644\u0633\u0629: ${SESSION_AR2[r3.session]} \xB7 \u0627\u0644\u062A\u0630\u0628\u0630\u0628: ${VOL_AR[r3.volatility]} (ATR ${r3.atr.toFixed(2)}$)`,
    ...above ? [`\u0623\u0642\u0631\u0628 \u0645\u0642\u0627\u0648\u0645\u0629: ${above.price.toFixed(2)}`] : [],
    ...below ? [`\u0623\u0642\u0631\u0628 \u062F\u0639\u0645: ${below.price.toFixed(2)}`] : [],
    ...r3.notes ?? []
  ];
}
var VOL_AR = { calm: "\u0647\u0627\u062F\u0626", normal: "\u0637\u0628\u064A\u0639\u064A", high: "\u0645\u0631\u062A\u0641\u0639" };
function shockText(sh, open) {
  const dir = sh.direction === "up" ? "\u2B06\uFE0F \u0635\u0639\u0648\u062F" : "\u2B07\uFE0F \u0647\u0628\u0648\u0637";
  return [
    `\u26A1\uFE0F <b>\u062D\u0631\u0643\u0629 \u0645\u0641\u0627\u062C\u0626\u0629 \u0639\u0644\u0649 \u0627\u0644\u0630\u0647\u0628</b> \xB7 ${SHOCK_AR[sh.kind]}`,
    `${dir} ${sh.move.toFixed(2)}$ (${sh.atrMultiple.toFixed(1)} \u0636\u0639\u0641 \u0627\u0644\u062A\u0630\u0628\u0630\u0628 \u0627\u0644\u0645\u0639\u062A\u0627\u062F)`,
    `\u0639\u0646\u062F \u0625\u063A\u0644\u0627\u0642 ${esc(dateTimeSec(sh.at + 1))}`,
    "",
    `\u0644\u0627 \u0625\u0634\u0627\u0631\u0627\u062A \u062C\u062F\u064A\u062F\u0629 \u0644\u0645\u062F\u0629 ${SHOCK_PAUSE_MS / 6e4} \u062F\u0642\u064A\u0642\u0629: \u0627\u0644\u0633\u0628\u0631\u064A\u062F \u064A\u062A\u0633\u0639 \u0648\u0627\u0644\u062D\u0631\u0643\u0629 \u0639\u0634\u0648\u0627\u0626\u064A\u0629 \u0628\u0639\u062F \u0627\u0644\u0635\u062F\u0645\u0627\u062A.`,
    ...open.length ? [`\u26A0\uFE0F \u0644\u062F\u064A\u0643 ${open.length} \u0625\u0634\u0627\u0631\u0629 \u0645\u0641\u062A\u0648\u062D\u0629: \u0631\u0627\u062C\u0639 \u0648\u0642\u0641\u0643 \u0627\u0644\u0622\u0646.`] : [],
    "<i>\u063A\u0627\u0644\u0628\u0627\u064B \u0628\u0633\u0628\u0628 \u062E\u0628\u0631 \u0623\u0648 \u062A\u0635\u0631\u064A\u062D \u0645\u0641\u0627\u062C\u0626. \u0627\u0646\u062A\u0638\u0631 \u062D\u062A\u0649 \u064A\u0647\u062F\u0623 \u0627\u0644\u0633\u0648\u0642.</i>"
  ].join("\n");
}
async function runOnce(input, deps) {
  const params = deps.params ?? PARAMS_V1;
  const log = [];
  const held = [];
  let shadow = input.shadow;
  let ideas = input.ideas;
  let aiVotes = [...input.aiVotes];
  if (input.journalDropped)
    log.push(`journal: ${input.journalDropped} damaged entr(y/ies) set aside, the rest kept`);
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
  const snaps = /* @__PURE__ */ new Map();
  let day = null;
  let deep = null;
  let deepFacts = null;
  let dayNotes = [];
  let shockUntil = state.shockUntil;
  const shocks = [];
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
      const before = new Set(journal.filter((e) => e.status === "loss").map((e) => e.id));
      journal = settle(journal, snap.candles, params, costs, step).map(
        (e) => (
          // Each new loss is examined at once: why did it lose?
          e.status === "loss" && !before.has(e.id) && signalStep(e.signal) === step ? { ...e, why: failureReasons(e, snap.candles, step, params.maxBarsInTrade) } : e
        )
      );
      journal = journal.map((e) => updateStop(e, snap.candles, step, costs));
      shadow = settle(shadow, snap.candles, params, costs, step);
      ideas = settle(ideas, snap.candles, params, costs, step);
      if (tf === "5m") {
        const sh = shockAt(snap.candles, snap.features.atr14, snap.candles.length - 1);
        if (sh && now - (sh.at + 1) < FEED_DOWN_MS) {
          shocks.push(sh);
          shockUntil = Math.max(shockUntil, sh.at + 1 + SHOCK_PAUSE_MS);
          log.push(`5m: shock ${sh.kind} ${sh.direction} ${sh.atrMultiple.toFixed(1)} ATR`);
        }
      }
      const d = snap.decision;
      decisions[tf] = {
        kind: d.kind,
        reason: d.kind === "signal" ? `${d.signal.side === "long" ? "\u0634\u0631\u0627\u0621" : "\u0628\u064A\u0639"} \xB7 ${STRATEGY_AR[d.signal.strategy]}` : d.reason,
        at: lastC.closeTime,
        close: lastC.close
      };
      lastBar[tf] = lastC.openTime;
      newBars.push(tf);
      snaps.set(tf, snap);
    } catch (err) {
      log.push(`${tf}: ${String(err)}`);
    }
  }
  if (newBars.length) {
    let set = {};
    try {
      set = await contextSet(deps.source, now);
    } catch (err) {
      log.push(`report: ${String(err)}`);
    }
    const learned = learnedWeights(journal).weights;
    const soon = eventSoon(now);
    let usd = null;
    let silver = null;
    if (deps.fx) {
      try {
        usd = usdStrength(await deps.fx("EURUSD"), await deps.fx("USDJPY"));
        silver = hourlyMove(await deps.fx("XAGUSD"));
      } catch (err) {
        log.push(`fx: ${String(err)}`);
      }
    }
    const tryAdd = (tf, setup) => {
      const sig = setup.signal;
      const icon = sig.tier === "yellow" ? "\u{1F7E1}" : sig.tier === "hot" ? "\u{1F525}" : "\u{1F7E2}";
      const tag = `${tf}: ${icon} ${sig.side} ${sig.grade ?? ""}`;
      const why = sendBlock(setup, tf, {
        journal,
        now,
        shockUntil,
        spread: 2 * costs.slippage,
        ...deps.liveTiers ? { live: deps.liveTiers } : {}
      });
      const flags = signalFlags(sig, { votes: aiVotes, spread: 2 * costs.slippage, now });
      const mark = (e) => e.id === entryId(sig) && e.flags === void 0 ? { ...e, flags } : e;
      if (why) {
        shadow = addSignal(shadow, { ...sig }, now, costs).map(
          (e) => mark(e.id === entryId(sig) && e.note === "" ? { ...e, note: why } : e)
        );
        held.push({
          at: sig.issuedAt + 1,
          tf,
          side: sig.side,
          tier: sig.tier ?? "green",
          price: sig.reference,
          why
        });
        return void log.push(`${tag} held back: ${why}`);
      }
      journal = addSignal(journal, sig, now, costs).map(mark);
      log.push(`${tag} signal`);
      if (sig.tier !== "green")
        decisions[tf] = {
          ...decisions[tf],
          kind: "signal",
          reason: `${icon} ${sig.side === "long" ? "\u0634\u0631\u0627\u0621" : "\u0628\u064A\u0639"} \xB7 ${sig.pattern ?? ""}`
        };
    };
    for (const tf of newBars) {
      const snap = snaps.get(tf);
      const step = INTERVALS[tf];
      const report = marketReport(tf, set, now);
      const d = snap.decision;
      if (d.kind === "signal" && (deps.greenTimeframes ?? GREEN_TFS).includes(tf))
        tryAdd(tf, gradeGreen(d.signal, tf, report, learned, soon));
      const last = snap.candles.at(-1);
      if (tf === "15m" && !isWeekendWindow(last.closeTime + 1) && !isBrokerBreak(last.closeTime + 1)) {
        const n = snap.candles.length - 1;
        const start = dayStartOf(set["1d"] ?? [], now);
        const today2 = snap.candles.filter((c) => c.openTime >= start);
        const idea = moveIdea(snap.candles, n, step) ?? (today2.length >= 2 ? extremeIdea(
          snap.candles,
          n,
          Math.max(...today2.map((c) => c.high)),
          Math.min(...today2.map((c) => c.low)),
          step
        ) : null);
        const recent = (e) => e.signal.strategyVersion === idea?.signal.strategyVersion && e.signal.side === idea.signal.side && (e.status === "open" || e.signal.issuedAt > idea.signal.issuedAt - PRACTICE.windowBars * step);
        if (idea && !ideas.some(recent)) {
          const at2 = idea.signal.issuedAt + 1;
          const quiet2 = state.settings.ideas === false ? "off" : blockingEvent(at2, INTERVALS["15m"]) ? "news" : at2 < shockUntil ? "shock" : "";
          ideas = addSignal(ideas, idea.signal, now, costs).map(
            (e) => e.id === entryId(idea.signal) && e.note === "" ? { ...e, note: `${idea.from.toFixed(2)}|${idea.move.toFixed(2)}|${quiet2}` } : e
          );
          log.push(
            `15m: \u{1F9EA} ${idea.kind} ${idea.signal.side}${quiet2 ? ` (not sent: ${quiet2})` : ""}`
          );
        }
      }
      const quiet = !isWeekendWindow(last.closeTime + 1) && !isBrokerBreak(last.closeTime + 1) && blockingEvent(last.closeTime + 1, step) === null;
      const reading2 = readPatterns({
        candles: snap.candles,
        tf,
        stepMs: step,
        costs,
        maxBars: params.maxBarsInTrade,
        report,
        learned,
        eventSoon: soon
      });
      if (report) {
        const pv = knownAt(zigzag(snap.candles), snap.candles.length - 1);
        const prevDay = (set["1d"] ?? []).at(-1);
        const extras = {
          divergences: divergences(pv, snap.features.rsi14, snap.features.macdHist),
          fib: fibonacci(pv, last.close),
          pivots: prevDay ? pivotPoints(prevDay) : null,
          vwap: sessionVwap(snap.candles),
          usd
        };
        reports[tf] = {
          ...report,
          patterns: reading2.views,
          extras,
          notes: extrasLines(extras, last.close)
        };
      }
      if (quiet) for (const setup of reading2.setups) tryAdd(tf, setup);
      if (tf === "1h" && quiet && (deps.breakoutLive ?? BREAKOUT_LIVE)) {
        const daily = set["1d"] ?? [];
        const day2 = daily.at(-1) ?? null;
        const ev = ema(
          daily.map((c) => c.close),
          50
        ).at(-1);
        const n = snap.candles.length - 1;
        const b = breakoutAt(
          snap.candles,
          snap.features.atr14,
          n,
          day2 && ev != null ? day2.close > ev : null,
          day2
        );
        if (b)
          tryAdd(
            tf,
            breakoutSetup(
              snap.candles,
              n,
              b,
              snap.features.atr14[n],
              step,
              report,
              learned,
              soon
            )
          );
      }
    }
    day = dayReport({
      now,
      daily: set["1d"] ?? [],
      c5: set["5m"] ?? [],
      c15: set["15m"] ?? [],
      c1h: set["1h"] ?? []
    });
    if (day && newBars.includes("15m")) {
      try {
        const h1 = closedCandles(await deps.source.history("1h", DEEP_HOURS), now);
        const start = day.dayStart;
        const today5 = (set["5m"] ?? []).filter((c) => c.openTime >= start);
        const dd = deepDay(today5, h1, now);
        deepFacts = dd;
        deep = dd ? deepDayLines(dd) : null;
      } catch (err) {
        log.push(`deep: ${String(err)}`);
      }
    }
    if (day) {
      const c15 = set["15m"] ?? [];
      const atr15 = readMarket(c15)?.atr;
      dayNotes = [
        bigPictureLine(set["1d"], day.price),
        ...driverLines({ events: upcomingEvents(now, 1), now }),
        atr15 === void 0 ? null : chaseWarning(c15, atr15),
        ...reports["15m"]?.notes ?? []
      ].filter((x) => x !== null);
    }
    aiVotes = scoreVotes(aiVotes, set, AI_STEPS, now);
    if (deps.aiVote && newBars.includes("15m")) {
      const last = (set["5m"] ?? []).at(-1);
      const brief = last ? marketBrief(set, last.close, {
        daily: set["1d"],
        usd,
        events: upcomingEvents(now, 1),
        now
      }) : null;
      if (brief) {
        const ask = deps.aiVote;
        const answers = await Promise.all(
          // Gemini's free quota is small: it votes on the hour only.
          (newBars.includes("1h") ? ["groq", "gemini"] : ["groq"]).map(
            async (ai) => [ai, await ask(ai, brief)]
          )
        );
        for (const [ai, r3] of answers) {
          if (!r3.ok) {
            log.push(`vote ${ai}: ${r3.error.slice(0, 120)}`);
            continue;
          }
          const v = parseVotes(r3.text);
          for (const tf of AI_TFS) {
            const dir = v[tf];
            const lastOpen = (set[tf] ?? []).at(-1)?.openTime;
            if (dir)
              aiVotes.push({ ai, tf, dir, at: now, start: nextOpen(now, AI_STEPS[tf], lastOpen) });
          }
        }
      }
    }
    if (deps.councilVote && newBars.includes("1h")) {
      const sets = set;
      const price = (set["5m"] ?? []).at(-1)?.close;
      if (price !== void 0) {
        const vote = deps.councilVote;
        const ctx = { daily: set["1d"], usd, silver, events: upcomingEvents(now, 1), now };
        const answers = await Promise.all(
          AI_MEMBERS.filter((m) => !isExpelled(aiVotes, m)).map(async (m) => {
            const brief = memberBrief(m, sets, price, ctx);
            return [m, brief ? await vote(m, brief) : null];
          })
        );
        for (const [m, r3] of answers) {
          if (!r3) continue;
          if (!r3.ok) {
            log.push(`council ${m}: ${r3.error.slice(0, 120)}`);
            continue;
          }
          const v = parseVotes(r3.text);
          for (const tf of MEMBER[m].tfs) {
            const dir = v[tf];
            const lastOpen = (sets[tf] ?? []).at(-1)?.openTime;
            if (dir)
              aiVotes.push({
                ai: m,
                tf,
                dir,
                at: now,
                start: nextOpen(now, AI_STEPS[tf], lastOpen)
              });
          }
        }
      }
    }
    if (newBars.includes("1h") && deepFacts)
      aiVotes.push(...ruleMemberVotes(deepFacts, aiVotes, now, (set["1h"] ?? []).at(-1)?.openTime));
    const five = snaps.get("5m");
    if (day && five) {
      const last5 = five.candles.at(-1);
      const today5 = (set["5m"] ?? []).filter((c) => c.openTime >= day.dayStart);
      const g = goldenAt(day, today5);
      const calm = !isWeekendWindow(last5.closeTime + 1) && !isBrokerBreak(last5.closeTime + 1) && blockingEvent(last5.closeTime + 1, INTERVALS["5m"]) === null;
      if (g && calm) {
        const n5 = five.candles.length - 1;
        const setup = goldenSetup(
          five.candles,
          g,
          five.features.atr14[n5],
          INTERVALS["5m"],
          reports["5m"] ?? null,
          learned,
          soon
        );
        if (setup) tryAdd("5m", setup);
      }
    }
  }
  let sent = [...state.sent];
  const deliver = async (key, text, keyboard) => {
    if (sent.includes(key)) return true;
    if (deps.claim && !await deps.claim(key)) {
      sent.push(key);
      return true;
    }
    if (await deps.send(text, keyboard)) {
      sent.push(key);
      return true;
    }
    await deps.release?.(key);
    log.push(`send failed: ${key}`);
    return false;
  };
  await deliver("welcome:4", WELCOME);
  await deliver(KEYS_KEY, KEYS_TEXT, KEYBOARD);
  for (const sh of shocks)
    await deliver(
      `shock:${sh.at}`,
      shockText(
        sh,
        journal.filter((e) => e.status === "open")
      )
    );
  for (const e of journal) {
    const sigKey = `sig:${e.id}`;
    if (e.status === "open" && e.signal.expiresAt > now)
      await deliver(
        sigKey,
        signalText(e, tickSize, state.settings, now, contextLines(reportFor(e, reports)))
      );
    if (e.status === "open" && e.lastStop !== void 0 && sent.includes(sigKey))
      await deliver(`mgmt:${e.id}:${e.lastStop.toFixed(2)}`, stopText(e, tickSize));
    if (e.status !== "open" && sent.includes(sigKey))
      await deliver(`res:${e.id}`, resultText(e, state.settings));
  }
  for (const e of ideas) {
    const key = `idea:${e.id}`;
    const quiet = (e.note.split("|")[2] ?? "") !== "";
    if (e.status === "open" && e.signal.expiresAt > now && !quiet)
      await deliver(key, ideaText(e, newsWithin(now, 2 * 36e5)));
    if (e.status !== "open" && sent.includes(key))
      await deliver(`idea-res:${e.id}`, ideaResultText(e));
  }
  if (day && newBars.includes("15m")) await deliver(`day:${day.at}`, dayText(day, dayNotes));
  for (const m of MEMBERS)
    if (isExpelled(aiVotes, m)) await deliver(`expel:${m}`, expelledText(m, aiVotes));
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
      "\u{1F7E2} <b>MT4 \u0645\u062A\u0635\u0644 \u0645\u0646 \u062C\u062F\u064A\u062F</b>\n\u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u0648\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u064A\u0639\u0645\u0644\u0627\u0646\u060C \u0648\u0627\u0644\u0634\u0645\u0648\u0639 \u0627\u0644\u0641\u0627\u0626\u062A\u0629 \u062A\u064F\u0639\u0648\u064E\u0651\u0636 \u062A\u0644\u0642\u0627\u0626\u064A\u0627\u064B."
    );
    feedDownSince = null;
  } else if (!fresh && feedDownSince === null && quote !== null && now - quote.at > FEED_DOWN_MS && !isWeekendWindow(now) && !isBrokerBreak(now)) {
    feedDownSince = quote.at;
    await deliver(`feed:down:${quote.at}`, feedDownText(quote.at, deps.feed ?? null, now));
  }
  const close = marketClose(now);
  if (close && (quote === null || now - quote.at > MARKET_QUIET_MS))
    await deliver(`closed:${close.closedAt}`, marketClosedText(close, quote?.bid ?? null));
  const week = weeklyDue(now);
  if (week)
    await deliver(
      week,
      weeklyReport(
        { ...state, journal, shadow, ideas, held: keepHeld(state.held, held, now) },
        now
      )
    );
  let lastDaily = state.lastDaily;
  const today = damascusDate(now);
  if (lastDaily !== today && new Date(now).getUTCHours() >= DAILY_HOUR_UTC) {
    if (await deliver(`daily:${today}`, dailyReport({ ...state, journal }, now, quote)))
      lastDaily = today;
  }
  if (sent.length > MAX_SENT) sent = sent.slice(-MAX_SENT);
  const capped = capJournal(journal, MAX_JOURNAL);
  return {
    archived: capped.removed,
    state: {
      ...state,
      journalDropped: 0,
      journal: capped.kept,
      lastBar,
      sent,
      lastDaily,
      decisions,
      reports,
      feedDownSince,
      shockUntil,
      day: day ? { report: day, notes: dayNotes, ...deepKept(deep, day, state.day) } : state.day,
      held: keepHeld(state.held, held, now),
      shadow: capJournal(shadow, MAX_SHADOW).kept,
      ideas: capJournal(ideas, MAX_SHADOW).kept,
      aiVotes: aiVotes.slice(-MAX_VOTES)
    },
    log
  };
}
function reportFor(e, reports) {
  const tf = tfOfStep(signalStep(e.signal));
  const r3 = tf ? reports[tf] : void 0;
  return r3 && r3.at === e.signal.issuedAt ? r3 : null;
}
var STOP_STEP_ATR = 0.25;
function updateStop(e, candles, step, costs) {
  if (e.status !== "open" || !e.signal.manage || signalStep(e.signal) !== step) return e;
  const idx = candles.findIndex((c) => c.openTime === e.signal.issuedAt + 1 - step);
  if (idx < 0) return e;
  const ms = managedStop(candles, { ...e.signal, index: idx }, e.costs ?? costs);
  if (!ms?.armed) return e;
  const last = e.lastStop ?? e.signal.stop;
  if (Math.abs(ms.stop - last) < STOP_STEP_ATR * e.signal.atr) return e;
  return { ...e, lastStop: ms.stop };
}
function stopText(e, tickSize) {
  const s = e.signal;
  const stop = roundSignalLevels(
    s.side,
    { stop: e.lastStop, target: s.target, zone: s.entryZone },
    tickSize
  ).stop;
  const atEntry = Math.abs(e.lastStop - s.reference) <= 0.5 * s.atr;
  return [
    `\u{1F512} <b>\u062D\u0631\u0651\u0643 \u0648\u0642\u0641 \u0627\u0644\u062E\u0633\u0627\u0631\u0629 \u0625\u0644\u0649 <code>${stop}</code></b>`,
    `\u0635\u0641\u0642\u0629 ${s.side === "long" ? "\u0627\u0644\u0634\u0631\u0627\u0621" : "\u0627\u0644\u0628\u064A\u0639"} \u0645\u0646 \u0641\u0631\u064A\u0645 \u0627\u0644\u0633\u0627\u0639\u0629 \xB7 ${esc(dateTimeSec(s.issuedAt + 1))}`,
    atEntry ? "\u0627\u0644\u0635\u0641\u0642\u0629 \u0635\u0627\u0631\u062A \u0628\u0644\u0627 \u062E\u0633\u0627\u0631\u0629: \u0627\u0644\u0648\u0642\u0641 \u0639\u0646\u062F \u0633\u0639\u0631 \u0627\u0644\u062F\u062E\u0648\u0644." : "\u0627\u0644\u0648\u0642\u0641 \u064A\u062A\u0628\u0639 \u0627\u0644\u0633\u0639\u0631 \u0644\u064A\u062D\u0645\u064A \u0627\u0644\u0631\u0628\u062D\u060C \u0648\u0623\u0631\u0633\u0644 \u0644\u0643 \u0643\u0644 \u062A\u062D\u0631\u064A\u0643 \u062C\u062F\u064A\u062F.",
    "<i>\u0625\u0630\u0627 \u0644\u0645 \u062A\u062F\u062E\u0644 \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u0642\u0629\u060C \u062A\u062C\u0627\u0647\u0644 \u0627\u0644\u0631\u0633\u0627\u0644\u0629.</i>"
  ].join("\n");
}
function systemDecision(state, tf) {
  const step = INTERVALS[tf];
  const open = [...state.journal].reverse().find((e) => e.status === "open" && signalStep(e.signal) === step);
  if (open) return { signal: { side: open.signal.side, stop: open.signal.stop } };
  const d = state.decisions[tf];
  return d && d.kind !== "signal" ? { reason: d.reason } : {};
}

// server/edge.ts
var CORS = { "access-control-allow-origin": "*", "cache-control": "no-store" };
var json = (body2, status = 200) => new Response(JSON.stringify(body2), {
  status,
  headers: { "content-type": "application/json", ...CORS }
});
var PAGE = 1e3;
var MAX_PUBLIC_CANDLES = 2e4;
var LEASE_MS = 9e4;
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
  const patchState = (body2, filter2 = "") => rest(`sama_trading_bot_state?id=eq.1${filter2}`, {
    method: "PATCH",
    headers: { prefer: "return=representation" },
    body: JSON.stringify(body2)
  });
  const readCandles = async (tf, limit) => {
    const rows2 = [];
    for (let offset = 0; offset < limit; offset += PAGE) {
      const n = Math.min(PAGE, limit - offset);
      const res = await rest(
        `sama_candles?tf=eq.${tf}&select=open_time,open,high,low,close,volume&order=open_time.desc&limit=${n}&offset=${offset}`
      );
      const page = await res.json();
      for (const r3 of page)
        rows2.push([
          r3["open_time"],
          r3["open"],
          r3["high"],
          r3["low"],
          r3["close"],
          r3["volume"]
        ]);
      if (page.length < n) break;
    }
    return rowsToCandles(rows2, tf);
  };
  const readFx = async (symbol) => {
    const res = await rest(
      `sama_fx?symbol=eq.${symbol}&select=open_time,close&order=open_time.desc&limit=30`
    );
    const rows2 = await res.json();
    return rowsToCandles(
      rows2.map((r3) => [r3.open_time, r3.close, r3.close, r3.close, r3.close, 0]),
      "1h"
    );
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
    const r3 = pub[0];
    if (!r3) return json({ error: "state row missing" }, 500);
    return json(publicView(parseState(r3.state), Date.now(), r3.updated_at, parseQuote(r3.broker)));
  }
  const rows = await (await rest(
    "sama_trading_bot_state?id=eq.1&select=state,chat_id,cron_secret,bot_token,settings,ingest_key,broker,updated_at,groq_key,gemini_key"
  )).json();
  const row3 = rows[0];
  if (!row3) return json({ error: "state row missing" }, 500);
  const aiKey = (ai) => ai === "groq" ? row3.groq_key : row3.gemini_key;
  async function warnBadKey() {
    const tok = Deno.env.get("TELEGRAM_BOT_TOKEN") || row3?.bot_token;
    if (!tok || !row3) return;
    const res = await rest("sama_sent", {
      method: "POST",
      headers: { prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({ key: `badkey:${Math.floor(Date.now() / 36e5)}` })
    });
    if (!res.ok || (await res.json()).length === 0) return;
    await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: row3.chat_id, text: BAD_KEY_TEXT, parse_mode: "HTML" })
    }).catch(() => void 0);
  }
  const fromEa = u.searchParams.has("ingest") && secretMatches(req.headers.get("x-sama-key"), row3.ingest_key);
  const fromTelegram = secretMatches(
    req.headers.get("x-telegram-bot-api-secret-token"),
    row3.cron_secret
  );
  const fromCron = secretMatches(req.headers.get("x-cron-secret"), row3.cron_secret);
  if (!fromEa && !fromTelegram && !fromCron) {
    if (u.searchParams.has("ingest")) await warnBadKey();
    return json({ error: "unauthorized" }, 401);
  }
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || row3.bot_token;
  const send = async (text, keyboard) => {
    if (!token) return false;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: row3.chat_id,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          ...keyboard ? { reply_markup: keyboard } : {}
        })
      });
      return (await res.json()).ok === true;
    } catch {
      return false;
    }
  };
  const claimKey = async (k) => {
    const res = await rest("sama_sent", {
      method: "POST",
      headers: { prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({ key: k })
    });
    if (!res.ok) return true;
    return (await res.json()).length > 0;
  };
  const settings = parseSettings(row3.settings);
  let quote = parseQuote(row3.broker);
  const feed = readStatus(row3.broker);
  if (fromTelegram) {
    const update = await req.json().catch(() => ({}));
    if (String(update.message?.chat?.id ?? "") !== row3.chat_id) return json({ ok: true });
    const out = handleCommand(update.message?.text ?? "", {
      state: { ...parseState(row3.state), settings },
      now: Date.now(),
      quote,
      feed
    });
    const now0 = Date.now();
    const last5 = (await readCandles("5m", 1)).at(-1);
    const mt4Down = freshQuote(quote, now0) === null && !isWeekendWindow(now0) && (last5 === void 0 || now0 - (last5.closeTime + 1) > FEED_DOWN_MS);
    let backupGap = null;
    let backupOn = false;
    if (mt4Down && (out.analyze || out.council)) {
      const f5 = await fetchBackup(fetch, "5m", 0);
      if (f5) {
        backupGap = measureGap(await readCandles("5m", 300), f5);
        backupOn = true;
      }
    }
    const readAny = async (tf, n) => {
      const own = await readCandles(tf, n);
      if (!backupOn || !isBackupTf(tf)) return own;
      const phase = (await readCandles("4h", 1)).at(-1)?.openTime ?? 2 * 36e5;
      const extra = await fetchBackup(fetch, tf, phase % (4 * 36e5));
      return extra ? fillFrom(own, shift(extra, backupGap ?? 0)).slice(-n) : own;
    };
    const backupHead = backupOn ? backupNote(quote?.at ?? (last5 ? last5.closeTime + 1 : now0), backupGap, now0) : "";
    let reply = out.reply;
    if (out.analyze) {
      const tf = out.analyze;
      const raw = tf === "30m" ? to30m(await readAny("15m", 1e3)) : await readAny(tf, 500);
      const forming = row3.broker?.forming?.[tf];
      const live = freshQuote(quote, Date.now());
      const now = Date.now();
      const liveCandle = {
        forming,
        price: live ? live.bid : void 0,
        now,
        // The open candle so far is built from the 5-minute candles since it opened.
        sub: tf === "5m" ? [] : closedCandles(await readAny("5m", 300), now)
      };
      const candles = closedCandles(raw, now);
      const context = {
        council: councilLine(parseState(row3.state).aiVotes, now),
        daily: closedCandles(await readAny("1d", 260), now),
        usd: usdStrength(await readFx("EURUSD"), await readFx("USDJPY")),
        events: upcomingEvents(now, 1),
        now
      };
      reply = backupHead + (out.detail ? candleAnalysis(tf, candles, liveCandle, context) : simpleAnalysis(
        tf,
        candles,
        liveCandle,
        systemDecision(parseState(row3.state), tf),
        context
      ));
    }
    await send(reply, out.keyboard === "more" ? MORE_KEYBOARD : KEYBOARD);
    if (out.council) {
      const meet = async () => {
        const now = Date.now();
        const sets = {};
        for (const tf of AI_TFS)
          sets[tf] = closedCandles(await readAny(tf, 300), now);
        const live = freshQuote(quote, now);
        const price = live ? live.bid : sets["5m"]?.at(-1)?.close ?? 0;
        const context = {
          daily: closedCandles(await readCandles("1d", 260), now),
          usd: usdStrength(await readFx("EURUSD"), await readFx("USDJPY")),
          silver: hourlyMove(await readFx("XAGUSD")),
          events: upcomingEvents(now, 1),
          now
        };
        const st = parseState(row3.state);
        const dayStart = st.day?.report.dayStart ?? now - 864e5;
        const facts = deepDay(
          (sets["5m"] ?? []).filter((c) => c.openTime >= dayStart),
          closedCandles(await readCandles("1h", DEEP_HOURS), now),
          now
        );
        const sitting = activeMembers(st.aiVotes);
        const rv = ruleVotes(facts);
        const rules = Object.fromEntries(
          RULE_MEMBERS.filter((m) => sitting.includes(m)).map((m) => [m, rv[m]])
        );
        const majority = councilLine(st.aiVotes, now).join(" ").replace(/<[^>]+>/g, "");
        const devilJob = askAi(
          "groq",
          aiKey("groq"),
          devilBrief(majority || "\u0644\u0627 \u0623\u063A\u0644\u0628\u064A\u0629 \u0645\u0633\u062C\u0644\u0629 \u0628\u0639\u062F", marketBrief(sets, price, context) ?? ""),
          { rules: DEVIL_RULES, modelMs: 13e3, deadlineMs: 15e3 }
        );
        const answers = await Promise.all(
          AI_MEMBERS.filter((m) => sitting.includes(m)).map(async (member) => {
            const brief = memberBrief(member, sets, price, context);
            const result = brief ? await askAi(MEMBER[member].ai, aiKey(MEMBER[member].ai), brief, {
              rules: memberRules(member),
              modelMs: 13e3,
              deadlineMs: 15e3
            }) : { ok: false, error: "no candles" };
            return { member, result };
          })
        );
        const devil = await devilJob;
        const atr15 = readMarket(sets["15m"] ?? [])?.atr ?? null;
        const risk = riskCheck({
          feedFresh: live !== null,
          weekend: isWeekendWindow(now) || isBrokerBreak(now),
          spread: live ? live.ask - live.bid : 0,
          atr15,
          guard: (() => {
            const g = guardState(st.journal, now);
            return g.active ? g.reason : null;
          })(),
          newsSoon: newsWithin(now, 2 * 36e5),
          shock: now < st.shockUntil,
          openTrades: st.journal.filter((e) => e.status === "open").length
        });
        const chief = risk.veto ? { ok: false, error: "veto" } : await askAi(
          "groq",
          aiKey("groq"),
          chiefBrief(answers, risk, st.aiVotes, { rules, devil }),
          {
            rules: CHIEF_RULES,
            modelMs: 1e4,
            deadlineMs: 11e3
          }
        );
        await send(
          backupHead + councilText(answers, risk, chief, st.aiVotes, { rules, devil }),
          KEYBOARD
        );
      };
      await meet().catch(async () => {
        await send("\u26A0\uFE0F \u062A\u0639\u0630\u0651\u0631 \u0627\u062C\u062A\u0645\u0627\u0639 \u0627\u0644\u0645\u062C\u0644\u0633 \u0627\u0644\u0622\u0646. \u062C\u0631\u0651\u0628 \u0628\u0639\u062F \u0642\u0644\u064A\u0644.", KEYBOARD).catch(() => void 0);
      });
    }
    if (out.ai) {
      const ai = out.ai;
      const job = async () => {
        const now = Date.now();
        const sets = {};
        for (const tf of AI_TFS)
          sets[tf] = closedCandles(await readCandles(tf, 300), now);
        const live = freshQuote(quote, now);
        const last = sets["5m"]?.at(-1);
        const brief = marketBrief(sets, live ? live.bid : last?.close ?? 0, {
          daily: closedCandles(await readCandles("1d", 260), now),
          usd: usdStrength(await readFx("EURUSD"), await readFx("USDJPY")),
          events: upcomingEvents(now, 1),
          now
        });
        const key2 = aiKey(ai);
        const answer = brief ? aiReply(ai, await askAi(ai, key2 ?? null, brief)) : "\u26A0\uFE0F \u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0645\u0648\u0639 \u0643\u0627\u0641\u064A\u0629 \u0628\u0639\u062F \u0644\u0644\u062A\u062D\u0644\u064A\u0644. \u062A\u0623\u0643\u062F \u0623\u0646 MT4 \u064A\u0639\u0645\u0644.";
        await send(answer, KEYBOARD);
      };
      await job().catch(async () => {
        await send("\u26A0\uFE0F \u062A\u0639\u0630\u0651\u0631 \u062A\u062D\u0644\u064A\u0644 \u0627\u0644\u0645\u0633\u0627\u0639\u062F \u0627\u0644\u0622\u0646. \u062C\u0631\u0651\u0628 \u0628\u0639\u062F \u0642\u0644\u064A\u0644.", KEYBOARD).catch(() => void 0);
      });
    }
    if (token && await claimKey("menu:6"))
      await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commands: MENU })
      }).catch(() => void 0);
    if (out.settings !== settings)
      await rest("sama_trading_bot_state?id=eq.1", {
        method: "PATCH",
        body: JSON.stringify({ settings: out.settings })
      });
    return json({ ok: true });
  }
  let stored = 0;
  if (fromEa) {
    const body2 = await req.json().catch(() => null);
    const status = parseStatus(body2, Date.now());
    if (status) {
      await rest("sama_trading_bot_state?id=eq.1", {
        method: "PATCH",
        body: JSON.stringify({ broker: { ...row3.broker ?? {}, status } })
      });
      return json({ ok: true, status: true });
    }
    const parsed = parseIngest(body2, Date.now());
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const { batch } = parsed;
    if (batch.fx !== null) {
      if (batch.rows.length) {
        const res = await rest("sama_fx?on_conflict=symbol,open_time", {
          method: "POST",
          headers: { prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify(
            batch.rows.map((r3) => ({ symbol: batch.fx, open_time: r3.open_time, close: r3.close }))
          )
        });
        if (!res.ok) return json({ ok: false, error: `store failed: ${res.status}` }, 500);
      }
      return json({ ok: true, stored: batch.rows.length, fx: batch.fx });
    }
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
      const prev = row3.broker?.forming;
      await rest("sama_trading_bot_state?id=eq.1", {
        method: "PATCH",
        body: JSON.stringify({
          broker: { ...quote, forming: batch.forming ?? prev ?? null, status: feed }
        })
      });
    }
    if (!stored) return json({ ok: true, stored });
    if (typeof EdgeRuntime !== "undefined") {
      EdgeRuntime.waitUntil(analyse().catch(() => void 0));
      return json({ ok: true, stored, queued: true });
    }
  }
  return json(await analyse());
  async function analyse() {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const lease = await patchState(
      { lease_until: new Date(Date.now() + LEASE_MS).toISOString() },
      `&or=(lease_until.is.null,lease_until.lt.${encodeURIComponent(nowIso)})`
    );
    const held = await lease.json();
    if (held.length === 0) return { ok: true, stored, busy: true };
    const current = held[0];
    const claim = claimKey;
    const release = async (k) => {
      await rest(`sama_sent?key=eq.${encodeURIComponent(k)}`, { method: "DELETE" });
    };
    let result = await runOnce(
      { ...parseState(current.state), settings: parseSettings(current.settings) },
      {
        source,
        quote,
        feed,
        now: () => Date.now(),
        send,
        claim,
        release,
        fx: readFx,
        // The council members' hourly votes, all at once, within 20 s.
        councilVote: (m, brief) => askAi(MEMBER[m].ai, aiKey(MEMBER[m].ai), brief, {
          rules: memberVoteRules(m),
          modelMs: 12e3,
          deadlineMs: 2e4
        }),
        // The assistants' short votes, both at once, within 20 s.
        aiVote: (ai, brief) => askAi(ai, aiKey(ai), brief, {
          rules: AI_VOTE_RULES,
          modelMs: 12e3,
          deadlineMs: 2e4
        })
      }
    );
    if (result.archived.length) {
      const res = await rest("sama_journal_archive?on_conflict=id", {
        method: "POST",
        headers: { prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(result.archived.map((e) => ({ id: e.id, entry: e })))
      });
      if (!res.ok)
        result = {
          ...result,
          state: { ...result.state, journal: [...result.archived, ...result.state.journal] }
        };
    }
    if (Math.random() < 0.02)
      await rest(
        `sama_sent?at=lt.${encodeURIComponent(new Date(Date.now() - 30 * 864e5).toISOString())}`,
        { method: "DELETE" }
      );
    await patchState({
      state: result.state,
      last_log: result.log,
      updated_at: (/* @__PURE__ */ new Date()).toISOString(),
      lease_until: null
    });
    return { ok: true, stored, log: result.log };
  }
});
