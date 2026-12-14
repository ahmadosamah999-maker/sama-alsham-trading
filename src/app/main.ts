import "./styles.css";
import { registerSW } from "virtual:pwa-register";
import { checklistAt } from "../analysis/checklist";
import type { Decision, Signal } from "../analysis/decide";
import type { Features } from "../analysis/features";
import { blockingEvent, calendarExpired, upcomingEvents } from "../analysis/news";
import { PARAMS_V1, STRATEGY_STATUS } from "../analysis/params";
import { REGIME_AR } from "../analysis/regime";
import type { StrategyReport } from "../backtest/report";
import { msUntilNextClose } from "../core/candles";
import { RiskInputError } from "../core/money";
import { roundSignalLevels } from "../core/ticks";
import { type Candle, INTERVALS, TIMEFRAMES, type Timeframe } from "../core/types";
import {
	type ContractRules,
	type FetchLike,
	fetchContractRules,
	fetchLastPrice,
} from "../data/binance";
import { DIMENSION_AR, learn, MIN_SAMPLES, type Outcome } from "../learning/patterns";
import { CONFIDENCE, MIN_TEST_TRADES, type NextCandleResult } from "../ml/next-candle";
import type { WorkerRequest, WorkerResponse } from "./backtest.worker";
import { GoldChart } from "./chart";
import {
	FEED_URL,
	type Feed,
	type FeedSignal,
	feedHealth,
	feedTimeframe,
	parseFeed,
	summarize,
} from "./feed";
import * as fmt from "./format";
import {
	addSignal,
	JOURNAL_STORAGE_KEY,
	type JournalEntry,
	journalToCsv,
	parseJournal,
	settle,
	signalStep,
} from "./journal";
import {
	costsFor,
	offsetIsStale,
	PLATFORM_STORAGE_KEY,
	type Platform,
	parsePlatform,
	sizeFor,
	toPlatformPrice,
} from "./platform";
import { GUARD, type GuardState, guardState, guardStats } from "./risk-guard";
import { FULL_HISTORY, loadSnapshot, refreshSnapshot, type Snapshot } from "./snapshot";
import {
	detectChatId,
	isValidChatId,
	isValidToken,
	markSent,
	parseTelegram,
	resultMessage,
	sendText,
	signalMessage,
	TELEGRAM_STORAGE_KEY,
	type TelegramSettings,
} from "./telegram";

const PARAMS = PARAMS_V1;
const RULES_KEY = "sama.rules.v1";
const NOTIFY_KEY = "sama.notify.v1";
const TF_KEY = "sama.timeframe.v1";
const RESUME_KEY = "sama.resume.v1";

const TF_AR: Record<Timeframe, string> = {
	"1m": "دقيقة",
	"5m": "5 دقائق",
	"10m": "10 دقائق",
	"15m": "15 دقيقة",
	"1h": "ساعة",
};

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

// ---------------- state ----------------
const savedTf = store.get(TF_KEY);
let timeframe: Timeframe = TIMEFRAMES.find((t) => t === savedTf) ?? "1h";
let snapshot: Snapshot | null = null;
let rules: ContractRules | null = null;
let platform: Platform = parsePlatform(store.get(PLATFORM_STORAGE_KEY));
let journal: JournalEntry[] = parseJournal(store.get(JOURNAL_STORAGE_KEY));
let telegram: TelegramSettings = parseTelegram(store.get(TELEGRAM_STORAGE_KEY));
let resumedAt = Number(store.get(RESUME_KEY) ?? "0") || 0;
let guard: GuardState = { active: false };
/** Candles of the last backtest (may be the full history, not the live snapshot). */
let backtestCandles: ReadonlyArray<Candle> = [];
let model: NextCandleResult | null = null;
let livePrice: number | null = null;
let refreshing = false;
let lastAttempt = 0;
let lastNotified = "";
/** Incremented on every timeframe switch; answers for an older value are ignored. */
let generation = 0;
const chart = new GoldChart($("chart"));
const worker = new Worker(new URL("./backtest.worker.ts", import.meta.url), { type: "module" });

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

const costs = () => costsFor(platform);
const stepMs = () => INTERVALS[timeframe];
const serverNow = () => Date.now() + (snapshot?.clockOffsetMs ?? 0);

function setConn(state: "loading" | "live" | "error", text: string) {
	const el = $("conn");
	el.dataset["state"] = state;
	el.textContent = text;
}

// ---------------- navigation ----------------
const VIEWS = ["home", "chart", "tests", "journal", "settings"] as const;
function showView() {
	const name = location.hash.slice(1);
	const view = VIEWS.find((v) => v === name) ?? "home";
	for (const el of document.querySelectorAll<HTMLElement>("[data-view]")) {
		el.hidden = el.dataset["view"] !== view;
	}
	for (const a of document.querySelectorAll<HTMLElement>("[data-tab]")) {
		if (a.dataset["tab"] === view) a.setAttribute("aria-current", "page");
		else a.removeAttribute("aria-current");
	}
	// The chart was hidden; redraw it once it has its real size.
	const s = snapshot;
	if (view === "chart" && s) requestAnimationFrame(() => chart.setData(s.features));
	window.scrollTo({ top: 0 });
}

function markTimeframe() {
	for (const b of document.querySelectorAll<HTMLButtonElement>("[data-tf]")) {
		b.setAttribute("aria-pressed", String(b.dataset["tf"] === timeframe));
	}
	$("tf-label").textContent = TF_AR[timeframe];
}

// ---------------- decision ----------------
const STRATEGY_AR: Record<Signal["strategy"], string> = {
	trend_pullback: "ارتداد في اتجاه قوي",
	mean_reversion: "ارتداد من حدود Bollinger",
};

