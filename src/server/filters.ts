import type { Signal } from "../analysis/decide";
import { isBrokerBreak, isWeekendWindow } from "../analysis/session";
import type { JournalEntry } from "../app/journal";
import type { AiVote } from "./ai";
import { weightedMajority } from "./council";

/**
 * Filters under measurement (docs/DECISIONS.md 4.19). Each one only marks a signal; none
 * blocks or sends anything. The board compares the marked and unmarked trades after costs.
 * A filter becomes a real block only when its marked trades are clearly worse, decided by
 * the user, never by the code.
 */
export type FilterFlag = "council_against" | "wide_spread" | "after_open";

export const FLAG_AR: Record<FilterFlag, string> = {
	council_against: "المجلس ضدها بأغلبية",
	wide_spread: "السبريد أكبر من 10% من المخاطرة",
	after_open: "أول 15 دقيقة بعد افتتاح السوق",
};
const FLAGS = Object.keys(FLAG_AR) as FilterFlag[];

/** The council's latest batch (within 2 hours): its weighted majority, or null (council.ts). */
export const councilMajority = (votes: ReadonlyArray<AiVote>, now: number): "up" | "down" | null =>
	weightedMajority(votes, now);

export function signalFlags(
	sig: Signal,
	ctx: { readonly votes: ReadonlyArray<AiVote>; readonly spread: number; readonly now: number },
): FilterFlag[] {
	const flags: FilterFlag[] = [];
	const lean = councilMajority(ctx.votes, ctx.now);
	if (lean && lean !== (sig.side === "long" ? "up" : "down")) flags.push("council_against");
	const risk = Math.abs(sig.reference - sig.stop);
	if (risk > 0 && ctx.spread > 0.1 * risk) flags.push("wide_spread");
	const at = sig.issuedAt + 1;
	const before = at - 15 * 60_000;
	if (isWeekendWindow(before) || isBrokerBreak(before)) flags.push("after_open");
	return flags;
}

const closed = (e: JournalEntry) => e.r !== null && e.status !== "open" && e.status !== "cancelled";
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const r2 = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;

/** The board's lines: for each filter, the marked and unmarked closed trades, mean R. */
export function filterBoardLines(entries: ReadonlyArray<JournalEntry>): string[] {
	const done = entries.filter((e) => closed(e) && e.flags !== undefined);
	const lines = ["", "🔬 <b>فلاتر قيد القياس</b> (لا تمنع شيئاً بعد)"];
	if (!done.length) return [...lines, "لا صفقات مغلقة مُعلَّمة بعد."];
	for (const f of FLAGS) {
		const marked = done.filter((e) => e.flags?.includes(f)).map((e) => e.r as number);
		const clean = done.filter((e) => !e.flags?.includes(f)).map((e) => e.r as number);
		const part = (xs: number[]) => (xs.length ? `${xs.length} · ${r2(mean(xs))}` : "0");
		const judge =
			marked.length < 30 || clean.length < 30
				? "⏳ أقل من 30 صفقة في أحد الجانبين: لا حكم"
				: mean(marked) < mean(clean)
					? "📉 المُعلَّمة أسوأ: مرشح للتفعيل، والقرار لك"
					: "⚪ لا فرق لصالح الفلتر";
		lines.push(`• ${FLAG_AR[f]}: مُعلَّمة ${part(marked)} · غيرها ${part(clean)}`, `  ↳ ${judge}`);
	}
	return lines;
}
