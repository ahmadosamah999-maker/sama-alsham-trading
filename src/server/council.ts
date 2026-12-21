import * as fmt from "../app/format";
import type { Candle } from "../core/types";
import { type AiName, type AiResult, type AiVote, marketBrief } from "./ai";
import type { AskTf, MarketContext } from "./candle-analysis";

/**
 * 👥 Sama's council (docs/DECISIONS.md 4.18): like a trading desk, each member sees a
 * DIFFERENT part of the market, so their opinions are not one opinion repeated:
 * - 📈 trend: the 4-hour and daily candles and the 200-day average (where the big market goes);
 * - ⚡ now: the 5- and 15-minute candles (what happens now, a stretched move);
 * - 🌍 macro: the dollar, the high-impact news ahead and the hourly reading;
 * - 🛡️ risk: FIXED RULES, not AI (spread, account guard, news, shock, feed), with a veto;
 * - 👔 chief: reads the four and the members' measured records, and writes one decision.
 * Members also vote silently every hour on the next candle of their timeframes; the votes are
 * scored, and the chief is told each member's record ("training" from results, no fine-tuning).
 */

export type Member = "trend" | "now" | "macro";
export const MEMBERS: ReadonlyArray<Member> = ["trend", "now", "macro"];

export const MEMBER: Record<
	Member,
	{
		readonly label: string;
		readonly ai: AiName;
		readonly tfs: ReadonlyArray<AskTf>;
		readonly role: string;
	}
> = {
	trend: {
		label: "📈 محلل الاتجاه",
		ai: "gemini",
		tfs: ["4h", "1d"],
		role: "أنت محلل الاتجاه الكبير في فريق تداول الذهب. ترى فقط فريمي 4 ساعات واليوم ومتوسط 200 يوم. أجب: إلى أين يذهب السوق الكبير، وما المستوى الذي يغيّر رأيك؟",
	},
	now: {
		label: "⚡ محلل اللحظة",
		ai: "groq",
		tfs: ["5m", "15m"],
		role: "أنت محلل اللحظة في فريق تداول الذهب. ترى فقط فريمي 5 دقائق و15 دقيقة. أجب: ماذا يحدث الآن، وهل الحركة ممتدة أو تتعب، وما المستوى الأقرب المهم؟",
	},
	macro: {
		label: "🌍 محلل الاقتصاد",
		ai: "groq",
		tfs: ["1h"],
		role: "أنت محلل الاقتصاد في فريق تداول الذهب. ترى قوة الدولار والأخبار القوية القادمة وقراءة فريم الساعة. أجب: هل يدعم الدولار والأخبار صعود الذهب أم نزوله اليوم، وهل يوجد خبر قد يقلب السوق؟",
	},
};

/** The part of the market one member sees. */
export function memberBrief(
	m: Member,
	sets: Partial<Record<AskTf, ReadonlyArray<Candle>>>,
	price: number,
	context: MarketContext,
): string | null {
	const only = (tfs: ReadonlyArray<AskTf>) =>
		Object.fromEntries(tfs.map((tf) => [tf, sets[tf] ?? []])) as Partial<
			Record<AskTf, ReadonlyArray<Candle>>
		>;
	if (m === "trend") return marketBrief(only(MEMBER.trend.tfs), price, { daily: context.daily });
	if (m === "now") return marketBrief(only(MEMBER.now.tfs), price, {});
	return marketBrief(only(MEMBER.macro.tfs), price, {
		usd: context.usd,
		events: context.events,
		now: context.now,
	});
}

const votesLine = (tfs: ReadonlyArray<AskTf>) => `VOTES ${tfs.map((tf) => `${tf}:up`).join(" ")}`;

/** A member's full answer: three short lines, then its vote line. */
export function memberRules(m: Member): string {
	return [
		MEMBER[m].role,
		"حلّل الأرقام المعطاة فقط، ولا تخترع شيئاً. لا نسب احتمال ولا وعود. عربية بسيطة.",
		"اكتب ثلاثة أسطر قصيرة على الأكثر، بلا Markdown، ثم سطراً أخيراً بالإنجليزية بهذا الشكل (up أو down أو flat للشمعة القادمة):",
		votesLine(MEMBER[m].tfs),
	].join("\n");
}