function levelsOf(s: Signal) {
	if (rules === null) {
		return {
			stop: fmt.price(s.stop),
			target: fmt.price(s.target),
			zone: [fmt.price(s.entryZone[0]), fmt.price(s.entryZone[1])] as [string, string],
		};
	}
	return roundSignalLevels(
		s.side,
		{ stop: s.stop, target: s.target, zone: s.entryZone },
		rules.tickSize,
	);
}

function renderDecision(d: Decision) {
	const box = $("decision");
	const levels = $("levels");
	const reasons = $("reasons");
	const note = $("mt4-note");
	const experimental = $("experimental");
	experimental.textContent = STRATEGY_STATUS.warning;
	experimental.hidden = !(d.kind === "signal" && !guard.active && !STRATEGY_STATUS.accepted);
	$("regime").textContent = REGIME_AR[d.kind === "signal" ? d.signal.regime : d.regime];
	if (d.kind === "signal" && guard.active) {
		box.dataset["kind"] = "paused";
		$("action").textContent = "متوقف للحماية";
		$("decision-reason").textContent =
			`ظهرت إشارة ${d.signal.side === "long" ? "شراء" : "بيع"}، لكن الإشارات متوقفة: ${guard.reason}`;
		levels.hidden = true;
		note.hidden = true;
		reasons.replaceChildren();
		$("sizing").hidden = true;
		chart.setSignal(null);
		return;
	}
	if (d.kind === "no_trade") {
		box.dataset["kind"] = "no_trade";
		$("action").textContent = "لا تداول الآن";
		$("decision-reason").textContent = d.reason;
		levels.hidden = true;
		note.hidden = true;
		reasons.replaceChildren();
		$("sizing").hidden = true;
		chart.setSignal(null);
		return;
	}
	const s = d.signal;
	const lv = levelsOf(s);
	const useMt4 = platform.kind === "mt4" && !offsetIsStale(platform, Date.now());
	const show = (v: string) => (useMt4 ? toPlatformPrice(platform, Number(v)) : v);
	box.dataset["kind"] = s.side;
	$("action").textContent = s.side === "long" ? "شراء" : "بيع";
	$("decision-reason").textContent =
		`${STRATEGY_AR[s.strategy]} · صادرة ${fmt.dateTime(s.issuedAt + 1)} · صالحة حتى ${fmt.dateTime(s.expiresAt)}`;
	const cell = (cls: string, label: string, value: string) =>
		`<div class="level ${cls}"><span>${fmt.esc(label)}</span><strong class="num">${fmt.esc(value)}</strong></div>`;
	levels.innerHTML =
		cell("", "منطقة الدخول", `${show(lv.zone[0])} – ${show(lv.zone[1])}`) +
		cell("", "العائد / المخاطرة", `1 : ${s.rr.toFixed(2)}`) +
		cell("stop", "وقف الخسارة", show(lv.stop)) +
		cell("target", "الهدف", show(lv.target));
	levels.hidden = false;
	if (platform.kind === "mt4") {
		note.hidden = false;
		note.textContent = useMt4
			? `المستويات معدّلة إلى سعر وسيطك في MT4 (فرق ${platform.offset >= 0 ? "+" : ""}${platform.offset.toFixed(2)}).`
			: "المستويات بأسعار Binance لأن مطابقة سعر MT4 غير مضبوطة أو قديمة. اضبطها من الإعدادات.";
	} else {
		note.hidden = true;
	}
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
	if (platform.kind === "binance" && rules === null) {
		out.textContent = "جارٍ تحميل قواعد العقد من Binance…";
		return;
	}
	const s = d.signal;
	const lv = levelsOf(s);
	try {
		const r = sizeFor(platform, {
			balance: $<HTMLInputElement>("balance").value || "0",
			riskFraction: $<HTMLSelectElement>("risk").value,
			side: s.side,
			entry: s.reference,
			stop: Number(lv.stop),
			binanceStep: rules?.stepSize ?? "0.001",
		});
		const qty =
			r.lots !== null
				? `<div class="level"><span>حجم اللوت في MT4</span><strong class="num">${fmt.esc(r.lots)}</strong></div>`
				: `<div class="level"><span>الكمية (أونصة)</span><strong class="num">${fmt.esc(r.quantity)}</strong></div>`;
		const zero = Number(r.quantity) === 0;
		out.innerHTML = `
			<div class="levels">
				${qty}
				<div class="level"><span>قيمة الصفقة</span><strong class="num">${fmt.esc(Number(r.notional).toFixed(2))} USD</strong></div>
				<div class="level stop"><span>الخسارة إذا ضُرب الوقف (مع التكاليف)</span><strong class="num">${fmt.esc(Number(r.lossAtStop).toFixed(2))} USD</strong></div>
				<div class="level"><span>المسافة إلى الوقف</span><strong class="num">${fmt.esc(Math.abs(s.reference - Number(lv.stop)).toFixed(2))} USD</strong></div>
			</div>
			${zero ? `<p class="loss">الرصيد صغير على هذه المخاطرة: أصغر حجم ممكن (0.01 لوت) يخاطر بأكثر من المسموح. لا تزد المخاطرة لتعويض ذلك.</p>` : ""}
			<p class="muted small">الحساب بأرقام عشرية دقيقة والحجم مقرّب للأسفل. ${
				platform.kind === "mt4"
					? "افترضنا أن اللوت 100 أونصة؛ تحقق من مواصفات العقد عند وسيطك."
					: "الرافعة لا تغيّر الخسارة عند الوقف."
			}</p>`;
	} catch (err) {
		out.textContent =
			err instanceof RiskInputError ? `مدخلات غير صالحة: ${err.message}` : String(err);
	}
}

