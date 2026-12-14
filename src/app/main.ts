import "./styles.css";
import { registerSW } from "virtual:pwa-register";
import type { Decision, Signal } from "../analysis/decide";
import type { Features } from "../analysis/features";
import { PARAMS_V1 } from "../analysis/params";
import { REGIME_AR } from "../analysis/regime";
import type { Costs } from "../backtest/outcome";
import type { StrategyReport } from "../backtest/report";
import { msUntilNextClose } from "../core/candles";
import { positionSize, RiskInputError } from "../core/money";
import { roundSignalLevels } from "../core/ticks";
import {
	type ContractRules,
	type FetchLike,
	fetchContractRules,
	fetchLastPrice,
} from "../data/binance";
import { GoldChart } from "./chart";
import * as fmt from "./format";
import {
	addSignal,
	JOURNAL_STORAGE_KEY,
	type JournalEntry,
	journalToCsv,
	parseJournal,
	settle,
} from "./journal";
import { loadSnapshot, refreshSnapshot, type Snapshot } from "./snapshot";

const PARAMS = PARAMS_V1;
/** Same costs as the backtest, so the journal and the backtest measure the same thing. */
const COSTS: Costs = { feeRate: 0.0005, slippage: 0.1 };
const RULES_KEY = "sama.rules.v1";
const NOTIFY_KEY = "sama.notify.v1";

const fetchFn: FetchLike = (url, init) =>
	fetch(url, { ...(init?.signal ? { signal: init.signal } : {}), cache: "no-store" });
const clock = { now: () => Date.now() };

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
	const el = document.getElementById(id);
	if (el === null) throw new Error(`missing #${id}`);
	return el as T;
};

const store = {
	get(key: string): string | null {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	},
	set(key: string, value: string): void {
		try {
			localStorage.setItem(key, value);
		} catch {
			/* storage may be unavailable (private mode): the app still works */
		}
	},
};

let snapshot: Snapshot | null = null;
let rules: ContractRules | null = null;
let journal: JournalEntry[] = parseJournal(store.get(JOURNAL_STORAGE_KEY));
let refreshing = false;
let lastAttempt = 0;
let lastNotified = "";
const chart = new GoldChart($("chart"));

{
	const cached = store.get(RULES_KEY);
	if (cached) {
		try {
			const parsed = JSON.parse(cached) as { at: number; rules: ContractRules };
			if (Date.now() - parsed.at < 86_400_000) rules = parsed.rules;
		} catch {
			/* ignore a broken cache */
		}
	}
}

function setConn(state: "loading" | "live" | "error", text: string) {
	const el = $("conn");
	el.dataset["state"] = state;
	el.textContent = text;
}

function serverNow(): number {
	return Date.now() + (snapshot?.clockOffsetMs ?? 0);
}

function levelsOf(s: Signal) {
	if (rules === null) {
		return {
			stop: fmt.price(s.stop),
			target: fmt.price(s.target),
			zone: [fmt.price(s.entryZone[0]), fmt.price(s.entryZone[1])] as [string, string],
			rounded: false,
		};
	}
	return {
		...roundSignalLevels(
			s.side,
			{ stop: s.stop, target: s.target, zone: s.entryZone },
			rules.tickSize,
		),
		rounded: true,
	};
}

const STRATEGY_AR: Record<Signal["strategy"], string> = {
	trend_pullback: "ارتداد في اتجاه قوي",
	mean_reversion: "ارتداد من حدود Bollinger",
};

function renderDecision(d: Decision) {
	const box = $("decision");
	const levels = $("levels");
	const reasons = $("reasons");
	$("regime").textContent = REGIME_AR[d.kind === "signal" ? d.signal.regime : d.regime];
	if (d.kind === "no_trade") {
		box.dataset["kind"] = "no_trade";
		$("action").textContent = "لا تداول الآن";
		$("decision-reason").textContent = d.reason;
		levels.hidden = true;
		reasons.replaceChildren();
		$("sizing").hidden = true;
		chart.setSignal(null);
		return;
	}
	const s = d.signal;
	const lv = levelsOf(s);
	box.dataset["kind"] = s.side;
	$("action").textContent = s.side === "long" ? "شراء" : "بيع";
	$("decision-reason").textContent =
		`${STRATEGY_AR[s.strategy]} · صادرة ${fmt.dateTime(s.issuedAt + 1)} · صالحة حتى ${fmt.dateTime(s.expiresAt)}`;
	const cell = (cls: string, label: string, value: string) =>
		`<div class="level ${cls}"><span>${fmt.esc(label)}</span><strong class="num">${fmt.esc(value)}</strong></div>`;
	levels.innerHTML =
		cell("", "منطقة الدخول", `${lv.zone[0]} – ${lv.zone[1]}`) +
		cell("", "العائد / المخاطرة", `1 : ${s.rr.toFixed(2)}`) +
		cell("stop", "وقف الخسارة", lv.stop) +
		cell("target", "الهدف", lv.target);
	levels.hidden = false;
	reasons.replaceChildren(
		...s.reasons.map((t) => {
			const li = document.createElement("li");
			li.textContent = t;
			return li;
		}),
	);
	$("sizing").hidden = false;
	chart.setSignal(s, { stop: lv.stop, target: lv.target });
	renderSizing();
}