/** A member's silent hourly vote: the vote line only. */
export function memberVoteRules(m: Member): string {
	return [
		MEMBER[m].role,
		"لكل فريم: هل ستغلق الشمعة القادمة أعلى من افتتاحها (up) أم أدنى (down)؟ بلا رأي: flat.",
		"أجب بسطر واحد فقط بالإنجليزية بهذا الشكل بالضبط، دون أي كلمة أخرى:",
		votesLine(MEMBER[m].tfs),
	].join("\n");
}

export interface RiskFacts {
	readonly feedFresh: boolean;
	readonly weekend: boolean;
	readonly spread: number;
	/** The usual 15-minute candle size (ATR), to judge the spread against. */
	readonly atr15: number | null;
	readonly guard: string | null;
	readonly newsSoon: string | null;
	readonly shock: boolean;
	readonly openTrades: number;
}

/** 🛡️ The risk manager: fixed rules, no AI. Any reason is a veto (the decision is "wait"). */
export function riskCheck(f: RiskFacts): { readonly veto: boolean; readonly lines: string[] } {
	const why: string[] = [];
	if (!f.feedFresh) why.push("الأسعار لا تصل من MT4 الآن: لا قرار على أسعار قديمة.");
	if (f.weekend) why.push("السوق يغلق أو في استراحته.");
	if (f.guard) why.push(`حماية الحساب: ${f.guard}`);
	if (f.newsSoon) why.push(`خبر قوي خلال ساعتين: ${f.newsSoon}.`);
	if (f.shock) why.push("حركة مفاجئة قبل قليل: انتظر هدوء السوق.");
	if (f.atr15 !== null && f.spread > 0.25 * f.atr15)
		why.push(
			`السبريد ${f.spread.toFixed(2)}$ كبير مقارنة بحركة الشمعة المعتادة (${f.atr15.toFixed(2)}$).`,
		);
	const ok = [`السبريد ${f.spread.toFixed(2)}$`, `صفقات مفتوحة: ${f.openTrades}`].join(" · ");
	return why.length
		? {
				veto: true,
				lines: ["⛔️ <b>اعتراض</b>: لا تدخل الآن.", ...why.map((w) => `• ${fmt.esc(w)}`), ok],
			}
		: { veto: false, lines: ["✅ لا اعتراض من القواعد.", ok] };
}

/** A member's measured record: hit rate on its scored votes. */
export function memberRecord(
	votes: ReadonlyArray<AiVote>,
	m: Member,
): { readonly n: number; readonly p: number } {
	const done = votes.filter((v) => v.ai === m && typeof v.hit === "boolean");
	return { n: done.length, p: done.length ? done.filter((v) => v.hit).length / done.length : 0.5 };
}

export const recordText = (r: { n: number; p: number }) =>
	r.n < 30 ? `سجل قليل (${r.n} رأياً)` : `أصاب ${Math.round(r.p * 100)}% من ${r.n} رأياً`;

/** 👔 The chief's instructions. */
export const CHIEF_RULES = [
	"أنت رئيس فريق تداول الذهب. أمامك آراء ثلاثة محللين يرى كل منهم جزءاً مختلفاً من السوق، وحكم مدير المخاطر، وسجل أداء كل محلل.",
	"إذا اعترض مدير المخاطر فالقرار انتظار مهما قال المحللون.",
	"أعطِ وزناً أكبر لمن سجله أفضل من 50% على 30 رأياً أو أكثر، وتجاهل سجل أقل من ذلك.",
	"لا نسب احتمال، ولا وعود، ولا «ادخل الآن». عربية بسيطة، بلا Markdown، أقل من 700 حرف، بهذا الشكل:",
	"القرار: 🟢 ميل للصعود، أو 🔴 ميل للنزول، أو ⏳ انتظار.",
	"السبب: سطران.",
	"من وافق ومن خالف: سطر.",
	"ما الذي يغيّر القرار: سطر بمستوى سعر من الآراء.",
].join("\n");

export interface MemberAnswer {
	readonly member: Member;
	readonly result: AiResult;
}

/** What the chief reads: each member's text and record, and the risk verdict. */
export function chiefBrief(
	answers: ReadonlyArray<MemberAnswer>,
	risk: { readonly veto: boolean; readonly lines: ReadonlyArray<string> },
	votes: ReadonlyArray<AiVote>,
): string {
	return [
		...answers.map(
			(a) =>
				`${MEMBER[a.member].label} (${recordText(memberRecord(votes, a.member))}):\n${a.result.ok ? a.result.text : "لم يرد."}`,
		),
		`🛡️ مدير المخاطر: ${risk.veto ? "اعتراض" : "لا اعتراض"}. ${risk.lines.slice(1).join(" ")}`.replace(
			/<[^>]+>/g,
			"",
		),
	].join("\n\n");
}