// ---------------- checklist ----------------
function renderChecklist(f: Features, i: number) {
	const el = $("checklist");
	const bar = f.candles[i];
	const c = checklistAt(f, i, PARAMS, {
		event: bar ? blockingEvent(bar.closeTime + 1, f.stepMs) : null,
	});
	if (c === null) {
		el.innerHTML = `<p class="muted">المؤشرات لم تكتمل بعد على هذا الفريم.</p>`;
		return;
	}
	el.innerHTML = c.groups
		.map(
			(g) =>
				`<h3>${fmt.esc(g.title)}</h3><ul>${g.items
					.map(
						(x) =>
							`<li class="${x.ok ? "ok" : "no"}"><span class="mark">${x.ok ? "✓" : "✗"}</span><span>${fmt.escNums(x.label)}<small>${fmt.escNums(x.detail)}</small></span></li>`,
					)
					.join("")}</ul>`,
		)
		.join("");
}

// ---------------- news and lessons ----------------
function renderEvents() {
	const now = Date.now();
	const list = upcomingEvents(now, 7);
	const el = $("events");
	if (calendarExpired(now)) {
		el.innerHTML = `<p class="loss">انتهى تقويم الأخبار المدمج. يجب تحديثه بمواعيد السنة الجديدة.</p>`;
		return;
	}
	el.innerHTML = list.length
		? `<ul class="events">${list
				.map(
					(e) =>
						`<li><strong>${fmt.esc(e.title)}</strong><span class="num muted">${fmt.esc(fmt.dateTime(e.at))}</span></li>`,
				)
				.join(
					"",
				)}</ul><p class="muted small">لا إشارات قبل الخبر بـ 30 دقيقة وحتى ساعة بعده. المواعيد من الاحتياطي الفيدرالي ومكتب إحصاءات العمل الأمريكي.</p>`
		: `<p class="muted">لا أخبار قوية خلال الأيام السبعة القادمة.</p>`;
}

const VERDICT_AR = {
	too_few: "عينة قليلة",
	losing: "نمط خاسر مؤكد",
	weak: "ضعيف (قد يكون صدفة)",
	fine: "جيد",
} as const;

function renderLessons(outcomes: ReadonlyArray<Outcome>, elId: string) {
	const el = $(elId);
	if (outcomes.length === 0) {
		el.innerHTML = `<p class="muted">لا توجد نتائج كافية بعد. يحتاج كل استنتاج ${MIN_SAMPLES} نتيجة على الأقل.</p>`;
		return;
	}
	const l = learn(outcomes);
	const rows = l.groups
		.map((g) => {
			const cls = g.verdict === "losing" ? "loss" : g.verdict === "fine" ? "win" : "muted";
			return `<tr><td>${fmt.esc(DIMENSION_AR[g.dimension])}</td><td>${fmt.esc(g.label)}</td><td class="num">${g.n}</td><td class="num">${fmt.esc(fmt.pct(g.winRateEstimate))}</td><td class="num ${g.meanR > 0 ? "win" : "loss"}">${fmt.esc(fmt.r(g.meanR))}</td><td class="${cls}">${fmt.esc(VERDICT_AR[g.verdict])}</td></tr>`;
		})
		.join("");
	el.innerHTML = `
		${l.suggestions.length ? l.suggestions.map((s) => `<p class="guard-on">${fmt.escNums(s.text)}</p>`).join("") : `<p class="muted">لا يوجد نمط خسارة مؤكد حتى الآن.</p>`}
		<div class="scroll"><table>
			<thead><tr><th>التقسيم</th><th>الحالة</th><th>عدد</th><th>نجاح (تقدير)</th><th>المتوسط</th><th>الحكم</th></tr></thead>
			<tbody>${rows}</tbody>
		</table></div>
		<p class="muted small">"نجاح (تقدير)" تقدير بايزي يأخذ حجم العينة في الحساب. "نمط خاسر مؤكد" يعني أن نطاق الثقة 95% للمتوسط كله تحت الصفر.</p>`;
}

function journalOutcomes(): Outcome[] {
	return journal
		.filter(
			(e) => e.r !== null && (e.status === "win" || e.status === "loss" || e.status === "expired"),
		)
		.map((e) => ({ signal: e.signal, r: e.r as number }));
}

// ---------------- next candle ----------------
function renderNext() {
	const el = $("next");
	const ev = $("model-eval");
	if (model === null) {
		el.innerHTML = `<p class="muted">يتدرب النموذج على تاريخ هذا الفريم…</p>`;
		ev.innerHTML = `<p class="muted">جارٍ التدريب…</p>`;
		return;
	}
	const e = model.evaluation;
	const unit = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
	ev.innerHTML = `
		<div class="verdict ${e.accepted ? "ok" : "no"}">${
			e.accepted
				? "النموذج أثبت تفوقاً بعد التكاليف على بيانات لم يرها."
				: "النموذج لم يثبت تفوقاً بعد التكاليف. لذلك لا يُعرض توقعه."
		}</div>
		<table><tbody>
			<tr><th>بيانات التدريب / الاختبار</th><td class="num">${e.trainRows} / ${e.testRows}</td></tr>
			<tr><th>دقة الاتجاه على بيانات لم يرها</th><td class="num">${fmt.pct(e.accuracy)} (${fmt.pct(e.accuracyCI[0], 0)}–${fmt.pct(e.accuracyCI[1], 0)})</td></tr>
			<tr><th>دقة التخمين الأبسط</th><td class="num">${fmt.pct(e.baseline)}</td></tr>
			<tr><th>صفقات واثقة (${Math.round(CONFIDENCE * 100)}%+)</th><td class="num">${e.trades} (المطلوب ${MIN_TEST_TRADES})</td></tr>
			<tr><th>نجاحها بعد التكاليف</th><td class="num">${fmt.pct(e.tradeWinRate)}</td></tr>
			<tr><th>متوسط الربح لكل صفقة</th><td class="num ${e.meanNet > 0 ? "win" : "loss"}">${unit(e.meanNet)} $</td></tr>
			<tr><th>نطاق الثقة 95%</th><td class="num">${Number.isFinite(e.meanNetCI[0]) ? `${unit(e.meanNetCI[0])} … ${unit(e.meanNetCI[1])} $` : "غير متاح"}</td></tr>
			<tr><th>تكلفة الصفقة الواحدة</th><td class="num">${e.costPerTrade.toFixed(2)} $</td></tr>
		</tbody></table>
		<p class="muted small">النتائج لكل أونصة. الإصدار ${fmt.esc(model.model.version)}. يُعاد التدريب عند كل شمعة جديدة.</p>`;

	if (!e.accepted || model.pUp === null) {
		el.innerHTML = `
			<p class="dir">لا توقع</p>
			<p>النموذج لم يثبت أنه يربح بعد التكاليف على فريم ${fmt.esc(TF_AR[timeframe])}، فلا نعرض تخميناً قد يخسرك.</p>
			<p class="muted small">دقته على بيانات لم يرها <span class="num">${fmt.pct(e.accuracy)}</span>. التفاصيل في قسم الاختبار.</p>`;
		return;
	}
	const p = model.pUp;
	const confident = p >= CONFIDENCE || p <= 1 - CONFIDENCE;
	const up = p >= 0.5;
	el.innerHTML = `
		<p class="dir ${up ? "up" : "down"}">${up ? "صعود" : "هبوط"} <span class="num">${fmt.pct(up ? p : 1 - p)}</span></p>
		<div class="bar"><div style="width:${(p * 100).toFixed(1)}%"></div></div>
		<p>${confident ? "ثقة كافية للتداول وفق شروط النموذج." : "ثقة أقل من الحد المطلوب: لا تداول على هذه الشمعة."}</p>
		<p class="muted small">احتمال تقديري من نموذج مُختبر، وليس يقيناً.</p>`;
}