function renderSizing() {
	const out = $("size-out");
	const d = snapshot?.decision;
	if (d?.kind !== "signal") return;
	if (rules === null) {
		out.textContent = "جارٍ تحميل قواعد العقد من Binance (أصغر كمية وأصغر وحدة سعر)…";
		return;
	}
	const s = d.signal;
	const lv = levelsOf(s);
	const feePct = Number($<HTMLInputElement>("fee").value);
	try {
		const res = positionSize({
			balance: $<HTMLInputElement>("balance").value || "0",
			riskFraction: $<HTMLSelectElement>("risk").value,
			side: s.side,
			entry: String(s.reference),
			stop: lv.stop,
			quantityStep: rules.stepSize,
			feeRate: String(feePct / 100),
		});
		const tooSmall = Number(res.quantity) < Number(rules.minQty);
		const belowNotional =
			rules.minNotional !== null && Number(res.notional) < Number(rules.minNotional);
		out.innerHTML = `
			<div class="levels">
				<div class="level"><span>الكمية (أونصة)</span><strong class="num">${fmt.esc(res.quantity)}</strong></div>
				<div class="level"><span>قيمة الصفقة</span><strong class="num">${fmt.esc(Number(res.notional).toFixed(2))} USDT</strong></div>
				<div class="level stop"><span>الخسارة إذا ضُرب الوقف (مع الرسوم)</span><strong class="num">${fmt.esc(Number(res.lossAtStop).toFixed(2))} USDT</strong></div>
				<div class="level"><span>أصغر خطوة كمية</span><strong class="num">${fmt.esc(rules.stepSize)}</strong></div>
			</div>
			${
				tooSmall || belowNotional
					? `<p class="loss">الرصيد صغير على هذه المخاطرة: الكمية أقل من الحد الأدنى للعقد (${fmt.esc(rules.minQty)}${rules.minNotional ? ` أو ${fmt.esc(rules.minNotional)} USDT` : ""}). لا تزد المخاطرة لتعويض ذلك.</p>`
					: ""
			}
			<p class="muted small">الحساب بأرقام عشرية دقيقة، والكمية مقربة للأسفل. الرافعة لا تغيّر الخسارة عند الوقف، بل الهامش المطلوب فقط.</p>`;
	} catch (err) {
		out.textContent =
			err instanceof RiskInputError ? `مدخلات غير صالحة: ${err.message}` : String(err);
	}
}

