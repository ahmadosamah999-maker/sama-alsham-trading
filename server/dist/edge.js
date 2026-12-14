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
var clockFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Damascus",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false
});
var price = (x) => x.toFixed(2);
var r = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
var dateTime = (ms) => damascus.format(new Date(ms));
var shortFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Damascus",
  day: "2-digit",
  month: "2-digit",
  year: "2-digit"
});
function esc(s) {
  return String(s).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
  );
}

// src/app/journal.ts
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
    const bar = candles[k];
    if (bar === void 0) return { kind: "unresolved" };
    const hitStop = long ? bar.low <= signal.stop : bar.high >= signal.stop;
    const hitTarget = long ? bar.high >= signal.target : bar.low <= signal.target;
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
      exitPrice = long ? bar.close - costs.slippage : bar.close + costs.slippage;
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
          exitTime: bar.closeTime,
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
function addSignal(journal, signal, seenAt) {
  const id = entryId(signal);
  if (journal.some((e) => e.id === id)) return [...journal];
  return [...journal, { id, signal, seenAt, status: "open", r: null, note: "" }];
}
function settle(journal, candles, params, costs, stepMs = 36e5) {
  const indexByOpen = /* @__PURE__ */ new Map();
  for (const [i, c] of candles.entries()) indexByOpen.set(c.openTime, i);
  return journal.map((e) => {
    if (e.status !== "open" || signalStep(e.signal) !== stepMs) return e;
    const idx = indexByOpen.get(e.signal.issuedAt + 1 - stepMs);
    if (idx === void 0) return e;
    const res = resolveSignal(candles, { ...e.signal, index: idx }, costs, params.maxBarsInTrade);
    if (res.kind === "unresolved") return e;
    if (res.kind === "cancelled") return { ...e, status: "cancelled", note: res.reason };
    return { ...e, status: res.trade.outcome, r: res.trade.r };
  });
}
var signalSchema = z.object({
  strategy: z.enum(["trend_pullback", "mean_reversion"]),
  strategyVersion: z.string(),
  side: z.enum(["long", "short"]),
  index: z.number().int(),
  issuedAt: z.number().int(),
  reference: z.number(),
  entryZone: z.tuple([z.number(), z.number()]),
  stop: z.number(),
  target: z.number(),
  rr: z.number(),
  atr: z.number(),
  regime: z.enum([
    "strong_uptrend",
    "strong_downtrend",
    "ranging",
    "high_volatility",
    "unclear",
    "warming_up"
  ]),
  reasons: z.array(z.string()),
  expiresAt: z.number().int()
});
var journalSchema = z.array(
  z.object({
    id: z.string(),
    signal: signalSchema,
    seenAt: z.number(),
    status: z.enum(["open", "win", "loss", "expired", "cancelled"]),
    r: z.number().nullable(),
    note: z.string()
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
import { z as z2 } from "npm:zod@4.6.7";
var DEFAULT_PLATFORM = { kind: "mt4", spread: 0.35, offset: 0, offsetAt: 0 };
var OFFSET_MAX_AGE_MS = 24 * 36e5;
var schema = z2.discriminatedUnion("kind", [
  z2.object({
    kind: z2.literal("mt4"),
    spread: z2.number().min(0).max(10),
    offset: z2.number().min(-200).max(200),
    offsetAt: z2.number().int().min(0)
  }),
  z2.object({ kind: z2.literal("binance"), feeRate: z2.number().min(0).max(5e-3) })
]);
function costsFor(p) {
  return p.kind === "mt4" ? { feeRate: 0, slippage: p.spread / 2 } : { feeRate: p.feeRate, slippage: 0.1 };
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

// src/data/binance.ts
import { z as z3 } from "npm:zod@4.6.7";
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
var decimalString = z3.string().regex(/^-?\d+(\.\d+)?$/, "expected a decimal string").transform(Number);
var timestamp = z3.number().int().nonnegative();
var klineRow = z3.tuple(
  [timestamp, decimalString, decimalString, decimalString, decimalString, decimalString, timestamp],
  z3.unknown()
);
var klinesResponse = z3.array(klineRow);
var serverTimeResponse = z3.object({ serverTime: timestamp });
function parseKlines(raw) {
  const parsed = klinesResponse.safeParse(raw);
  if (!parsed.success) {
    throw new BinanceDataError(`Unexpected klines response:
${z3.prettifyError(parsed.error)}`);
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
async function fetchHistory(fetchFn, req) {
  if (!Number.isInteger(req.total) || req.total < 1) throw new RangeError("total must be >= 1");
  const byOpenTime = /* @__PURE__ */ new Map();
  let endTime;
  while (byOpenTime.size < req.total) {
    const limit = Math.min(MAX_KLINES_PER_REQUEST, req.total - byOpenTime.size);
    const page = await fetchKlines(fetchFn, {
      ...req,
      limit,
      ...endTime === void 0 ? {} : { endTime }
    });
    const first = page[0];
    if (first === void 0) break;
    const before = byOpenTime.size;
    for (const c of page) byOpenTime.set(c.openTime, c);
    req.onProgress?.(byOpenTime.size);
    if (byOpenTime.size === before) break;
    endTime = first.openTime - 1;
    if (page.length < limit) break;
  }
  return [...byOpenTime.values()].sort((a, b) => a.openTime - b.openTime).slice(-req.total);
}
var tickerResponse = z3.object({ symbol: z3.string(), price: decimalString, time: timestamp });
var filter = z3.looseObject({ filterType: z3.string() });
var exchangeInfoResponse = z3.object({
  symbols: z3.array(
    z3.looseObject({
      symbol: z3.string(),
      status: z3.string(),
      filters: z3.array(filter)
    })
  )
});
var decimalText = z3.string().regex(/^\d+(\.\d+)?$/);
function parseContractRules(raw, symbol = GOLD_SYMBOL) {
  const parsed = exchangeInfoResponse.safeParse(raw);
  if (!parsed.success) throw new BinanceDataError("Unexpected exchangeInfo response");
  const s = parsed.data.symbols.find((x) => x.symbol === symbol);
  if (s === void 0) throw new BinanceDataError(`${symbol} is not listed on this market`);
  const get = (type, key) => {
    const f = s.filters.find((x) => x.filterType === type);
    const v = f?.[key];
    const ok = decimalText.safeParse(v);
    return ok.success ? ok.data : null;
  };
  const tickSize = get("PRICE_FILTER", "tickSize");
  const stepSize = get("LOT_SIZE", "stepSize");
  const minQty = get("LOT_SIZE", "minQty");
  if (tickSize === null || stepSize === null || minQty === null) {
    throw new BinanceDataError(`${symbol}: price or quantity rules missing`);
  }
  return { symbol, tickSize, stepSize, minQty, minNotional: get("MIN_NOTIONAL", "notional") };
}
async function fetchContractRules(fetchFn, symbol = GOLD_SYMBOL, base = BINANCE_FUTURES_BASE) {
  return parseContractRules(await getJson(fetchFn, `${base}/fapi/v1/exchangeInfo`), symbol);
}

// src/app/snapshot.ts
var RECENT_BARS = 300;
var SOURCES = {
  "1m": { fetch: "1m", factor: 1, total: 1e4 },
  // about 7 days
  "5m": { fetch: "5m", factor: 1, total: 12e3 },
  // about 42 days
  "10m": { fetch: "5m", factor: 2, total: 2e4 },
  // about 69 days
  "15m": { fetch: "15m", factor: 1, total: 12e3 },
  // about 125 days
  "1h": { fetch: "1h", factor: 1, total: 12e3 }
  // all of XAUUSDT (since January 2026)
};
async function measureClockOffset(fetchFn, clock) {
  const t0 = clock.now();
  const server = await fetchServerTime(fetchFn);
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
  const first = quality.issues.find((i) => i.index >= firstRecent);
  if (first !== void 0) {
    return { ok: false, reason: `\u062E\u0644\u0644 \u0641\u064A \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062D\u062F\u064A\u062B\u0629 (${first.kind}): ${first.detail}` };
  }
  return { ok: true };
}
function buildSnapshot(source, timeframe, params, clockOffsetMs, localNow) {
  const serverNow = localNow + clockOffsetMs;
  const src = SOURCES[timeframe];
  const step = INTERVALS[timeframe];
  const closedSource = closedCandles(source, serverNow);
  const candles = src.factor === 1 ? closedSource : aggregate(closedSource, INTERVALS[src.fetch], src.factor);
  const quality = checkCandles(candles, timeframe);
  const dataStatus = judgeData(candles, quality, serverNow, step);
  const features = computeFeatures(candles, params, step);
  let decision = dataStatus.ok ? decideAt(features, candles.length - 1, params) : { kind: "no_trade", regime: "warming_up", reason: dataStatus.reason };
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
async function loadSnapshot(fetchFn, clock, params, timeframe = "1h", total, onProgress) {
  const src = SOURCES[timeframe];
  const offset = await measureClockOffset(fetchFn, clock);
  const raw = await fetchHistory(fetchFn, {
    interval: src.fetch,
    total: total ?? src.total,
    ...onProgress ? { onProgress } : {}
  });
  return buildSnapshot(raw, timeframe, params, offset, clock.now());
}

// src/app/telegram.ts
import { z as z4 } from "npm:zod@4.6.7";
var schema2 = z4.object({
  token: z4.string(),
  chatId: z4.string(),
  enabled: z4.boolean(),
  sent: z4.array(z4.string())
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
    "",
    "<b>\u0627\u0644\u0623\u0633\u0628\u0627\u0628</b>",
    ...s.reasons.map((r2) => `\u2022 ${escapeHtml(r2)}`),
    "",
    `\u0635\u0627\u062F\u0631\u0629: ${escapeHtml(m.issued)}`,
    `\u0635\u0627\u0644\u062D\u0629 \u062D\u062A\u0649: ${escapeHtml(m.expires)}`,
    `\u062A\u064F\u0644\u063A\u0649 \u0625\u0630\u0627 \u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062E\u0627\u0631\u062C \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644.`,
    "",
    "<i>\u062A\u062D\u0644\u064A\u0644 \u0627\u062D\u062A\u0645\u0627\u0644\u064A \u0648\u0644\u064A\u0633 \u0636\u0645\u0627\u0646\u0627\u064B \u0644\u0644\u0631\u0628\u062D. \u062E\u0627\u0637\u0631 \u0628\u0640 0.5% \u0625\u0644\u0649 1% \u0645\u0646 \u0631\u0635\u064A\u062F\u0643 \u0643\u062D\u062F \u0623\u0642\u0635\u0649.</i>"
  ].join("\n");
}
function resultMessage(m) {
  const icon = m.r > 0 ? "\u2705" : "\u274C";
  return `${icon} \u0646\u062A\u064A\u062C\u0629 \u0625\u0634\u0627\u0631\u0629 ${m.side === "long" ? "\u0627\u0644\u0634\u0631\u0627\u0621" : "\u0627\u0644\u0628\u064A\u0639"} \xB7 \u0641\u0631\u064A\u0645 ${escapeHtml(m.timeframe)}
${escapeHtml(m.status)}: <b>${m.r >= 0 ? "+" : ""}${m.r.toFixed(2)}R</b>`;
}
var updates = z4.object({
  ok: z4.literal(true),
  result: z4.array(
    z4.looseObject({ message: z4.looseObject({ chat: z4.object({ id: z4.number() }) }).optional() })
  )
});

// src/core/ticks.ts
import Decimal3 from "npm:decimal.js@10.6.0";
function roundToTick(price2, tickSize, direction) {
  const tick = new Decimal3(tickSize);
  if (!tick.isFinite() || tick.lte(0)) throw new RangeError("tickSize must be > 0");
  if (!Number.isFinite(price2)) throw new RangeError("price must be finite");
  const steps = new Decimal3(price2).div(tick);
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
var CLOSE_GRACE_MS = 5e3;
var MAX_JOURNAL = 400;
var MAX_SENT = 1e3;
var DAILY_HOUR_UTC = 6;
var TF_AR = {
  "1m": "\u062F\u0642\u064A\u0642\u0629",
  "5m": "5 \u062F\u0642\u0627\u0626\u0642",
  "10m": "10 \u062F\u0642\u0627\u0626\u0642",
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
var WELCOME = [
  "<b>\u2705 \u062A\u0645 \u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u062F\u0627\u0626\u0645 \xB7 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645</b>",
  "\u0627\u0644\u062E\u0627\u062F\u0645 \u064A\u062D\u0644\u0644 \u0627\u0644\u0630\u0647\u0628 \u0643\u0644 \u062F\u0642\u064A\u0642\u0629 \u0639\u0644\u0649 \u0641\u0631\u064A\u0645\u0627\u062A 5 \u062F\u0642\u0627\u0626\u0642 \u064815 \u062F\u0642\u064A\u0642\u0629 \u0648\u0633\u0627\u0639\u0629\u060C \u0648\u064A\u0631\u0633\u0644 \u0647\u0646\u0627 \u0643\u0644 \u0625\u0634\u0627\u0631\u0629 \u0648\u0646\u062A\u064A\u062C\u062A\u0647\u0627 \u062D\u062A\u0649 \u0648\u0647\u0627\u062A\u0641\u0643 \u0645\u063A\u0644\u0642.",
  "\u0643\u0644 \u0635\u0628\u0627\u062D \u064A\u0635\u0644\u0643 \u062A\u0642\u0631\u064A\u0631 \u0642\u0635\u064A\u0631 \u064A\u0624\u0643\u062F \u0623\u0646 \u0627\u0644\u0646\u0638\u0627\u0645 \u064A\u0639\u0645\u0644.",
  "",
  "<i>\u062A\u062D\u0644\u064A\u0644 \u0627\u062D\u062A\u0645\u0627\u0644\u064A \u0648\u0644\u064A\u0633 \u0636\u0645\u0627\u0646\u0627\u064B \u0644\u0644\u0631\u0628\u062D. \u0627\u0644\u0646\u0638\u0627\u0645 \u0644\u0627 \u064A\u0646\u0641\u0630 \u0635\u0641\u0642\u0627\u062A.</i>"
].join("\n");
var EMPTY_STATE = {
  journal: [],
  lastBar: {},
  sent: [],
  lastDaily: "",
  tickSize: null
};
function parseState(raw) {
  if (typeof raw !== "object" || raw === null) return EMPTY_STATE;
  const o = raw;
  const lastBar = {};
  if (typeof o["lastBar"] === "object" && o["lastBar"] !== null) {
    for (const [k, v] of Object.entries(o["lastBar"])) if (typeof v === "number") lastBar[k] = v;
  }
  return {
    journal: parseJournal(JSON.stringify(o["journal"] ?? [])),
    lastBar,
    sent: Array.isArray(o["sent"]) ? o["sent"].filter((x) => typeof x === "string") : [],
    lastDaily: typeof o["lastDaily"] === "string" ? o["lastDaily"] : "",
    tickSize: typeof o["tickSize"] === "string" ? o["tickSize"] : null
  };
}
function lastClosedOpen(now, step) {
  return Math.floor((now - CLOSE_GRACE_MS) / step) * step - step;
}
var tfOfStep = (step) => Object.keys(TF_AR).find((tf) => INTERVALS[tf] === step) ?? null;
var damascusDate = (t) => new Date(t + 3 * 36e5).toISOString().slice(0, 10);
function signalText(e, tickSize) {
  const s = e.signal;
  const lv = tickSize ? roundSignalLevels(s.side, { stop: s.stop, target: s.target, zone: s.entryZone }, tickSize) : {
    stop: price(s.stop),
    target: price(s.target),
    zone: [price(s.entryZone[0]), price(s.entryZone[1])]
  };
  const tf = tfOfStep(signalStep(s));
  return signalMessage({
    signal: s,
    timeframe: tf ? TF_AR[tf] : "",
    strategy: STRATEGY_AR[s.strategy],
    zone: lv.zone,
    stop: lv.stop,
    target: lv.target,
    platform: "Binance. \u0641\u064A MT4 \u0623\u0636\u0641 \u0641\u0631\u0642 \u0633\u0639\u0631 \u0648\u0633\u064A\u0637\u0643 (\u064A\u0638\u0647\u0631 \u0641\u064A \u0627\u0644\u062A\u0637\u0628\u064A\u0642)",
    issued: dateTime(s.issuedAt + 1),
    expires: dateTime(s.expiresAt)
  });
}
function resultText(e) {
  const tf = tfOfStep(signalStep(e.signal));
  const tfAr = tf ? TF_AR[tf] : "";
  if (e.status === "cancelled") {
    return `\u26AA\uFE0F \u0623\u064F\u0644\u063A\u064A\u062A \u0625\u0634\u0627\u0631\u0629 ${e.signal.side === "long" ? "\u0627\u0644\u0634\u0631\u0627\u0621" : "\u0627\u0644\u0628\u064A\u0639"} \xB7 \u0641\u0631\u064A\u0645 ${tfAr}
\u0641\u062A\u062D\u062A \u0627\u0644\u0634\u0645\u0639\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062E\u0627\u0631\u062C \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062F\u062E\u0648\u0644\u060C \u0641\u0644\u0627 \u062A\u062F\u062E\u0644.`;
  }
  return resultMessage({
    side: e.signal.side,
    timeframe: tfAr,
    status: STATUS_AR[e.status],
    r: e.r ?? 0
  });
}
function dailyReport(state, now) {
  const day = 24 * 36e5;
  const recent = state.journal.filter((e) => e.signal.issuedAt + 1 >= now - day);
  const done = state.journal.filter(
    (e) => e.status !== "open" && e.status !== "cancelled" && e.signal.expiresAt >= now - day
  );
  const sumR = done.reduce((s, e) => s + (e.r ?? 0), 0);
  const events = upcomingEvents(now, 1);
  const guard = guardState(state.journal, now);
  return [
    "<b>\u2600\uFE0F \u062A\u0642\u0631\u064A\u0631 \u0633\u0645\u0627 \u0627\u0644\u0634\u0627\u0645 \u0627\u0644\u064A\u0648\u0645\u064A</b>",
    "\u0627\u0644\u0646\u0638\u0627\u0645 \u064A\u0639\u0645\u0644 \u0648\u064A\u062D\u0644\u0644 \u0627\u0644\u0630\u0647\u0628 \u0643\u0644 \u062F\u0642\u064A\u0642\u0629.",
    `\u0625\u0634\u0627\u0631\u0627\u062A \u0622\u062E\u0631 24 \u0633\u0627\u0639\u0629: ${recent.length}`,
    `\u0646\u062A\u0627\u0626\u062C \u0645\u063A\u0644\u0642\u0629: ${done.length}${done.length ? ` \xB7 \u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${r(sumR)}` : ""}`,
    events.length ? `\u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u0627\u0644\u064A\u0648\u0645: ${events.map((ev) => `${ev.title} ${dateTime(ev.at)}`).join("\u060C ")}` : "\u0644\u0627 \u0623\u062E\u0628\u0627\u0631 \u0642\u0648\u064A\u0629 \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629.",
    guard.active ? `\u26D4\uFE0F \u0627\u0644\u062D\u0645\u0627\u064A\u0629 \u0645\u062A\u0648\u0642\u0641\u0629: ${guard.reason}` : "\u0627\u0644\u062D\u0645\u0627\u064A\u0629: \u0644\u0627 \u0642\u064A\u0648\u062F \u062D\u0627\u0644\u064A\u0627\u064B.",
    "",
    "<i>\u0642\u0644\u0629 \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0637\u0628\u064A\u0639\u064A\u0629: \u0627\u0644\u0646\u0638\u0627\u0645 \u0644\u0627 \u064A\u0631\u0633\u0644 \u0625\u0644\u0627 \u0625\u0630\u0627 \u0627\u062C\u062A\u0645\u0639\u062A \u0643\u0644 \u0627\u0644\u0634\u0631\u0648\u0637.</i>"
  ].join("\n");
}
async function runOnce(input, deps) {
  const params = deps.params ?? PARAMS_V1;
  const costs = costsFor(DEFAULT_PLATFORM);
  const log = [];
  const now = deps.now();
  let state = input;
  let journal = [...state.journal];
  const lastBar = { ...state.lastBar };
  if (state.tickSize === null) {
    try {
      state = { ...state, tickSize: (await fetchContractRules(deps.fetchFn)).tickSize };
    } catch (err) {
      log.push(`contract rules: ${String(err)}`);
    }
  }
  for (const tf of deps.timeframes ?? SERVER_TIMEFRAMES) {
    const step = INTERVALS[tf];
    const expected = lastClosedOpen(now, step);
    if ((lastBar[tf] ?? 0) >= expected) continue;
    try {
      const snap = await loadSnapshot(deps.fetchFn, { now: deps.now }, params, tf, SERVER_HISTORY);
      if (!snap.dataStatus.ok) {
        log.push(`${tf}: ${snap.dataStatus.reason}`);
        continue;
      }
      journal = settle(journal, snap.candles, params, costs, step);
      const d = snap.decision;
      if (d.kind === "signal" && !guardState(journal, now).active) {
        journal = addSignal(journal, d.signal, now);
        log.push(`${tf}: signal ${d.signal.side}`);
      }
      const last = snap.candles.at(-1);
      if (last) lastBar[tf] = last.openTime;
    } catch (err) {
      log.push(`${tf}: ${String(err)}`);
    }
  }
  let sent = [...state.sent];
  const deliver = async (key, text) => {
    if (sent.includes(key)) return;
    if (await deps.send(text)) sent.push(key);
    else log.push(`send failed: ${key}`);
  };
  await deliver("welcome", WELCOME);
  for (const e of journal) {
    const sigKey = `sig:${e.id}`;
    if (e.status === "open" && e.signal.expiresAt > now)
      await deliver(sigKey, signalText(e, state.tickSize));
    if (e.status !== "open" && sent.includes(sigKey)) await deliver(`res:${e.id}`, resultText(e));
  }
  const guard = guardState(journal, now);
  if (guard.active)
    await deliver(
      `guard:${guard.rule}:${guard.until ?? "manual"}`,
      `\u26D4\uFE0F <b>\u062A\u0648\u0642\u0641 \u0627\u0644\u062D\u0645\u0627\u064A\u0629</b>
${esc(guard.reason)}`
    );
  let lastDaily = state.lastDaily;
  const today = damascusDate(now);
  if (lastDaily !== today && new Date(now).getUTCHours() >= DAILY_HOUR_UTC) {
    const next = { ...state, journal };
    if (await deps.send(dailyReport(next, now))) lastDaily = today;
  }
  if (sent.length > MAX_SENT) sent = sent.slice(-MAX_SENT);
  return {
    state: {
      ...state,
      journal: journal.slice(-MAX_JOURNAL),
      lastBar,
      sent,
      lastDaily
    },
    log
  };
}

// server/edge.ts
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
Deno.serve(async (req) => {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "server not configured" }, 500);
  const table = `${url}/rest/v1/sama_trading_bot_state`;
  const headers = {
    apikey: key,
    authorization: `Bearer ${key}`,
    "content-type": "application/json"
  };
  const rows = await (await fetch(`${table}?id=eq.1&select=state,chat_id,cron_secret,bot_token`, { headers })).json();
  const row = rows[0];
  if (!row) return json({ error: "state row missing" }, 500);
  if (req.headers.get("x-cron-secret") !== row.cron_secret)
    return json({ error: "unauthorized" }, 401);
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || row.bot_token;
  if (!token) return json({ error: "bot token not set" }, 503);
  const send = async (text) => {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: row.chat_id,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true
        })
      });
      const body = await res.json();
      return body.ok === true;
    } catch {
      return false;
    }
  };
  const result = await runOnce(parseState(row.state), {
    fetchFn: (u, init) => fetch(u, init),
    now: () => Date.now(),
    send
  });
  await fetch(`${table}?id=eq.1`, {
    method: "PATCH",
    headers: { ...headers, prefer: "return=minimal" },
    body: JSON.stringify({
      state: result.state,
      last_log: result.log,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    })
  });
  return json({ ok: true, log: result.log });
});