function requestModel() {
	if (!snapshot || snapshot.candles.length < 400) return;
	model = null;
	renderNext();
	worker.postMessage({
		id: generation,
		type: "model",
		candles: [...snapshot.candles],
		params: PARAMS,
		costs: costs(),
		stepMs: stepMs(),
	} satisfies WorkerRequest);
}

// ---------------- indicators, quality, journal ----------------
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
			atrPct === null ? "" : `أعلى من ${fmt.pct(atrPct, 0)} من آخر 100 شمعة`,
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
			"اتجاه الإطار الأكبر",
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
		["الفريم", TF_AR[s.timeframe]],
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

function tfOfStep(step: number): string {
	const tf = TIMEFRAMES.find((t) => INTERVALS[t] === step);
	return tf ? TF_AR[tf] : `${step / 60_000} د`;
}

function renderJournal() {
	const el = $("journal");
	if (journal.length === 0) {
		el.innerHTML = `<p class="muted">لا توجد إشارات مسجلة بعد. كل إشارة تظهر تُحفظ هنا مع نتيجتها، على كل الفريمات.</p>`;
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
				<td>${fmt.esc(tfOfStep(signalStep(e.signal)))}</td>
				<td>${e.signal.side === "long" ? "شراء" : "بيع"}</td>
				<td class="num">${fmt.esc(fmt.price(e.signal.reference))}</td>
				<td class="${cls}">${fmt.esc(STATUS_AR[e.status])}</td>
				<td class="num ${cls}">${e.r === null ? "—" : fmt.esc(fmt.r(e.r))}</td>
			</tr>`;
		})
		.join("");
	el.innerHTML = `
		<p>${journal.length} إشارة · ${done.length} مكتملة · المجموع <strong class="num">${fmt.esc(fmt.r(sumR))}</strong></p>
		<div class="scroll"><table>
			<thead><tr><th>الوقت</th><th>الفريم</th><th>الاتجاه</th><th>السعر</th><th>النتيجة</th><th>R</th></tr></thead>
			<tbody>${rows}</tbody>
		</table></div>
		<p class="muted small">النتائج بأسعار Binance وبتكاليف منصتك المختارة في الإعدادات.</p>`;
}

function maybeNotify(s: Signal) {
	const id = `${s.issuedAt}:${signalStep(s)}`;
	if (id === lastNotified || store.get(NOTIFY_KEY) !== "on") return;
	lastNotified = id;
	if (!("Notification" in window) || Notification.permission !== "granted") return;
	try {
		new Notification(`سما الشام: ${s.side === "long" ? "شراء" : "بيع"} ذهب · ${TF_AR[timeframe]}`, {
			body: `${STRATEGY_AR[s.strategy]} · السعر ${toPlatformPrice(platform, s.reference)}`,
			icon: "./pwa-192x192.png",
			tag: id,
		});
	} catch {
		/* some browsers only allow notifications from a service worker */
	}
}

// ---------------- protection ----------------
function renderGuard() {
	const st = guardStats(journal, Date.now());
	const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`;
	const rows: [string, string, string][] = [
		["اليوم", pct(st.todayPct), `الحد −${GUARD.dailyLossLimit * 100}%`],
		["هذا الأسبوع", pct(st.weekPct), `الحد −${GUARD.weeklyLossLimit * 100}%`],
		[
			"التراجع من القمة",
			`${(st.drawdownPct * 100).toFixed(2)}%`,
			`الحد ${GUARD.maxDrawdown * 100}%`,
		],
		["خسائر متتالية", String(st.lossStreak), `الحد ${GUARD.lossStreak}`],
	];
	$("guard").innerHTML = `
		${guard.active ? `<div class="guard-on">${fmt.escNums(guard.reason)}${guard.until ? `<br><span class="small">تعود الإشارات: <span class="num">${fmt.esc(fmt.dateTime(guard.until))}</span></span>` : ""}</div>` : `<p class="win">الحماية تعمل، ولا يوجد أي حد متجاوز.</p>`}
		<table><tbody>${rows
			.map(
				([k, v, lim]) =>
					`<tr><th>${fmt.esc(k)}</th><td class="num">${fmt.esc(v)}</td><td class="muted small">${fmt.esc(lim)}</td></tr>`,
			)
			.join("")}</tbody></table>
		<p class="muted small">محسوبة من نتائج الإشارات في السجل، على حساب افتراضي يخاطر بـ 0.5% في كل إشارة.</p>`;
	$("resume").hidden = !(guard.active && guard.rule === "drawdown");
}

const sendFn = (url: string, init?: RequestInit) => fetch(url, { ...init, cache: "no-store" });

async function telegramSignal(sig: Signal, id: string) {
	if (!telegram.enabled || telegram.sent.includes(id)) return;
	telegram = markSent(telegram, id);
	store.set(TELEGRAM_STORAGE_KEY, JSON.stringify(telegram));
	const lv = levelsOf(sig);
	const useMt4 = platform.kind === "mt4" && !offsetIsStale(platform, Date.now());
	const show = (v: string) => (useMt4 ? toPlatformPrice(platform, Number(v)) : v);
	const r = await sendText(
		sendFn,
		telegram,
		signalMessage({
			signal: sig,
			timeframe: TF_AR[timeframe],
			strategy: STRATEGY_AR[sig.strategy],
			zone: [show(lv.zone[0]), show(lv.zone[1])],
			stop: show(lv.stop),
			target: show(lv.target),
			platform: useMt4 ? "معدّلة إلى سعر وسيطك في MT4" : "أسعار Binance",
			issued: fmt.dateTime(sig.issuedAt + 1),
			expires: fmt.dateTime(sig.expiresAt),
		}),
	);
	if (!r.ok) $("tg-out").textContent = `تعذّر إرسال الإشارة إلى Telegram: ${r.error}`;
}

async function telegramResults(before: ReadonlyArray<JournalEntry>) {
	if (!telegram.enabled) return;
	const was = new Map(before.map((e) => [e.id, e.status]));
	for (const e of journal) {
		if (was.get(e.id) !== "open" || e.status === "open" || e.status === "cancelled" || e.r === null)
			continue;
		const key = `result:${e.id}`;
		if (telegram.sent.includes(key)) continue;
		telegram = markSent(telegram, key);
		store.set(TELEGRAM_STORAGE_KEY, JSON.stringify(telegram));
		await sendText(
			sendFn,
			telegram,
			resultMessage({
				side: e.signal.side,
				timeframe: tfOfStep(signalStep(e.signal)),
				status: STATUS_AR[e.status],
				r: e.r,
			}),
		);
	}
}

// ---------------- server feed ----------------
const SRV_TFS = [
	["5m", "5 دقائق"],
	["15m", "15 دقيقة"],
	["1h", "ساعة"],
] as const;
const SRV_STATUS: Record<FeedSignal["status"], string> = {
	open: "مفتوحة",
	win: "ربح",
	loss: "خسارة",
	expired: "انتهت",
	cancelled: "أُلغيت",
};

async function loadFeed() {
	const health = $("srv-health");
	let feed: Feed | null = null;
	try {
		const res = await fetch(FEED_URL, { cache: "no-store" });
		feed = parseFeed(await res.json());
	} catch {
		feed = null;
	}
	if (feed === null) {
		health.textContent = "تعذّر الاتصال";
		health.dataset["state"] = "bad";
		return;
	}
	const h = feedHealth(feed, Date.now());
	health.textContent = h.ok
		? `يعمل · قبل ${Math.round(h.ageMs / 1000)} ث`
		: `متوقف منذ ${Math.round(h.ageMs / 60_000)} د`;
	health.dataset["state"] = h.ok ? "ok" : "bad";
	$("srv-decisions").innerHTML = SRV_TFS.map(([tf, label]) => {
		const d = feed.decisions[tf];
		if (!d)
			return `<div class="row"><span class="tf">${label}</span><span class="muted">لم يُحلَّل بعد</span></div>`;
		const icon = d.kind === "signal" ? "🟢" : d.kind === "bad_data" ? "⚠️" : "⏳";
		return `<div class="row" data-kind="${d.kind}"><span class="tf">${icon} ${label}</span><span>${fmt.escNums(d.reason)}</span></div>`;
	}).join("");
	const s = summarize(feed.journal);
	$("srv-summary").innerHTML = s.signals
		? fmt.escNums(
				`إشارات الخادم: ${s.signals} · مغلقة: ${s.closed} · رابحة: ${s.wins} · المجموع ${fmt.r(s.totalR)}`,
			)
		: "لم يرسل الخادم أي إشارة بعد. يرسل فقط حين تجتمع كل الشروط.";
	const rows = [...feed.journal]
		.reverse()
		.slice(0, 10)
		.map(
			(x) =>
				`<tr><td class="num">${fmt.esc(fmt.stamp(x.issuedAt + 1))}</td><td>${fmt.esc(feedTimeframe(x))}</td><td class="${x.side === "long" ? "win" : "loss"}">${x.side === "long" ? "شراء" : "بيع"}</td><td>${SRV_STATUS[x.status]}</td><td class="num ${(x.r ?? 0) > 0 ? "win" : (x.r ?? 0) < 0 ? "loss" : ""}">${x.r === null ? "—" : fmt.esc(fmt.r(x.r))}</td></tr>`,
		)
		.join("");
	$("srv-signals").innerHTML = rows
		? `<div class="scroll"><table><thead><tr><th>الوقت</th><th>فريم</th><th>اتجاه</th><th>الحالة</th><th>R</th></tr></thead><tbody>${rows}</tbody></table></div>`
		: "";
}

// ---------------- loading ----------------
function applySnapshot(s: Snapshot) {
	const tfChanged = snapshot?.timeframe !== s.timeframe;
	const newCandle = snapshot?.candles.at(-1)?.openTime !== s.candles.at(-1)?.openTime;
	snapshot = s;
	chart.setData(s.features);
	const before = journal;
	journal = settle(journal, s.candles, PARAMS, costs(), stepMs());
	guard = guardState(journal, Date.now(), resumedAt);
	if (s.decision.kind === "signal" && !guard.active) {
		const sig = s.decision.signal;
		const sizeBefore = journal.length;
		journal = addSignal(journal, sig, Date.now());
		maybeNotify(sig);
		if (journal.length > sizeBefore)
			void telegramSignal(sig, journal.at(-1)?.id ?? String(sig.issuedAt));
	}
	store.set(JOURNAL_STORAGE_KEY, JSON.stringify(journal));
	void telegramResults(before);
	renderGuard();
	renderEvents();
	renderLessons(journalOutcomes(), "live-lessons");
	const last = s.candles.length - 1;
	renderDecision(s.decision);
	renderChecklist(s.features, last);
	describe(s.features, last);
	renderQuality(s);
	renderJournal();
	$<HTMLButtonElement>("run-backtest").disabled = s.candles.length < 500;
	if (tfChanged || newCandle) requestModel();
}

function friendlyError(err: unknown): string {
	const msg = err instanceof Error ? err.message : String(err);
	if (/451/.test(msg)) return "Binance غير متاحة من موقعك الحالي.";
	if (/429|418/.test(msg)) return "تجاوزنا حد الطلبات لدى Binance، سنعيد المحاولة بعد قليل.";
	if (/Network|fetch/i.test(msg)) return "تعذّر الاتصال بـ Binance. تحقق من الإنترنت.";
	return msg;
}

function showError(err: unknown) {
	$("decision").dataset["kind"] = "error";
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
	const gen = generation;
	try {
		const next =
			snapshot && snapshot.timeframe === timeframe
				? await refreshSnapshot(snapshot, fetchFn, clock, PARAMS)
				: await loadSnapshot(fetchFn, clock, PARAMS, timeframe);
		if (gen === generation) {
			applySnapshot(next);
			setConn("live", "متصل");
		}
	} catch (err) {
		if (gen === generation) showError(err);
	} finally {
		refreshing = false;
		// The timeframe changed while loading: load the new one now.
		if (gen !== generation) void refresh();
	}
}

function switchTimeframe(tf: Timeframe) {
	if (tf === timeframe) return;
	timeframe = tf;
	store.set(TF_KEY, tf);
	generation++;
	snapshot = null;
	model = null;
	markTimeframe();
	$("decision").dataset["kind"] = "loading";
	$("action").textContent = "جارٍ التحليل…";
	$("decision-reason").textContent = `تحميل شموع ${TF_AR[tf]} من Binance…`;
	$("levels").hidden = true;
	$("mt4-note").hidden = true;
	$("reasons").replaceChildren();
	$("sizing").hidden = true;
	$("checklist").replaceChildren();
	$("backtest").replaceChildren();
	$<HTMLButtonElement>("run-backtest").disabled = true;
	renderNext();
	setConn("loading", "جارٍ التحميل…");
	void refresh();
}

async function loadRules() {
	if (rules !== null) return;
	try {
		rules = await fetchContractRules(fetchFn);
		store.set(RULES_KEY, JSON.stringify({ at: Date.now(), rules }));
		if (snapshot) renderDecision(snapshot.decision);
	} catch {
		/* levels are then shown with two decimals */
	}
}

async function pollPrice() {
	if (document.visibilityState !== "visible") return;
	try {
		const p = await fetchLastPrice(fetchFn);
		livePrice = p.price;
		$("price").textContent = toPlatformPrice(platform, p.price);
		$<HTMLInputElement>("bin-now").value = fmt.price(p.price);
	} catch {
		/* the next poll retries; decisions do not depend on this price */
	}
}

function tick() {
	const now = serverNow();
	const step = stepMs();
	$("countdown").textContent = fmt.countdown(msUntilNextClose(now, timeframe));
	$("server-time").textContent = fmt.clock(now);
	const last = snapshot?.candles.at(-1);
	// Three seconds after each close, fetch the newly closed candle.
	if (snapshot && last && now >= last.closeTime + 1 + step + 3_000) void refresh();
	if (!snapshot && Date.now() - lastAttempt > 30_000) void refresh();
}

// ---------------- backtest ----------------
async function runBacktest() {
	if (!snapshot) return;
	const btn = $<HTMLButtonElement>("run-backtest");
	const out = $("backtest");
	const gen = generation;
	btn.disabled = true;
	let candles = snapshot.candles;
	if ($<HTMLSelectElement>("bt-range").value === "full") {
		const total = FULL_HISTORY[timeframe];
		out.innerHTML = `<p>تحميل كل تاريخ فريم ${fmt.esc(TF_AR[timeframe])} من Binance…</p><p id="bt-progress" class="muted num"></p><div class="progress"><div></div></div>`;
		try {
			const full = await loadSnapshot(fetchFn, clock, PARAMS, timeframe, total, (n) => {
				const el = document.getElementById("bt-progress");
				if (el) el.textContent = `${n.toLocaleString("en")} شمعة`;
			});
			if (gen !== generation) return;
			candles = full.candles;
		} catch (err) {
			if (gen !== generation) return;
			btn.disabled = false;
			out.textContent = `تعذّر تحميل التاريخ: ${friendlyError(err)}`;
			return;
		}
	}
	backtestCandles = candles;
	out.innerHTML = `<p>يجري الاختبار على <span class="num">${candles.length.toLocaleString("en")}</span> شمعة، مع اختبار الثبات عبر الزمن وتغيير الأرقام ±20%… قد يستغرق دقيقة.</p><div class="progress"><div></div></div>`;
	worker.postMessage({
		id: generation,
		type: "backtest",
		candles: [...candles],
		params: PARAMS,
		costs: costs(),
		stepMs: stepMs(),
	} satisfies WorkerRequest);
}

function renderReport(rep: StrategyReport) {
	const parts: [string, StrategyReport["train"]][] = [
		["التدريب (60%)", rep.train],
		["التحقق (20%)", rep.validation],
		["الاختبار النهائي (20%)", rep.test],
	];
	const c = backtestCandles;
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
	const cst = costs();
	$("backtest").innerHTML = `
		<div class="verdict ${rep.accepted ? "ok" : "no"}">${
			rep.accepted
				? "القواعد اجتازت كل شروط الدستور على هذا الفريم. الخطوة التالية: 8 أسابيع تجربة دون مال حقيقي."
				: "القواعد لم تجتز شروط الدستور على هذا الفريم. لا تعتمد عليها بمال حقيقي."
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
		<h3>الثبات عبر الزمن: ${rep.walkForward.folds.length} فترات متتالية</h3>
		<div class="folds">${rep.walkForward.folds
			.map((fo) => {
				const a = c[fo.range.fromIndex];
				const cls = fo.trades < 5 ? "muted" : fo.expectancyR > 0 ? "win" : "loss";
				return `<div class="fold"><span class="small muted num">${a ? fmt.esc(fmt.shortDate(a.openTime)) : ""}</span><strong class="num ${cls}">${fo.trades ? fmt.esc(fmt.r(fo.expectancyR)) : "—"}</strong><span class="small muted">${fo.trades} صفقة</span></div>`;
			})
			.join("")}</div>
		${
			rep.sensitivity
				? `<h3>تغيير الأرقام ±20%</h3><div class="scroll"><table><thead><tr><th>الرقم</th><th>−20%</th><th>+20%</th></tr></thead><tbody>${[
						...new Set(rep.sensitivity.variants.map((v) => v.key)),
					]
						.map((key) => {
							const cell = (factor: number) => {
								const v = rep.sensitivity?.variants.find(
									(x) => x.key === key && x.factor === factor,
								);
								if (!v) return `<td class="muted">—</td>`;
								return `<td class="num ${v.expectancyR > 0 ? "win" : "loss"}">${fmt.esc(fmt.r(v.expectancyR))} <span class="muted small">(${v.trades})</span></td>`;
							};
							return `<tr><th class="num">${fmt.esc(key)}</th>${cell(0.8)}${cell(1.2)}</tr>`;
						})
						.join("")}</tbody></table></div>`
				: ""
		}
		<h3>مقارنة بالاحتفاظ بالذهب (الفترة خارج العينة)</h3>
		<p><span class="num ${rep.strategyPct >= 0 ? "win" : "loss"}">${rep.strategyPct >= 0 ? "+" : ""}${rep.strategyPct.toFixed(2)}%</span> للقواعد بمخاطرة 0.5% لكل صفقة، مقابل <span class="num">${rep.buyAndHoldPct >= 0 ? "+" : ""}${rep.buyAndHoldPct.toFixed(2)}%</span> لمن اشترى الذهب واحتفظ به. للمعلومة فقط: المخاطرة مختلفة تماماً بين الطريقتين.</p>
		<p class="muted small"><span class="num">${rep.candles.toLocaleString("en")}</span> شمعة. الفريم ${fmt.esc(TF_AR[timeframe])}. التكاليف: ${
			platform.kind === "mt4"
				? `سبريد ${platform.spread.toFixed(2)} دولار`
				: `رسوم ${fmt.pct(cst.feeRate, 2)} لكل طرف وانزلاق ${cst.slippage} دولار`
		}. التراجع بمخاطرة 0.5% لكل صفقة. إصدار القواعد ${fmt.esc(rep.paramsVersion)}.</p>`;
}

worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
	const m = ev.data;
	if (m.id !== generation) return; // answer for a timeframe the user has left
	if (m.type === "backtest") {
		$<HTMLButtonElement>("run-backtest").disabled = false;
		if (m.ok) {
			renderReport(m.report);
			const all = [
				...m.report.train.result.trades,
				...m.report.validation.result.trades,
				...m.report.test.result.trades,
			];
			renderLessons(
				all.map((t) => ({ signal: t.signal, r: t.r })),
				"lessons",
			);
		} else $("backtest").textContent = `فشل الاختبار: ${m.error}`;
		return;
	}
	if (m.ok) {
		model = m.result;
		renderNext();
	} else {
		$("next").textContent = `تعذّر تدريب النموذج: ${m.error}`;
		$("model-eval").textContent = m.error;
	}
};

