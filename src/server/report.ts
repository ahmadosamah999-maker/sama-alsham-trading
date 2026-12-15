import { LEVEL_SOURCE_AR, type Level, stars } from "../analysis/levels";
import { biasLabel, type MarketReport, SESSION_AR, type TfTrend } from "../analysis/market-report";
import type { PatternView } from "../analysis/setups";
import * as fmt from "../app/format";

/** The market report as a Telegram message (HTML). Short lines, one idea per line. */

const TF_SHORT: Record<TfTrend["tf"], string> = {
	"5m": "5د",
	"15m": "15د",
	"1h": "1س",
	"4h": "4س",
	"1d": "يوم",
};
const TF_TITLE: Record<MarketReport["tf"], string> = {
	"5m": "5 دقائق",
	"15m": "15 دقيقة",
	"1h": "ساعة",
	"4h": "4 ساعات",
	"1d": "يوم",
};

const arrow = (t: TfTrend) => (t.trend === "up" ? "▲" : t.trend === "down" ? "▼" : "◆");
const VOL_AR = { calm: "هادئ", normal: "طبيعي", high: "مرتفع" } as const;

function levelLine(l: Level, price: number, atr: number): string {
	const dist = Math.abs(l.price - price);
	return `<code>${l.price.toFixed(2)}</code> ${stars(l.strength)} · ${LEVEL_SOURCE_AR[l.source]} · يبعد ${dist.toFixed(2)}$ (${(dist / atr).toFixed(1)} ATR)`;
}

const SIDE_ICON = { long: "📈", short: "📉", neutral: "◆" } as const;

/** "📈 قاع مزدوج · يتكوّن · كسر فوق 3712.40 · الهدف 3740.00 · تاريخياً 57% من 88 (+0.05R)" */
export function patternLine(p: PatternView): string {
	const parts = [
		`${SIDE_ICON[p.side]} ${fmt.esc(p.label)}`,
		p.stage === "completed" ? "<b>مكتمل</b>" : "يتكوّن",
	];
	if (p.trigger !== null && p.stage === "forming")
		parts.push(`${p.side === "long" ? "كسر فوق" : "كسر تحت"} <code>${p.trigger.toFixed(2)}</code>`);
	if (p.target !== null) parts.push(`الهدف <code>${p.target.toFixed(2)}</code>`);
	if (p.prior) {
		const [n, w, e] = p.prior;
		parts.push(
			`تاريخياً ${Math.round((100 * w) / n)}% من ${n} (${e >= 0 ? "+" : ""}${e.toFixed(2)}R)`,
		);
	}
	return parts.join(" · ");
}

export interface Plan {
	/** Why there is no entry right now, in plain words. */
	readonly reason: string;
	/** "If X happens, then buy/sell": at most two, nearest first. */
	readonly scenarios: ReadonlyArray<string>;
	/** One sentence: what the market is most likely doing. */
	readonly view: string;
}

const TREND_AR = { up: "صاعدة", down: "هابطة", range: "عرضية" } as const;
const TREND_M = { up: "صاعد", down: "هابط", range: "عرضي" } as const;

/**
 * The plan for the next candles, from the report alone: why there is no entry now, which
 * price would make one, and a one-line reading. Every number comes from the report.
 */