function describe(f: Features, i: number) {
	const v = (a: ReadonlyArray<number | null>) => a[i] ?? null;
	const rsi = v(f.rsi14);
	const adx = v(f.adx);
	const pdi = v(f.plusDI);
	const mdi = v(f.minusDI);
	const atr = v(f.atr14);
	const atrPct = v(f.atrPercentile);
	const hist = v(f.macdHist);
	const close = f.candles[i]?.close ?? null;
	const up = v(f.bbUpper);
	const lo = v(f.bbLower);
	const e21 = v(f.ema21);
	const e50 = v(f.ema50);
	const e200 = v(f.ema200);
	const h4 = f.h4Trend[i] ?? null;
	const na = "غير متاح";
	const items: [string, string, string][] = [
		[
			"RSI 14",
			rsi === null ? na : rsi.toFixed(1),
			rsi === null ? "" : rsi >= 70 ? "تشبع شراء" : rsi <= 30 ? "تشبع بيع" : "محايد",
		],
		[
			"ADX 14",
			adx === null ? na : adx.toFixed(1),
			adx === null
				? ""
				: adx >= PARAMS.adxTrend
					? "اتجاه قوي"
					: adx < PARAMS.adxRange
						? "سوق عرضي"
						: "اتجاه ضعيف",
		],
		[
			"قوة المشترين / البائعين (DI)",
			pdi === null || mdi === null ? na : `${pdi.toFixed(1)} / ${mdi.toFixed(1)}`,
			pdi === null || mdi === null ? "" : pdi > mdi ? "المشترون أقوى" : "البائعون أقوى",
		],
		[
			"ATR 14",
			atr === null ? na : fmt.price(atr),
			atrPct === null ? "" : `أعلى من ${fmt.pct(atrPct, 0)} من آخر 100 ساعة`,
		],
		[
			"MACD (الهستوغرام)",
			hist === null ? na : hist.toFixed(2),
			hist === null ? "" : hist > 0 ? "زخم صاعد" : hist < 0 ? "زخم هابط" : "محايد",
		],
		[
			"موقع السعر في Bollinger",
			close === null || up === null || lo === null || up === lo
				? na
				: fmt.pct((close - lo) / (up - lo), 0),
			close === null || up === null || lo === null
				? ""
				: close >= up
					? "عند الحد العلوي"
					: close <= lo
						? "عند الحد السفلي"
						: "داخل النطاق",
		],
		[
			"ترتيب المتوسطات",
			e21 === null || e50 === null || e200 === null
				? na
				: `${fmt.price(e21)} · ${fmt.price(e50)} · ${fmt.price(e200)}`,
			e21 === null || e50 === null || e200 === null
				? ""
				: e21 > e50 && e50 > e200
					? "صاعد مرتب"
					: e21 < e50 && e50 < e200
						? "هابط مرتب"
						: "غير مرتب",
		],
		[
			"اتجاه H4 (EMA50)",
			h4 === null ? na : h4 === "up" ? "صاعد" : h4 === "down" ? "هابط" : "مستوٍ",
			"",
		],
	];
	$("indicators").innerHTML = items
		.map(
			([k, val, hint]) =>
				`<div class="ind"><span>${fmt.esc(k)}</span><strong class="num">${fmt.esc(val)}</strong>${hint ? `<em>${fmt.esc(hint)}</em>` : ""}</div>`,
		)
		.join("");
}

function renderQuality(s: Snapshot) {
	const first = s.candles[0];
	const last = s.candles.at(-1);
	const rows: [string, string][] = [
		["عدد الشموع المغلقة", String(s.candles.length)],
		["من", first ? fmt.dateTime(first.openTime) : "—"],
		["آخر شمعة مغلقة", last ? fmt.dateTime(last.closeTime + 1) : "—"],
		["شموع مفقودة في التاريخ", String(s.quality.missingCandles)],
		["مشاكل مكتشفة", String(s.quality.issues.length)],
		["فرق ساعة الهاتف عن Binance", `${fmt.seconds(s.clockOffsetMs)} ثانية`],
		["الحكم", s.dataStatus.ok ? "سليمة" : s.dataStatus.reason],
	];
	$("quality").innerHTML = `<table><tbody>${rows
		.map(([k, v]) => `<tr><th>${fmt.esc(k)}</th><td class="num">${fmt.esc(v)}</td></tr>`)
		.join("")}</tbody></table>`;
}

const STATUS_AR: Record<JournalEntry["status"], string> = {
	open: "مفتوحة",
	win: "ربح",
	loss: "خسارة",
	expired: "منتهية",
	cancelled: "ملغاة",
};

function renderJournal() {
	const el = $("journal");
	if (journal.length === 0) {
		el.innerHTML = `<p class="muted">لا توجد إشارات مسجلة بعد. كل إشارة تظهر هنا تُحفظ في هذا المتصفح مع نتيجتها.</p>`;
		return;
	}
	const done = journal.filter((e) => e.r !== null);
	const sumR = done.reduce((a, e) => a + (e.r ?? 0), 0);
	const rows = [...journal]
		.reverse()
		.map((e) => {
			const cls = e.status === "win" ? "win" : e.status === "loss" ? "loss" : "";
			return `<tr>
				<td class="num">${fmt.esc(fmt.dateTime(e.signal.issuedAt + 1))}</td>
				<td>${e.signal.side === "long" ? "شراء" : "بيع"}</td>
				<td>${fmt.esc(STRATEGY_AR[e.signal.strategy])}</td>
				<td class="num">${fmt.esc(fmt.price(e.signal.reference))}</td>
				<td class="${cls}">${fmt.esc(STATUS_AR[e.status])}</td>
				<td class="num ${cls}">${e.r === null ? "—" : fmt.esc(fmt.r(e.r))}</td>
			</tr>`;
		})
		.join("");
	el.innerHTML = `
		<p>${journal.length} إشارة · ${done.length} مكتملة · المجموع <strong class="num">${fmt.esc(fmt.r(sumR))}</strong></p>
		<div class="scroll"><table>
			<thead><tr><th>الوقت</th><th>الاتجاه</th><th>الاستراتيجية</th><th>السعر</th><th>النتيجة</th><th>R</th></tr></thead>
			<tbody>${rows}</tbody>
		</table></div>`;
}