// ---------------- settings ----------------
function savePlatform(next: Platform) {
	platform = next;
	store.set(PLATFORM_STORAGE_KEY, JSON.stringify(platform));
	syncSettingsForm();
	if (livePrice !== null) $("price").textContent = toPlatformPrice(platform, livePrice);
	if (snapshot) {
		renderDecision(snapshot.decision);
		requestModel(); // costs changed: the verdict must be recomputed
		$("backtest").replaceChildren();
	}
}

function syncSettingsForm() {
	$<HTMLSelectElement>("platform").value = platform.kind;
	for (const el of document.querySelectorAll<HTMLElement>("[data-for]")) {
		el.hidden = el.dataset["for"] !== platform.kind;
	}
	if (platform.kind === "mt4") {
		$<HTMLInputElement>("spread").value = String(platform.spread);
		$("offset-out").textContent =
			platform.offsetAt === 0
				? "لم تُضبط المطابقة بعد."
				: `الفرق المحفوظ ${platform.offset >= 0 ? "+" : ""}${platform.offset.toFixed(2)} دولار، ضُبط ${fmt.dateTime(platform.offsetAt)}${offsetIsStale(platform, Date.now()) ? " (قديم: أعد ضبطه)" : ""}.`;
	} else {
		$<HTMLInputElement>("fee").value = String(Math.round(platform.feeRate * 10000) / 100);
	}
}

