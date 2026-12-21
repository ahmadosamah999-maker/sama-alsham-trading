import type { DayReport, Dir, TfReading } from "../analysis/day";
import * as fmt from "../app/format";

/** "Gold today" as a Telegram message: the day, its story, direction, indicators, levels, advice. */

const TF_AR: Record<TfReading["tf"], string> = {
	"5m": "5د",
	"15m": "15د",
	"30m": "30د",
	"1h": "1س",
};
const ARROW: Record<Dir, string> = { up: "🟢", down: "🔴", flat: "⚪" };
const p2 = (x: number) => x.toFixed(2);

export function storyOf(d: DayReport): string {
	const t = (ms: number) => fmt.clock(ms).slice(0, 5);
	const first =
		d.highAt <= d.lowAt
			? `صعد من الافتتاح ${p2(d.open)} إلى ${p2(d.high)} (${t(d.highAt)})، ثم هبط إلى ${p2(d.low)} (${t(d.lowAt)})`
			: `هبط من الافتتاح ${p2(d.open)} إلى ${p2(d.low)} (${t(d.lowAt)})، ثم صعد إلى ${p2(d.high)} (${t(d.highAt)})`;
	return `${first}، والسعر الآن ${d.price >= d.open ? "فوق" : "تحت"} الافتتاح.`;
}

export function adviceOf(d: DayReport): { readonly advice: string; readonly warn: string | null } {
	const r15 = d.readings.find((r) => r.tf === "15m");
	const zone = (xs: ReadonlyArray<number>) =>
		xs.length >= 2
			? `${p2(Math.min(xs[0] as number, xs[1] as number))}–${p2(Math.max(xs[0] as number, xs[1] as number))}`
			: xs[0] !== undefined
				? p2(xs[0])
				: "";
	let advice: string;
	if (d.bias === "down")
		advice = `اليوم هابط: لا شراء.${d.resistances.length ? ` بيع عند ارتداد إلى ${zone(d.resistances)}.` : ""}`;
	else if (d.bias === "up")
		advice = `اليوم صاعد: لا بيع.${d.supports.length ? ` شراء عند تراجع إلى ${zone(d.supports)}.` : ""}`;
	else {
		const s = d.supports[0];
		const r = d.resistances[0];
		advice =
			s !== undefined && r !== undefined
				? `متذبذب بين ${p2(s)} و${p2(r)}: انتظر إغلاق شمعة 15 دقيقة خارج أحدهما.`
				: "متذبذب: انتظر اتجاهاً واضحاً.";
	}
	let warn: string | null = null;
	if (d.bias === "down" && d.position <= 0.2)
		warn = `قاع اليوم ${p2(d.low)} قريب: الارتداد منه وارد، لا تبع في القاع.`;
	else if (d.bias === "up" && d.position >= 0.8)
		warn = `قمة اليوم ${p2(d.high)} قريبة: التراجع منها وارد، لا تشترِ في القمة.`;
	else if (r15?.rsi != null && r15.rsi <= 30)
		warn = `RSI على 15د ${r15.rsi.toFixed(0)}: تشبع بيع، الهبوط قد يتوقف.`;
	else if (r15?.rsi != null && r15.rsi >= 70)
		warn = `RSI على 15د ${r15.rsi.toFixed(0)}: تشبع شراء، الصعود قد يتوقف.`;
	return { advice, warn };
}

function indicatorLines(d: DayReport): string[] {
	const rs = d.readings;
	const by = (tf: TfReading["tf"]) => rs.find((r) => r.tf === tf);
	const list = (f: (r: TfReading) => boolean) =>
		rs
			.filter(f)
			.map((r) => TF_AR[r.tf])
			.join(" و");
	const lines = [
		`RSI: ${rs.map((r) => `${TF_AR[r.tf]} ${r.rsi === null ? "—" : r.rsi.toFixed(0)}`).join(" · ")}`,
		`MACD: ${rs.map((r) => `${TF_AR[r.tf]} ${ARROW[r.macd]}`).join(" · ")}`,
	];
	const above = list((r) => r.ema === 1);
	const below = list((r) => r.ema === -1);
	if (above) lines.push(`EMA21/50: السعر فوقهما على ${above}`);
	if (below) lines.push(`EMA21/50: السعر تحتهما على ${below}`);
	const h = by("1h");
	if (h?.adx != null)
		lines.push(`ADX 1س ${h.adx.toFixed(0)}: ${h.adx >= 25 ? "اتجاه قوي" : "اتجاه ضعيف"}`);
	const q = by("15m");
	if (q?.bb != null)
		lines.push(
			`Bollinger 15د: ${q.bb >= 0.85 ? "قرب الحد العلوي" : q.bb <= 0.15 ? "قرب الحد السفلي" : "في المنتصف"}`,
		);
	if (q?.atr != null) lines.push(`ATR 15د ${q.atr.toFixed(2)}$ (متوسط حركة الشمعة)`);
	return lines;
}

/**
 * @param notes extra readings of the 15m report (VWAP, pivots, divergences, dollar), if any.
 */
export function dayText(
	d: DayReport,
	notes: ReadonlyArray<string> = [],
	/** Lines already in Telegram HTML (the council, the deep day), shown as they are. */
	html: ReadonlyArray<string> = [],
): string {
	const red = d.price < d.open;
	const { advice, warn } = adviceOf(d);
	const where =
		d.position <= 0.25
			? "قرب قاع اليوم"
			: d.position >= 0.75
				? "قرب قمة اليوم"
				: "في منتصف نطاق اليوم";
	return [
		`📊 <b>الذهب اليوم · ${fmt.esc(fmt.clock(d.at + 1).slice(0, 5))} · السعر <code>${p2(d.price)}</code></b>`,
		`🕯 شمعة اليوم: ${red ? "🔴 حمراء" : "🟢 خضراء"} ${d.changePct >= 0 ? "+" : ""}${d.changePct.toFixed(2)}% منذ الافتتاح (${d.price - d.open >= 0 ? "+" : "−"}${p2(Math.abs(d.price - d.open))}$)`,
		`📍 الافتتاح ${p2(d.open)} · الأعلى ${p2(d.high)} · الأقل ${p2(d.low)}`,
		`السعر ${where} (${Math.round(d.position * 100)}% من المدى)`,
		"",
		`📖 <b>قصة اليوم:</b> ${fmt.esc(storyOf(d))}`,
		"",
		"🧭 <b>الاتجاه</b> (شموع اليوم) · 🟢 صاعد · 🔴 هابط · ⚪ محايد",
		d.readings.map((r) => `${TF_AR[r.tf]} ${ARROW[r.dir]}`).join(" · "),
		"",
		"📈 <b>المؤشرات</b>",
		...indicatorLines(d).map((l) => fmt.esc(l)),
		...notes.map((n) => fmt.esc(n)),
		"",
		`🟥 مقاومات اليوم: ${d.resistances.length ? d.resistances.map(p2).join(" · ") : "لا مقاومة فوق السعر اليوم (قمة جديدة)"}`,
		`🟩 دعوم اليوم: ${d.supports.length ? d.supports.map(p2).join(" · ") : "لا دعم تحت السعر اليوم (قاع جديد)"}`,
		"",
		`💡 <b>الخلاصة:</b> ${fmt.esc(advice)}`,
		...(warn ? [`⚠️ <b>احذر:</b> ${fmt.esc(warn)}`] : []),
		...html,
	].join("\n");
}