export function planOf(r: MarketReport): Plan {
	const own = r.trends.find((t) => t.tf === r.tf);
	const big = r.bias >= 20 ? "up" : r.bias <= -20 ? "down" : "range";
	let reason: string;
	if (r.volatility === "high") reason = "التذبذب مرتفع: الحركة عشوائية والسبريد أوسع";
	else if (own && own.trend !== "range" && big !== "range" && own.trend !== big)
		reason = `الفريمات متعارضة: ${TF_TITLE[r.tf]} ${TREND_AR[own.trend]} والفريمات الأكبر ${TREND_AR[big]}`;
	else if (big === "range" && (!own || own.trend === "range"))
		reason = "لا اتجاه واضح: السوق يتذبذب بين الدعم والمقاومة";
	else
		reason = `الاتجاه ${TREND_M[big === "range" ? (own?.trend ?? "range") : big]}، لكن لا نقطة دخول جيدة الآن: الدخول المتأخر يضعف العائد`;

	const scenarios: string[] = [];
	const tfName = TF_TITLE[r.tf];
	for (const p of r.patterns ?? []) {
		if (p.stage !== "forming" || p.trigger === null || p.side === "neutral") continue;
		const odds = p.prior ? ` · نجح تاريخياً ${Math.round((100 * p.prior[1]) / p.prior[0])}%` : "";
		scenarios.push(
			`${p.side === "long" ? "🟢 شراء" : "🔴 بيع"} إذا أغلقت شمعة ${tfName} ${p.side === "long" ? "فوق" : "تحت"} <code>${p.trigger.toFixed(2)}</code> (${fmt.esc(p.label)})${p.target !== null ? ` · الهدف ${p.target.toFixed(2)}` : ""}${odds}`,
		);
		if (scenarios.length === 2) break;
	}
	const res = r.levels.above[0];
	const sup = r.levels.below[0];
	if (scenarios.length === 0) {
		if (res && res.price - r.price <= 2 * r.atr)
			scenarios.push(
				`🟢 شراء إذا أغلقت شمعة ${tfName} فوق المقاومة <code>${res.price.toFixed(2)}</code>`,
			);
		if (sup && r.price - sup.price <= 2 * r.atr)
			scenarios.push(
				`🔴 بيع إذا أغلقت شمعة ${tfName} تحت الدعم <code>${sup.price.toFixed(2)}</code>`,
			);
	}

	const range = res && sup ? ` بين ${sup.price.toFixed(2)} و${res.price.toFixed(2)}` : "";
	const view =
		big === "up"
			? `الضغط للأعلى أقوى${r.structure.structure === "downtrend" ? " رغم القمم الهابطة" : ""}: الأفضل البحث عن شراء عند الارتداد، لا عن بيع.`
			: big === "down"
				? `الضغط للأسفل أقوى${r.structure.structure === "uptrend" ? " رغم القيعان الصاعدة" : ""}: الأفضل البحث عن بيع عند الارتداد، لا عن شراء.`
				: `الأرجح استمرار التذبذب${range} حتى يُكسر أحد الطرفين بإغلاق واضح.`;
	return { reason, scenarios, view };
}

/**
 * The market report as a Telegram message (HTML). The first line says what to do (here:
 * no entry, or a signal is out); then the plan in plain words; the technical details sit in
 * a folded quote for those who want them.
 */
export function reportText(r: MarketReport, signalSent = false): string {
	const plan = planOf(r);
	const lines = [
		signalSent
			? `📊 <b>تحليل الذهب · ${TF_TITLE[r.tf]}</b> · أُرسلت إشارة دخول`
			: `📊 <b>تحليل الذهب · ${TF_TITLE[r.tf]} · ⏸ لا دخول الآن</b>`,
		`السعر <code>${r.price.toFixed(2)}</code> · ${fmt.esc(fmt.dateTimeSec(r.at + 1))}`,
		"",
		...(signalSent ? [] : [`<b>السبب:</b> ${fmt.esc(plan.reason)}`]),
		...(plan.scenarios.length ? ["", "<b>متى ندخل؟</b>", ...plan.scenarios] : []),
		"",
		`🤖 <b>قراءة الذكاء الاصطناعي:</b> ${fmt.esc(plan.view)}`,
		`الاتجاه العام: ${biasLabel(r.bias)} (${r.bias >= 0 ? "+" : ""}${r.bias})`,
		...(r.levels.above[0]
			? [`المقاومة القريبة: <code>${r.levels.above[0].price.toFixed(2)}</code>`]
			: []),
		...(r.levels.below[0]
			? [`الدعم القريب: <code>${r.levels.below[0].price.toFixed(2)}</code>`]
			: []),
		// The readings that can change the picture: divergences and the dollar.
		...(r.notes ?? [])
			.filter((n) => n.startsWith("⚠️ دايفرجنس") || n.startsWith("💵"))
			.map((n) => fmt.esc(n)),
		...(r.events.length
			? [
					`⚠️ خبر قوي: ${r.events.map((e) => `${fmt.esc(e.title)} ${fmt.esc(fmt.dateTime(e.at))}`).join("، ")}`,
				]
			: []),
	];
	const details = [
		r.trends.map((t) => `${TF_SHORT[t.tf]} ${arrow(t)}${t.strong ? "" : "؟"}`).join("  "),
		`الهيكل: ${fmt.esc(r.structure.label)}`,
		...r.levels.above.map((l) => `↑ ${levelLine(l, r.price, r.atr)}`),
		...r.levels.below.map((l) => `↓ ${levelLine(l, r.price, r.atr)}`),
		`التذبذب: ${VOL_AR[r.volatility]} (ATR ${r.atr.toFixed(2)}$) · الجلسة: ${SESSION_AR[r.session]}`,
		...(r.patterns ?? []).map(patternLine),
		...(r.notes ?? [])
			.filter((n) => !n.startsWith("⚠️ دايفرجنس") && !n.startsWith("💵"))
			.map((n) => fmt.esc(n)),
		"؟ = اتجاه ضعيف. «تاريخياً» = على الذهب 2019–2022 بعد التكاليف.",
	];
	lines.push("", `<blockquote expandable>${details.join("\n")}</blockquote>`);
	return lines.join("\n");
}