const DIR_AR = { up: "🟢 صاعد", down: "🔴 نازل", flat: "⚪ لا رأي" } as const;

/** A member's lean from its vote line: the most common direction among its timeframes. */
export function leanOf(text: string): "up" | "down" | "flat" {
	const ups = (text.match(/:\s*up\b/gi) ?? []).length;
	const downs = (text.match(/:\s*down\b/gi) ?? []).length;
	return ups > downs ? "up" : downs > ups ? "down" : "flat";
}

const stripVotes = (text: string) => text.replace(/VOTES[^\n]*/gi, "").trim();

/** 👥 The council's message in Telegram. */
export function councilText(
	answers: ReadonlyArray<MemberAnswer>,
	risk: { readonly veto: boolean; readonly lines: ReadonlyArray<string> },
	chief: AiResult,
	votes: ReadonlyArray<AiVote>,
): string {
	const leans = answers.map((a) => (a.result.ok ? leanOf(a.result.text) : "flat"));
	const up = leans.filter((l) => l === "up").length;
	const down = leans.filter((l) => l === "down").length;
	const lines = ["👥 <b>مجلس سما</b>", ""];
	for (const a of answers) {
		const rec = recordText(memberRecord(votes, a.member));
		lines.push(
			`<b>${MEMBER[a.member].label}</b> · ${a.result.ok ? DIR_AR[leanOf(a.result.text)] : "⚠️ لم يرد"} · <i>${fmt.esc(rec)}</i>`,
			a.result.ok ? fmt.esc(stripVotes(a.result.text).slice(0, 600)) : "",
			"",
		);
	}
	lines.push("<b>🛡️ مدير المخاطر</b> (قواعد ثابتة)", ...risk.lines, "");
	lines.push(`🗳 التصويت: ${up} صاعد · ${down} نازل · ${answers.length - up - down} بلا رأي`);
	lines.push(
		"",
		"<b>👔 الرئيس</b>",
		risk.veto
			? "القرار: ⏳ انتظار، لأن مدير المخاطر اعترض."
			: chief.ok
				? fmt.esc(stripVotes(chief.text).slice(0, 900))
				: "⚠️ الرئيس لم يرد الآن. اقرأ آراء الأعضاء أعلاه.",
		"",
		"<i>آراء ذكاء اصطناعي مبنية على أرقام النظام، تُقاس نتائجها في /board، وليست توصية.</i>",
	);
	return lines.filter((l, i, all) => !(l === "" && all[i - 1] === "")).join("\n");
}

/**
 * 👥 The council's latest hourly votes in one line, added to every analysis the bot sends:
 * each member's lean (most of its timeframes), its measured hit rate, and how much of the
 * council agrees. The percentages are counts, never a "chance of rising": agreement is the
 * share of members on the same side, the record is the share of past votes that were right.
 */
export function councilLine(votes: ReadonlyArray<AiVote>, now: number): string[] {
	const fresh = votes.filter((v) => now - v.at < 2 * 3_600_000 && MEMBERS.includes(v.ai as Member));
	if (!fresh.length) return [];
	const lastAt = Math.max(...fresh.map((v) => v.at));
	const parts: string[] = [];
	let up = 0;
	let down = 0;
	for (const m of MEMBERS) {
		const mine = fresh.filter((v) => v.ai === m && v.at === lastAt);
		if (!mine.length) continue;
		const u = mine.filter((v) => v.dir === "up").length;
		const d = mine.filter((v) => v.dir === "down").length;
		const lean = u > d ? "up" : d > u ? "down" : "flat";
		if (lean === "up") up++;
		if (lean === "down") down++;
		const rec = memberRecord(votes, m);
		parts.push(
			`${MEMBER[m].label.split(" ")[0]} ${DIR_AR[lean]}${rec.n >= 30 ? ` (أصاب ${Math.round(rec.p * 100)}%)` : ""}`,
		);
	}
	const total = parts.length;
	const side = up > down ? "صعود" : down > up ? "نزول" : null;
	const agree = side ? Math.round((100 * Math.max(up, down)) / total) : 0;
	return [
		`👥 <b>المجلس</b> (${fmt.esc(fmt.clock(lastAt))}): ${parts.join(" · ")}`,
		side
			? `↳ اتفاق ${agree}% على ال${side} (${Math.max(up, down)} من ${total})`
			: "↳ المجلس منقسم: لا اتفاق",
	];
}