function maybeNotify(s: Signal) {
	const id = `${s.issuedAt}`;
	if (id === lastNotified || store.get(NOTIFY_KEY) !== "on") return;
	lastNotified = id;
	if (!("Notification" in window) || Notification.permission !== "granted") return;
	try {
		new Notification(`سما الشام: إشارة ${s.side === "long" ? "شراء" : "بيع"} على الذهب`, {
			body: `${STRATEGY_AR[s.strategy]} · السعر ${fmt.price(s.reference)}`,
			icon: "./pwa-192x192.png",
			tag: id,
		});
	} catch {
		/* some browsers only allow notifications from a service worker */
	}
}

function applySnapshot(s: Snapshot) {
	snapshot = s;
	chart.setData(s.features);
	if (s.decision.kind === "signal") {
		journal = addSignal(journal, s.decision.signal, Date.now());
		maybeNotify(s.decision.signal);
	}
	journal = settle(journal, s.candles, PARAMS, COSTS);
	store.set(JOURNAL_STORAGE_KEY, JSON.stringify(journal));
	renderDecision(s.decision);
	describe(s.features, s.candles.length - 1);
	renderQuality(s);
	renderJournal();
	$<HTMLButtonElement>("run-backtest").disabled = s.candles.length < 500;
}

function friendlyError(err: unknown): string {
	const msg = err instanceof Error ? err.message : String(err);
	if (/451/.test(msg)) return "Binance غير متاحة من موقعك الحالي.";
	if (/429|418/.test(msg)) return "تجاوزنا حد الطلبات لدى Binance، سنعيد المحاولة بعد قليل.";
	if (/Network|fetch/i.test(msg)) return "تعذّر الاتصال بـ Binance. تحقق من الإنترنت.";
	return msg;
}

function showError(err: unknown) {
	const box = $("decision");
	box.dataset["kind"] = "error";
	$("action").textContent = "لا إشارات";
	$("decision-reason").textContent = `${friendlyError(err)} لا تُصدر أي إشارة بدون بيانات سليمة.`;
	$("levels").hidden = true;
	$("reasons").replaceChildren();
	setConn("error", "غير متصل");
}

async function refresh() {
	if (refreshing) return;
	refreshing = true;
	lastAttempt = Date.now();
	try {
		const next = snapshot
			? await refreshSnapshot(snapshot, fetchFn, clock, PARAMS)
			: await loadSnapshot(fetchFn, clock, PARAMS);
		applySnapshot(next);
		setConn("live", "متصل");
	} catch (err) {
		showError(err);
	} finally {
		refreshing = false;
	}
}

async function loadRules() {
	if (rules !== null) return;
	try {
		rules = await fetchContractRules(fetchFn);
		store.set(RULES_KEY, JSON.stringify({ at: Date.now(), rules }));
		if (snapshot) renderDecision(snapshot.decision);
	} catch {
		$("size-out").textContent = "تعذّر تحميل قواعد العقد. الأسعار معروضة بخانتين عشريتين.";
	}
}

async function pollPrice() {
	if (document.visibilityState !== "visible") return;
	try {
		const p = await fetchLastPrice(fetchFn);
		$("price").textContent = fmt.price(p.price);
	} catch {
		/* the next poll retries; decisions do not depend on this price */
	}
}

function tick() {
	const now = serverNow();
	$("countdown").textContent = fmt.countdown(msUntilNextClose(now, "1h"));
	$("server-time").textContent = fmt.clock(now);
	const last = snapshot?.candles.at(-1);
	// Three seconds after each hourly close, fetch the newly closed candle.
	if (snapshot && last && now >= last.closeTime + 1 + 3_600_000 + 3_000) void refresh();
	// After a failure, retry every 30 seconds.
	if (!snapshot && Date.now() - lastAttempt > 30_000) void refresh();
}

function runBacktest() {
	if (!snapshot) return;
	const btn = $<HTMLButtonElement>("run-backtest");
	const out = $("backtest");
	btn.disabled = true;
	out.innerHTML = `<p>يجري الاختبار على ${snapshot.candles.length} شمعة…</p><div class="progress"><div></div></div>`;
	const worker = new Worker(new URL("./backtest.worker.ts", import.meta.url), { type: "module" });
	worker.onmessage = (
		ev: MessageEvent<{ ok: true; report: StrategyReport } | { ok: false; error: string }>,
	) => {
		worker.terminate();
		btn.disabled = false;
		if (ev.data.ok) renderReport(ev.data.report);
		else out.textContent = `فشل الاختبار: ${ev.data.error}`;
	};
	worker.onerror = (e) => {
		worker.terminate();
		btn.disabled = false;
		out.textContent = `فشل الاختبار: ${e.message}`;
	};
	worker.postMessage({ candles: snapshot.candles, params: PARAMS, costs: COSTS });
}

