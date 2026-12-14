import { LEVEL_SOURCE_AR, type Level, stars } from "../analysis/levels";
import { biasLabel, type MarketReport, SESSION_AR, type TfTrend } from "../analysis/market-report";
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

export function reportText(r: MarketReport, waitingFor: string | null): string {
	const lines = [
		`<b>📊 تحليل الذهب · فريم ${TF_TITLE[r.tf]}</b>`,
		`${fmt.esc(fmt.dateTimeSec(r.at + 1))} · السعر <code>${r.price.toFixed(2)}</code>`,
		"",
		`<b>${biasLabel(r.bias)}</b> (${r.bias >= 0 ? "+" : ""}${r.bias})`,
		r.trends.map((t) => `${TF_SHORT[t.tf]} ${arrow(t)}${t.strong ? "" : "؟"}`).join("  "),
		`الهيكل: ${fmt.esc(r.structure.label)}`,
		"",
		"<b>المقاومات</b>",
		...(r.levels.above.length
			? r.levels.above.map((l) => `↑ ${levelLine(l, r.price, r.atr)}`)
			: ["↑ لا مقاومة قريبة واضحة"]),
		"<b>الدعوم</b>",
		...(r.levels.below.length
			? r.levels.below.map((l) => `↓ ${levelLine(l, r.price, r.atr)}`)
			: ["↓ لا دعم قريب واضح"]),
		"",
		`التذبذب: ${VOL_AR[r.volatility]} (ATR ${r.atr.toFixed(2)}$)`,
		`الجلسة: ${SESSION_AR[r.session]}`,
		r.events.length
			? `⚠️ خبر قوي خلال 24 ساعة: ${r.events.map((e) => `${fmt.esc(e.title)} ${fmt.esc(fmt.dateTime(e.at))}`).join("، ")}`
			: "لا أخبار قوية خلال 24 ساعة.",
	];
	if (waitingFor) lines.push("", `<b>ماذا ننتظر:</b> ${fmt.esc(waitingFor)}`);
	lines.push("", "<i>؟ = اتجاه ضعيف (ADX أقل من 25). كل الأرقام من شموع وسيطك المغلقة.</i>");
	return lines.join("\n");
}