$("platform").addEventListener("change", () => {
	const kind = $<HTMLSelectElement>("platform").value;
	savePlatform(
		kind === "binance"
			? { kind: "binance", feeRate: 0.0005 }
			: { kind: "mt4", spread: 0.35, offset: 0, offsetAt: 0 },
	);
});
$("spread").addEventListener("change", () => {
	const v = Number($<HTMLInputElement>("spread").value);
	if (platform.kind === "mt4" && Number.isFinite(v) && v >= 0 && v <= 10)
		savePlatform({ ...platform, spread: v });
	else syncSettingsForm();
});
$("fee").addEventListener("change", () => {
	const v = Number($<HTMLInputElement>("fee").value) / 100;
	if (platform.kind === "binance" && Number.isFinite(v) && v >= 0 && v <= 0.005)
		savePlatform({ ...platform, feeRate: v });
	else syncSettingsForm();
});
$("save-offset").addEventListener("click", () => {
	const mt4 = Number($<HTMLInputElement>("mt4-now").value);
	if (platform.kind !== "mt4") return;
	if (livePrice === null || !Number.isFinite(mt4) || mt4 <= 0) {
		$("offset-out").textContent = "اكتب سعر MT4، وانتظر ظهور سعر Binance.";
		return;
	}
	const offset = Math.round((mt4 - livePrice) * 100) / 100;
	if (Math.abs(offset) > 200) {
		$("offset-out").textContent = "الفرق كبير جداً. تأكد أنك كتبت سعر الذهب XAUUSD.";
		return;
	}
	savePlatform({ ...platform, offset, offsetAt: Date.now() });
});