function renderReport(rep: StrategyReport) {
	const parts: [string, StrategyReport["train"]][] = [
		["التدريب (60%)", rep.train],
		["التحقق (20%)", rep.validation],
		["الاختبار النهائي (20%)", rep.test],
	];
	const c = snapshot?.candles ?? [];
	const span = (p: StrategyReport["train"]) => {
		const a = c[p.range.fromIndex];
		const b = c[p.range.toIndex];
		return a && b ? `${fmt.shortDate(a.openTime)} – ${fmt.shortDate(b.closeTime)}` : "";
	};
	const rows = parts
		.map(([name, p]) => {
			const s = p.stats;
			return `<tr>
				<td>${fmt.esc(name)}<br><span class="muted small"><span class="num">${fmt.esc(span(p))}</span></span></td>
				<td class="num">${s.trades}</td>
				<td class="num">${fmt.esc(fmt.pct(s.winRate))}<br><span class="muted small">${fmt.esc(`${fmt.pct(s.winRateCI[0], 0)}–${fmt.pct(s.winRateCI[1], 0)}`)}</span></td>
				<td class="num ${s.expectancyR > 0 ? "win" : "loss"}">${fmt.esc(fmt.r(s.expectancyR))}</td>
				<td class="num">${Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "∞"}</td>
			</tr>`;
		})
		.join("");
	$("backtest").innerHTML = `
		<div class="verdict ${rep.accepted ? "ok" : "no"}">${
			rep.accepted
				? "القواعد اجتازت كل شروط الدستور على هذا التاريخ. الخطوة التالية: 8 أسابيع Paper Trading."
				: "القواعد لم تجتز شروط الدستور بعد. لا تعتمد عليها بمال حقيقي."
		}</div>
		<ul class="checks">${rep.checks
			.map(
				(k) =>
					`<li class="${k.passed ? "pass" : "fail"}"><span class="mark">${k.passed ? "✓" : "✗"}</span><span><strong>${fmt.escNums(k.name)}</strong><br><span class="muted">${fmt.escNums(k.detail)}</span></span></li>`,
			)
			.join("")}</ul>
		<div class="scroll"><table class="parts">
			<thead><tr><th>الجزء</th><th>صفقات</th><th>نجاح (95%)</th><th>التوقع</th><th>PF</th></tr></thead>
			<tbody>${rows}</tbody>
		</table></div>
		<p class="muted small">التكاليف: رسوم ${fmt.esc(fmt.pct(COSTS.feeRate, 2))} لكل طرف وانزلاق ${COSTS.slippage} دولار. التراجع محسوب بمخاطرة 0.5% لكل صفقة. إصدار القواعد ${fmt.esc(rep.paramsVersion)}.</p>`;
}

// ---- wiring ----
$("version").textContent = PARAMS.version;
for (const id of ["balance", "risk", "fee"]) $(id).addEventListener("input", renderSizing);
$("size-form").addEventListener("submit", (e) => e.preventDefault());
$("run-backtest").addEventListener("click", runBacktest);
$("copy-journal").addEventListener("click", async () => {
	const btn = $<HTMLButtonElement>("copy-journal");
	try {
		await navigator.clipboard.writeText(journalToCsv(journal));
		btn.textContent = "تم النسخ";
	} catch {
		btn.textContent = "تعذّر النسخ";
	}
	setTimeout(() => {
		btn.textContent = "نسخ CSV";
	}, 2000);
});
$("notify").addEventListener("click", async () => {
	const btn = $<HTMLButtonElement>("notify");
	if (!("Notification" in window)) {
		btn.textContent = "المتصفح لا يدعم التنبيهات";
		return;
	}
	const perm = await Notification.requestPermission();
	store.set(NOTIFY_KEY, perm === "granted" ? "on" : "off");
	btn.textContent = perm === "granted" ? "التنبيهات مفعّلة" : "لم يُسمح بالتنبيهات";
});
if (store.get(NOTIFY_KEY) === "on") $("notify").textContent = "التنبيهات مفعّلة";
document.addEventListener("visibilitychange", () => {
	if (document.visibilityState === "visible") {
		void pollPrice();
		tick();
	}
});

renderJournal();
void refresh();
void loadRules();
void pollPrice();
setInterval(tick, 1000);
setInterval(pollPrice, 3000);
registerSW({ immediate: true });