// ---------------- telegram settings ----------------
function saveTelegram(next: TelegramSettings) {
	telegram = next;
	store.set(TELEGRAM_STORAGE_KEY, JSON.stringify(telegram));
}
function syncTelegramForm() {
	$<HTMLInputElement>("tg-token").value = telegram.token;
	$<HTMLInputElement>("tg-chat").value = telegram.chatId;
	$<HTMLInputElement>("tg-enabled").checked = telegram.enabled;
}
$("tg-token").addEventListener("change", () => {
	const token = $<HTMLInputElement>("tg-token").value.trim();
	saveTelegram({ ...telegram, token });
	$("tg-out").textContent =
		token === "" || isValidToken(token) ? "" : "شكل الرمز غير صحيح. انسخه كاملاً من BotFather.";
});
$("tg-chat").addEventListener("change", () => {
	saveTelegram({ ...telegram, chatId: $<HTMLInputElement>("tg-chat").value.trim() });
});
$("tg-enabled").addEventListener("change", () => {
	const on = $<HTMLInputElement>("tg-enabled").checked;
	if (on && (!isValidToken(telegram.token) || !isValidChatId(telegram.chatId))) {
		$<HTMLInputElement>("tg-enabled").checked = false;
		$("tg-out").textContent = "أدخل رمز البوت ورقم المحادثة أولاً، وجرّب الإرسال.";
		return;
	}
	saveTelegram({ ...telegram, enabled: on });
	$("tg-out").textContent = on ? "سترسل كل إشارة جديدة ونتيجتها إلى Telegram." : "الإرسال متوقف.";
});
$("tg-detect").addEventListener("click", async () => {
	const out = $("tg-out");
	if (!isValidToken(telegram.token)) {
		out.textContent = "أدخل رمز البوت أولاً.";
		return;
	}
	out.textContent = "جارٍ البحث عن محادثتك مع البوت…";
	const id = await detectChatId(sendFn, telegram.token);
	if (id === null) {
		out.textContent =
			"لم أجد رسالة. افتح البوت في Telegram واضغط Start واكتب أي رسالة، ثم أعد المحاولة. إن استمرت المشكلة، احصل على رقمك من البوت @userinfobot واكتبه يدوياً.";
		return;
	}
	saveTelegram({ ...telegram, chatId: id });
	syncTelegramForm();
	out.textContent = `تم: رقم المحادثة ${id}.`;
});
$("tg-test").addEventListener("click", async () => {
	const out = $("tg-out");
	out.textContent = "جارٍ الإرسال…";
	const r = await sendText(
		sendFn,
		telegram,
		"✅ <b>سما الشام</b>: الربط مع Telegram يعمل. ستصلك الإشارات هنا.",
	);
	out.textContent = !r.ok
		? `فشل الإرسال: ${r.error}`
		: r.confirmed
			? "وصلت رسالة التجربة. فعّل الإرسال بالأسفل."
			: "أُرسلت الرسالة. تحقق من وصولها في Telegram، ثم فعّل الإرسال.";
});
$("resume").addEventListener("click", () => {
	resumedAt = Date.now();
	store.set(RESUME_KEY, String(resumedAt));
	guard = guardState(journal, Date.now(), resumedAt);
	renderGuard();
	if (snapshot) renderDecision(snapshot.decision);
});

// ---------------- wiring ----------------
$("version").textContent = PARAMS.version;
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-tf]")) {
	b.addEventListener("click", () => {
		const tf = TIMEFRAMES.find((t) => t === b.dataset["tf"]);
		if (tf) switchTimeframe(tf);
	});
}
for (const id of ["balance", "risk"]) $(id).addEventListener("input", renderSizing);
for (const id of ["size-form", "platform-form", "offset-form", "tg-form", "bt-form"]) {
	$(id).addEventListener("submit", (e) => e.preventDefault());
}
$("run-backtest").addEventListener("click", () => void runBacktest());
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
window.addEventListener("hashchange", showView);

markTimeframe();
syncSettingsForm();
syncTelegramForm();
guard = guardState(journal, Date.now(), resumedAt);
renderGuard();
renderEvents();
renderLessons(journalOutcomes(), "live-lessons");
showView();
renderJournal();
renderNext();
void refresh();
void loadRules();
void pollPrice();
void loadFeed();
setInterval(loadFeed, 60_000);
setInterval(tick, 1000);
setInterval(pollPrice, 3000);
registerSW({ immediate: true });
